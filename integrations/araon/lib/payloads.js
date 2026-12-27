'use strict';
// 정규화된 기록 → Farm365 /api/sensors/data 요청 본문. 같은 기기·같은 시각의 항목은 한 줄로 묶는다.
const { METRICS } = require('./normalize');

/**
 * @returns {{payloads: {keyEnv:string, body:object}[], skipped: {record:object, reason:string}[]}}
 */
function toPayloads(records, mapping) {
  const rows = new Map();
  const skipped = [];
  for (const r of records) {
    const dev = mapping.devices.get(r.device);
    if (!dev) { skipped.push({ record: r, reason: 'unmapped_device' }); continue; }
    if (!dev.metrics.has(r.metric)) { skipped.push({ record: r, reason: 'unmapped_metric' }); continue; }
    const { field, range } = METRICS[r.metric];
    // Farm365 는 범위 밖 값을 조용히 버린다 — 여기서 먼저 걸러 이유를 남긴다.
    if (r.value < range[0] || r.value > range[1]) { skipped.push({ record: r, reason: 'out_of_range' }); continue; }
    const id = `${dev.keyEnv}|${r.time}`;
    if (!rows.has(id)) rows.set(id, { keyEnv: dev.keyEnv, body: { recorded_at: r.time, source: 'araon' } });
    rows.get(id).body[field] = r.value;
  }
  const payloads = [...rows.values()].sort((a, b) => a.body.recorded_at.localeCompare(b.body.recorded_at) || a.keyEnv.localeCompare(b.keyEnv));
  return { payloads, skipped };
}

module.exports = { toPayloads };
