'use strict';
// 브리지 상태 모음 — 엣지 앱 설정 화면(provider), health.json, 하트비트가 같은 내용을 쓴다.
// 기기 키 값은 어디에도 넣지 않는다. 오류 문구는 가린 뒤에 담는다.
const fs = require('node:fs');
const { VERSION, AGENT } = require('./version');
const { atomicWrite } = require('./config-store');
const { maskSecrets } = require('./logger');

const CLOCK_SKEW_WARN_S = 120;
const iso = ms => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);

class Health {
  /** @param {{file?:string|null, now?:()=>number, mask?:(s:string)=>string}} [o] */
  constructor({ file = null, now = () => Date.now(), mask = s => maskSecrets(s) } = {}) {
    this.file = file;
    this.now = now;
    this.mask = mask;
    this.startedAt = now();
    this.config = { ok: false, error: '아직 설정을 읽지 않았습니다.' };
    this.sent = { count: 0, lastAt: null };
    this.lastError = null;                 // {at, message, key_env}
    this.keys = new Map();                 // 키 이름 → {last_sent_at, last_error, heartbeat_at, heartbeat_status, clock_skew_s}
    this.clock = { skew_s: null, at: null };
    // 거절·버림 누계는 재시작해도 이어 센다(앞선 health.json 에서 읽는다).
    this.base = { rejected: 0, dropped: 0 };
    if (file) {
      try {
        const prev = JSON.parse(fs.readFileSync(file, 'utf8'));
        const n = v => (Number.isInteger(v) && v > 0 ? v : 0);
        this.base = { rejected: n(prev && prev.rejected && prev.rejected.count), dropped: n(prev && prev.outbox && prev.outbox.dropped) };
        // 재시작 직후에도 '마지막으로 보낸 때'가 비지 않게 이어 둔다.
        const last = Date.parse(prev && prev.sent && prev.sent.last_at);
        if (Number.isFinite(last)) this.sent.lastAt = last;
      } catch { /* 처음 실행이거나 깨진 파일 — 0 부터 */ }
    }
  }

  key(keyEnv) {
    let k = this.keys.get(keyEnv);
    if (!k) this.keys.set(keyEnv, (k = { last_sent_at: null, last_error: null, heartbeat_at: null, heartbeat_status: null, clock_skew_s: null }));
    return k;
  }
  setConfig(ok, error = null) {
    this.config = { ok: !!ok, error: ok ? null : this.mask(error || '설정 오류').slice(0, 300) };
    if (!ok) { this.noteError(`설정 오류: ${error}`); this.lastError.config = true; }
    // 설정을 고쳤으면 지난 설정 오류를 '마지막 오류'에 남겨 두지 않는다.
    else if (this.lastError && this.lastError.config) this.lastError = null;
  }
  noteSent(keyEnv, atMs = this.now()) {
    this.sent.count++;
    this.sent.lastAt = atMs;
    this.key(keyEnv).last_sent_at = iso(atMs);
  }
  noteError(message, keyEnv = null) {
    const e = { at: iso(this.now()), message: this.mask(message).slice(0, 300) };
    this.lastError = { ...e, key_env: keyEnv };
    if (keyEnv) this.key(keyEnv).last_error = e;
  }
  /** @returns {boolean} 시계 차이가 경고 수준으로 새로 벌어졌는지(로그를 한 번만 남기려고) */
  noteHeartbeat(keyEnv, { status, skew = null }) {
    const k = this.key(keyEnv);
    k.heartbeat_at = iso(this.now());
    k.heartbeat_status = status;
    if (!Number.isFinite(skew)) return false;
    const was = Math.abs(this.clock.skew_s ?? 0) > CLOCK_SKEW_WARN_S;
    k.clock_skew_s = Math.round(skew);
    this.clock = { skew_s: Math.round(skew), at: k.heartbeat_at };
    return !was && Math.abs(skew) > CLOCK_SKEW_WARN_S;
  }

  /**
   * @param {{outbox?:object|null, gates?:object|null, mapping?:object|null, hasKey?:(k:string)=>boolean,
   *          live?:object|null, sampler?:object|null, pipeline?:object|null, connected?:boolean|null}} p
   */
  snapshot({ outbox = null, gates = null, mapping = null, hasKey = () => false, live = null, sampler = null, pipeline = null, connected = null } = {}) {
    const nowMs = this.now();
    let stats = { pending: 0, oldest_at: null, byKey: new Map() };
    if (outbox) { try { stats = outbox.stats(); } catch (e) { this.noteError(`outbox 를 읽지 못했습니다: ${e.message}`); } }
    const names = new Set(mapping ? [...mapping.devices.values()].map(d => d.keyEnv) : []);
    for (const k of stats.byKey.keys()) names.add(k);
    const keys = [...names].sort().map(name => {
      const k = this.key(name);
      const g = gates ? gates.get(name) : null;
      const waiting = g && g.until > nowMs;
      const has = !!hasKey(name);
      let state = 'ok';
      if (!has) state = 'missing';
      else if ((g && g.kind === 'auth') || k.heartbeat_status === 401 || k.heartbeat_status === 403) state = 'key_rejected';
      else if (waiting) state = 'retrying';
      const q = stats.byKey.get(name) || { pending: 0, oldest_at: null };
      return {
        key_env: name, has_key: has, state, pending: q.pending, oldest_at: q.oldest_at,
        retry_at: waiting ? iso(g.until) : null, failures: g ? g.failures : 0, last_status: g ? g.status : null,
        last_sent_at: k.last_sent_at, last_error: k.last_error, heartbeat_at: k.heartbeat_at, clock_skew_s: k.clock_skew_s,
      };
    });
    const skew = this.clock.skew_s;
    return {
      agent: AGENT, version: VERSION,
      generated_at: iso(nowMs), started_at: iso(this.startedAt),
      config_ok: this.config.ok, config_error: this.config.error,
      farm365_url: mapping ? mapping.url : null,
      connected,
      outbox: { pending: stats.pending, oldest_at: stats.oldest_at, dropped: this.base.dropped + (outbox ? outbox.droppedCount : 0) },
      rejected: { count: this.base.rejected + (outbox ? outbox.rejectedCount : 0) },
      sent: { count: this.sent.count, last_at: iso(this.sent.lastAt) },
      last_error: this.lastError ? { at: this.lastError.at, message: this.lastError.message, key_env: this.lastError.key_env } : null,
      clock: { skew_s: skew, at: this.clock.at, warning: skew !== null && Math.abs(skew) > CLOCK_SKEW_WARN_S },
      keys,
      source: {
        facilities: mapping ? [...new Set(mapping.facility.map(c => c.facility))] : [],
        codes: mapping ? mapping.facility.length : 0,
        topics: mapping ? mapping.topics.length : 0,
        messages: sampler ? sampler.state.messages : 0,
        stale: sampler ? sampler.state.stale : 0,
        missing: sampler ? sampler.state.missing : 0,
        samples: live ? live.state.samples : 0,
        received: live ? live.state.received : 0,
        flushes: live ? live.state.flushes : 0,
      },
      totals: pipeline ? { ...pipeline.totals } : null,
    };
  }

  /** health.json 을 원자적으로 쓴다. 디스크가 차도 서비스가 죽지 않게 오류는 삼킨다. @returns {boolean} */
  write(snapshot) {
    if (!this.file) return false;
    try { atomicWrite(this.file, JSON.stringify(snapshot, null, 2) + '\n'); return true; }
    catch { return false; }
  }
}

module.exports = { Health, CLOCK_SKEW_WARN_S };
