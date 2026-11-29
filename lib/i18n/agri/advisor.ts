// 농업(스마트팜) 사전 — AI 어드바이저·AI 이상감지 섹션. 4개 언어를 한 파일에 둔다.
//
// `/daumlabs/ai-advisor` 화면(문구·추천 질문)과 모니터링의 AI 이상감지 카드가 읽는다.
// 새우 모드의 t.aiAdvisor 는 건드리지 않는다 — 새우 화면은 그대로여야 한다.
import type { Locale } from "@/lib/i18n"

export interface AgriAdvisorDict {
  /** 사이드바·하단 메뉴·헤더 제목 */
  nav: string
  title: string
  subtitle: string
  inputPlaceholder: string
  welcomeTitle: string
  welcomeMsg: string
  suggestQ1: string
  suggestQ2: string
  suggestQ3: string
  suggestQ4: string
  /** 현황 데이터 포함 스위치 툴팁 */
  contextTitle: string
  // ── AI 이상감지 카드 ──
  anomalyTitle: string
  anomalySubtitle: string
  anomalyNone: string
  anomalyNeedData: string
  kindSurge: string
  kindDrift: string
  kindDeviation: string
  /** 차압 판정에 붙는 맥락 — 같은 시간대에 유량이 0 에서 올라왔을 때.
   *  판정을 바꾸지 않고 "재가동 직후일 수 있다"는 읽는 법만 덧붙인다. */
  contextPumpRestart: string
}

export const agriAdvisor: Record<Locale, AgriAdvisorDict> = {
  ko: {
    nav: "AI 어드바이저",
    title: "AI 어드바이저",
    subtitle: "양액·생육·환경 데이터 기반 재배 권고",
    inputPlaceholder: "EC·pH 이상, 양액 관리, 병해 대응 등 무엇이든 질문하세요...",
    welcomeTitle: "안녕하세요! AI 어드바이저입니다.",
    welcomeMsg: "쪽파 수경재배(NFT)에 관한 질문이 있으시면 무엇이든 물어보세요.",
    suggestQ1: "EC가 목표보다 높아졌을 때 어떻게 조치하나요?",
    suggestQ2: "양액 pH가 계속 오를 때 원인과 대처는?",
    suggestQ3: "뿌리 갈변·무름이 보이면 어떻게 해야 하나요?",
    suggestQ4: "쪽파 수경재배 양액 기준(EC·pH·양액 온도)이 궁금해요",
    contextTitle: "베드 현황",
    anomalyTitle: "AI 이상감지",
    anomalySubtitle: "기준값을 넘기 전에 평소와 다른 움직임을 찾습니다",
    anomalyNone: "최근 측정에서 이상 징후가 없습니다.",
    anomalyNeedData: "항목별 측정이 4회 이상 쌓이면 추세를 분석합니다.",
    kindSurge: "급변",
    kindDrift: "연속 악화",
    kindDeviation: "평소 범위 이탈",
    contextPumpRestart: "같은 시간대에 유량이 0 에서 올라왔습니다 — 펌프 재가동 직후일 수 있습니다.",
  },
  en: {
    nav: "AI advisor",
    title: "AI advisor",
    subtitle: "Cultivation advice from nutrient, growth and climate data",
    inputPlaceholder: "Ask anything: EC/pH problems, nutrient management, disease response...",
    welcomeTitle: "Hello! I'm your AI advisor.",
    welcomeMsg: "Ask me anything about hydroponic green onion (NFT) cultivation.",
    suggestQ1: "What should I do when EC rises above target?",
    suggestQ2: "Why does the nutrient pH keep rising, and what can I do?",
    suggestQ3: "What if I see root browning or softening?",
    suggestQ4: "What are the nutrient targets (EC, pH, temperature) for green onion?",
    contextTitle: "Bed status",
    anomalyTitle: "AI anomaly detection",
    anomalySubtitle: "Spots unusual movement before a threshold is crossed",
    anomalyNone: "No anomalies in recent measurements.",
    anomalyNeedData: "Trend analysis starts once a parameter has 4 or more measurements.",
    kindSurge: "Sudden change",
    kindDrift: "Steady decline",
    kindDeviation: "Outside usual range",
    contextPumpRestart: "Flow rose from zero in the same period — this may be just after the pump restarted.",
  },
  vi: {
    nav: "Cố vấn AI",
    title: "Cố vấn AI",
    subtitle: "Tư vấn canh tác từ dữ liệu dinh dưỡng, sinh trưởng và môi trường",
    inputPlaceholder: "Hỏi bất cứ điều gì: EC/pH bất thường, quản lý dinh dưỡng, xử lý bệnh...",
    welcomeTitle: "Xin chào! Tôi là cố vấn AI.",
    welcomeMsg: "Hãy hỏi tôi về trồng hành lá thủy canh (NFT).",
    suggestQ1: "Làm gì khi EC cao hơn mục tiêu?",
    suggestQ2: "Vì sao pH dung dịch liên tục tăng và cách xử lý?",
    suggestQ3: "Nếu rễ bị nâu hoặc nhũn thì làm thế nào?",
    suggestQ4: "Tiêu chuẩn dung dịch (EC, pH, nhiệt độ) cho hành lá là gì?",
    contextTitle: "Tình trạng luống",
    anomalyTitle: "Phát hiện bất thường bằng AI",
    anomalySubtitle: "Phát hiện biến động lạ trước khi vượt ngưỡng",
    anomalyNone: "Không có bất thường trong các lần đo gần đây.",
    anomalyNeedData: "Phân tích xu hướng bắt đầu khi một chỉ số có từ 4 lần đo trở lên.",
    kindSurge: "Thay đổi đột ngột",
    kindDrift: "Xấu đi liên tục",
    kindDeviation: "Ngoài phạm vi thường",
    contextPumpRestart: "Lưu lượng đã tăng từ 0 trong cùng khoảng thời gian — có thể ngay sau khi bơm khởi động lại.",
  },
  id: {
    nav: "Penasihat AI",
    title: "Penasihat AI",
    subtitle: "Saran budidaya dari data nutrisi, pertumbuhan, dan lingkungan",
    inputPlaceholder: "Tanyakan apa saja: EC/pH abnormal, manajemen nutrisi, penanganan penyakit...",
    welcomeTitle: "Halo! Saya penasihat AI Anda.",
    welcomeMsg: "Tanyakan apa saja tentang budidaya daun bawang hidroponik (NFT).",
    suggestQ1: "Apa yang harus dilakukan jika EC melebihi target?",
    suggestQ2: "Mengapa pH larutan terus naik dan bagaimana mengatasinya?",
    suggestQ3: "Bagaimana jika akar menjadi cokelat atau lunak?",
    suggestQ4: "Berapa standar larutan (EC, pH, suhu) untuk daun bawang?",
    contextTitle: "Status bedengan",
    anomalyTitle: "Deteksi anomali AI",
    anomalySubtitle: "Menemukan gerakan tidak biasa sebelum melewati ambang batas",
    anomalyNone: "Tidak ada anomali pada pengukuran terbaru.",
    anomalyNeedData: "Analisis tren dimulai setelah satu parameter memiliki 4 pengukuran atau lebih.",
    kindSurge: "Perubahan mendadak",
    kindDrift: "Memburuk terus-menerus",
    kindDeviation: "Di luar rentang biasa",
    contextPumpRestart: "Aliran naik dari nol pada periode yang sama — mungkin tepat setelah pompa menyala kembali.",
  },
}
