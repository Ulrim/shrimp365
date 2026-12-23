// 농업(스마트팜) 사전 — 일적산광량(DLI) 카드(components/agri/dashboard/dli-card.tsx, lib/agri-dli.ts).
import type { Locale } from "@/lib/i18n"

export interface AgriDliDict {
  title: string
  subtitle: string
  unit: string
  yesterday: string
  avg7: string
  avg7Days: string
  today: string
  todayNote: string
  noData: string
  partial: string
  target: string
  targetNone: string
  targetEdit: string
  targetMin: string
  targetMax: string
  targetSave: string
  targetClear: string
  targetInvalid: string
  targetHelp: string
  low: string
  ok: string
  high: string
  chartAria: string
  partialLegend: string
}

export const agriDli: Record<Locale, AgriDliDict> = {
  ko: {
    title: "일적산광량(DLI)",
    subtitle: "{{bed}} · 하루 동안 받은 빛의 양",
    unit: "mol/m²/일",
    yesterday: "어제",
    avg7: "최근 7일 평균",
    avg7Days: "온전한 날 {{n}}일",
    today: "오늘 지금까지",
    todayNote: "하루가 끝나야 어제·평균과 비교할 수 있습니다.",
    noData: "자료 없음",
    partial: "측정이 {{pct}}%만 있어 실제보다 낮을 수 있습니다.",
    target: "목표",
    targetNone: "목표를 정하면 모자라거나 넘칠 때 표시합니다.",
    targetEdit: "목표 정하기",
    targetMin: "최소",
    targetMax: "최대",
    targetSave: "저장",
    targetClear: "목표 지우기",
    targetInvalid: "0보다 크고 최소가 최대보다 작아야 합니다.",
    targetHelp: "작물·생육 단계에 맞는 범위를 넣으세요. 이 기기에만 저장됩니다.",
    low: "모자람",
    ok: "적정",
    high: "넘침",
    chartAria: "최근 8일 일적산광량 막대그래프",
    partialLegend: "옅은 막대 = 측정이 빠진 날",
  },
  en: {
    title: "Daily light integral (DLI)",
    subtitle: "{{bed}} · light received per day",
    unit: "mol/m²/day",
    yesterday: "Yesterday",
    avg7: "7-day average",
    avg7Days: "{{n}} complete days",
    today: "Today so far",
    todayNote: "Compare with yesterday and the average once the day ends.",
    noData: "No data",
    partial: "Only {{pct}}% measured — may be lower than actual.",
    target: "Target",
    targetNone: "Set a target to flag days that fall short or go over.",
    targetEdit: "Set target",
    targetMin: "Min",
    targetMax: "Max",
    targetSave: "Save",
    targetClear: "Clear target",
    targetInvalid: "Values must be above 0 and min below max.",
    targetHelp: "Enter a range for your crop and growth stage. Saved on this device only.",
    low: "Low",
    ok: "OK",
    high: "High",
    chartAria: "Bar chart of daily light integral over the last 8 days",
    partialLegend: "Faded bar = day with missing measurements",
  },
  vi: {
    title: "Tích lũy ánh sáng ngày (DLI)",
    subtitle: "{{bed}} · lượng ánh sáng nhận trong ngày",
    unit: "mol/m²/ngày",
    yesterday: "Hôm qua",
    avg7: "Trung bình 7 ngày",
    avg7Days: "{{n}} ngày đủ dữ liệu",
    today: "Hôm nay đến giờ",
    todayNote: "Hết ngày mới so được với hôm qua và trung bình.",
    noData: "Không có dữ liệu",
    partial: "Chỉ đo được {{pct}}% — có thể thấp hơn thực tế.",
    target: "Mục tiêu",
    targetNone: "Đặt mục tiêu để đánh dấu ngày thiếu hoặc thừa.",
    targetEdit: "Đặt mục tiêu",
    targetMin: "Tối thiểu",
    targetMax: "Tối đa",
    targetSave: "Lưu",
    targetClear: "Xóa mục tiêu",
    targetInvalid: "Giá trị phải lớn hơn 0 và tối thiểu nhỏ hơn tối đa.",
    targetHelp: "Nhập khoảng phù hợp với cây và giai đoạn. Chỉ lưu trên thiết bị này.",
    low: "Thiếu",
    ok: "Phù hợp",
    high: "Thừa",
    chartAria: "Biểu đồ cột DLI 8 ngày gần nhất",
    partialLegend: "Cột mờ = ngày thiếu số đo",
  },
  id: {
    title: "Integral cahaya harian (DLI)",
    subtitle: "{{bed}} · cahaya yang diterima per hari",
    unit: "mol/m²/hari",
    yesterday: "Kemarin",
    avg7: "Rata-rata 7 hari",
    avg7Days: "{{n}} hari lengkap",
    today: "Hari ini sejauh ini",
    todayNote: "Bandingkan dengan kemarin dan rata-rata setelah hari berakhir.",
    noData: "Tidak ada data",
    partial: "Hanya {{pct}}% terukur — bisa lebih rendah dari sebenarnya.",
    target: "Target",
    targetNone: "Tetapkan target untuk menandai hari yang kurang atau berlebih.",
    targetEdit: "Tetapkan target",
    targetMin: "Min",
    targetMax: "Maks",
    targetSave: "Simpan",
    targetClear: "Hapus target",
    targetInvalid: "Nilai harus di atas 0 dan min lebih kecil dari maks.",
    targetHelp: "Masukkan rentang untuk tanaman dan fase tumbuh. Hanya disimpan di perangkat ini.",
    low: "Kurang",
    ok: "Sesuai",
    high: "Berlebih",
    chartAria: "Grafik batang DLI 8 hari terakhir",
    partialLegend: "Batang pudar = hari dengan data hilang",
  },
}
