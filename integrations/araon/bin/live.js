'use strict';
// 아라온실 엣지 앱 실행 환경에서 쓰는 진입점(공식 실행 환경에서는 아직 시험하지 못했다).
//
//   ARAON_MAPPING=/경로/mapping.json ARAON_STATE=/경로/araon-state FARM365_KEY_BED1=… node bin/live.js
//
// 전역 AG(아라온실 엣지 앱 라이브러리)가 있어야 한다. 없으면 아무것도 하지 않고 끝낸다.
const { loadMapping } = require('../lib/mapping');
const { Pipeline } = require('../lib/pipeline');
const { Outbox, flush } = require('../lib/sender');
const { attachLive } = require('../lib/live');

function start(AG = globalThis.AG, env = process.env) {
  if (!AG || typeof AG.Application !== 'function') {
    throw new Error('아라온실 엣지 앱 라이브러리(AG.Application)를 찾지 못했습니다. 공식 실행 환경에서 실행하세요.');
  }
  const mapping = loadMapping(env.ARAON_MAPPING || 'mapping.json', env);
  if (mapping.missingKeys.length) console.error(`기기 키가 빈 환경변수: ${mapping.missingKeys.join(', ')} — 그 기기의 줄은 outbox 에 쌓아 둡니다.`);
  const outbox = new Outbox(env.ARAON_STATE || 'araon-state');
  const pipeline = new Pipeline(mapping);
  const app = new AG.Application();
  return attachLive(app, { pipeline, outbox, topics: mapping.topics, flush: () => flush({ outbox, mapping, log: m => console.error(m) }) });
}

if (require.main === module) {
  try { start(); } catch (e) { console.error(e.message); process.exit(2); }
}
module.exports = { start };
