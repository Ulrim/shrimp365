'use strict';
// 실시간 브리지 조립 — 아라온실 서비스(edge-app/services/bridge.js)와 bin/live.js 가 함께 쓴다.
//
// 사람이 지켜보지 않아도 돌게 하는 부분이 여기 있다.
//  · 설정이 틀려도 죽지 않는다 — config_ok:false 로 떠 있다가, 파일이 바뀌면 다시 읽는다.
//  · 1분마다 상한 정리·health.json 쓰기, 5분마다 하트비트(설정·키를 다시 읽은 직후에도 한 번), 하루 한 번 보낸 표시 정리.
//  · 메시지 처리 중 오류(디스크 가득 등)는 로그로만 남긴다 — 프로세스가 죽으면 아라온실이 몇 번 뒤 다시 띄우지 않는다.
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { loadMapping } = require('./mapping');
const { Pipeline } = require('./pipeline');
const { Outbox, flush, sampledKeys, aheadSlackMs, CLOCK_BACK_MS } = require('./sender');
const { FacilitySampler } = require('./facility');
const { attachLive } = require('./live');
const { Gates, monotonic } = require('./backoff');
const { Health, CLOCK_SKEW_WARN_S } = require('./health');
const { createLogger } = require('./logger');
const { sendHeartbeats, HEARTBEAT_MS } = require('./heartbeat');
const { readKeys, signature } = require('./config-store');
const { Pairings } = require('./pairing');

// 한 번에 키마다 이만큼만 떼어 보낸다(1.1초 간격으로 약 1분). 나머지는 바로 이어서 보낸다.
// 묶음을 고를 때마다 새 줄이 밀린 줄보다 앞에 서므로, 묶음이 짧을수록 새 줄이 덜 기다린다(0.3.0 까지는 120줄·약 2분).
const PER_KEY_BATCH = 50;
const DAY_MS = 86400_000;
// 1분 사이에 벽시계와 단조 시계가 이만큼 어긋나면 장비 시각이 옮겨진 것이다(NTP 보정·수동 설정).
const CLOCK_STEP_MS = 120_000;

class Bridge {
  /**
   * @param {object} connector  아라온실 Service 의 this.connector (또는 같은 모양)
   * @param {{mappingPath:string, statePath:string, keysPath?:string|null, env?:Record<string,string|undefined>,
   *          log?:(m:string)=>void, fetchImpl?:Function, sleep?:Function, timers?:object, now?:()=>number,
   *          mono?:()=>number, healthMs?:number, heartbeatMs?:number, firstBeatMs?:number}} o
   *   keysPath 를 주면 기기 키는 그 파일에서만 읽는다(프로세스 환경변수를 키로 쓰지 않는다).
   *   now 는 벽시계(기록 시각), mono 는 단조 시계(간격·쉬는 시간) — 장비 시각이 옮겨져도 주기가 흔들리지 않는다.
   */
  constructor(connector, {
    mappingPath, statePath, keysPath = null, env = process.env, log = m => console.error(m),
    fetchImpl = fetch, sleep, timers = globalThis, now = () => Date.now(), mono = monotonic,
    healthMs = 60_000, heartbeatMs = HEARTBEAT_MS, firstBeatMs = 15_000,
  }) {
    if (!connector || typeof connector.on !== 'function' || typeof connector.subscribe !== 'function') {
      throw new TypeError('아라온실 connector 가 필요합니다.');
    }
    Object.assign(this, { connector, mappingPath, statePath, keysPath, env, fetchImpl, sleep, timers, now, mono, healthMs, heartbeatMs, firstBeatMs });
    this.secrets = [];
    // 가릴 값: 기기 키, 그리고 코드로 연결하는 동안의 연결 비밀.
    this.logger = createLogger({ sink: log, secrets: () => (this.pairings ? [...this.secrets, ...this.pairings.secrets()] : this.secrets), now });
    this.log = m => this.logger.log(m);
    // 코드로 연결(설정 화면 ③) — 연결 비밀은 이 객체의 메모리에만 있다.
    this.pairings = new Pairings({
      mappingPath, keysPath, statePath, fetchImpl, timers, now, mono, log: this.log, reload: reason => this.reload(reason),
    });
    this.gates = new Gates();
    this.health = new Health({ file: path.join(statePath, 'health.json'), now, mono, mask: s => this.logger.mask(s) });
    this.outbox = null;
    this.mapping = null; this.pipeline = null; this.sampler = null; this.live = null;
    this.keyValues = {};
    this.hub = null;
    this.connected = false;
    this.signature = null;
    this.reloadOk = false;       // 마지막으로 읽은 설정이 그대로 돌고 있는가 — 아니면 1분마다 다시 읽어 본다
    this.reloadError = null;     // 같은 오류를 분마다 로그에 되풀이하지 않게
    this.generation = 0;         // 설정을 다시 읽을 때마다 올린다 — 옛 설정으로 돌던 보내기가 스스로 그만두게
    this.began = false;
    this.lastSentPrune = mono();
    this.clockMark = { wall: now(), mono: mono() };
    this.backMark = { wall: now(), mono: mono() };   // reidentify 가 따로 쓴다(1분 정리보다 자주 본다)
    // 장비 시각을 믿을 수 없는 동안 — Farm365 가 시계를 확인해 줄 때까지(하트비트의 clock_skew_s) 나이로 줄을 버리지 않는다.
    // 시각이 크게 옮겨진 뒤, 그리고 막 켜진 뒤가 그렇다: 배터리 없는 장비가 틀린 시각(7일 넘게 앞선)으로 켜지면
    // 옮겨진 흔적이 없어 밀린 줄을 통째로 '오래됐다'고 버리게 된다. 하트비트를 쓰지 않으면 확인할 길이 없어 장비 시계를 믿는다.
    this.clockSuspect = heartbeatMs > 0;
    this.beating = null;
    this.beatAgain = false;
    this.flushTail = Promise.resolve();
    this.handles = [];
    this.stopped = false;

    // 아라온실 connector 에는 처리기를 한 번만 붙이고, 설정을 다시 읽을 때는 안쪽 hub 만 바꾼다.
    const guard = fn => { try { fn(); } catch (e) { this.log(`처리 중 오류: ${e && e.message ? e.message : e}`); } };
    connector.on('connect', () => { this.connected = true; guard(() => this.hub && this.hub.emit('connect')); });
    connector.on('disconnect', () => { this.connected = false; });
    connector.on('message', (...args) => guard(() => this.hub && this.hub.emit('message', ...args)));
  }

  /** 시작 — 설정을 읽고 주기 작업을 건다. 설정이 틀려도 던지지 않는다. */
  begin() {
    // 지난 실행이 멈출 때 기다리던 연결 코드가 Farm365 에 아직 살아 있을 수 있으면 로그로 알린다(막지는 않는다).
    try { this.pairings.leftover(); } catch (e) { this.log(`앞선 연결 기록을 읽지 못했습니다: ${e && e.message ? e.message : e}`); }
    this.reload('start');
    this.began = true;
    const every = (ms, fn) => {
      if (!(ms > 0)) return;
      const h = this.timers.setInterval(() => { try { fn(); } catch (e) { this.log(`주기 작업 오류: ${e && e.message}`); } }, ms);
      if (h && typeof h.unref === 'function') h.unref();
      this.handles.push(() => this.timers.clearInterval(h));
    };
    every(this.healthMs, () => this.housekeeping());
    every(this.heartbeatMs, () => { this.beat(); });
    // 재시작 직후 한 번 — 서버가 'restart' 를 5분 기다리지 않고 알게.
    if (this.heartbeatMs > 0 && this.firstBeatMs > 0) {
      const h = this.timers.setTimeout(() => { this.beat(); }, this.firstBeatMs);
      if (h && typeof h.unref === 'function') h.unref();
      this.handles.push(() => this.timers.clearTimeout(h));
    }
    return this;
  }

  /**
   * 설정(매핑·키)을 다시 읽는다. 틀리면 앞서 돌던 설정은 그대로 두고 config_ok:false 로 알린다.
   * @returns {boolean} 새 설정으로 돌기 시작했는지
   */
  reload(reason = 'manual') {
    this.signature = signature(this.mappingPath, this.keysPath);
    const failed = (text) => {
      this.reloadOk = false;
      this.health.setConfig(false, text);
      // 고쳐질 때까지 1분마다 다시 읽는다 — 같은 문구는 한 번만 남긴다.
      if (text !== this.reloadError) this.log(`설정 오류(${reason}): ${text}${this.live ? ' — 앞선 설정으로 계속 보냅니다.' : ' — 고쳐지면 다시 읽습니다.'}`);
      this.reloadError = text;
      this.writeHealth();
      return false;
    };
    // 저장 폴더 문제(디스크 가득·권한)는 설정 오류와 따로 알린다. 설정 파일을 고쳐도 풀리지 않는다.
    if (!this.outbox) {
      try { this.outbox = new Outbox(this.statePath); }
      catch (e) { return failed(`저장 폴더(storage/state)를 쓸 수 없습니다: ${e && e.message ? e.message : e} — 디스크 여유와 권한을 확인하세요.`); }
      if (this.outbox.unreadableCount > 0) this.log(`outbox 에서 읽지 못한 줄 ${this.outbox.unreadableCount}개를 버렸습니다(전원이 나가 쓰다 끊긴 줄).`);
    }
    let mapping, keys, live, sampler, pipeline, hub;
    const generation = this.generation + 1;
    try {
      keys = this.keysPath ? readKeys(this.keysPath) : null;
      if (!fs.existsSync(this.mappingPath)) throw new Error('아직 설정이 없습니다 — 설정 화면에서 Farm365 주소와 매핑을 저장하세요.');
      mapping = loadMapping(this.mappingPath, keys || this.env);
      pipeline = new Pipeline(mapping);
      sampler = mapping.facility.length ? new FacilitySampler(mapping.facility) : null;
      hub = new EventEmitter();
      hub.subscribe = (topic, qos) => this.connector.subscribe(topic, qos);
      const outbox = this.outbox;
      live = attachLive(hub, {
        pipeline, outbox, sampler, topics: mapping.topics, intervalS: mapping.intervalS,
        timers: this.timers, now: this.now, mono: this.mono,
        // 분마다 줄을 뽑기 직전에 — 시각이 뒤로 고쳐졌으면 앞선 시계로 쌓인 줄을 먼저 떼어 놓아야 새 줄이 합쳐지지 않는다.
        beforeSample: () => { if (generation === this.generation) this.reidentify(); },
        report: e => this.log(e && e.message ? e.message : String(e)),
        // 설정을 다시 읽는 사이 앞선 보내기가 아직 돌 수 있다 — 한 줄로 세워 두 보내기가 겹치지 않게 하고,
        // 옛 설정의 보내기는 다음 줄부터 그만둔다(aborted). 옛 키·옛 주소로 더 보내지 않고, 새 키의 쉬는 시간을 건드리지 않는다.
        flush: () => {
          const aborted = () => generation !== this.generation || this.stopped;
          const run = async () => {
            if (aborted()) return { sent: 0, rejected: 0, deferred: 0, more: 0, wakeMs: null };
            let wakeMs = null;
            this.reidentify();
            const stats = await flush({
              outbox, mapping, log: this.log, gates: this.gates, health: this.health, now: this.now, mono: this.mono,
              fetchImpl: this.fetchImpl, perKey: PER_KEY_BATCH, ...(this.sleep ? { sleep: this.sleep } : {}),
              // 시계 차이를 아직 모르면 null — 보내기가 측정 시각을 바꿔 보내지 않는다.
              skewMs: () => (Number.isFinite(this.health.clock.skew_s) ? this.skewMs() : null), aborted, wake: ms => { wakeMs = ms; },
              needClock: () => { if (this.heartbeatMs > 0) this.beat(); },
            });
            return { ...stats, wakeMs };
          };
          const p = this.flushTail.then(run, run);
          this.flushTail = p.catch(() => {});
          return p;
        },
      });
    } catch (e) {
      return failed(e && e.message ? e.message : String(e));
    }
    // 키가 바뀐 기기는 쉬는 시간을 지우고 바로 다시 보낸다.
    const names = [...new Set([...mapping.devices.values()].map(d => d.keyEnv))];
    const values = Object.fromEntries(names.map(n => [n, mapping.keyOf(n) || '']));
    for (const n of names) {
      if (values[n] !== (this.keyValues[n] || '')) { this.gates.reset(n); this.health.key(n).heartbeat_status = null; this.health.key(n).inactive = false; }
    }
    this.keyValues = values;
    this.secrets = Object.values(keys || values).filter(v => typeof v === 'string' && v);
    // 그대로인 시설코드는 방금까지 받은 값을 이어 쓴다 — 분 시계 직전에 다시 읽어도 그 분의 줄이 빠지지 않게.
    if (sampler && this.sampler) sampler.adopt(this.sampler);
    if (this.live) this.live.stop();
    this.generation = generation;
    Object.assign(this, { mapping, pipeline, sampler, live, hub });
    this.reloadOk = true;
    this.reloadError = null;
    this.health.setConfig(true);
    if (mapping.missingKeys.length) this.log(`기기 키가 비었습니다: ${mapping.missingKeys.join(', ')} — 그 기기의 줄은 쌓아 두었다가 키를 넣으면 보냅니다.`);
    this.log(`설정을 읽었습니다(${reason}): 장치 ${mapping.devices.size}개, 시설코드 ${mapping.facility.length}개`);
    if (this.connected) hub.emit('connect');   // 이미 붙어 있으면 새 시설 토픽을 바로 구독
    this.writeHealth();
    // 설정이나 키가 바뀌었다(화면에서 저장, 코드로 연결, 틀린 설정을 고침) — 다음 5분 주기를 기다리지 않고 알린다.
    // 첫 저장 때는 키가 아직 없어 보낼 곳이 없다. 그래서 '처음 맞는 설정'만이 아니라 다시 읽을 때마다 보낸다.
    if (this.began && this.heartbeatMs > 0) this.beat({ again: true });
    return true;
  }

  /** 장비 시계 − Farm365 시계(ms). 하트비트로 잰 값이고, 아직 모르면 0. */
  skewMs() {
    const s = this.health.clock.skew_s;
    return Number.isFinite(s) ? s * 1000 : 0;
  }

  /**
   * 장비 시각이 뒤로 고쳐졌는지 보고, 그랬으면 앞선 시계로 기록된 줄을 그 자리에서 따로 떼어 놓는다(Outbox.markAhead).
   * 보낼 때까지 미루면 그 사이 같은 시각으로 쌓이는 새 줄이 옛 줄에 합쳐져 사라진다(0.3.1 까지).
   * 분마다 줄을 뽑기 직전, 보내기 직전, 1분 정리 때 부른다.
   *  · 측정 시각이 지금의 장비 시계보다 앞선 줄 — 언제 보든 표시한다(꺼져 있는 사이 시각이 고쳐진 경우도 여기서 잡힌다).
   *  · 벽시계가 단조 시계보다 CLOCK_BACK_MS 넘게 뒤로 갔으면 — 이번 분의 줄부터 표시한다(1분이 안 되게 앞서 있던
   *    시계가 고쳐지면 옛 줄의 시각이 '지금'보다 앞서지 않아 위 조건에 걸리지 않는다).
   * @returns {number} 표시한 줄 수
   */
  reidentify() {
    if (!this.outbox || !this.mapping) return 0;
    const wall = this.now(), mono = this.mono();
    const step = (wall - this.backMark.wall) - (mono - this.backMark.mono);
    this.backMark = { wall, mono };
    const keys = sampledKeys(this.mapping);
    if (keys.size === 0) return 0;
    const ms = (Number(this.mapping.intervalS) || 60) * 1000;
    const afterMs = step < -CLOCK_BACK_MS ? Math.floor(wall / ms) * ms - 1 : wall + aheadSlackMs(this.mapping);
    let n = 0;
    // 중복 검사 장부(메모리)도 같은 때에 잊는다 — 남겨 두면 그 시각에 새로 잰 값이 쌓이기도 전에 '충돌'로 걸러진다.
    if (this.pipeline) this.pipeline.ledger.forgetAfter(afterMs, new Set(this.mapping.facility.map(c => c.device)));
    try { n = this.outbox.markAhead({ keys, afterMs }); } catch (e) { this.log(`앞선 줄 표시 중 오류: ${e && e.message ? e.message : e}`); }
    if (n > 0) {
      const text = `장비 시각이 뒤로 고쳐졌습니다 — 앞선 시계로 기록된 줄 ${n}개를 따로 표시했습니다. 같은 시각의 새 줄과 합치지 않고, 보낼 때 받은 시각으로 바꿔 보냅니다(버리지 않습니다).`;
      this.log(text);
      this.health.noteError(text);
    }
    return n;
  }

  /** 1분마다: 설정 파일이 바뀌었으면(또는 앞서 읽지 못했으면) 다시 읽고, 상한을 지키고, 상태를 파일로 남긴다. */
  housekeeping() {
    // 설정 파일이 아닌 까닭(저장 폴더, 잠깐의 읽기 오류)으로 실패했을 수도 있다 — 파일이 그대로여도 다시 해 본다.
    if (!this.reloadOk) this.reload('retry');
    else if (signature(this.mappingPath, this.keysPath) !== this.signature) this.reload('file-changed');
    this.reidentify();
    const wall = this.now(), mono = this.mono();
    // 벽시계가 단조 시계와 다르게 움직였으면 장비 시각이 옮겨진 것이다. 7일 넘게 앞으로 튀면 나이 상한이
    // 밀린 줄을 전부 버리므로, Farm365 가 시계를 확인해 줄 때까지(하트비트) 나이로는 버리지 않는다.
    const step = (wall - this.clockMark.wall) - (mono - this.clockMark.mono);
    this.clockMark = { wall, mono };
    if (Math.abs(step) > CLOCK_STEP_MS) {
      this.clockSuspect = true;
      this.health.clock = { skew_s: null, at: null };   // 앞서 잰 차이는 옛 시각 기준이다
      this.log(`장비 시각이 ${Math.round(step / 1000)}초 옮겨졌습니다 — Farm365 와 시계를 다시 맞춰 볼 때까지 오래된 줄을 나이로 버리지 않습니다.`);
      if (this.heartbeatMs > 0) this.beat();
    } else if (this.clockSuspect && Number.isFinite(this.health.clock.skew_s) && Math.abs(this.health.clock.skew_s) <= CLOCK_SKEW_WARN_S) {
      this.clockSuspect = false;
    }
    if (this.outbox) {
      try {
        const skew = this.health.clock.skew_s;
        const trusted = !this.clockSuspect && !(Number.isFinite(skew) && Math.abs(skew) > CLOCK_SKEW_WARN_S);
        const dropped = this.outbox.enforceLimits({ nowMs: wall, ...(trusted ? {} : { maxAgeMs: Infinity }) });
        if (dropped > 0) {
          this.log(`보내지 못한 줄이 상한(7일 또는 20만 줄)을 넘어 오래된 ${dropped}줄을 버렸습니다.`);
          this.health.noteError(`outbox 상한 초과로 ${dropped}줄 버림`);
        }
        if (mono - this.lastSentPrune >= DAY_MS) { this.lastSentPrune = mono; this.outbox.pruneSent(wall); }
        this.outbox.maybeCompact();
      } catch (e) { this.log(`정리 중 오류: ${e.message}`); }
    }
    this.writeHealth();
  }

  /**
   * 하트비트 한 번. 겹쳐 돌지 않고, 실패해도 던지지 않는다.
   * again:true — 이미 보내는 중이면(옛 설정·옛 키로) 끝난 뒤 새 설정으로 한 번 더 보낸다.
   */
  beat({ again = false } = {}) {
    if (this.stopped || !this.mapping) return this.beating || Promise.resolve({ ok: 0, failed: 0 });
    if (this.beating) { if (again) this.beatAgain = true; return this.beating; }
    const run = () => sendHeartbeats({
      mapping: this.mapping, health: this.health, snapshot: () => this.status(),
      fetchImpl: this.fetchImpl, log: this.log, now: this.now,
      // Farm365 가 이 키의 기기를 켜져 있다고 답했다 — 키 거절·꺼 둔 기기로 쉬던 중이면 기다리지 않고 바로 다시 보낸다.
      onActive: keyEnv => {
        const g = this.gates.get(keyEnv);
        if (this.stopped || !g || g.kind !== 'auth') return;
        this.gates.reset(keyEnv);
        this.log(`Farm365 가 기기를 받아 줍니다(${keyEnv}) — 쉬지 않고 바로 다시 보냅니다.`);
        if (this.live) this.live.flushNow();
      },
    }).catch(() => ({ ok: 0, failed: 0 })).then(result => {
      if (!this.beatAgain || this.stopped || !this.mapping) return result;
      this.beatAgain = false;
      return run();
    });
    this.beating = run().finally(() => { this.beating = null; this.beatAgain = false; });
    return this.beating;
  }

  /** 지금 상태(키 값 없음). */
  status() {
    return this.health.snapshot({
      outbox: this.outbox, gates: this.gates, mapping: this.mapping, hasKey: n => !!this.keyValues[n] || !!this.currentKey(n),
      live: this.live, sampler: this.sampler, pipeline: this.pipeline, connected: this.connected,
    });
  }
  currentKey(name) { return this.mapping ? this.mapping.keyOf(name) : undefined; }
  writeHealth() { try { return this.health.write(this.status()); } catch { return false; } }
  logs() { return this.logger.lines(); }
  rejectedSummary() {
    if (!this.outbox) return [];
    try { return this.outbox.rejectedSummary().map(g => ({ ...g, detail: this.logger.mask(g.detail) })); } catch { return []; }
  }
  /** 호환용 — attachLive 가 돌려주던 것. 설정 오류로 아직 돌지 않으면 null. */
  get state() { return this.live ? this.live.state : null; }
  flushNow() { return this.live ? this.live.flushNow() : Promise.resolve(); }

  stop() {
    this.stopped = true;
    this.pairings.stop();
    for (const off of this.handles.splice(0)) off();
    if (this.live) this.live.stop();
    this.writeHealth();
  }
}

/**
 * @param {object} connector
 * @param {ConstructorParameters<typeof Bridge>[1]} options
 * @returns {Bridge}
 */
function start(connector, options) {
  return new Bridge(connector, options).begin();
}

module.exports = { start, Bridge, PER_KEY_BATCH };
