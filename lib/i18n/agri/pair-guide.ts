// 농업(스마트팜) 사전 — pairGuide 섹션. 4개 언어를 한 파일에 둔다(설계서 mode-split.md 6장).
//
// 가입 직후 기기 연결 안내(상용화 점검표 B1): 농장 등록 완료 화면의 큰 버튼, 기기가 하나도
// 없는 홈·모니터링의 안내 카드, 베드가 여럿일 때 어느 베드에 붙일지 고르는 창.
// 새우 화면의 같은 문구는 lib/i18n/{ko,en,vi,id}.ts 의 pairGuide 다 — 여기는 농업 어휘
// (베드·양액)로 쓴다. 기능 이름은 양쪽 모두 "기기 연결" 하나다(장비 화면의 버튼 이름과 같다).
import type { Locale } from "@/lib/i18n"

export interface AgriPairGuideDict {
  /** 큰 버튼. */
  button: string
  later: string
  /** 등록 완료 화면 — 버튼 위 한 줄. */
  doneLead: string
  /** 6자리 코드가 어디서 나오는지 한 줄. */
  codeHint: string
  cardTitle: string
  cardBody: string
  dismissAria: string
  chooseTitle: string
  chooseDesc: string
  noTanks: string
}

export const agriPairGuide: Record<Locale, AgriPairGuideDict> = {
  ko: {
    button: "기기 연결 (6자리 코드)",
    later: "나중에 하기",
    doneLead: "기기를 연결하면 측정값이 자동으로 들어옵니다.",
    codeHint: "6자리 코드는 장비 화면의 [기기 연결]을 누르면 나오는 6자리 숫자입니다.",
    cardTitle: "기기를 연결하면 측정값이 자동으로 들어옵니다",
    cardBody: "양액 측정 장비가 있으면 지금 연결하세요. 손으로만 기록한다면 이 안내를 닫아도 됩니다.",
    dismissAria: "기기 연결 안내 닫기",
    chooseTitle: "어느 베드에 연결할까요?",
    chooseDesc: "기기를 설치한 베드를 고르세요.",
    noTanks: "먼저 베드를 등록하세요.",
  },
  en: {
    button: "Connect device (6-digit code)",
    later: "Do it later",
    doneLead: "Connect your device and readings will come in automatically.",
    codeHint: "The 6-digit code is the number shown when you tap [Link device] on the device screen.",
    cardTitle: "Connect a device and readings come in automatically",
    cardBody: "If you have a nutrient solution monitor, connect it now. If you only record by hand, you can close this notice.",
    dismissAria: "Close the device connection notice",
    chooseTitle: "Which bed is it for?",
    chooseDesc: "Choose the bed where the device is installed.",
    noTanks: "Add a bed first.",
  },
  vi: {
    button: "Kết nối thiết bị (mã 6 số)",
    later: "Để sau",
    doneLead: "Kết nối thiết bị thì số liệu đo sẽ tự động được gửi về.",
    codeHint: "Mã 6 số là dãy số hiện ra khi bạn nhấn nút kết nối trên màn hình thiết bị.",
    cardTitle: "Kết nối thiết bị thì số liệu đo tự động được gửi về",
    cardBody: "Nếu bạn có thiết bị đo dung dịch dinh dưỡng, hãy kết nối ngay. Nếu chỉ ghi bằng tay, bạn có thể đóng thông báo này.",
    dismissAria: "Đóng thông báo kết nối thiết bị",
    chooseTitle: "Kết nối với luống nào?",
    chooseDesc: "Chọn luống đã lắp thiết bị.",
    noTanks: "Hãy đăng ký luống trước.",
  },
  id: {
    button: "Hubungkan perangkat (kode 6 digit)",
    later: "Nanti saja",
    doneLead: "Hubungkan perangkat dan hasil ukur akan masuk otomatis.",
    codeHint: "Kode 6 digit adalah angka yang muncul saat Anda mengetuk [Hubungkan] di layar perangkat.",
    cardTitle: "Hubungkan perangkat dan hasil ukur masuk otomatis",
    cardBody: "Jika Anda punya perangkat pengukur larutan nutrisi, hubungkan sekarang. Jika hanya mencatat manual, Anda boleh menutup pemberitahuan ini.",
    dismissAria: "Tutup pemberitahuan koneksi perangkat",
    chooseTitle: "Hubungkan ke bedeng yang mana?",
    chooseDesc: "Pilih bedeng tempat perangkat dipasang.",
    noTanks: "Daftarkan bedeng terlebih dahulu.",
  },
}
