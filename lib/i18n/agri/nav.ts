// 농업(스마트팜) 사전 — nav 섹션. 4개 언어를 한 파일에 둔다(설계서 mode-split.md 6장).
//
// 사이드바·하단 메뉴 라벨, 헤더 제목(경로 → 라벨), 로고 태그라인. 농업 모드 셸
// (sidebar.tsx · bottom-nav.tsx · header.tsx)이 `useAgriT().nav` 로 읽는다.
import type { Locale } from "@/lib/i18n"

export interface AgriNavDict {
  /** `/farm365/home` */
  home: string
  /** `/farm365/record` — 기록 허브. 사이드바 "기록" 섹션 제목으로도 쓴다. */
  record: string
  /** `/farm365/record/water-quality` — 측정 기록. */
  recordMeasure: string
  /** `/farm365/record/journal` — 영농 일지 쓰기. */
  recordJournal: string
  /** `/farm365/record/orders` — 발주 입력(수요 예측의 입력). */
  recordOrders: string
  /** `/farm365/forecast` — 수요 예측. */
  forecast: string
  /** 검색 패널 설명 — 수요 예측. */
  forecastDesc: string
  /** 검색 패널 설명 — 발주 입력. */
  recordOrdersDesc: string
  /** `/farm365/dashboard` — 모니터링. */
  dashboard: string
  /** `/farm365/water-quality` — 양액 관리. */
  nutrient: string
  /** `/farm365/journal` — 영농 일지 목록. */
  journal: string
  /** `/farm365/farms` — 농장·기기 관리. */
  farms: string
  /** `/farm365/integration` — 연동 상태. */
  integration: string
  /** 검색 패널 설명 — 연동 상태. */
  integrationDesc: string
  /** `/farm365/support` — A/S 요청. */
  support: string
  /** 검색 패널 설명 — A/S 요청. */
  supportDesc: string
  /** `/farm365/work/**` — 현장관리(DailyWork 이식). 화면 본문은 한국어 전용이고 메뉴 라벨만 4개 언어다. */
  work: string
  /** 사이드바 섹션 제목 — 기록. */
  sectionRecord: string
  /** 사이드바 섹션 제목 — 모니터링. */
  sectionMonitor: string
  /** 로고 부제 — 언어 무관 영문 고정. 노지 베드까지 품으므로 HYDROPONICS 가 아니라 FARMING(openfield-merge.md 1-3). */
  brandTagline: string
  /** 하단 네비 다섯째 탭. */
  more: string
  /** 메뉴 하단의 관리자 콘솔(/admin) 링크 — manager 이상에게만 보인다. */
  adminConsole: string
}

export const agriNav: Record<Locale, AgriNavDict> = {
  ko: {
    home: "홈",
    record: "기록",
    recordMeasure: "측정 기록",
    recordJournal: "영농 일지",
    recordOrders: "발주 입력",
    forecast: "수요 예측",
    forecastDesc: "다음 4주 수요·생산·정식 물량",
    recordOrdersDesc: "주문 수량 입력·CSV 가져오기",
    dashboard: "모니터링",
    nutrient: "양액 관리",
    journal: "영농 일지",
    farms: "농장·기기 관리",
    integration: "연동 상태",
    integrationDesc: "센서 값이 잘 들어오는지 확인",
    support: "A/S 요청",
    supportDesc: "문제를 알리고 답변 받기",
    work: "현장관리",
    sectionRecord: "기록",
    sectionMonitor: "모니터링",
    brandTagline: "SMART FARMING",
    more: "더보기",
    adminConsole: "관리자 콘솔",
  },
  en: {
    home: "Home",
    record: "Record",
    recordMeasure: "Measurements",
    recordJournal: "Farm journal",
    recordOrders: "Order entry",
    forecast: "Demand forecast",
    forecastDesc: "Next 4 weeks of demand, production & planting",
    recordOrdersDesc: "Enter order quantities · CSV import",
    dashboard: "Monitoring",
    nutrient: "Nutrient solution",
    journal: "Farm journal",
    farms: "Farms & devices",
    integration: "Link status",
    integrationDesc: "Check that sensor data is arriving",
    support: "Service requests",
    supportDesc: "Report a problem and get a reply",
    work: "Site Work",
    sectionRecord: "Record",
    sectionMonitor: "Monitor",
    brandTagline: "SMART FARMING",
    more: "More",
    adminConsole: "Admin console",
  },
  vi: {
    home: "Trang chủ",
    record: "Ghi chép",
    recordMeasure: "Ghi số đo",
    recordJournal: "Nhật ký canh tác",
    recordOrders: "Nhập đơn hàng",
    forecast: "Dự báo nhu cầu",
    forecastDesc: "Nhu cầu, sản xuất & lượng trồng 4 tuần tới",
    recordOrdersDesc: "Nhập số lượng đặt · nhập CSV",
    dashboard: "Giám sát",
    nutrient: "Dung dịch dinh dưỡng",
    journal: "Nhật ký canh tác",
    farms: "Nông trại & thiết bị",
    integration: "Tình trạng kết nối",
    integrationDesc: "Kiểm tra số liệu cảm biến có về không",
    support: "Yêu cầu hỗ trợ",
    supportDesc: "Báo sự cố và nhận trả lời",
    work: "Quản lý công trường",
    sectionRecord: "Ghi chép",
    sectionMonitor: "Giám sát",
    brandTagline: "SMART FARMING",
    more: "Thêm",
    adminConsole: "Bảng quản trị",
  },
  id: {
    home: "Beranda",
    record: "Catat",
    recordMeasure: "Catatan pengukuran",
    recordJournal: "Jurnal tani",
    recordOrders: "Catat pesanan",
    forecast: "Prakiraan permintaan",
    forecastDesc: "Permintaan, produksi & tanam 4 minggu ke depan",
    recordOrdersDesc: "Isi jumlah pesanan · impor CSV",
    dashboard: "Pemantauan",
    nutrient: "Larutan nutrisi",
    journal: "Jurnal tani",
    farms: "Kebun & perangkat",
    integration: "Status koneksi",
    integrationDesc: "Periksa apakah data sensor masuk",
    support: "Permintaan layanan",
    supportDesc: "Laporkan masalah dan terima balasan",
    work: "Manajemen lapangan",
    sectionRecord: "Pencatatan",
    sectionMonitor: "Pemantauan",
    brandTagline: "SMART FARMING",
    more: "Lainnya",
    adminConsole: "Konsol admin",
  },
}
