'use strict';
// 실시간 브리지 — 아라온실 엣지 앱 서비스 밖에서 돌릴 때(시험용) 쓰는 진입점.
// 아라온실 안에서는 edge-app/ 묶음을 설치한다(README 참고).
//
//   ARAON_MQTT=mqtt://… ARAON_MAPPING=mapping.json ARAON_STATE=araon-state node bin/live.js
//
// 아라온실 브로커는 접속 계정을 앱·장치별로 검사하므로, 이 진입점으로는 보통 구독 권한을 얻지 못한다.
// 이 파일은 MQTT 모양이 같은 시험 브로커에서 흐름을 확인하는 용도다.
const { start } = require('../lib/start');

function main(env = process.env) {
  let mqtt;
  try { mqtt = require('mqtt'); } catch { throw new Error('mqtt 패키지가 없습니다(npm i mqtt). 아라온실 안에서는 edge-app 을 쓰세요.'); }
  const url = env.ARAON_MQTT;
  if (!url) throw new Error('ARAON_MQTT(브로커 주소)를 넣어 주세요.');
  const client = mqtt.connect(url);
  const connector = {
    on: (ev, fn) => {
      if (ev === 'message') client.on('message', (t, buf) => fn(t, { getJSON: () => JSON.parse(buf.toString('utf8')) }));
      else client.on(ev, fn);
      return connector;
    },
    subscribe: (t, qos = 0) => client.subscribe(t, { qos }),
  };
  return start(connector, { mappingPath: env.ARAON_MAPPING || 'mapping.json', statePath: env.ARAON_STATE || 'araon-state', env });
}

if (require.main === module) {
  try { main(); } catch (e) { console.error(e.message); process.exit(2); }
}
module.exports = { main };
