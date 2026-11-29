# 공침반응기 제안용 이미지 (에이엠피)

「전구체 공침반응기 이상상황 감지 및 제어 프로그램」 견적에 붙이는 그림이다.
기존 AMP 전용판(`raspberry-pi/webui_amp.py`)의 색·워드마크를 그대로 썼다.

| 파일 (`out/`) | 내용 |
|---|---|
| 00-한장-요약 | 현장 → 터치 화면 → 웹, 한 장 |
| 01-웹-대시보드 | PC 웹 화면 시안 |
| 02-터치화면-HMI | 모듈 앞면 7인치 터치 화면 시안 (800×480) |
| 03-시스템-구성도 | 현장 설비 · 모듈 · 웹 구성 |
| 04-제어-데이터수집-모듈 | 라즈베리파이 기반 모듈 앞모습 · 내부 구성 예 |
| 05~07-설치예상도 | 고객 현장 사진(`photos/site-*`)에 실물 분전함 사진(`photos/box-*`)을 합성 + 라벨 |
| 08~09-설치모습(라벨없음) | 같은 합성, 라벨 없이 |

- 합성 배경 다시 만들기: `node …/render.mjs hmi` 뒤에 `python3 docs/amp/coprecip-proposal/src/compose.py` (분전함을 펴서 화면만 공침반응기 시안으로 바꿔 얹는다)
- 다시 굽기: `node docs/amp/coprecip-proposal/src/render.mjs [hmi|dashboard|diagram|module|site1|site2|site3|overview]`
  (`overview` 는 다른 PNG 를 불러 쓰므로 마지막에 굽는다)
- **화면 속 수치는 모두 예시 값이고, 화면은 시안이다. 실제 프로그램은 아직 만들지 않았다.**
- 신호 연계 방식(통신/아날로그/접점)과 설치 위치는 현장 실사 전이라 확정되지 않았다.

## 화면 전체 시안

| 파일 | 내용 |
|---|---|
| `out/10-웹-화면-전체.png` · `out/web/W1~W9` | PC 웹 9개 화면 (현황·트렌드·레시피·배치 이력·배치 리포트·알람·KPI·폐수 연계·설정) |
| `out/11-터치-화면-전체.png` · `out/hmi/H01~H13` | 7인치 터치 13개 화면 (정상·주의·정지·트렌드·레시피·배치 시작·알람·펌프 수동·정지 확인·설정·교정·기기 정보·통신 끊김) |

- 원본: `src/web.html?s=…`, `src/hmi-all.html?s=…` (화면 이름은 `src/render-screens.mjs` 의 목록)
- 다시 굽기: `node docs/amp/coprecip-proposal/src/render-screens.mjs`

## 제안서 PPT

- `제안서/공침반응기-제안서.pptx` (27장, 발표자 노트에 장별 설명) · `제안서/공침반응기-제안서-미리보기.pdf`
- 만드는 법: `out/` 의 PNG 를 키 이름(00·W1·H01 …) JPG 로 줄여 한 폴더에 두고 크기를 `meta.json` 에 적은 뒤
  `node src/build-deck.js <이미지 폴더> <meta.json> <내보낼.pptx> [apply_theme.js]` (pptxgenjs 필요)

## 눌러 보는 화면 데모

- `demo/index.html` — 모의 반응기 한 대가 돌고(10배속), 웹·터치 화면의 버튼과 [상황 만들어 보기]에 반응하는 데모.
  본체는 `src/demo-live.js`(모의 반응기 · 화면 · 조작), 정적인 KPI·폐수·설정 화면과 스타일은 `src/web.html` 등에서 가져온다. 장비 연결 없음.
  문서 뼈대(`<html>`·`<body>`) 없이 내용만 든 파일이라 아티팩트로 게시하거나 뼈대를 씌워서 연다.
- 다시 만들기: `python3 docs/amp/coprecip-proposal/src/build-demo.py` (`src/web.html`·`dashboard.html`·`hmi-all.html` 을 그대로 가져온다)
