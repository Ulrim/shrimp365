// Farm365 연동 서비스 — 아라온실 Service 위에서 브리지(lib/)를 돌린다.
//
// 설정은 앱 저장소(앱 루트의 storage/, 업데이트해도 남는다)에서 읽는다.
//   storage/mapping.json  장치↔Farm365 기기, 시설코드 매핑 (비밀 아님)
//   storage/keys.json     {"FARM365_KEY_BED1": "…"} Farm365 기기 키 (비밀 — 묶음에 넣지 않는다)
//   storage/state/        보내지 못한 줄(outbox)·거절된 줄
const fs = require('fs');
const path = require('path');
const Service = require('../frameworks/service');
const { start } = require('../lib/start');

const APP = 'ai.culiver.farm365';

// 키가 로그에 새지 않게: 형식 오류는 고정 문구로만 알린다(JSON 오류 메시지에는 원문 일부가 들어간다).
function readKeys(file) {
  if (!fs.existsSync(file)) return {};
  let raw;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); }
  catch { throw new Error('storage/keys.json 형식 오류 — {"FARM365_KEY_BED1": "키"} 모양의 JSON 이어야 합니다.'); }
  const out = {};
  for (const [k, v] of Object.entries(raw || {})) if (typeof v === 'string') out[k] = v;
  return out;
}

class BridgeService extends Service {
  constructor() {
    super('bridge', APP);
    this.setProviderEnabled(false);
    this.live = null;
  }

  onStart() {
    const storage = path.join(process.cwd(), 'storage');
    try {
      const env = { ...process.env, ...readKeys(path.join(storage, 'keys.json')) };
      this.live = start(this.connector, {
        mappingPath: path.join(storage, 'mapping.json'),
        statePath: path.join(storage, 'state'),
        env,
      });
      console.log('FARM365 BRIDGE START');
      return true;
    } catch (e) {
      console.error(`FARM365 BRIDGE: ${e.message}`);
      return false;
    }
  }

  onStop() {
    if (this.live) this.live.stop();
    console.log('FARM365 BRIDGE STOP');
  }
}

module.exports = BridgeService;
