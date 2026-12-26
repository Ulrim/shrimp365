// 농업(스마트팜) 사전 — environment 섹션(대시보드 "환경·기상" 카드). 4개 언어를 한 파일에 둔다.
//
// 항목 키·단위·소수 자리는 lib/env-params.ts 에 있다. 장비 화면(raspberry-pi/webui.py)의
// 같은 칸과 말을 맞췄다 — 패널에서 "오늘 강수"라고 본 것을 휴대폰에서 다른 말로 읽지 않게.
// 자리표시자는 `{{name}}` `{{ago}}` `{{n}}` `{{v}}` `{{dir}}`.
import type { Locale } from "@/lib/i18n"
import type { EnvParamKey } from "@/lib/env-params"

export interface AgriEnvironmentDict {
  /** 카드 제목 — `{{name}}` 베드 이름. */
  title: string
  param: Record<EnvParamKey, string>
  /** 기온 칸 — 2m 기온이 없어 초관부 온도(지상 10cm)를 받았을 때. 서버에는 구분이 남지 않아 설명으로 둔다. */
  airTempHint: string
  /** 마지막 수신 — `{{ago}}`. */
  updated: string
  /** 24시간 범위 — `{{min}}` `{{max}}`. */
  range24h: string
  /** 8방위 이름(북 → 북동 → … → 북서). */
  compass: readonly [string, string, string, string, string, string, string, string]
  /** 풍속 칸 보조 줄 — `{{v}}` 돌풍, `{{dir}}` 방위. */
  windSub: string
  /** 비 칸 보조 줄 — `{{v}}` 강우강도. */
  rainNow: string
  noRain: string
  /** 30분 넘게 새 값이 없을 때. */
  stale: string
  /** 센서가 여러 대인 칸의 보조 줄 — `{{n}}` 대수. 누르면 센서별 값이 펼쳐진다. */
  avgOf: string
  /** 펼친 목록 제목 — `{{param}}` 칸 이름. */
  eachTitle: string
  /** 펼친 목록의 기준 시각 — `{{ago}}`. */
  eachAt: string
  highest: string
  lowest: string
  /** 그래프에는 있지만 마지막 수신에 빠진 센서. */
  lost: string
  close: string
  /** 펼친 추세 제목 — `{{param}}`. */
  trendTitle: string
  /** 기간 단추 이름 — 6시간·12시간·24시간·일주일·한 달·1년 순서. */
  ranges: readonly [string, string, string, string, string, string]
  rangeAria: string
  /** 펼친 그래프 기간의 최소~최대 — `{{min}}` `{{max}}`. */
  rangeMinMax: string
  loading: string
  /** 겹친 선 설명 — `{{name}}`(점선). */
  overlayNote: string
  /** 이슬점 칸 — 기온·습도로 계산. */
  dewPoint: string
  /** 이슬점 칸 보조 줄 — `{{v}}` 기온과의 차이(°C). 작을수록 이슬·결로가 맺히기 쉽다. */
  dewGap: string
  /** 기온과 이슬점이 2°C 안으로 붙었을 때 — 잎 젖음·병 발생 주의. */
  dewNear: string
  /** CSV 단추 — `{{range}}` 기간 이름(ranges 중 하나). */
  csv: string
  /** CSV 단추의 aria-label·도움말 — `{{name}}` 베드, `{{range}}` 기간. */
  csvAria: string
  /** 단추 옆 안내 — 기간을 어디서 바꾸는지. */
  csvHint: string
  /** 읽는 중 — `{{n}}` 읽은 행. csvProgressOf 는 전체 수 `{{total}}` 를 알 때. */
  csvProgress: string
  csvProgressOf: string
  /** 끝 — `{{n}}` 행, `{{range}}`. */
  csvDone: string
  csvEmpty: string
  /** 상한 초과 — `{{n}}` 행, `{{max}}` 상한, `{{range}}`. 잘린 파일은 주지 않는다. */
  csvTooMany: string
  csvFailed: string
  /** CSV 머리 — 측정시각·베드·기기, 이슬점의 "계산값", 일강수(화면의 "오늘 강수"는 지난 줄에 안 맞는다). */
  csvTime: string
  csvBed: string
  csvDevice: string
  csvCalc: string
  csvRainDay: string
  /** 파일 이름 머리말. */
  csvPrefix: string
}

export const agriEnvironment: Record<Locale, AgriEnvironmentDict> = {
  ko: {
    title: "환경·기상 · {{name}}",
    param: {
      air_temp: "기온", canopy_temp: "초관부 온도", humidity: "습도", soil_moisture: "토양수분", soil_temp: "지온",
      wind_speed: "풍속", wind_gust: "돌풍", wind_dir: "풍향", rain_day: "오늘 강수",
      rain_rate: "강우강도", solar: "일사", ppfd: "광량(PPFD)", uv_index: "자외선", pressure: "기압",
    },
    airTempHint: "2m 기온 센서가 없으면 지상 10cm 초관부 온도입니다.",
    updated: "{{ago}} 수신",
    range24h: "24시간 {{min}}~{{max}}",
    compass: ["북", "북동", "동", "남동", "남", "남서", "서", "북서"],
    windSub: "돌풍 {{v}} m/s · {{dir}}풍",
    rainNow: "지금 {{v}} mm/h",
    noRain: "비 없음",
    stale: "30분 넘게 새 값이 없습니다 — 장비의 수집기·센서 배터리를 확인하세요.",
    avgOf: "평균 · {{n}}대 ›", eachTitle: "{{param}} · 센서별", eachAt: "{{ago}} 값",
    highest: "최고", lowest: "최저", close: "닫기",
    lost: "끊김",
    trendTitle: "{{param}} 추세", ranges: ["6시간", "12시간", "24시간", "일주일", "한 달", "1년"], rangeAria: "기간", rangeMinMax: "{{min}}~{{max}}", loading: "불러오는 중…", overlayNote: "점선: {{name}}",
    dewPoint: "이슬점", dewGap: "기온보다 {{v}}°C 낮음", dewNear: "이슬 맺힐 수 있음 (기온과 {{v}}°C 차이)",
    csv: "CSV 내려받기 · {{range}}",
    csvAria: "{{name}} 환경·기상 원자료 CSV 내려받기 — 최근 {{range}}",
    csvHint: "측정된 줄 그대로 받습니다. 기간은 칸을 눌러 연 추세의 기간 단추로 바꿉니다.",
    csvProgress: "{{n}}행 읽는 중…", csvProgressOf: "{{n}} / {{total}}행 읽는 중…",
    csvDone: "{{n}}행을 내려받았습니다 (최근 {{range}}).",
    csvEmpty: "최근 {{range}}에 받을 환경·기상 자료가 없습니다.",
    csvTooMany: "최근 {{range}} 자료가 {{n}}행이라 한 번에 받을 수 있는 {{max}}행을 넘습니다. 잘린 파일은 만들지 않습니다 — 기간을 줄여 다시 받아 주세요.",
    csvFailed: "자료를 읽지 못해 CSV를 만들지 못했습니다. 잠시 뒤 다시 눌러 주세요.",
    csvTime: "측정시각(KST)", csvBed: "베드", csvDevice: "기기", csvCalc: "계산값", csvRainDay: "일강수", csvPrefix: "환경기상",
  },
  en: {
    title: "Environment & weather · {{name}}",
    param: {
      air_temp: "Air temp", canopy_temp: "Canopy temp", humidity: "Humidity", soil_moisture: "Soil moisture", soil_temp: "Soil temp",
      wind_speed: "Wind", wind_gust: "Gust", wind_dir: "Wind dir.", rain_day: "Rain today",
      rain_rate: "Rain rate", solar: "Solar", ppfd: "Light (PPFD)", uv_index: "UV", pressure: "Pressure",
    },
    airTempHint: "Without a 2 m air sensor this is canopy temperature at 10 cm.",
    updated: "updated {{ago}}",
    range24h: "24 h {{min}}–{{max}}",
    compass: ["N", "NE", "E", "SE", "S", "SW", "W", "NW"],
    windSub: "gust {{v}} m/s · from {{dir}}",
    rainNow: "now {{v}} mm/h",
    noRain: "no rain",
    stale: "No new values for over 30 minutes — check the device's collectors and sensor batteries.",
    avgOf: "avg of {{n}} sensors ›", eachTitle: "{{param}} · by sensor", eachAt: "as of {{ago}}",
    highest: "highest", lowest: "lowest", close: "Close",
    lost: "No signal",
    trendTitle: "{{param}} trend", ranges: ["6 h", "12 h", "24 h", "1 week", "1 month", "1 year"], rangeAria: "Period", rangeMinMax: "{{min}}–{{max}}", loading: "Loading…", overlayNote: "Dashed: {{name}}",
    dewPoint: "Dew point", dewGap: "{{v}}°C below air temp", dewNear: "Dew likely ({{v}}°C from air temp)",
    csv: "Download CSV · {{range}}",
    csvAria: "Download raw environment & weather CSV for {{name}} — last {{range}}",
    csvHint: "Rows exactly as measured. Change the period with the period buttons in a trend (tap a tile).",
    csvProgress: "Reading {{n}} rows…", csvProgressOf: "Reading {{n}} / {{total}} rows…",
    csvDone: "Downloaded {{n}} rows (last {{range}}).",
    csvEmpty: "No environment or weather data in the last {{range}}.",
    csvTooMany: "The last {{range}} has {{n}} rows, over the {{max}}-row limit per file. No truncated file is made — choose a shorter period and try again.",
    csvFailed: "Could not read the data, so no CSV was made. Please try again shortly.",
    csvTime: "Measured at (KST)", csvBed: "Bed", csvDevice: "Device", csvCalc: "calculated", csvRainDay: "Daily rain", csvPrefix: "environment",
  },
  vi: {
    title: "Môi trường & thời tiết · {{name}}",
    param: {
      air_temp: "Nhiệt độ KK", canopy_temp: "Nhiệt độ tán", humidity: "Độ ẩm", soil_moisture: "Độ ẩm đất", soil_temp: "Nhiệt độ đất",
      wind_speed: "Gió", wind_gust: "Gió giật", wind_dir: "Hướng gió", rain_day: "Mưa hôm nay",
      rain_rate: "Cường độ mưa", solar: "Bức xạ", ppfd: "Ánh sáng (PPFD)", uv_index: "UV", pressure: "Áp suất",
    },
    airTempHint: "Nếu không có cảm biến 2 m, đây là nhiệt độ tán ở 10 cm.",
    updated: "cập nhật {{ago}}",
    range24h: "24 giờ {{min}}–{{max}}",
    compass: ["Bắc", "Đông Bắc", "Đông", "Đông Nam", "Nam", "Tây Nam", "Tây", "Tây Bắc"],
    windSub: "giật {{v}} m/s · hướng {{dir}}",
    rainNow: "hiện {{v}} mm/h",
    noRain: "không mưa",
    stale: "Hơn 30 phút không có giá trị mới — kiểm tra bộ thu và pin cảm biến của thiết bị.",
    avgOf: "TB {{n}} cảm biến ›", eachTitle: "{{param}} · từng cảm biến", eachAt: "lúc {{ago}}",
    highest: "cao nhất", lowest: "thấp nhất", close: "Đóng",
    lost: "Mất tín hiệu",
    trendTitle: "Xu hướng {{param}}", ranges: ["6 giờ", "12 giờ", "24 giờ", "1 tuần", "1 tháng", "1 năm"], rangeAria: "Khoảng thời gian", rangeMinMax: "{{min}}–{{max}}", loading: "Đang tải…", overlayNote: "Nét đứt: {{name}}",
    dewPoint: "Điểm sương", dewGap: "thấp hơn nhiệt độ {{v}}°C", dewNear: "Có thể đọng sương (cách {{v}}°C)",
    csv: "Tải CSV · {{range}}",
    csvAria: "Tải CSV dữ liệu gốc môi trường & thời tiết của {{name}} — {{range}} gần nhất",
    csvHint: "Các dòng đúng như đã đo. Đổi khoảng thời gian bằng các nút trong biểu đồ xu hướng (chạm vào một ô).",
    csvProgress: "Đang đọc {{n}} dòng…", csvProgressOf: "Đang đọc {{n}} / {{total}} dòng…",
    csvDone: "Đã tải {{n}} dòng ({{range}} gần nhất).",
    csvEmpty: "Không có dữ liệu môi trường & thời tiết trong {{range}} gần nhất.",
    csvTooMany: "{{range}} gần nhất có {{n}} dòng, vượt giới hạn {{max}} dòng mỗi tệp. Không tạo tệp bị cắt — hãy chọn khoảng ngắn hơn rồi tải lại.",
    csvFailed: "Không đọc được dữ liệu nên chưa tạo CSV. Vui lòng thử lại sau.",
    csvTime: "Thời điểm đo (KST)", csvBed: "Luống", csvDevice: "Thiết bị", csvCalc: "tính toán", csvRainDay: "Mưa trong ngày", csvPrefix: "moi-truong",
  },
  id: {
    title: "Lingkungan & cuaca · {{name}}",
    param: {
      air_temp: "Suhu udara", canopy_temp: "Suhu kanopi", humidity: "Kelembapan", soil_moisture: "Kelembapan tanah", soil_temp: "Suhu tanah",
      wind_speed: "Angin", wind_gust: "Hembusan", wind_dir: "Arah angin", rain_day: "Hujan hari ini",
      rain_rate: "Intensitas hujan", solar: "Radiasi", ppfd: "Cahaya (PPFD)", uv_index: "UV", pressure: "Tekanan",
    },
    airTempHint: "Tanpa sensor 2 m, ini suhu kanopi pada 10 cm.",
    updated: "diperbarui {{ago}}",
    range24h: "24 jam {{min}}–{{max}}",
    compass: ["U", "TL", "T", "TG", "S", "BD", "B", "BL"],
    windSub: "hembusan {{v}} m/s · dari {{dir}}",
    rainNow: "kini {{v}} mm/j",
    noRain: "tidak hujan",
    stale: "Tidak ada nilai baru lebih dari 30 menit — periksa kolektor dan baterai sensor perangkat.",
    avgOf: "rata-rata {{n}} sensor ›", eachTitle: "{{param}} · per sensor", eachAt: "per {{ago}}",
    highest: "tertinggi", lowest: "terendah", close: "Tutup",
    lost: "Terputus",
    trendTitle: "Tren {{param}}", ranges: ["6 jam", "12 jam", "24 jam", "1 minggu", "1 bulan", "1 tahun"], rangeAria: "Periode", rangeMinMax: "{{min}}–{{max}}", loading: "Memuat…", overlayNote: "Garis putus: {{name}}",
    dewPoint: "Titik embun", dewGap: "{{v}}°C di bawah suhu udara", dewNear: "Embun mungkin terbentuk (selisih {{v}}°C)",
    csv: "Unduh CSV · {{range}}",
    csvAria: "Unduh CSV data mentah lingkungan & cuaca {{name}} — {{range}} terakhir",
    csvHint: "Baris persis seperti terukur. Ubah periode dengan tombol periode pada tren (ketuk salah satu kotak).",
    csvProgress: "Membaca {{n}} baris…", csvProgressOf: "Membaca {{n}} / {{total}} baris…",
    csvDone: "{{n}} baris diunduh ({{range}} terakhir).",
    csvEmpty: "Tidak ada data lingkungan & cuaca dalam {{range}} terakhir.",
    csvTooMany: "{{range}} terakhir berisi {{n}} baris, melebihi batas {{max}} baris per berkas. Berkas terpotong tidak dibuat — pilih periode lebih pendek lalu unduh lagi.",
    csvFailed: "Data tidak terbaca sehingga CSV tidak dibuat. Coba lagi sebentar lagi.",
    csvTime: "Waktu ukur (KST)", csvBed: "Bedeng", csvDevice: "Perangkat", csvCalc: "hitungan", csvRainDay: "Hujan harian", csvPrefix: "lingkungan",
  },
}
