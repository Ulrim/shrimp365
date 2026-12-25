'use strict';
// 실시간 브리지 조립 — 아라온실 서비스(edge-app/services/bridge.js)와 bin/live.js 가 함께 쓴다.
//
// 사람이 지켜보지 않아도 돌게 하는 부분이 여기 있다.
//  · 설정이 틀려도 죽지 않는다 — config_ok:false 로 떠 있다가, 파일이 바뀌면 다시 읽는다.
//  · 1분마다 상한 정리·health.json 쓰기, 5분마다 하트비트, 하루 한 번 보낸 표시 정리.
//  · 메시지 처리 중 오류(디스크 가득 등)는 로그로만 남긴다 — 프로세스가 죽으면 아라온실이 몇 번 뒤 다시 띄우지 않는다.
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { loadMapping } = require('./mapping');
const { Pipeline } = require('./pipeline');
const { Outbox, flush } = require('./sender');
const { FacilitySampler } = require('./facility');
const { attachLive } = require('./live');
const { Gates } = require('./backoff');
const { Health } = require('./health');
const { createLogger } = require('./logger');
const { sendHeartbeats, HEARTBEAT_MS } = require('./heartbeat');
const { readKeys, signature } = require('./config-store');

// 한 번에 키마다 이만큼만 떼어 보낸다(1.1초 간격으로 약 2분). 나머지는 바로 이어서 보낸다.
const PER_KEY_BATCH = 120;
const DAY_MS = 86400_000;

class Bridge {
  /**
   * @param {object} connector  아라온실 Service 의 this.connector (또는 같은 모양)
   * @param {{mappingPath:string, statePath:string, keysPath?:string|null, env?:Record<string,string|undefined>,
   *          log?:(m:string)=>void, fetchImpl?:Function, sleep?:Function, timers?:object, now?:()=>number,
   *          healthMs?:number, heartbeatMs?:number, firstBeatMs?:number}} o
   *   keysPath 를 주면 기기 키는 그 파일에서만 읽는다(프로세스 환경변수를 키로 쓰지 않는다).
   */
  constructor(connector, {
    mappingPath, statePath, keysPath = null, env = process.env, log = m => console.error(m),
    fetchImpl = fetch, sleep, timers = globalThis, now = () => Date.now(),
    healthMs = 60_000, heartbeatMs = HEARTBEAT_MS, firstBeatMs = 15_000,
  }) {
    if (!connector || typeof connector.on !== 'function' || typeof connector.subscribe !== 'function') {
      throw new TypeError('아라온실 connector 가 필요합니다.');
    }
    Object.assign(this, { connector, mappingPath, statePath, keysPath, env, fetchImpl, sleep, timers, now, healthMs, heartbeatMs, firstBeatMs });
    this.secrets = [];
    this.logger = createLogger({ sink: log, secrets: () => this.secrets, now });
    this.log = m => this.logger.log(m);
    this.gates = new Gates();
    this.health = new Health({ file: path.join(statePath, 'health.json'), now, mask: s => this.logger.mask(s) });
    this.outbox = null;
    this.mapping = null; this.pipeline = null; this.sampler = null; this.live = null;
    this.keyValues = {};
    this.hub = null;
    this.connected = false;
    this.signature = null;
    this.lastSentPrune = now();
    this.beating = null;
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
    this.reload('start');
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
    let mapping, keys, live, sampler, pipeline, hub;
    try {
      if (!this.outbox) this.outbox = new Outbox(this.statePath);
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
        timers: this.timers, now: this.now,
        report: e => this.log(e && e.message ? e.message : String(e)),
        // 설정을 다시 읽는 사이 앞선 보내기가 아직 돌 수 있다 — 한 줄로 세워 두 보내기가 같은 파일을 만지지 않게 한다.
        flush: () => {
          const run = () => flush({
            outbox, mapping, log: this.log, gates: this.gates, health: this.health, now: this.now,
            fetchImpl: this.fetchImpl, perKey: PER_KEY_BATCH, ...(this.sleep ? { sleep: this.sleep } : {}),
          });
          const p = this.flushTail.then(run, run);
          this.flushTail = p.catch(() => {});
          return p;
        },
      });
    } catch (e) {
      const text = e && e.message ? e.message : String(e);
      this.health.setConfig(false, text);
      this.log(`설정 오류(${reason}): ${text}${this.live ? ' — 앞선 설정으로 계속 보냅니다.' : ' — 설정을 고치면 다시 읽습니다.'}`);
      this.writeHealth();
      return false;
    }
    // 키가 바뀐 기기는 쉬는 시간을 지우고 바로 다시 보낸다.
    const names = [...new Set([...mapping.devices.values()].map(d => d.keyEnv))];
    const values = Object.fromEntries(names.map(n => [n, mapping.keyOf(n) || '']));
    for (const n of names) {
      if (values[n] !== (this.keyValues[n] || '')) { this.gates.reset(n); this.health.key(n).heartbeat_status = null; }
    }
    this.keyValues = values;
    this.secrets = Object.values(keys || values).filter(v => typeof v === 'string' && v);
    if (this.live) this.live.stop();
    Object.assign(this, { mapping, pipeline, sampler, live, hub });
    this.health.setConfig(true);
    if (mapping.missingKeys.length) this.log(`기기 키가 비었습니다: ${mapping.missingKeys.join(', ')} — 그 기기의 줄은 쌓아 두었다가 키를 넣으면 보냅니다.`);
    this.log(`설정을 읽었습니다(${reason}): 장치 ${mapping.devices.size}개, 시설코드 ${mapping.facility.length}개`);
    if (this.connected) hub.emit('connect');   // 이미 붙어 있으면 새 시설 토픽을 바로 구독
    this.writeHealth();
    return true;
  }

  /** 1분마다: 설정 파일이 바뀌었으면 다시 읽고, 상한을 지키고, 상태를 파일로 남긴다. */
  housekeeping() {
    if (signature(this.mappingPath, this.keysPath) !== this.signature) this.reload('file-changed');
    if (this.outbox) {
      try {
        const dropped = this.outbox.enforceLimits({ nowMs: this.now() });
        if (dropped > 0) {
          this.log(`보내지 못한 줄이 상한(7일 또는 20만 줄)을 넘어 오래된 ${dropped}줄을 버렸습니다.`);
          this.health.noteError(`outbox 상한 초과로 ${dropped}줄 버림`);
        }
        if (this.now() - this.lastSentPrune >= DAY_MS) { this.lastSentPrune = this.now(); this.outbox.pruneSent(this.now()); }
      } catch (e) { this.log(`정리 중 오류: ${e.message}`); }
    }
    this.writeHealth();
  }

  /** 하트비트 한 번. 겹쳐 돌지 않고, 실패해도 던지지 않는다. */
  beat() {
    if (this.beating || !this.mapping || this.stopped) return this.beating || Promise.resolve({ ok: 0, failed: 0 });
    this.beating = sendHeartbeats({
      mapping: this.mapping, health: this.health, snapshot: () => this.status(),
      fetchImpl: this.fetchImpl, log: this.log, now: this.now,
    }).catch(() => ({ ok: 0, failed: 0 })).finally(() => { this.beating = null; });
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
