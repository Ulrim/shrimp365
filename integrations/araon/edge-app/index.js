// 아라온실 엣지 앱 진입점. frameworks/ 는 prepare.sh 가 공식 예제(ag.example.nodejs)에서 복사한다.
const CLI = require('./frameworks/cli');
const BridgeService = require('./services/bridge');

CLI.register(new BridgeService());
CLI.start();
