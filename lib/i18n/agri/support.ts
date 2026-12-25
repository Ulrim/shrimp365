// 농업(스마트팜) 사전 — A/S 요청 화면 `/farm365/support`. 4개 언어를 한 파일에 둔다.
//
// 상태·분류 키는 lib/support.ts 의 SupportStatus·SupportCategory 와 같다.
// 자리표시자는 `{{n}}` 꼴이고 `fill()` 로 채운다.
import type { Locale } from "@/lib/i18n"

type ByStatus = { open: string; in_progress: string; waiting_user: string; resolved: string; closed: string }

export interface AgriSupportDict {
  title: string
  subtitle: string
  farmSelect: string
  newRequest: string
  backAria: string
  unread: string
  /** `{{n}}` = 건수 */
  pastTitle: string
  limitReached: string
  ownerOnly: string
  status: ByStatus
  /** 상세 화면의 상태별 안내 한 줄 */
  hint: ByStatus
  category: { connection: string; data: string; install: string; account: string; other: string }
  form: {
    dialogTitle: string
    category: string
    title: string
    titlePlaceholder: string
    body: string
    bodyHelp: string
    contact: string
    contactHelp: string
    diagNote: string
    submit: string
    submitting: string
    cancel: string
    required: string
    /** `{{max}}` */
    tooLong: string
    failed: string
  }
  /** `{{no}}` = 요청 번호 */
  created: string
  /** `{{time}}` */
  receivedAt: string
  thread: { aria: string; me: string; operator: string; system: string; diagAttached: string }
  /** 대화 사이의 기록 한 줄 — 서버는 코드만 저장하고(`status:open:closed` 등) 글은 여기서 만든다.
   *  `{{to}}` = 바뀐 상태의 이름(위 `status`). 농가가 한 일은 1인칭으로 적는다. */
  systemMsg: { status: string; farmerClosed: string; farmerReopened: string }
  /** 서버가 돌려준 오류 코드별 문구. 서버 문구(한국어)는 화면에 그대로 내지 않는다. */
  errors: {
    invalid: string
    rateLimited: string
    changed: string
    closedNoReply: string
    threadFull: string
    signedOut: string
  }
  reply: { label: string; placeholder: string; send: string; sending: string }
  close: { button: string; title: string; body: string; confirm: string }
  reopen: { button: string; expired: string }
  emptyTitle: string
  emptyMsg: string
  notFoundTitle: string
  notFoundMsg: string
  notFoundCta: string
  setupTitle: string
  setupMsg: string
  mockNote: string
}

export const agriSupport: Record<Locale, AgriSupportDict> = {
  ko: {
    title: "A/S 요청",
    subtitle: "문제를 알려 주시면 담당자가 확인하고 답해 드립니다",
    farmSelect: "농장 선택",
    newRequest: "새 요청",
    backAria: "요청 목록으로",
    unread: "새 답변",
    pastTitle: "지난 요청 ({{n}})",
    limitReached: "열려 있는 요청이 10건입니다. 끝난 요청을 닫으면 새로 낼 수 있습니다.",
    ownerOnly: "A/S 요청은 농장 주인만 낼 수 있습니다.",
    status: { open: "접수됨", in_progress: "확인 중", waiting_user: "답변 필요", resolved: "해결됨", closed: "닫힘" },
    hint: {
      open: "요청이 접수되었습니다. 담당자가 확인하면 알려 드립니다.",
      in_progress: "담당자가 확인하고 있습니다.",
      waiting_user: "담당자가 답변을 기다리고 있습니다. 아래에 답글을 남겨 주세요.",
      resolved: "해결된 요청입니다. 같은 문제가 다시 생기면 다시 열어 주세요.",
      closed: "닫힌 요청입니다.",
    },
    category: {
      connection: "값이 안 들어와요",
      data: "값이 이상해요",
      install: "설치·이전",
      account: "계정·로그인",
      other: "그 밖의 문의",
    },
    form: {
      dialogTitle: "새 A/S 요청",
      category: "어떤 문제인가요?",
      title: "제목",
      titlePlaceholder: "예: 물 온도 값이 어제부터 안 들어와요",
      body: "자세한 내용",
      bodyHelp: "언제부터, 어느 베드에서, 무엇이 이상한지 적어 주세요.",
      contact: "회신 받을 연락처 (선택)",
      contactHelp: "전화번호나 이메일. 비워 두면 이 화면과 알림으로 답해 드립니다.",
      diagNote: "지금의 연동 상태가 함께 전달됩니다. 비밀번호나 기기 키는 포함되지 않습니다.",
      submit: "요청 보내기",
      submitting: "보내는 중…",
      cancel: "취소",
      required: "꼭 넣어 주세요.",
      tooLong: "{{max}}자까지 쓸 수 있습니다.",
      failed: "보내지 못했습니다. 잠시 뒤 다시 시도해 주세요.",
    },
    created: "요청이 접수되었습니다. 번호는 #{{no}} 입니다.",
    receivedAt: "{{time}} 접수",
    thread: {
      aria: "대화",
      me: "나",
      operator: "Farm365 담당자",
      system: "알림",
      diagAttached: "요청할 때의 연동 상태가 함께 전달되었습니다.",
    },
    systemMsg: {
      status: "상태가 바뀌었습니다: {{to}}",
      farmerClosed: "내가 이 요청을 닫았습니다",
      farmerReopened: "내가 이 요청을 다시 열었습니다",
    },
    errors: {
      invalid: "입력한 내용을 다시 확인해 주세요.",
      rateLimited: "요청을 너무 자주 보냈습니다. 잠시 뒤 다시 시도해 주세요.",
      changed: "그 사이 요청의 상태가 바뀌었습니다. 최신 상태를 다시 받았으니 확인해 주세요.",
      closedNoReply: "닫힌 요청에는 답글을 달 수 없습니다. 먼저 다시 열어 주세요.",
      threadFull: "이 요청은 대화가 너무 길어 더 이어 쓸 수 없습니다. 새 요청을 내 주세요.",
      signedOut: "로그인이 풀렸습니다. 다시 로그인해 주세요.",
    },
    reply: { label: "답글", placeholder: "답글을 적어 주세요", send: "답글 보내기", sending: "보내는 중…" },
    close: {
      button: "이 요청 닫기",
      title: "이 요청을 닫을까요?",
      body: "닫은 뒤에도 14일 동안은 다시 열 수 있습니다.",
      confirm: "닫기",
    },
    reopen: { button: "다시 열기", expired: "닫은 지 14일이 지나 다시 열 수 없습니다. 새 요청을 내 주세요." },
    emptyTitle: "아직 낸 요청이 없습니다",
    emptyMsg: "값이 안 들어오거나 이상하면 여기서 알려 주세요. 연동 상태가 함께 전달되어 빨리 확인할 수 있습니다.",
    notFoundTitle: "요청을 찾을 수 없습니다",
    notFoundMsg: "지워졌거나 다른 농장의 요청입니다.",
    notFoundCta: "목록으로",
    setupTitle: "A/S 요청 화면을 준비하고 있습니다",
    setupMsg: "곧 열립니다. 급한 일은 설정의 고객 지원 연락처로 알려 주세요.",
    mockNote: "체험 계정이라 예시 요청을 보여 드립니다. 여기서 보낸 글은 저장되지 않습니다.",
  },
  en: {
    title: "Service requests",
    subtitle: "Tell us about a problem and our team will reply",
    farmSelect: "Choose a farm",
    newRequest: "New request",
    backAria: "Back to requests",
    unread: "New reply",
    pastTitle: "Past requests ({{n}})",
    limitReached: "You have 10 open requests. Close finished ones to send a new one.",
    ownerOnly: "Only the farm owner can send service requests.",
    status: { open: "Received", in_progress: "In progress", waiting_user: "Needs your reply", resolved: "Resolved", closed: "Closed" },
    hint: {
      open: "Your request was received. We will let you know when someone picks it up.",
      in_progress: "Our team is looking into it.",
      waiting_user: "Our team is waiting for your reply. Please answer below.",
      resolved: "This request is resolved. Reopen it if the problem comes back.",
      closed: "This request is closed.",
    },
    category: {
      connection: "Data is not coming in",
      data: "The values look wrong",
      install: "Installation or relocation",
      account: "Account or sign-in",
      other: "Something else",
    },
    form: {
      dialogTitle: "New service request",
      category: "What is the problem?",
      title: "Title",
      titlePlaceholder: "e.g. Water temperature stopped coming in yesterday",
      body: "Details",
      bodyHelp: "Tell us since when, in which bed, and what looks wrong.",
      contact: "Contact for replies (optional)",
      contactHelp: "Phone or email. If empty, we reply here and by notification.",
      diagNote: "The current link status is sent along. Passwords and device keys are not included.",
      submit: "Send request",
      submitting: "Sending…",
      cancel: "Cancel",
      required: "This is required.",
      tooLong: "Up to {{max}} characters.",
      failed: "Could not send. Please try again shortly.",
    },
    created: "Your request was received. Its number is #{{no}}.",
    receivedAt: "Received {{time}}",
    thread: {
      aria: "Conversation",
      me: "Me",
      operator: "Farm365 support",
      system: "Notice",
      diagAttached: "The link status at the time of the request was sent along.",
    },
    systemMsg: {
      status: "Status changed to: {{to}}",
      farmerClosed: "You closed this request",
      farmerReopened: "You reopened this request",
    },
    errors: {
      invalid: "Please check what you entered.",
      rateLimited: "Too many requests in a short time. Please try again later.",
      changed: "The request's status changed in the meantime. The latest status is now shown.",
      closedNoReply: "You cannot reply to a closed request. Reopen it first.",
      threadFull: "This conversation is too long to continue. Please open a new request.",
      signedOut: "You have been signed out. Please sign in again.",
    },
    reply: { label: "Reply", placeholder: "Write your reply", send: "Send reply", sending: "Sending…" },
    close: {
      button: "Close this request",
      title: "Close this request?",
      body: "You can reopen it for 14 days after closing.",
      confirm: "Close",
    },
    reopen: { button: "Reopen", expired: "It has been more than 14 days since this was closed. Please send a new request." },
    emptyTitle: "No requests yet",
    emptyMsg: "If data stops or looks wrong, tell us here. The link status is sent along so we can check quickly.",
    notFoundTitle: "Request not found",
    notFoundMsg: "It was removed or belongs to another farm.",
    notFoundCta: "Back to list",
    setupTitle: "The service request screen is being set up",
    setupMsg: "It will open soon. For anything urgent, use the support contact in Settings.",
    mockNote: "This is a demo account, so sample requests are shown. Anything you send here is not saved.",
  },
  vi: {
    title: "Yêu cầu hỗ trợ",
    subtitle: "Hãy cho chúng tôi biết sự cố, nhân viên sẽ kiểm tra và trả lời",
    farmSelect: "Chọn nông trại",
    newRequest: "Yêu cầu mới",
    backAria: "Về danh sách yêu cầu",
    unread: "Có trả lời mới",
    pastTitle: "Yêu cầu đã qua ({{n}})",
    limitReached: "Bạn đang có 10 yêu cầu chưa đóng. Hãy đóng những yêu cầu đã xong để gửi yêu cầu mới.",
    ownerOnly: "Chỉ chủ nông trại mới gửi được yêu cầu hỗ trợ.",
    status: { open: "Đã tiếp nhận", in_progress: "Đang kiểm tra", waiting_user: "Cần bạn trả lời", resolved: "Đã giải quyết", closed: "Đã đóng" },
    hint: {
      open: "Yêu cầu đã được tiếp nhận. Chúng tôi sẽ báo khi có nhân viên xem.",
      in_progress: "Nhân viên đang kiểm tra.",
      waiting_user: "Nhân viên đang chờ bạn trả lời. Hãy viết trả lời bên dưới.",
      resolved: "Yêu cầu này đã được giải quyết. Nếu sự cố lặp lại, hãy mở lại.",
      closed: "Yêu cầu này đã đóng.",
    },
    category: {
      connection: "Số liệu không về",
      data: "Số liệu trông không đúng",
      install: "Lắp đặt · di dời",
      account: "Tài khoản · đăng nhập",
      other: "Việc khác",
    },
    form: {
      dialogTitle: "Yêu cầu hỗ trợ mới",
      category: "Bạn gặp vấn đề gì?",
      title: "Tiêu đề",
      titlePlaceholder: "VD: Nhiệt độ nước không về từ hôm qua",
      body: "Nội dung chi tiết",
      bodyHelp: "Hãy ghi từ khi nào, ở luống nào và điều gì không ổn.",
      contact: "Liên hệ để nhận trả lời (không bắt buộc)",
      contactHelp: "Số điện thoại hoặc email. Nếu để trống, chúng tôi trả lời tại đây và qua thông báo.",
      diagNote: "Tình trạng kết nối hiện tại sẽ được gửi kèm. Không bao gồm mật khẩu hay khóa thiết bị.",
      submit: "Gửi yêu cầu",
      submitting: "Đang gửi…",
      cancel: "Hủy",
      required: "Vui lòng nhập mục này.",
      tooLong: "Tối đa {{max}} ký tự.",
      failed: "Chưa gửi được. Vui lòng thử lại sau ít phút.",
    },
    created: "Yêu cầu đã được tiếp nhận. Số yêu cầu là #{{no}}.",
    receivedAt: "Tiếp nhận {{time}}",
    thread: {
      aria: "Trao đổi",
      me: "Tôi",
      operator: "Nhân viên Farm365",
      system: "Thông báo",
      diagAttached: "Tình trạng kết nối lúc gửi yêu cầu đã được gửi kèm.",
    },
    systemMsg: {
      status: "Trạng thái đã chuyển sang: {{to}}",
      farmerClosed: "Bạn đã đóng yêu cầu này",
      farmerReopened: "Bạn đã mở lại yêu cầu này",
    },
    errors: {
      invalid: "Vui lòng kiểm tra lại nội dung đã nhập.",
      rateLimited: "Bạn gửi quá nhiều lần trong thời gian ngắn. Vui lòng thử lại sau.",
      changed: "Trạng thái yêu cầu đã thay đổi trong lúc đó. Màn hình đã hiển thị trạng thái mới nhất.",
      closedNoReply: "Không thể trả lời yêu cầu đã đóng. Hãy mở lại trước.",
      threadFull: "Cuộc trao đổi này đã quá dài, không thể viết tiếp. Vui lòng gửi yêu cầu mới.",
      signedOut: "Bạn đã bị đăng xuất. Vui lòng đăng nhập lại.",
    },
    reply: { label: "Trả lời", placeholder: "Viết trả lời của bạn", send: "Gửi trả lời", sending: "Đang gửi…" },
    close: {
      button: "Đóng yêu cầu này",
      title: "Đóng yêu cầu này?",
      body: "Sau khi đóng, bạn vẫn có thể mở lại trong 14 ngày.",
      confirm: "Đóng",
    },
    reopen: { button: "Mở lại", expired: "Đã quá 14 ngày kể từ khi đóng nên không mở lại được. Vui lòng gửi yêu cầu mới." },
    emptyTitle: "Chưa có yêu cầu nào",
    emptyMsg: "Nếu số liệu không về hoặc trông không đúng, hãy báo tại đây. Tình trạng kết nối được gửi kèm để chúng tôi kiểm tra nhanh.",
    notFoundTitle: "Không tìm thấy yêu cầu",
    notFoundMsg: "Yêu cầu đã bị xóa hoặc thuộc nông trại khác.",
    notFoundCta: "Về danh sách",
    setupTitle: "Màn hình yêu cầu hỗ trợ đang được chuẩn bị",
    setupMsg: "Sẽ sớm mở. Việc gấp, vui lòng dùng liên hệ hỗ trợ trong Cài đặt.",
    mockNote: "Đây là tài khoản dùng thử nên hiển thị yêu cầu mẫu. Nội dung gửi ở đây không được lưu.",
  },
  id: {
    title: "Permintaan layanan",
    subtitle: "Beri tahu kami masalahnya, tim kami akan memeriksa dan membalas",
    farmSelect: "Pilih kebun",
    newRequest: "Permintaan baru",
    backAria: "Kembali ke daftar permintaan",
    unread: "Balasan baru",
    pastTitle: "Permintaan lama ({{n}})",
    limitReached: "Ada 10 permintaan yang masih terbuka. Tutup yang sudah selesai untuk mengirim yang baru.",
    ownerOnly: "Hanya pemilik kebun yang dapat mengirim permintaan layanan.",
    status: { open: "Diterima", in_progress: "Sedang diperiksa", waiting_user: "Perlu balasan Anda", resolved: "Selesai", closed: "Ditutup" },
    hint: {
      open: "Permintaan Anda sudah diterima. Kami akan memberi tahu saat ada petugas yang menanganinya.",
      in_progress: "Tim kami sedang memeriksanya.",
      waiting_user: "Tim kami menunggu balasan Anda. Silakan jawab di bawah.",
      resolved: "Permintaan ini sudah selesai. Buka kembali jika masalahnya muncul lagi.",
      closed: "Permintaan ini sudah ditutup.",
    },
    category: {
      connection: "Data tidak masuk",
      data: "Nilainya tampak salah",
      install: "Pemasangan · pemindahan",
      account: "Akun · masuk",
      other: "Hal lain",
    },
    form: {
      dialogTitle: "Permintaan layanan baru",
      category: "Apa masalahnya?",
      title: "Judul",
      titlePlaceholder: "Mis.: Suhu air tidak masuk sejak kemarin",
      body: "Rincian",
      bodyHelp: "Tuliskan sejak kapan, di bedeng mana, dan apa yang tampak salah.",
      contact: "Kontak untuk balasan (opsional)",
      contactHelp: "Nomor telepon atau email. Jika kosong, kami membalas di sini dan lewat notifikasi.",
      diagNote: "Status koneksi saat ini ikut dikirim. Kata sandi dan kunci perangkat tidak disertakan.",
      submit: "Kirim permintaan",
      submitting: "Mengirim…",
      cancel: "Batal",
      required: "Wajib diisi.",
      tooLong: "Paling banyak {{max}} karakter.",
      failed: "Gagal mengirim. Coba lagi sebentar lagi.",
    },
    created: "Permintaan Anda sudah diterima. Nomornya #{{no}}.",
    receivedAt: "Diterima {{time}}",
    thread: {
      aria: "Percakapan",
      me: "Saya",
      operator: "Petugas Farm365",
      system: "Pemberitahuan",
      diagAttached: "Status koneksi saat permintaan dibuat ikut dikirim.",
    },
    systemMsg: {
      status: "Status berubah menjadi: {{to}}",
      farmerClosed: "Anda menutup permintaan ini",
      farmerReopened: "Anda membuka kembali permintaan ini",
    },
    errors: {
      invalid: "Periksa kembali isian Anda.",
      rateLimited: "Terlalu banyak permintaan dalam waktu singkat. Silakan coba lagi nanti.",
      changed: "Status permintaan berubah sementara itu. Status terbaru sudah ditampilkan.",
      closedNoReply: "Permintaan yang sudah ditutup tidak dapat dibalas. Buka kembali terlebih dahulu.",
      threadFull: "Percakapan ini sudah terlalu panjang untuk dilanjutkan. Silakan buat permintaan baru.",
      signedOut: "Anda telah keluar. Silakan masuk kembali.",
    },
    reply: { label: "Balasan", placeholder: "Tulis balasan Anda", send: "Kirim balasan", sending: "Mengirim…" },
    close: {
      button: "Tutup permintaan ini",
      title: "Tutup permintaan ini?",
      body: "Setelah ditutup, Anda masih dapat membukanya kembali selama 14 hari.",
      confirm: "Tutup",
    },
    reopen: { button: "Buka kembali", expired: "Sudah lebih dari 14 hari sejak ditutup, jadi tidak dapat dibuka kembali. Silakan kirim permintaan baru." },
    emptyTitle: "Belum ada permintaan",
    emptyMsg: "Jika data berhenti atau tampak salah, beri tahu kami di sini. Status koneksi ikut dikirim agar cepat kami periksa.",
    notFoundTitle: "Permintaan tidak ditemukan",
    notFoundMsg: "Sudah dihapus atau milik kebun lain.",
    notFoundCta: "Kembali ke daftar",
    setupTitle: "Layar permintaan layanan sedang disiapkan",
    setupMsg: "Segera dibuka. Untuk hal mendesak, gunakan kontak dukungan di Pengaturan.",
    mockNote: "Ini akun demo, jadi yang ditampilkan adalah permintaan contoh. Apa pun yang Anda kirim di sini tidak disimpan.",
  },
}
