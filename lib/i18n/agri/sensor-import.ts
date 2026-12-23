// 농업(스마트팜) 사전 — 센서 측정 파일 가져오기 `/farm365/record/sensor-import`.
// 아라온실·기존 제어기에서 내보낸 측정 CSV(lib/agri-sensor-import.ts)를 검사해 베드 기록으로 올린다.
// 자리표시자는 `{{n}}` 등.
import type { Locale } from "@/lib/i18n"
import type { InvalidCause, IssueReason } from "@/lib/agri-sensor-import"

export interface AgriSensorImportDict {
  hubTitle: string
  hubSub: string
  title: string
  backAria: string
  intro: string
  loadFailed: string
  retry: string
  noFarms: string
  noBeds: string
  farm: string
  step1: string
  chooseFile: string
  fileHelp: string
  formatTitle: string
  formatHelp: string
  headerMismatch: string
  parseFailed: string
  tooManyRows: string
  emptyFile: string
  filePreview: string
  step2: string
  device: string
  bed: string
  skip: string
  interval: string
  intervalHelp: string
  clash: string
  check: string
  step3: string
  /** 검사 결과 칸 이름 */
  total: Record<"input" | "stored" | "duplicate" | "conflict" | "invalid" | "unmapped" | "out_of_range" | "gaps" | "zero_flow", string>
  totalNote: string
  issuesTitle: string
  issueRow: string
  issueReason: string
  issueWhat: string
  reason: Record<IssueReason, string>
  cause: Record<InvalidCause, string>
  serverChecking: string
  serverSummary: string
  nothingNew: string
  save: string
  saving: string
  saved: string
  savedBefore: string
  startOver: string
  genericError: string
}

export const agriSensorImport: Record<Locale, AgriSensorImportDict> = {
  ko: {
    hubTitle: "측정 파일 가져오기",
    hubSub: "아라온실·제어기에서 내보낸 CSV",
    title: "측정 파일 가져오기",
    backAria: "기록으로 돌아가기",
    intro: "아라온실이나 기존 제어기에서 내보낸 측정 기록(광량·순환 유량·양액 수온)을 검사한 뒤 베드 기록으로 올립니다. 지난 기록이라 알림은 울리지 않습니다.",
    loadFailed: "농장과 베드를 불러오지 못했습니다.",
    retry: "다시 시도",
    noFarms: "기록을 올릴 수 있는 스마트팜 농장이 없습니다. 내 농장만 올릴 수 있습니다.",
    noBeds: "이 농장에 베드가 없습니다. 농장 화면에서 베드를 먼저 등록하세요.",
    farm: "농장",
    step1: "1. 파일 고르기",
    chooseFile: "CSV 파일 고르기",
    fileHelp: "파일은 이 기기에서 검사하고, 저장할 기록만 보냅니다.",
    formatTitle: "파일 형식",
    formatHelp: "첫 줄은 아래와 같아야 합니다. 시각에는 시차(+09:00)를 붙이고, 항목과 단위는 ppfd·umol/m2/s, flow·L/min, water_temp·degC 중 하나입니다.",
    headerMismatch: "첫 줄이 time,device,metric,unit,value 가 아닙니다. 파일 형식을 확인해 주세요.",
    parseFailed: "파일을 읽지 못했습니다. CSV 파일인지 확인해 주세요.",
    tooManyRows: "한 번에 {{max}}줄까지 올릴 수 있습니다. 파일을 나눠 주세요.",
    emptyFile: "기록이 없는 파일입니다.",
    filePreview: "파일 앞부분",
    step2: "2. 장치와 베드 잇기",
    device: "파일의 장치",
    bed: "Farm365 베드",
    skip: "올리지 않음",
    interval: "측정 간격(초)",
    intervalHelp: "이보다 길게 빈 구간을 '간격 초과'로 표시합니다.",
    clash: "{{a}}와 {{b}}가 같은 베드의 같은 항목을 채웁니다. 먼저 나온 값만 저장됩니다.",
    check: "검사하기",
    step3: "3. 검사 결과",
    total: {
      input: "읽은 줄",
      stored: "저장 대상",
      duplicate: "중복",
      conflict: "값 충돌",
      invalid: "형식 오류",
      unmapped: "베드 없음",
      out_of_range: "범위 밖",
      gaps: "간격 초과",
      zero_flow: "유량 0",
    },
    totalNote: "중복·충돌은 장치·항목·시각이 같은 기록으로, 먼저 나온 값을 남깁니다. 간격 초과와 유량 0은 표시만 하고 저장합니다.",
    issuesTitle: "확인할 줄 {{n}}개(중요한 것부터, 시각은 한국 시간)",
    issueRow: "줄",
    issueReason: "구분",
    issueWhat: "내용",
    reason: {
      invalid: "형식 오류",
      duplicate: "중복",
      conflict: "값 충돌",
      gap: "간격 초과",
      zero_flow: "유량 0",
      unmapped_device: "베드 없음",
      out_of_range: "범위 밖",
    },
    cause: {
      columns: "칸 수가 5개가 아닙니다",
      device: "장치 이름이 잘못되었습니다",
      unit_or_metric: "항목이나 단위가 맞지 않습니다",
      time: "시각 형식이 틀렸거나 시차가 없습니다",
      future_time: "미래 시각입니다(장비 시계 확인)",
      value: "값이 숫자가 아니거나 음수입니다",
    },
    serverChecking: "이미 저장된 기록과 비교하는 중…",
    serverSummary: "새로 저장 {{fresh}}줄 · 이미 있음 {{existing}}줄 · 거절 {{rejected}}줄. 같은 베드·시각의 항목은 한 줄로 저장됩니다.",
    nothingNew: "새로 저장할 기록이 없습니다.",
    save: "{{n}}줄 저장",
    saving: "저장 중… {{done}}/{{total}}",
    saved: "{{n}}줄을 저장했습니다.",
    savedBefore: "앞 묶음까지 {{n}}줄은 저장됐습니다. 다시 검사하면 남은 줄만 올릴 수 있습니다.",
    startOver: "처음부터",
    genericError: "요청을 처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요.",
  },
  en: {
    hubTitle: "Import sensor file",
    hubSub: "CSV exported from Araon or a controller",
    title: "Import sensor file",
    backAria: "Back to records",
    intro: "Check readings exported from Araon or an existing controller (light, circulation flow, nutrient temperature), then save them to your beds. These are past readings, so no alerts are sent.",
    loadFailed: "Couldn't load farms and beds.",
    retry: "Try again",
    noFarms: "You have no smart-farm farm to import into. Only farms you own can receive readings.",
    noBeds: "This farm has no beds. Add a bed on the farm screen first.",
    farm: "Farm",
    step1: "1. Choose a file",
    chooseFile: "Choose CSV file",
    fileHelp: "The file is checked on this device; only the readings to save are sent.",
    formatTitle: "File format",
    formatHelp: "The first line must be as below. Times need a UTC offset (+09:00); metric and unit are one of ppfd·umol/m2/s, flow·L/min, water_temp·degC.",
    headerMismatch: "The first line isn't time,device,metric,unit,value. Please check the file format.",
    parseFailed: "Couldn't read the file. Make sure it is a CSV file.",
    tooManyRows: "You can import up to {{max}} lines at once. Please split the file.",
    emptyFile: "The file has no readings.",
    filePreview: "Start of file",
    step2: "2. Match devices to beds",
    device: "Device in file",
    bed: "Farm365 bed",
    skip: "Don't import",
    interval: "Interval (seconds)",
    intervalHelp: "Gaps longer than this are flagged.",
    clash: "{{a}} and {{b}} fill the same item of the same bed. Only the first value is saved.",
    check: "Check",
    step3: "3. Check result",
    total: {
      input: "Lines read",
      stored: "To save",
      duplicate: "Duplicate",
      conflict: "Conflict",
      invalid: "Invalid",
      unmapped: "No bed",
      out_of_range: "Out of range",
      gaps: "Gaps",
      zero_flow: "Zero flow",
    },
    totalNote: "Duplicates and conflicts share device, metric and time; the first value is kept. Gaps and zero flow are only flagged and still saved.",
    issuesTitle: "{{n}} lines to check (most important first, Korea time)",
    issueRow: "Line",
    issueReason: "Type",
    issueWhat: "Detail",
    reason: {
      invalid: "Invalid",
      duplicate: "Duplicate",
      conflict: "Conflict",
      gap: "Gap",
      zero_flow: "Zero flow",
      unmapped_device: "No bed",
      out_of_range: "Out of range",
    },
    cause: {
      columns: "Not 5 columns",
      device: "Bad device name",
      unit_or_metric: "Metric or unit doesn't match",
      time: "Bad time or no UTC offset",
      future_time: "Time is in the future (check the device clock)",
      value: "Value isn't a number or is negative",
    },
    serverChecking: "Comparing with saved readings…",
    serverSummary: "New {{fresh}} · already saved {{existing}} · rejected {{rejected}}. Items of the same bed and time are saved as one line.",
    nothingNew: "Nothing new to save.",
    save: "Save {{n}} lines",
    saving: "Saving… {{done}}/{{total}}",
    saved: "Saved {{n}} lines.",
    savedBefore: "{{n}} lines from earlier batches were saved. Check again to upload only the rest.",
    startOver: "Start over",
    genericError: "Couldn't process the request. Please try again shortly.",
  },
  vi: {
    hubTitle: "Nhập tệp cảm biến",
    hubSub: "CSV xuất từ Araon hoặc bộ điều khiển",
    title: "Nhập tệp cảm biến",
    backAria: "Quay lại bản ghi",
    intro: "Kiểm tra số đo xuất từ Araon hoặc bộ điều khiển (ánh sáng, lưu lượng tuần hoàn, nhiệt độ dung dịch) rồi lưu vào luống. Đây là số đo cũ nên không gửi cảnh báo.",
    loadFailed: "Không tải được trang trại và luống.",
    retry: "Thử lại",
    noFarms: "Bạn không có trang trại thông minh để nhập. Chỉ trang trại của bạn mới nhận được số đo.",
    noBeds: "Trang trại này chưa có luống. Hãy thêm luống trước.",
    farm: "Trang trại",
    step1: "1. Chọn tệp",
    chooseFile: "Chọn tệp CSV",
    fileHelp: "Tệp được kiểm tra trên thiết bị này; chỉ gửi số đo cần lưu.",
    formatTitle: "Định dạng tệp",
    formatHelp: "Dòng đầu phải như dưới đây. Thời gian cần múi giờ (+09:00); chỉ số và đơn vị là ppfd·umol/m2/s, flow·L/min, water_temp·degC.",
    headerMismatch: "Dòng đầu không phải time,device,metric,unit,value. Hãy kiểm tra định dạng.",
    parseFailed: "Không đọc được tệp. Hãy kiểm tra đó là tệp CSV.",
    tooManyRows: "Mỗi lần chỉ nhập tối đa {{max}} dòng. Hãy chia nhỏ tệp.",
    emptyFile: "Tệp không có số đo.",
    filePreview: "Đầu tệp",
    step2: "2. Ghép thiết bị với luống",
    device: "Thiết bị trong tệp",
    bed: "Luống Farm365",
    skip: "Không nhập",
    interval: "Chu kỳ đo (giây)",
    intervalHelp: "Khoảng trống dài hơn sẽ được đánh dấu.",
    clash: "{{a}} và {{b}} cùng ghi một chỉ số của cùng luống. Chỉ lưu giá trị đầu tiên.",
    check: "Kiểm tra",
    step3: "3. Kết quả kiểm tra",
    total: {
      input: "Dòng đã đọc",
      stored: "Sẽ lưu",
      duplicate: "Trùng",
      conflict: "Xung đột",
      invalid: "Sai định dạng",
      unmapped: "Chưa có luống",
      out_of_range: "Ngoài phạm vi",
      gaps: "Khoảng trống",
      zero_flow: "Lưu lượng 0",
    },
    totalNote: "Trùng và xung đột có cùng thiết bị, chỉ số, thời gian; giữ giá trị đầu tiên. Khoảng trống và lưu lượng 0 chỉ được đánh dấu và vẫn lưu.",
    issuesTitle: "{{n}} dòng cần xem (quan trọng trước, giờ Hàn Quốc)",
    issueRow: "Dòng",
    issueReason: "Loại",
    issueWhat: "Chi tiết",
    reason: {
      invalid: "Sai định dạng",
      duplicate: "Trùng",
      conflict: "Xung đột",
      gap: "Khoảng trống",
      zero_flow: "Lưu lượng 0",
      unmapped_device: "Chưa có luống",
      out_of_range: "Ngoài phạm vi",
    },
    cause: {
      columns: "Không đủ 5 cột",
      device: "Tên thiết bị sai",
      unit_or_metric: "Chỉ số hoặc đơn vị không khớp",
      time: "Thời gian sai hoặc thiếu múi giờ",
      future_time: "Thời gian ở tương lai (kiểm tra đồng hồ thiết bị)",
      value: "Giá trị không phải số hoặc âm",
    },
    serverChecking: "Đang so với số đo đã lưu…",
    serverSummary: "Mới {{fresh}} · đã có {{existing}} · bị từ chối {{rejected}}. Các chỉ số cùng luống và thời gian được lưu thành một dòng.",
    nothingNew: "Không có số đo mới để lưu.",
    save: "Lưu {{n}} dòng",
    saving: "Đang lưu… {{done}}/{{total}}",
    saved: "Đã lưu {{n}} dòng.",
    savedBefore: "Đã lưu {{n}} dòng từ các lô trước. Kiểm tra lại để chỉ tải phần còn lại.",
    startOver: "Làm lại",
    genericError: "Không xử lý được yêu cầu. Vui lòng thử lại sau.",
  },
  id: {
    hubTitle: "Impor file sensor",
    hubSub: "CSV ekspor dari Araon atau pengendali",
    title: "Impor file sensor",
    backAria: "Kembali ke catatan",
    intro: "Periksa data ekspor dari Araon atau pengendali (cahaya, debit sirkulasi, suhu larutan), lalu simpan ke bedengan. Ini data lama, jadi tidak ada peringatan.",
    loadFailed: "Gagal memuat kebun dan bedengan.",
    retry: "Coba lagi",
    noFarms: "Tidak ada kebun pintar untuk diimpor. Hanya kebun milik Anda yang bisa menerima data.",
    noBeds: "Kebun ini belum punya bedengan. Tambahkan bedengan dulu.",
    farm: "Kebun",
    step1: "1. Pilih file",
    chooseFile: "Pilih file CSV",
    fileHelp: "File diperiksa di perangkat ini; hanya data yang disimpan yang dikirim.",
    formatTitle: "Format file",
    formatHelp: "Baris pertama harus seperti di bawah. Waktu perlu zona waktu (+09:00); metrik dan satuan salah satu dari ppfd·umol/m2/s, flow·L/min, water_temp·degC.",
    headerMismatch: "Baris pertama bukan time,device,metric,unit,value. Periksa format file.",
    parseFailed: "Gagal membaca file. Pastikan file CSV.",
    tooManyRows: "Maksimal {{max}} baris sekali impor. Bagi file-nya.",
    emptyFile: "File tidak berisi data.",
    filePreview: "Awal file",
    step2: "2. Cocokkan perangkat dengan bedengan",
    device: "Perangkat di file",
    bed: "Bedengan Farm365",
    skip: "Jangan impor",
    interval: "Interval (detik)",
    intervalHelp: "Jeda lebih lama dari ini ditandai.",
    clash: "{{a}} dan {{b}} mengisi metrik yang sama di bedengan yang sama. Hanya nilai pertama yang disimpan.",
    check: "Periksa",
    step3: "3. Hasil pemeriksaan",
    total: {
      input: "Baris dibaca",
      stored: "Akan disimpan",
      duplicate: "Duplikat",
      conflict: "Konflik",
      invalid: "Tidak valid",
      unmapped: "Tanpa bedengan",
      out_of_range: "Di luar rentang",
      gaps: "Jeda",
      zero_flow: "Debit 0",
    },
    totalNote: "Duplikat dan konflik punya perangkat, metrik, dan waktu yang sama; nilai pertama dipertahankan. Jeda dan debit 0 hanya ditandai dan tetap disimpan.",
    issuesTitle: "{{n}} baris untuk diperiksa (terpenting dulu, waktu Korea)",
    issueRow: "Baris",
    issueReason: "Jenis",
    issueWhat: "Rincian",
    reason: {
      invalid: "Tidak valid",
      duplicate: "Duplikat",
      conflict: "Konflik",
      gap: "Jeda",
      zero_flow: "Debit 0",
      unmapped_device: "Tanpa bedengan",
      out_of_range: "Di luar rentang",
    },
    cause: {
      columns: "Bukan 5 kolom",
      device: "Nama perangkat salah",
      unit_or_metric: "Metrik atau satuan tidak cocok",
      time: "Waktu salah atau tanpa zona waktu",
      future_time: "Waktu di masa depan (periksa jam perangkat)",
      value: "Nilai bukan angka atau negatif",
    },
    serverChecking: "Membandingkan dengan data tersimpan…",
    serverSummary: "Baru {{fresh}} · sudah ada {{existing}} · ditolak {{rejected}}. Metrik pada bedengan dan waktu yang sama disimpan sebagai satu baris.",
    nothingNew: "Tidak ada data baru untuk disimpan.",
    save: "Simpan {{n}} baris",
    saving: "Menyimpan… {{done}}/{{total}}",
    saved: "{{n}} baris disimpan.",
    savedBefore: "{{n}} baris dari batch sebelumnya tersimpan. Periksa lagi untuk mengunggah sisanya saja.",
    startOver: "Mulai ulang",
    genericError: "Permintaan gagal diproses. Coba lagi sebentar lagi.",
  },
}
