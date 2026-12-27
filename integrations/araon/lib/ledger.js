'use strict';
// 중복·충돌·간격 검사. 장치·항목·UTC 시각이 같으면 먼저 받은 정상값을 남긴다(analyze.py 와 같다).

class Ledger {
  /** @param {{intervalS:number, keepMs?:number}} opts */
  constructor({ intervalS, keepMs = 26 * 3600_000 }) {
    if (!Number.isInteger(intervalS) || intervalS < 1) throw new RangeError('interval must be a positive integer in seconds');
    this.intervalMs = intervalS * 1000;
    this.keepMs = keepMs;
    /** @type {Map<string, Map<number, number>>} "device|metric" → (timeMs → value) */
    this.seen = new Map();
    /** 실시간 모드에서 마지막으로 받은 시각 — 간격 검사용 */
    this.latest = new Map();
  }

  /** @returns {{status:'stored'|'duplicate'|'conflict', prior?:number, gapS?:number}} */
  add(rec) {
    const key = `${rec.device}|${rec.metric}`;
    let times = this.seen.get(key);
    if (!times) this.seen.set(key, (times = new Map()));
    if (times.has(rec.timeMs)) {
      const prior = times.get(rec.timeMs);
      return { status: prior === rec.value ? 'duplicate' : 'conflict', prior };
    }
    times.set(rec.timeMs, rec.value);
    // 오래된 기록은 잊는다 — 장비에서 몇 달 돌아도 메모리가 늘지 않게.
    const last = this.latest.get(key);
    let gapS;
    if (last === undefined || rec.timeMs > last) {
      if (last !== undefined && rec.timeMs - last > this.intervalMs) gapS = (rec.timeMs - last) / 1000;
      this.latest.set(key, rec.timeMs);
      const floor = rec.timeMs - this.keepMs;
      for (const t of times.keys()) if (t < floor) times.delete(t);
    }
    return gapS === undefined ? { status: 'stored' } : { status: 'stored', gapS };
  }

  /**
   * afterMs 보다 뒤 시각의 기록을 잊는다(devices 의 장치만). 앞서 있던 장비 시계가 고쳐졌을 때 부른다 —
   * 그 시각들은 앞선 시계가 찍은 것이라, 잊지 않으면 그 시각에 새로 잰 값이 '충돌'로 걸러진다.
   * @param {number} afterMs  @param {Set<string>} devices  @returns {number} 잊은 기록 수
   */
  forgetAfter(afterMs, devices) {
    let gone = 0;
    for (const [key, times] of this.seen) {
      if (!(this.latest.get(key) > afterMs) || !devices.has(key.slice(0, key.lastIndexOf('|')))) continue;
      let max;
      for (const t of times.keys()) {
        if (t > afterMs) { times.delete(t); gone++; }
        else if (max === undefined || t > max) max = t;
      }
      if (max === undefined) this.latest.delete(key); else this.latest.set(key, max);
    }
    return gone;
  }
}

/** 파일 전체를 받은 뒤 시각 순으로 간격을 다시 본다(순서가 뒤섞인 파일용). */
function findGaps(records, intervalS) {
  const by = new Map();
  for (const r of records) {
    const k = `${r.device}|${r.metric}`;
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(r.timeMs);
  }
  const gaps = [];
  for (const [k, list] of by) {
    list.sort((a, b) => a - b);
    for (let i = 1; i < list.length; i++) {
      const dt = (list[i] - list[i - 1]) / 1000;
      if (dt > intervalS) {
        const [device, metric] = k.split('|');
        gaps.push({ device, metric, time: new Date(list[i]).toISOString(), gapS: dt });
      }
    }
  }
  return gaps;
}

module.exports = { Ledger, findGaps };
