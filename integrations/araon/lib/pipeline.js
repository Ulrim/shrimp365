'use strict';
// 정규화 → 중복·충돌 검사 → Farm365 줄 만들기. 파일 재생(replay)과 실시간(live)이 함께 쓴다.
const { normalize, RecordError, METRICS } = require('./normalize');
const { Ledger, findGaps } = require('./ledger');
const { toPayloads } = require('./payloads');

class Pipeline {
  constructor(mapping) {
    this.mapping = mapping;
    this.ledger = new Ledger({ intervalS: mapping.intervalS });
    this.totals = { input: 0, stored: 0, duplicate: 0, conflict: 0, invalid: 0, gaps: 0, zero_flow: 0, unmapped: 0, out_of_range: 0 };
    this.issues = [];
  }

  /** @param {object} raw  {time,device,metric,unit,value}  @param {number|null} source  원본 줄 번호(없으면 null) */
  accept(raw, source = null) {
    this.totals.input++;
    // 실시간으로 몇 달씩 돌 때 확인 목록이 끝없이 늘지 않게 최근 5,000건만 둔다(건수는 totals 에 남는다).
    if (this.issues.length > 5000) this.issues.splice(0, this.issues.length - 5000);
    let rec;
    try { rec = normalize(raw); }
    catch (e) {
      if (!(e instanceof RecordError)) throw e;
      this.totals.invalid++;
      this.issues.push({ reason: 'invalid', source, detail: e.reason });
      return null;
    }
    // 보낼 수 없는 값(설정에 없는 장치·항목, Farm365 범위 밖)은 중복 검사 전에 거른다 —
    // 그래야 같은 시각에 뒤따라온 정상값이 '충돌'로 밀려나지 않는다.
    const why = this.unsendable(rec);
    if (why) {
      this.totals[why === 'out_of_range' ? 'out_of_range' : 'unmapped']++;
      this.issues.push({ reason: why, source, device: rec.device, metric: rec.metric, time: rec.time, detail: String(rec.value) });
      return null;
    }
    const r = this.ledger.add(rec);
    if (r.status !== 'stored') {
      this.totals[r.status]++;
      this.issues.push({ reason: r.status, source, device: rec.device, metric: rec.metric, time: rec.time, detail: `first=${r.prior}, later=${rec.value}` });
      return null;
    }
    this.totals.stored++;
    // 유량 0 은 표시만 한다 — 예정 정지일 수 있어 고장으로 판정하지 않는다.
    if (rec.metric === 'flow' && rec.value === 0) {
      this.totals.zero_flow++;
      this.issues.push({ reason: 'zero_flow', source, device: rec.device, metric: rec.metric, time: rec.time, detail: '펌프 일정과 실제 유량 확인' });
    }
    return rec;
  }

  unsendable(rec) {
    const dev = this.mapping.devices.get(rec.device);
    if (!dev) return 'unmapped_device';
    if (!dev.metrics.has(rec.metric)) return 'unmapped_metric';
    const [lo, hi] = METRICS[rec.metric].range;
    return rec.value < lo || rec.value > hi ? 'out_of_range' : null;
  }

  /** 받은 기록을 Farm365 줄로. 매핑에 없거나 범위 밖인 기록은 issues 에 남긴다. */
  build(records) {
    const { payloads, skipped } = toPayloads(records, this.mapping);
    for (const s of skipped) {
      const k = s.reason === 'out_of_range' ? 'out_of_range' : 'unmapped';
      this.totals[k]++;
      this.issues.push({ reason: s.reason, source: null, device: s.record.device, metric: s.record.metric, time: s.record.time, detail: String(s.record.value) });
    }
    return payloads;
  }

  /** 파일 재생용 — 시각 순으로 다시 본 간격 */
  gapsOf(records) {
    const gaps = findGaps(records, this.mapping.intervalS);
    this.totals.gaps += gaps.length;
    for (const g of gaps) this.issues.push({ reason: 'gap', source: null, device: g.device, metric: g.metric, time: g.time, detail: `gap=${g.gapS}s, expected=${this.mapping.intervalS}s` });
    return gaps;
  }
}

module.exports = { Pipeline };
