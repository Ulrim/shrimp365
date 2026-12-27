// 농업(스마트팜) 사전 — 연동 상태 화면 `/farm365/integration`. 4개 언어를 한 파일에 둔다.
//
// 농가가 읽는 말로만 쓴다 — "하트비트"·"브리지"·"outbox" 같은 말은 화면에 내지 않는다
// (docs/plans/araon-commercial-ui.md 5장 용어 약속). 연동기 = 온실 장비 옆에서 값을 보내 주는 프로그램.
// 자리표시자는 `{{n}}` 꼴이고 `fill()` 로 채운다.
import type { Locale } from "@/lib/i18n"

interface WarningText { title: string; body: string }

export interface AgriIntegrationDict {
  title: string
  subtitle: string
  farmSelect: string
  refresh: string
  /** `{{time}}` = 확인한 시각 */
  checkedAt: string
  refreshFailed: string
  /** 맨 위 답 한 줄. `{{n}}` = 기기 수 */
  /** attention — 끊긴 기기는 없지만 값이 멈췄거나 곧 멈출 경고(no_data·config_error)가 있다. `{{n}}` */
  headline: { offline: string; attention: string; delayed: string; ok: string; never: string }
  summary: { ok: string; delayed: string; offline: string; total: string; neverSub: string }
  /** 상태 배지 글자. 키는 lib/integration-status.ts 의 DeviceState 와 같다. */
  state: { ok: string; delayed: string; offline: string; never: string; inactive: string }
  bedsTitle: string
  lastSeen: string
  rate24h: string
  /** `{{pct}}` */
  rate24hAria: string
  /** `{{got}}`, `{{expected}}` */
  rateCount: string
  bridgeName: string
  /** 연동기(온실 장비 옆 프로그램)가 살아 있는지 — 값이 들어오는지와는 별개다. `{{ago}}` = "2분 전" */
  bridgeAlive: string
  bridgeSilent: string
  neverHint: string
  inactiveHint: string
  manageDevices: string
  /** 경고 5종. `backlog`·`rejected` 는 `{{n}}`, `clock_skew` 는 `{{m}}`(분).
   *  `no_data` = 연동기는 켜져 있는데 측정값이 안 들어온다. */
  warning: { no_data: WarningText; backlog: WarningText; config_error: WarningText; clock_skew: WarningText; rejected: WarningText }
  eventsTitle: string
  eventsEmpty: string
  /** 최근 사건. `{{name}}` = 베드(없으면 기기) 이름 */
  event: { offline: string; recovered: string; error: string; restart: string; config_error: string; clock_skew: string }
  supportBanner: string
  supportCta: string
  setupTitle: string
  setupMsg: string
  noDevicesTitle: string
  noDevicesMsg: string
  noDevicesCta: string
  mockNote: string
  /** 모니터링 화면의 끊김 안내 옆 링크 */
  viewLink: string
}

export const agriIntegration: Record<Locale, AgriIntegrationDict> = {
  ko: {
    title: "연동 상태",
    subtitle: "온실 장비의 값이 Farm365로 잘 들어오는지 봅니다",
    farmSelect: "농장 선택",
    refresh: "새로고침",
    checkedAt: "{{time}}에 확인",
    refreshFailed: "방금 새로 받지 못했습니다. 잠시 뒤 다시 받습니다.",
    headline: {
      offline: "{{n}}대에서 값이 들어오지 않습니다",
      attention: "{{n}}대를 확인해야 합니다",
      delayed: "{{n}}대가 평소보다 늦게 들어옵니다",
      ok: "모든 베드의 값이 잘 들어오고 있습니다",
      never: "아직 들어온 값이 없습니다",
    },
    summary: { ok: "정상", delayed: "늦어짐", offline: "끊김", total: "전체", neverSub: "아직 안 들어옴 {{n}}대" },
    state: { ok: "정상", delayed: "늦어짐", offline: "끊김", never: "아직 안 들어옴", inactive: "꺼 둠" },
    bedsTitle: "베드별 상태",
    lastSeen: "마지막으로 받은 때",
    rate24h: "최근 24시간",
    rate24hAria: "최근 24시간 수신율 {{pct}}%",
    rateCount: "{{got}} / {{expected}}건",
    bridgeName: "아라온실 연동기",
    bridgeAlive: "켜져 있음 · {{ago}} 확인",
    bridgeSilent: "응답 없음 · 마지막 확인 {{ago}}",
    neverHint: "기기를 연결했지만 아직 값이 한 번도 오지 않았습니다. 설치가 끝났는데도 이렇다면 A/S를 요청해 주세요.",
    inactiveHint: "이 기기는 꺼 두었습니다. 농장·기기 관리에서 다시 켤 수 있습니다.",
    manageDevices: "농장·기기 관리",
    warning: {
      no_data: {
        title: "연동기는 켜져 있는데 측정값이 들어오지 않습니다",
        body: "온실 장비에서 값을 읽지 못하고 있거나 연동기 설정이 맞지 않을 수 있습니다. A/S를 요청해 주세요.",
      },
      backlog: {
        title: "아직 못 보낸 값이 {{n}}건 있습니다",
        body: "인터넷이 다시 이어지면 자동으로 올라옵니다. 한 시간이 지나도 줄지 않으면 A/S를 요청해 주세요.",
      },
      config_error: {
        title: "연동기 설정에 문제가 있어 값을 보내지 못하고 있습니다",
        body: "설치하신 분이나 저희가 설정을 고쳐야 합니다. A/S를 요청해 주세요.",
      },
      clock_skew: {
        title: "온실 장비의 시계가 {{m}}분 맞지 않습니다",
        body: "기록 시각이 실제와 다르게 남을 수 있습니다. A/S를 요청해 주세요.",
      },
      rejected: {
        title: "받지 못한 값이 {{n}}건 있습니다",
        body: "범위를 벗어났거나 형식이 맞지 않는 값입니다. 계속 늘어나면 A/S를 요청해 주세요.",
      },
    },
    eventsTitle: "최근에 있었던 일",
    eventsEmpty: "기록된 일이 없습니다",
    event: {
      offline: "{{name}} — 값이 끊겼습니다",
      recovered: "{{name}} — 다시 들어옵니다",
      error: "{{name}} — 보내는 중 오류가 있었습니다",
      restart: "{{name}} — 연동기가 다시 켜졌습니다",
      config_error: "{{name}} — 연동기 설정에 문제가 생겼습니다",
      clock_skew: "{{name}} — 장비 시계가 맞지 않습니다",
    },
    supportBanner: "값이 계속 안 들어오면 저희가 원격으로 확인해 드립니다. 지금 상태가 함께 전달됩니다.",
    supportCta: "A/S 요청하기",
    setupTitle: "연동 상태 화면을 준비하고 있습니다",
    setupMsg: "곧 열립니다. 측정값은 지금도 평소처럼 저장되고 있습니다.",
    noDevicesTitle: "연결된 기기가 없습니다",
    noDevicesMsg: "농장·기기 관리에서 베드에 기기를 연결하면 여기에 상태가 나옵니다.",
    noDevicesCta: "기기 연결하러 가기",
    mockNote: "체험 계정이라 예시 자료를 보여 드립니다.",
    viewLink: "연동 상태 보기",
  },
  en: {
    title: "Link status",
    subtitle: "See whether your greenhouse data is reaching Farm365",
    farmSelect: "Choose a farm",
    refresh: "Refresh",
    checkedAt: "Checked at {{time}}",
    refreshFailed: "Could not refresh just now. Trying again shortly.",
    headline: {
      offline: "{{n}} device(s) are not sending data",
      attention: "{{n}} device(s) need checking",
      delayed: "{{n}} device(s) are sending later than usual",
      ok: "All beds are sending data normally",
      never: "No data has come in yet",
    },
    summary: { ok: "Working", delayed: "Delayed", offline: "Disconnected", total: "All", neverSub: "{{n}} with no data yet" },
    state: { ok: "Working", delayed: "Delayed", offline: "Disconnected", never: "No data yet", inactive: "Turned off" },
    bedsTitle: "Status by bed",
    lastSeen: "Last received",
    rate24h: "Last 24 hours",
    rate24hAria: "{{pct}}% received in the last 24 hours",
    rateCount: "{{got}} of {{expected}}",
    bridgeName: "Araon link device",
    bridgeAlive: "on · checked {{ago}}",
    bridgeSilent: "not responding · last heard {{ago}}",
    neverHint: "The device is connected but no data has arrived yet. If installation is finished, please request service.",
    inactiveHint: "This device is turned off. You can turn it on in Farms & devices.",
    manageDevices: "Farms & devices",
    warning: {
      no_data: {
        title: "The link device is on, but no readings are coming in",
        body: "It may be unable to read from the greenhouse equipment, or its settings may be wrong. Please request service.",
      },
      backlog: {
        title: "{{n}} readings are waiting to be sent",
        body: "They upload on their own once the connection is back. If the number does not go down within an hour, request service.",
      },
      config_error: {
        title: "The link device's settings have a problem, so it cannot send data",
        body: "The installer or our team needs to fix the settings. Please request service.",
      },
      clock_skew: {
        title: "The greenhouse device's clock is off by {{m}} min",
        body: "Recorded times may be wrong. Please request service.",
      },
      rejected: {
        title: "{{n}} readings could not be accepted",
        body: "They were out of range or in the wrong format. If the number keeps growing, request service.",
      },
    },
    eventsTitle: "Recent activity",
    eventsEmpty: "Nothing has been recorded",
    event: {
      offline: "{{name}} — data stopped coming in",
      recovered: "{{name}} — data is coming in again",
      error: "{{name}} — there was an error while sending",
      restart: "{{name}} — the link device restarted",
      config_error: "{{name}} — the link device's settings have a problem",
      clock_skew: "{{name}} — the device clock is off",
    },
    supportBanner: "If data still does not arrive, we can check remotely. The current status is sent along.",
    supportCta: "Request service",
    setupTitle: "The link status screen is being set up",
    setupMsg: "It will open soon. Your readings are still being saved as usual.",
    noDevicesTitle: "No devices connected",
    noDevicesMsg: "Connect a device to a bed in Farms & devices and its status will show here.",
    noDevicesCta: "Connect a device",
    mockNote: "This is a demo account, so sample data is shown.",
    viewLink: "View link status",
  },
  vi: {
    title: "Tình trạng kết nối",
    subtitle: "Xem số liệu từ nhà kính có về Farm365 đều đặn không",
    farmSelect: "Chọn nông trại",
    refresh: "Tải lại",
    checkedAt: "Kiểm tra lúc {{time}}",
    refreshFailed: "Vừa rồi chưa tải lại được. Lát nữa sẽ thử lại.",
    headline: {
      offline: "{{n}} thiết bị không gửi số liệu về",
      attention: "{{n}} thiết bị cần được kiểm tra",
      delayed: "{{n}} thiết bị gửi về chậm hơn thường lệ",
      ok: "Số liệu của mọi luống đang về đều",
      never: "Chưa có số liệu nào về",
    },
    summary: { ok: "Bình thường", delayed: "Chậm", offline: "Mất kết nối", total: "Tất cả", neverSub: "{{n}} thiết bị chưa có số liệu" },
    state: { ok: "Bình thường", delayed: "Chậm", offline: "Mất kết nối", never: "Chưa có số liệu", inactive: "Đang tắt" },
    bedsTitle: "Tình trạng từng luống",
    lastSeen: "Lần nhận gần nhất",
    rate24h: "24 giờ qua",
    rate24hAria: "Nhận được {{pct}}% trong 24 giờ qua",
    rateCount: "{{got}} / {{expected}} lần",
    bridgeName: "Bộ kết nối Araon",
    bridgeAlive: "đang bật · kiểm tra {{ago}}",
    bridgeSilent: "không phản hồi · lần cuối {{ago}}",
    neverHint: "Thiết bị đã được nối nhưng chưa có số liệu nào về. Nếu đã lắp đặt xong mà vẫn vậy, hãy gửi yêu cầu hỗ trợ.",
    inactiveHint: "Thiết bị này đang tắt. Bạn có thể bật lại trong Nông trại & thiết bị.",
    manageDevices: "Nông trại & thiết bị",
    warning: {
      no_data: {
        title: "Bộ kết nối vẫn bật nhưng số liệu đo không về",
        body: "Có thể bộ kết nối không đọc được số liệu từ thiết bị nhà kính, hoặc cài đặt chưa đúng. Vui lòng gửi yêu cầu hỗ trợ.",
      },
      backlog: {
        title: "Còn {{n}} số liệu chưa gửi được",
        body: "Khi mạng nối lại, số liệu sẽ tự gửi lên. Nếu sau một giờ vẫn không giảm, hãy gửi yêu cầu hỗ trợ.",
      },
      config_error: {
        title: "Cài đặt của bộ kết nối có vấn đề nên không gửi được số liệu",
        body: "Người lắp đặt hoặc chúng tôi cần sửa cài đặt. Hãy gửi yêu cầu hỗ trợ.",
      },
      clock_skew: {
        title: "Đồng hồ của thiết bị nhà kính lệch {{m}} phút",
        body: "Giờ ghi nhận có thể không đúng thực tế. Hãy gửi yêu cầu hỗ trợ.",
      },
      rejected: {
        title: "Có {{n}} số liệu không nhận được",
        body: "Số liệu nằm ngoài khoảng cho phép hoặc sai định dạng. Nếu con số cứ tăng, hãy gửi yêu cầu hỗ trợ.",
      },
    },
    eventsTitle: "Việc xảy ra gần đây",
    eventsEmpty: "Chưa có sự việc nào được ghi lại",
    event: {
      offline: "{{name}} — số liệu ngừng về",
      recovered: "{{name}} — số liệu đã về lại",
      error: "{{name}} — có lỗi khi gửi",
      restart: "{{name}} — bộ kết nối đã khởi động lại",
      config_error: "{{name}} — cài đặt bộ kết nối gặp vấn đề",
      clock_skew: "{{name}} — đồng hồ thiết bị bị lệch",
    },
    supportBanner: "Nếu số liệu vẫn không về, chúng tôi có thể kiểm tra từ xa. Tình trạng hiện tại sẽ được gửi kèm.",
    supportCta: "Gửi yêu cầu hỗ trợ",
    setupTitle: "Màn hình tình trạng kết nối đang được chuẩn bị",
    setupMsg: "Sẽ sớm mở. Số liệu đo vẫn đang được lưu như thường lệ.",
    noDevicesTitle: "Chưa có thiết bị nào được nối",
    noDevicesMsg: "Hãy nối thiết bị với luống trong Nông trại & thiết bị, tình trạng sẽ hiện ở đây.",
    noDevicesCta: "Đi nối thiết bị",
    mockNote: "Đây là tài khoản dùng thử nên hiển thị dữ liệu mẫu.",
    viewLink: "Xem tình trạng kết nối",
  },
  id: {
    title: "Status koneksi",
    subtitle: "Lihat apakah data rumah kaca Anda sampai ke Farm365",
    farmSelect: "Pilih kebun",
    refresh: "Muat ulang",
    checkedAt: "Diperiksa pukul {{time}}",
    refreshFailed: "Baru saja gagal memuat ulang. Akan dicoba lagi sebentar lagi.",
    headline: {
      offline: "{{n}} perangkat tidak mengirim data",
      attention: "{{n}} perangkat perlu diperiksa",
      delayed: "{{n}} perangkat mengirim lebih lambat dari biasanya",
      ok: "Data semua bedeng masuk dengan lancar",
      never: "Belum ada data yang masuk",
    },
    summary: { ok: "Lancar", delayed: "Terlambat", offline: "Terputus", total: "Semua", neverSub: "{{n}} perangkat belum ada data" },
    state: { ok: "Lancar", delayed: "Terlambat", offline: "Terputus", never: "Belum ada data", inactive: "Dimatikan" },
    bedsTitle: "Status per bedeng",
    lastSeen: "Terakhir diterima",
    rate24h: "24 jam terakhir",
    rate24hAria: "{{pct}}% diterima dalam 24 jam terakhir",
    rateCount: "{{got}} dari {{expected}}",
    bridgeName: "Penghubung Araon",
    bridgeAlive: "menyala · diperiksa {{ago}}",
    bridgeSilent: "tidak merespons · terakhir {{ago}}",
    neverHint: "Perangkat sudah terhubung tetapi belum ada data yang masuk. Jika pemasangan sudah selesai, silakan minta layanan.",
    inactiveHint: "Perangkat ini dimatikan. Anda dapat menyalakannya di Kebun & perangkat.",
    manageDevices: "Kebun & perangkat",
    warning: {
      no_data: {
        title: "Penghubung menyala, tetapi data pengukuran tidak masuk",
        body: "Mungkin penghubung tidak dapat membaca data dari perangkat rumah kaca, atau pengaturannya tidak sesuai. Silakan minta layanan.",
      },
      backlog: {
        title: "{{n}} data belum terkirim",
        body: "Data akan terkirim sendiri setelah internet tersambung lagi. Jika dalam satu jam tidak berkurang, silakan minta layanan.",
      },
      config_error: {
        title: "Pengaturan penghubung bermasalah sehingga data tidak terkirim",
        body: "Pemasang atau tim kami perlu memperbaiki pengaturannya. Silakan minta layanan.",
      },
      clock_skew: {
        title: "Jam perangkat rumah kaca selisih {{m}} menit",
        body: "Waktu yang tercatat bisa berbeda dari yang sebenarnya. Silakan minta layanan.",
      },
      rejected: {
        title: "{{n}} data tidak dapat diterima",
        body: "Nilainya di luar batas atau formatnya salah. Jika jumlahnya terus bertambah, silakan minta layanan.",
      },
    },
    eventsTitle: "Kejadian terbaru",
    eventsEmpty: "Belum ada kejadian yang tercatat",
    event: {
      offline: "{{name}} — data berhenti masuk",
      recovered: "{{name}} — data masuk kembali",
      error: "{{name}} — terjadi kesalahan saat mengirim",
      restart: "{{name}} — penghubung menyala ulang",
      config_error: "{{name}} — pengaturan penghubung bermasalah",
      clock_skew: "{{name}} — jam perangkat tidak tepat",
    },
    supportBanner: "Jika data tetap tidak masuk, kami dapat memeriksanya dari jauh. Status saat ini ikut dikirim.",
    supportCta: "Minta layanan",
    setupTitle: "Layar status koneksi sedang disiapkan",
    setupMsg: "Segera dibuka. Data pengukuran Anda tetap tersimpan seperti biasa.",
    noDevicesTitle: "Belum ada perangkat terhubung",
    noDevicesMsg: "Hubungkan perangkat ke bedeng di Kebun & perangkat, lalu statusnya muncul di sini.",
    noDevicesCta: "Hubungkan perangkat",
    mockNote: "Ini akun demo, jadi yang ditampilkan adalah data contoh.",
    viewLink: "Lihat status koneksi",
  },
}
