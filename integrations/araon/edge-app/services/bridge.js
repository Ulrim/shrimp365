// Farm365 연동 서비스 — 아라온실 Service 위에서 브리지(lib/)를 돌리고, 설정 화면(www/)이 부르는 API 를 연다.
//
// 설정은 앱 저장소(앱 루트의 storage/, 업데이트해도 남는다)에 둔다.
//   storage/mapping.json       장치↔Farm365 기기, 시설코드 매핑 (비밀 아님)
//   storage/keys.json          {"FARM365_KEY_BED1": "…"} Farm365 기기 키 (비밀 — 묶음에 넣지 않는다)
//   storage/state/             보내지 못한 줄(outbox)·거절된 줄·health.json
// 설정 화면은 /service/ai.culiver.farm365/bridge/api/<경로> 로 부른다. 처리는 lib/provider-api.js 에 있다.
const path = require('path');
const Service = require('../frameworks/service');
const { start } = require('../lib/start');
const { handle, ROUTES } = require('../lib/provider-api');

const APP = 'ai.culiver.farm365';

class BridgeService extends Service {
  constructor() {
    super('bridge', APP);
    this.bridge = null;
    const storage = path.join(process.cwd(), 'storage');
    this.paths = {
      mappingPath: path.join(storage, 'mapping.json'),
      keysPath: path.join(storage, 'keys.json'),
      statePath: path.join(storage, 'state'),
    };
    for (const [method, route] of ROUTES) {
      this.provider.api(method, route, (req, res) => this.serve(method, route, req, res));
    }
  }

  async serve(method, route, req, res) {
    const out = await handle({ method, path: route, body: req.body, query: req.query }, { bridge: this.bridge, ...this.paths });
    res.status(out.status).json(out.body);
  }

  onStart() {
    // 설정이 틀려도 서비스는 뜬다 — 상태(config_ok:false)를 설정 화면과 health.json 으로 알린다.
    try {
      this.bridge = start(this.connector, { ...this.paths, log: m => console.log(m) });
      console.log('FARM365 BRIDGE START');
    } catch (e) {
      console.error(`FARM365 BRIDGE: ${e.message}`);
    }
    return true;
  }

  onStop() {
    if (this.bridge) this.bridge.stop();
    console.log('FARM365 BRIDGE STOP');
  }
}

module.exports = BridgeService;
