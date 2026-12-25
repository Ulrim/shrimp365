'use strict';
// 실시간 브리지 조립 — 아라온실 서비스(edge-app/services/bridge.js)와 bin/live.js 가 함께 쓴다.
const { loadMapping } = require('./mapping');
const { Pipeline } = require('./pipeline');
const { Outbox, flush } = require('./sender');
const { FacilitySampler } = require('./facility');
const { attachLive } = require('./live');

/**
 * @param {object} connector  아라온실 Service 의 this.connector (또는 같은 모양)
 * @param {{mappingPath:string, statePath:string, env?:Record<string,string|undefined>, log?:(m:string)=>void}} o
 */
function start(connector, { mappingPath, statePath, env = process.env, log = m => console.error(m) }) {
  const mapping = loadMapping(mappingPath, env);
  if (mapping.missingKeys.length) log(`기기 키가 비었습니다: ${mapping.missingKeys.join(', ')} — 그 기기의 줄은 쌓아 두었다가 키를 넣으면 보냅니다.`);
  const outbox = new Outbox(statePath);
  const pipeline = new Pipeline(mapping);
  const sampler = mapping.facility.length ? new FacilitySampler(mapping.facility) : null;
  return attachLive(connector, {
    pipeline, outbox, sampler, topics: mapping.topics, intervalS: mapping.intervalS,
    report: e => log(e && e.message ? e.message : String(e)),
    flush: () => flush({ outbox, mapping, log }),
  });
}

module.exports = { start };
