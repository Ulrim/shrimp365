'use strict';
// 기기 키별 재시도 간격. 한 키가 막혀도 다른 키는 계속 보낸다.
//  · net  — 통신 오류·5xx·429: 5초에서 두 배씩, 최대 10분
//  · auth — 401·403(키 거절): 1분에서 두 배씩, 최대 30분. 줄은 버리지 않는다.
const SCHEDULES = Object.freeze({
  net: Object.freeze({ baseMs: 5_000, maxMs: 600_000 }),
  auth: Object.freeze({ baseMs: 60_000, maxMs: 1_800_000 }),
});

/** @param {number} failures 연속 실패 횟수(1부터) */
function delayMs(failures, { baseMs, maxMs }) {
  return Math.min(maxMs, baseMs * 2 ** Math.min(Math.max(failures, 1) - 1, 30));
}

class Gates {
  constructor() { /** @type {Map<string,{kind:string, failures:number, until:number, status:number|null}>} */ this.map = new Map(); }
  ready(keyEnv, nowMs) { const g = this.map.get(keyEnv); return !g || nowMs >= g.until; }
  /** @returns {number} 다음 시도까지 기다릴 시간(ms) */
  fail(keyEnv, kind, nowMs, status = null) {
    const prev = this.map.get(keyEnv);
    const failures = prev && prev.kind === kind ? prev.failures + 1 : 1;
    const wait = delayMs(failures, SCHEDULES[kind]);
    this.map.set(keyEnv, { kind, failures, until: nowMs + wait, status });
    return wait;
  }
  ok(keyEnv) { this.map.delete(keyEnv); }
  /** 키를 고쳤을 때 — 기다리지 않고 바로 다시 보낸다. */
  reset(keyEnv) { if (keyEnv === undefined) this.map.clear(); else this.map.delete(keyEnv); }
  get(keyEnv) { return this.map.get(keyEnv) || null; }
}

module.exports = { Gates, delayMs, SCHEDULES };
