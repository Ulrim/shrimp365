# 아라온실 → Farm365 연동 브리지

아라온실(시설원예연구소 스마트팜 플랫폼) 쪽 측정값을 Farm365 베드로 올리는 코드입니다. 브리지(`lib/`)는 Node.js만 쓰며 외부 패키지가 없습니다.

**아라온실 원본은 저장소에 넣지 않았습니다.** 아라온실 2.2.0 소스(BSD-3-Clause, 시설원예연구소)로 규격을 확인했고, 엣지 앱을 묶을 때만 공식 예제의 프레임워크를 복사해 씁니다(`edge-app/prepare.sh`).

**읽기 전용입니다.** 아라온실 쪽에 제어 명령을 보내지 않습니다.

## 지금 되는 것과 아직 안 되는 것

| 방식 | 상태 |
|---|---|
| **파일 재생** (`bin/replay.js`) | 동작합니다. 기존 제어기나 아라온실에서 내보낸 측정 CSV를 검사하고 Farm365로 올립니다. |
| **Farm365 화면** (`/farm365/record/sensor-import`) | 동작합니다. 같은 CSV를 웹에서 올리고, 장치를 베드에 이어 검사한 뒤 저장합니다. 기기 키가 필요 없고, 이미 저장된 베드·시각은 건너뜁니다. 검사 규칙은 `lib/agri-sensor-import.ts`에 따로 있어 둘 중 하나를 바꾸면 다른 쪽도 바꿔야 합니다. |
| **실시간 — 아라온실 엣지 앱** (`edge-app/`) | 아라온실 2.2.0 규격으로 만들었고, 시험 브로커에서 묶음(.tar)까지 돌려 보았습니다. **실제 아라온실 엣지 서버에는 아직 설치해 보지 않았습니다.** 아래 '실시간 연동' 참고. |

## 기록 형식

컬리버 오월리 808 오프라인 시험과 같은 자체 형식입니다. 아라온실 공식 형식이 아닙니다.

```text
time,device,metric,unit,value
2026-12-22T09:00:00+09:00,bed1,ppfd,umol/m2/s,72
```

| 항목(metric) | 단위 | Farm365 칸 | Farm365가 받는 범위 |
|---|---|---|---|
| `ppfd` | `umol/m2/s` | 광량(PPFD) `ppfd` | 0~3000 |
| `flow` | `L/min` | 순환 유량 `flow_rate` | 0~1000 |
| `water_temp` | `degC` | 수온 `temperature` | -5~60 |

검사 규칙은 오월리 808 시험(`analyze.py`)과 같습니다.
- 시차 없는 시각, 없는 날짜(2월 30일 등), 5분 넘게 미래인 시각, 단위가 틀린 값, 숫자가 아닌 값은 버립니다.
- 장치·항목·시각이 같으면 먼저 받은 값을 남기고, 뒤의 값을 중복이나 충돌로 기록합니다.
- 수집 주기보다 긴 간격은 표시만 합니다.
- 유량 0은 표시만 하고 고장으로 판정하지 않습니다.

Farm365가 받는 범위를 벗어난 값과 설정에 없는 장치는 보내지 않고 이유를 남깁니다. 이 검사는 중복 검사보다 먼저 합니다. 그래서 같은 시각에 범위 밖 값 뒤로 정상값이 오면 정상값이 남습니다.

## 설정

`mapping.example.json`을 복사해 씁니다. 아라온실 장치 하나를 Farm365 기기 하나(베드)에 잇습니다.

- **기기 키는 파일에 적지 않습니다.** `key_env`에 키를 담은 환경변수 이름만 적습니다. 키는 Farm365의 베드 화면에서 기기를 등록하면 나옵니다.
- 두 장치가 같은 Farm365 기기의 같은 칸을 채우게 설정하면 시작하지 않습니다.
- `farm365_url`은 https여야 합니다(시험용 localhost만 예외).

## 실행

```sh
# 검사만(아무것도 보내지 않음)
node integrations/araon/bin/replay.js --mapping mapping.json --input sensors.csv --report report.json

# Farm365로 보내기
FARM365_KEY_BED1=… FARM365_KEY_TANK=… node integrations/araon/bin/replay.js --mapping mapping.json --input sensors.csv --send
```

- 보낼 줄은 먼저 `araon-state/outbox.jsonl`에 쓰고, 보낸 뒤에 지웁니다.
  - 통신이 끊기거나 Farm365가 5xx·429로 답하면 남겨 두었다가 다시 보냅니다.
  - 보내는 도중 들어온 줄은 따로 쌓여 지워지지 않습니다.
  - 보내다 꺼지면 다음 실행이 남은 줄만 이어서 보냅니다(`inflight.jsonl`).
- 보낸 줄은 `araon-state/sent.txt`에 40일 동안 기억합니다. 같은 파일을 다시 돌려도 다시 보내지 않습니다.
- Farm365가 거절한 줄(그 밖의 4xx)은 `araon-state/rejected.jsonl`로 옮깁니다.
- 2xx로 답했어도 저장 번호(`reading_id`)가 없으면 저장되지 않은 것으로 보고 `rejected.jsonl`로 옮깁니다. 예를 들어 `ppfd.sql`을 실행하기 전에 광량만 보내면 이렇게 됩니다.
- **광량을 보내기 전에 Supabase에서 `supabase/migrations/ppfd.sql`을 실행해야 합니다.**
- 과거 기록을 올려도 Farm365는 15분이 지난 값으로 알림을 보내지 않습니다.

## 시험

```sh
npm run test:araon
```

시험 16건을 돌립니다.
- 컬리버 시험 표본 20건으로 오월리 808 시험과 같은 건수(저장 17, 중복 1, 충돌 1, 오류 1, 간격 1, 유량 0 1)가 나오는지 봅니다.
- Farm365로 보내는 줄의 모양을 봅니다.
- 재전송·거절·저장 번호 없는 응답, 보내는 도중 들어온 줄, 중간에 꺼진 뒤 이어 보내기, 같은 파일 두 번 보내기를 봅니다.
- 실시간 구독, 시설 상태의 분 단위 표본 뽑기, 오래된 값·null 버리기, 시설 설정 검사를 봅니다. `test/fixtures/culiver-sample.csv`는 시험용 가상 기록입니다.

## 실시간 연동 (아라온실 엣지 앱)

### 읽는 것

아라온실 시설 관리 서비스는 3초마다 시설별로 `facility/{시설ID}/status` 토픽에 `{"시설코드": 값}`을 발행합니다. 앱은 manifest에 `ag.webapp.facility.STATUS` 권한을 두고 이 토픽을 구독합니다. 근거는 아라온실 2.2.0 소스 `workspace/ag.system.facility/services/manager-facility.js`(`notifyStatus`)와 `modules/services/broker.js`(`onAuthorizeSubscribe`)입니다.

- 설정 `live.facility`에 적은 시설·코드만 받습니다. 다른 시설과 코드는 버립니다.
- 3초마다 오는 값 중 마지막 값을 들고 있다가, 분 시계(`service/ag.system.clock/alarm/public/minute`)가 오면 그 분 시각으로 한 건씩 만듭니다.
- 30초 넘게 새 값이 없거나 값이 `null`이면 보내지 않습니다. 끊긴 센서의 옛 값이 멀쩡해 보이지 않게 하려는 것입니다.
- 시계가 90초 넘게 오지 않으면 10초마다 살펴 분이 바뀔 때마다 스스로 한 건씩 만듭니다.

### 시설코드가 필요합니다

**아라온실 표준 코드표(2.1)에는 온실 안 광량, 양액 순환 유량, 양액 수온 코드가 없습니다.** 가까운 것은 외부 광량 `COAR`, 내부 일사 `CISR`(W/㎡), 양액기 동작상태 `FNSTOP`뿐입니다. 그래서 현장에서 이 세 값을 시설코드로 등록해야 하고, 그 코드 이름을 `mapping.json`의 `live.facility`에 적습니다. 예시 파일의 `PPFD_B1`, `NSFLOW`, `NSTEMP`는 자리표시자입니다.

- 코드는 시설 트리에서 '공개(broadcast)'로 켜져 있어야 상태 메시지에 들어옵니다.
- 단위는 광량 µmol/m²/s, 유량 L/min, 수온 ℃로 받습니다. 시설코드 단위가 다르면 그 항목에 `"scale"`(곱할 값)을 적습니다. 예: 유량을 L/h로 등록했다면 `"scale": 0.016667`(1/60).
- 시설 상태를 쓸 때 `interval_s`는 60의 배수여야 합니다.
- `COAR`(외부 광량)를 베드 광량에 잇지 마십시오. 온실 밖 값이라 DLI가 실제보다 크게 나옵니다.

### 묶고 설치하기

```sh
cd integrations/araon/edge-app
cp ../mapping.example.json mapping.json        # 시설 ID·코드·장치를 현장에 맞게 고친다
./prepare.sh /경로/AGEdgeServer/workspace/ag.example.nodejs
cd build && npm install && ./build.sh ai.culiver.farm365-0.1.0
```

1. `build/bin/ai.culiver.farm365-0.1.0.tar`가 나옵니다. 엣지 서버와 같은 CPU(x64 또는 ARM64) 장비에서 빌드해야 합니다.
2. 아라온실 설정 → 애플리케이션 → '로컬 파일 설치'로 올립니다.
3. 설치된 앱 폴더의 `storage/keys.json`에 Farm365 기기 키를 넣습니다. **묶음에는 넣지 않습니다.**
   ```json
   { "FARM365_KEY_BED1": "…", "FARM365_KEY_TANK": "…" }
   ```
4. 앱 서비스를 다시 시작합니다. 보내지 못한 줄과 거절된 줄은 `storage/state/`에 남습니다. 앱을 업데이트해도 `storage/`는 보존됩니다.

묶음에는 아라온실 프레임워크의 BSD-3 저작권 고지(`storage/licenses/`)가 함께 들어갑니다. 고지 파일을 찾지 못하면 `prepare.sh`가 멈춥니다.

### 시험한 것과 안 한 것

- 시험 브로커(aedes)가 아라온실 메시지 봉투로 상태와 시계를 보내게 하고, 묶음을 풀어 컴파일된 실행파일을 아라온실과 같은 인자로 띄웠습니다. 2분 동안 베드 2개·양액 1개 줄이 분마다 Farm365 모의 서버로 갔고, 설정에 없는 코드는 빠졌습니다.
- **실제 아라온실 엣지 서버, 실제 브로커 인증, ARM64 빌드는 시험하지 않았습니다.**

## 남은 확인 사항

1. 현장에 등록된(또는 등록할) 광량·유량·수온 시설코드와 시설 ID.
2. 실제 엣지 서버에 설치해 하루 동안 기존 제어기 기록과 나란히 비교.
3. 상업적 이용: 아라온실 소스는 BSD-3-Clause이고 자료에 별도 제한은 없었습니다. 특허(10-3013389) 적용 범위는 소스로 판단할 수 없어 여전히 확인이 필요합니다.
