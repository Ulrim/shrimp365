"use client"

import { useState, useEffect, useCallback, useRef } from "react"
import { readSensorFaults } from "@/lib/sensor-faults"
import { MOCK_FARMS, MOCK_TANKS, MOCK_SENSOR_DEVICES, isTestAccount } from "@/lib/mock-data"
import { useAuth } from "@/lib/auth-context"
import { getFarms, getTanksByFarm, getAllTanks, createFarm, createTank, updateFarm, deleteFarm, updateTank, deleteTank, getSensorDevices, deleteSensorDevice, toggleSensorDevice, requestDeviceUpdate } from "@/lib/db"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Building2,
  Plus,
  MapPin,
  Layers,
  Fish,
  Droplets,
  Edit2,
  Trash2,
  CheckCircle,
  AlertCircle,
  XCircle,
  TrendingUp,
  Calendar,
  ShoppingCart,
  Wifi,
  WifiOff,
  CircleDashed,
  Cpu,
  ChevronDown,
  ChevronUp,
  Waves,
  Sprout,
  Box,
  AlertTriangle,
} from "lucide-react"
import Link from "next/link"
import { formatDate, computeCycleDay } from "@/lib/utils"
import type { SensorDevice } from "@/types"
import type { Dict } from "@/lib/i18n"
import { PairDeviceDialog, PairTriggerButton } from "@/components/sensors/pair-device-dialog"
import { DeviceLocationButton } from "@/components/sensors/device-location-button"
import { PairDeepLink } from "@/components/sensors/pair-deeplink"
import { FreshnessBadge } from "@/components/sensors/freshness-badge"
import { useNow } from "@/lib/use-now"
import { tankDisplayStatus, type Freshness, type TankDisplayStatus } from "@/lib/device-offline"
import { loadTankSignals, signalFreshness, NO_SIGNALS, type TankSignals } from "@/lib/tank-signals"
import { CoordinateField } from "@/components/farms/coordinate-field"
import { FarmMap } from "@/components/farms/farm-map"
import { useT } from "@/lib/i18n-context"
import { AddressSearch } from "@/components/ui/address-search"
import type { Farm, Tank } from "@/types"

/** 이 화면은 새우 전용이다(농업은 components/agri/agri-farms-view.tsx). 혼합 계정의
 *  수경재배 농장·베드는 여기서 걸러 낸다 — 유형을 스마트팜으로 바꿔 저장하면 목록에서
 *  사라지고 토스트 한 줄이 어디로 갔는지 알려 준다. 값이 없으면 새우로 본다. */
const isShrimp = (x: { farm_type?: "shrimp" | "agriculture" | null }) => (x.farm_type ?? "shrimp") !== "agriculture"

// 수조 형태는 DB 에 한국어 값("노지" 등)으로 저장되므로 값은 그대로 두고
// 화면 표기만 사전에서 가져온다.
type TankType = "노지" | "실내" | "반실내"
function tankTypeLabel(t: Dict, type: TankType): string {
  switch (type) {
    case "노지":   return t.farmsX.tankTypeOutdoor
    case "실내":   return t.farmsX.tankTypeIndoor
    case "반실내": return t.farmsX.tankTypeSemiIndoor
  }
}

// ─── Status meta ────────────────────────────────────────────────────────────

function useStatusMeta() {
  const { t } = useT()
  const STATUS_META: Record<
    Tank["status"],
    { label: string; dot: string; text: string; bg: string; border: string; icon: React.ReactNode }
  > = {
    active: {
      label: t.dashboard.normal,
      dot: "bg-emerald-500",
      text: "text-emerald-500",
      bg: "bg-emerald-500/10",
      border: "border-emerald-500/20",
      icon: <CheckCircle className="w-3.5 h-3.5 text-emerald-500" />,
    },
    warning: {
      label: t.dashboard.warning,
      dot: "bg-amber-500",
      text: "text-amber-500",
      bg: "bg-amber-500/10",
      border: "border-amber-500/20",
      icon: <AlertCircle className="w-3.5 h-3.5 text-amber-500" />,
    },
    danger: {
      label: t.dashboard.danger,
      dot: "bg-red-500",
      text: "text-red-500",
      bg: "bg-red-500/10",
      border: "border-red-500/20",
      icon: <XCircle className="w-3.5 h-3.5 text-red-500" />,
    },
    inactive: {
      label: t.farms.tankStatusInactive,
      dot: "bg-muted-foreground",
      text: "text-muted-foreground",
      bg: "bg-muted",
      border: "border-border",
      icon: <CheckCircle className="w-3.5 h-3.5 text-muted-foreground" />,
    },
  }
  return STATUS_META
}

// ─── Farm Type Picker ────────────────────────────────────────────────────────
// 온보딩 Step 1 과 같은 유형 2택 카드(수아 시안 6-1) — Add/Edit 농장 폼 공용.

type FarmType = "shrimp" | "agriculture"

function FarmTypePicker({ value, onChange }: { value: FarmType; onChange: (v: FarmType) => void }) {
  const { t } = useT()
  const CARDS = [
    { type: "shrimp" as const, Icon: Waves, label: t.onboarding.farmTypeShrimp, desc: t.onboarding.farmTypeShrimpDesc },
    { type: "agriculture" as const, Icon: Sprout, label: t.onboarding.farmTypeAgri, desc: t.onboarding.farmTypeAgriDesc },
  ]
  return (
    <div className="space-y-1.5">
      <Label className="text-muted-foreground text-sm">{t.onboarding.farmTypeLabel}</Label>
      <div className="grid grid-cols-2 gap-3" role="group" aria-label={t.onboarding.farmTypeLabel}>
        {CARDS.map(({ type, Icon, label, desc }) => (
          <button
            key={type}
            type="button"
            onClick={() => onChange(type)}
            aria-pressed={value === type}
            className={`min-h-[44px] rounded-xl border p-3 text-left transition-all
              ${value === type
                ? "border-ocean-500 bg-ocean-500/5 ring-1 ring-ocean-500/40"
                : "border-border bg-muted/50 hover:border-ocean-300"}`}
          >
            <Icon className={`w-5 h-5 mb-1.5 ${value === type ? "text-ocean-600" : "text-muted-foreground"}`} aria-hidden="true" />
            <p className="text-sm font-semibold text-foreground">{label}</p>
            <p className="text-xs text-muted-foreground mt-0.5">{desc}</p>
          </button>
        ))}
      </div>
    </div>
  )
}

// ─── Add Farm Dialog ─────────────────────────────────────────────────────────

/** 유형 2택 아래 한 줄 — 스마트팜을 고르면 이 농장은 저장 뒤 스마트팜 화면(Farm365)으로 간다. */
function AgriTypeNote({ farmType }: { farmType: FarmType }) {
  const { t } = useT()
  if (farmType !== "agriculture") return null
  return <p className="text-xs text-muted-foreground">{t.farmsX.managedInFarm365}</p>
}

function AddFarmDialog({ onSuccess }: { onSuccess: (farmType: FarmType) => void }) {
  const { t } = useT()
  const [open, setOpen] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState({ name: "", location: "", owner_name: "", area: "" })
  const [farmType, setFarmType] = useState<FarmType>("shrimp")
  const [coords, setCoords] = useState<{ lat: number | null; lon: number | null }>({ lat: null, lon: null })

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError(null)
    try {
      await createFarm({
        name: form.name,
        location: form.location,
        owner_name: form.owner_name,
        area: parseFloat(form.area),
        latitude: coords.lat,
        longitude: coords.lon,
        // 새우(기본)는 DB DEFAULT 에 맡긴다 — 마이그레이션 전 DB 에서도 등록이 막히지 않는다.
        ...(farmType === "agriculture" ? { farm_type: farmType } : {}),
      })
      setSubmitted(true)
      onSuccess(farmType)
    } catch (err) {
      const msg = err instanceof Error ? err.message : t.farmsX.saveFailed
      setError(msg)
    } finally {
      setSaving(false)
    }
  }

  function handleOpenChange(v: boolean) {
    setOpen(v)
    if (!v) {
      setSubmitted(false)
      setError(null)
      setForm({ name: "", location: "", owner_name: "", area: "" })
      setFarmType("shrimp")
    }
  }

  return (
    <>
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button size="sm" className="bg-ocean-500 hover:bg-ocean-600 text-white gap-1.5 min-h-[44px]">
          <Plus className="w-4 h-4" /> {t.farms.addFarm}
        </Button>
      </DialogTrigger>
      <DialogContent className="bg-card border-border text-foreground max-w-[95vw] sm:max-w-md w-full">
        <DialogHeader>
          <DialogTitle className="text-foreground flex items-center gap-2">
            <Building2 className="w-5 h-5 text-ocean-500" /> {t.farms.addFarm}
          </DialogTitle>
          <DialogDescription className="text-muted-foreground">
            {t.farms.subtitle}
          </DialogDescription>
        </DialogHeader>

        {submitted ? (
          <div className="py-8 flex flex-col items-center gap-3 text-center">
            <div className="w-14 h-14 rounded-full bg-emerald-500/15 flex items-center justify-center">
              <CheckCircle className="w-7 h-7 text-emerald-500" />
            </div>
            <p className="text-foreground font-semibold text-lg">{t.farms.farmCreated}</p>
            <p className="text-muted-foreground text-sm">
              <span className="text-foreground font-medium">{form.name || t.farms.addFarm}</span>
            </p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4 py-2">
            {error && (
              <p className="text-sm text-red-500 bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2">{error}</p>
            )}
            <FarmTypePicker value={farmType} onChange={setFarmType} />
            <AgriTypeNote farmType={farmType} />
            <div className="space-y-1.5">
              <Label htmlFor="farm-name" className="text-muted-foreground text-sm">{t.farms.farmName} *</Label>
              <Input
                id="farm-name"
                placeholder={t.farms.farmNamePlaceholder}
                className="bg-muted border-border text-foreground placeholder:text-muted-foreground focus-visible:ring-ocean-500/50"
                value={form.name}
                onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="farm-location" className="text-muted-foreground text-sm">{t.farms.location} *</Label>
              <AddressSearch
                id="farm-location"
                value={form.location}
                onChange={addr => setForm(f => ({ ...f, location: addr }))}
                // 좌표 칸이 비어 있을 때만 검색 결과 좌표로 채운다(농가가 넣은 좌표는 덮지 않는다).
                onPickCoords={(lat, lon) => setCoords(c => (c.lat == null && c.lon == null ? { lat, lon } : c))}
                placeholder={t.farms.locationPlaceholder}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="farm-owner" className="text-muted-foreground text-sm">{t.farms.ownerName}</Label>
              <Input
                id="farm-owner"
                placeholder={t.farms.ownerNamePlaceholder}
                className="bg-muted border-border text-foreground placeholder:text-muted-foreground focus-visible:ring-ocean-500/50"
                value={form.owner_name}
                onChange={e => setForm(f => ({ ...f, owner_name: e.target.value }))}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="farm-area" className="text-muted-foreground text-sm">{t.farms.area} ({t.farms.areaUnit})</Label>
              <Input
                id="farm-area"
                type="number"
                placeholder={t.farmsX.areaPlaceholder}
                min={1}
                className="bg-muted border-border text-foreground placeholder:text-muted-foreground focus-visible:ring-ocean-500/50"
                value={form.area}
                onChange={e => setForm(f => ({ ...f, area: e.target.value }))}
                required
              />
            </div>
            <CoordinateField
              latitude={coords.lat}
              longitude={coords.lon}
              onChange={(lat, lon) => setCoords({ lat, lon })}
            />
            <DialogFooter className="pt-2">
              <Button
                type="button"
                variant="outline"
                className="border-border text-muted-foreground hover:bg-accent w-full sm:w-auto"
                onClick={() => handleOpenChange(false)}
              >
                {t.common.cancel}
              </Button>
              <Button type="submit" disabled={saving} className="bg-ocean-500 hover:bg-ocean-600 text-white w-full sm:w-auto">
                {saving ? (
                  <span className="flex items-center gap-2">
                    <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    {t.farms.saving}
                  </span>
                ) : t.common.add}
              </Button>
            </DialogFooter>
          </form>
        )}

        {submitted && (
          <DialogFooter>
            <Button
              className="bg-ocean-500 hover:bg-ocean-600 text-white w-full"
              onClick={() => handleOpenChange(false)}
            >
              {t.common.close}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
    </>
  )
}

// ─── Add Tank Dialog ─────────────────────────────────────────────────────────

function AddTankDialog({ farm, onSuccess }: { farm: Farm; onSuccess: () => void }) {
  const { t } = useT()
  const [open, setOpen] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const initialForm = { name: "", volume: "", density: "", stocking_date: "", harvest_date: "", tank_type: "노지" as "노지" | "실내" | "반실내" }
  const [form, setForm] = useState(initialForm)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const volume = parseFloat(form.volume) || 0
    const density = parseFloat(form.density) || 0
    if (!form.name.trim()) { setError(t.farmsX.tankNameRequired); return }
    if (volume <= 0 || volume > 100000) { setError(t.farmsX.volumeRange); return }
    if (density < 0 || density > 10000) { setError(t.farmsX.densityRange); return }
    setSaving(true)
    setError(null)
    try {
      const cycleDay = form.stocking_date ? computeCycleDay(form.stocking_date) : 0
      await createTank({
        farm_id: farm.id,
        name: form.name.trim(),
        tank_type: form.tank_type,
        volume,
        stocking_density: density,
        shrimp_count: Math.round(volume * density),
        cycle_day: cycleDay,
        stocking_date: form.stocking_date || null,
        harvest_date: form.harvest_date || null,
      })
      setSubmitted(true)
      onSuccess()
    } catch (err) {
      const msg = err instanceof Error ? err.message : t.farmsX.saveFailed
      setError(msg)
    } finally {
      setSaving(false)
    }
  }

  function handleOpenChange(v: boolean) {
    setOpen(v)
    if (!v) {
      setSubmitted(false)
      setError(null)
      setForm(initialForm)
    }
  }

  return (
    <>
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" className="border-border text-muted-foreground hover:bg-accent gap-1.5 min-h-[44px]">
          <Plus className="w-4 h-4" /> {t.farms.addTank}
        </Button>
      </DialogTrigger>
      <DialogContent className="bg-card border-border text-foreground max-w-[95vw] sm:max-w-md w-full">
        <DialogHeader>
          <DialogTitle className="text-foreground flex items-center gap-2">
            <Droplets className="w-5 h-5 text-teal-500" /> {t.farms.addTank}
          </DialogTitle>
          <DialogDescription className="text-muted-foreground">
            {farm.name}
          </DialogDescription>
        </DialogHeader>

        {submitted ? (
          <div className="py-8 flex flex-col items-center gap-3 text-center">
            <div className="w-14 h-14 rounded-full bg-emerald-500/15 flex items-center justify-center">
              <CheckCircle className="w-7 h-7 text-emerald-500" />
            </div>
            <p className="text-foreground font-semibold text-lg">{t.farms.tankCreated}</p>
            <p className="text-muted-foreground text-sm">
              <span className="text-foreground font-medium">{form.name || t.farms.addTank}</span>
            </p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4 py-2">
            {error && (
              <p className="text-sm text-red-500 bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2">{error}</p>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="tank-name" className="text-muted-foreground text-sm">{t.farms.tankName} *</Label>
              <Input
                id="tank-name"
                placeholder={t.farms.tankNamePlaceholder}
                className="bg-muted border-border text-foreground placeholder:text-muted-foreground focus-visible:ring-ocean-500/50"
                value={form.name}
                onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-muted-foreground text-sm">{t.common.type}</Label>
              <div className="flex gap-2">
                {(["노지", "실내", "반실내"] as const).map(type => (
                  <button
                    key={type}
                    type="button"
                    onClick={() => setForm(f => ({ ...f, tank_type: type }))}
                    className={`flex-1 h-9 rounded-lg text-xs font-medium border transition-all
                      ${form.tank_type === type
                        ? "bg-ocean-500 border-ocean-500 text-white"
                        : "bg-muted border-border text-muted-foreground hover:bg-accent"
                      }`}
                  >
                    {tankTypeLabel(t, type)}
                  </button>
                ))}
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="tank-volume" className="text-muted-foreground text-sm">{t.farms.tankVolume} ({t.farms.tankVolumeUnit}) *</Label>
              <Input
                id="tank-volume"
                type="number"
                placeholder={t.farmsX.volumePlaceholder}
                min={1}
                className="bg-muted border-border text-foreground placeholder:text-muted-foreground focus-visible:ring-ocean-500/50"
                value={form.volume}
                onChange={e => setForm(f => ({ ...f, volume: e.target.value }))}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="tank-density" className="text-muted-foreground text-sm">{t.farms.tankDensity} ({t.farms.tankDensityUnit}) *</Label>
              <Input
                id="tank-density"
                type="number"
                placeholder={t.farmsX.densityPlaceholder}
                min={1}
                className="bg-muted border-border text-foreground placeholder:text-muted-foreground focus-visible:ring-ocean-500/50"
                value={form.density}
                onChange={e => setForm(f => ({ ...f, density: e.target.value }))}
                required
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="tank-stocking" className="text-muted-foreground text-sm">{t.production.stockingDate}</Label>
                <Input
                  id="tank-stocking"
                  type="date"
                  className="bg-muted border-border text-foreground focus-visible:ring-ocean-500/50"
                  value={form.stocking_date}
                  onChange={e => setForm(f => ({ ...f, stocking_date: e.target.value }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tank-harvest" className="text-muted-foreground text-sm">{t.farmsX.plannedHarvestDate}</Label>
                <Input
                  id="tank-harvest"
                  type="date"
                  className="bg-muted border-border text-foreground focus-visible:ring-ocean-500/50"
                  value={form.harvest_date}
                  onChange={e => setForm(f => ({ ...f, harvest_date: e.target.value }))}
                />
              </div>
            </div>
            <DialogFooter className="pt-2">
              <Button
                type="button"
                variant="outline"
                className="border-border text-muted-foreground hover:bg-accent w-full sm:w-auto"
                onClick={() => handleOpenChange(false)}
              >
                {t.common.cancel}
              </Button>
              <Button type="submit" disabled={saving} className="bg-teal-600 hover:bg-teal-700 text-white w-full sm:w-auto">
                {saving ? (
                  <span className="flex items-center gap-2">
                    <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    {t.farms.saving}
                  </span>
                ) : t.common.add}
              </Button>
            </DialogFooter>
          </form>
        )}

        {submitted && (
          <DialogFooter>
            <Button
              className="bg-teal-600 hover:bg-teal-700 text-white w-full"
              onClick={() => handleOpenChange(false)}
            >
              {t.common.close}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
    </>
  )
}

// ─── Edit Farm Dialog ────────────────────────────────────────────────────────

function EditFarmDialog({ farm, onSuccess }: { farm: Farm; onSuccess: (result: { movedToAgri: boolean }) => void }) {
  const { t } = useT()
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState({ name: farm.name, location: farm.location, owner_name: farm.owner_name ?? "", area: String(farm.area) })
  const [farmType, setFarmType] = useState<FarmType>(farm.farm_type ?? "shrimp")
  const [coords, setCoords] = useState<{ lat: number | null; lon: number | null }>({ lat: farm.latitude, lon: farm.longitude })

  useEffect(() => {
    if (open) {
      setForm({ name: farm.name, location: farm.location, owner_name: farm.owner_name ?? "", area: String(farm.area) })
      setFarmType(farm.farm_type ?? "shrimp")
      setCoords({ lat: farm.latitude, lon: farm.longitude })
    }
  }, [open, farm])

  const typeChanged = farmType !== (farm.farm_type ?? "shrimp")

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError(null)
    try {
      await updateFarm(farm.id, {
        name: form.name, location: form.location, owner_name: form.owner_name,
        area: parseFloat(form.area) || 0, latitude: coords.lat, longitude: coords.lon,
        // 유형은 바뀐 경우에만 싣는다 — 마이그레이션 전 DB 에서 기존 새우 계정의
        // 농장 수정이 "없는 컬럼" 오류로 막히면 안 된다.
        ...(typeChanged ? { farm_type: farmType } : {}),
      })
      setOpen(false)
      onSuccess({ movedToAgri: typeChanged && farmType === "agriculture" })
    } catch (err) {
      setError(err instanceof Error ? err.message : t.journalX.updateFailed)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button className="p-2 min-h-[44px] min-w-[44px] rounded-lg hover:bg-accent text-muted-foreground hover:text-foreground transition-colors flex items-center justify-center" title={t.farms.editFarm} aria-label={t.farms.editFarm}>
          <Edit2 className="w-3.5 h-3.5" />
        </button>
      </DialogTrigger>
      <DialogContent className="bg-card border-border text-foreground max-w-[95vw] sm:max-w-md w-full">
        <DialogHeader>
          <DialogTitle className="text-foreground flex items-center gap-2">
            <Edit2 className="w-4 h-4 text-ocean-500" /> {t.farms.editFarm}
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4 mt-2">
          <FarmTypePicker value={farmType} onChange={setFarmType} />
          <AgriTypeNote farmType={farmType} />
          <div className="space-y-2">
            <Label className="text-muted-foreground">{t.farms.farmName} *</Label>
            <Input value={form.name} onChange={e => setForm(p => ({ ...p, name: e.target.value }))} required className="bg-muted border-border text-foreground" />
          </div>
          <div className="space-y-2">
            <Label className="text-muted-foreground">{t.farms.location}</Label>
            <AddressSearch
              value={form.location}
              onChange={addr => setForm(p => ({ ...p, location: addr }))}
              // 좌표 칸이 비어 있을 때만 검색 결과 좌표로 채운다(농가가 넣은 좌표는 덮지 않는다).
              onPickCoords={(lat, lon) => setCoords(c => (c.lat == null && c.lon == null ? { lat, lon } : c))}
              placeholder={t.farms.locationPlaceholder}
            />
          </div>
          <div className="space-y-2">
            <Label className="text-muted-foreground">{t.farms.ownerName}</Label>
            <Input value={form.owner_name} onChange={e => setForm(p => ({ ...p, owner_name: e.target.value }))} placeholder={t.farms.ownerNamePlaceholder} className="bg-muted border-border text-foreground placeholder:text-muted-foreground" />
          </div>
          <div className="space-y-2">
            <Label className="text-muted-foreground">{t.farms.area} ({t.farms.areaUnit})</Label>
            <Input type="number" value={form.area} onChange={e => setForm(p => ({ ...p, area: e.target.value }))} className="bg-muted border-border text-foreground" />
          </div>
          <CoordinateField
            latitude={coords.lat}
            longitude={coords.lon}
            onChange={(lat, lon) => setCoords({ lat, lon })}
          />
          {error && <p className="text-sm text-red-500">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)} className="border-border text-muted-foreground w-full sm:w-auto">{t.common.cancel}</Button>
            <Button type="submit" disabled={saving} className="bg-ocean-500 hover:bg-ocean-600 text-white w-full sm:w-auto">
              {saving ? t.farms.saving : t.common.save}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// ─── Delete Farm Dialog ───────────────────────────────────────────────────────

function DeleteFarmDialog({ farm, onSuccess }: { farm: Farm; onSuccess: () => void }) {
  const { t } = useT()
  const [open, setOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleDelete() {
    setDeleting(true)
    setError(null)
    try {
      await deleteFarm(farm.id)
      setOpen(false)
      onSuccess()
    } catch (err) {
      setError(err instanceof Error ? err.message : t.farmsX.deleteFailed)
    } finally {
      setDeleting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button className="p-2 min-h-[44px] min-w-[44px] rounded-lg hover:bg-red-500/15 text-muted-foreground hover:text-red-500 transition-colors flex items-center justify-center" title={t.farms.deleteFarm} aria-label={t.farms.deleteFarm}>
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </DialogTrigger>
      <DialogContent className="bg-card border-border text-foreground max-w-[95vw] sm:max-w-sm w-full">
        <DialogHeader>
          <DialogTitle className="text-foreground flex items-center gap-2">
            <Trash2 className="w-4 h-4 text-red-500" /> {t.farms.deleteFarm}
          </DialogTitle>
          <DialogDescription className="text-muted-foreground">
            <strong className="text-foreground">{farm.name}</strong> — {t.farms.deleteFarmConfirm}
          </DialogDescription>
        </DialogHeader>
        {error && <p className="text-sm text-red-500 mt-2">{error}</p>}
        <DialogFooter className="mt-4">
          <Button variant="outline" onClick={() => setOpen(false)} className="border-border text-muted-foreground w-full sm:w-auto">{t.common.cancel}</Button>
          <Button onClick={handleDelete} disabled={deleting} className="bg-red-600 hover:bg-red-700 text-white w-full sm:w-auto">
            {deleting ? t.farms.saving : t.common.delete}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Edit Tank Dialog ─────────────────────────────────────────────────────────

function EditTankDialog({ tank, onSuccess }: { tank: Tank; onSuccess: () => void }) {
  const { t } = useT()
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState({
    name: tank.name,
    volume: String(tank.volume),
    density: String(tank.stocking_density),
    stocking_date: tank.stocking_date ?? "",
    harvest_date: tank.harvest_date ?? "",
    status: tank.status,
    tank_type: (tank.tank_type ?? "노지") as "노지" | "실내" | "반실내",
  })

  useEffect(() => {
    if (open) {
      setForm({
        name: tank.name,
        volume: String(tank.volume),
        density: String(tank.stocking_density),
        stocking_date: tank.stocking_date ?? "",
        harvest_date: tank.harvest_date ?? "",
        status: tank.status,
        tank_type: (tank.tank_type ?? "노지") as "노지" | "실내" | "반실내",
      })
    }
  }, [open, tank])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError(null)
    try {
      const volume = parseFloat(form.volume) || 0
      const density = parseFloat(form.density) || 0
      const cycleDay = form.stocking_date ? computeCycleDay(form.stocking_date) : tank.cycle_day
      await updateTank(tank.id, {
        name: form.name,
        tank_type: form.tank_type,
        volume,
        stocking_density: density,
        shrimp_count: Math.round(volume * density),
        cycle_day: cycleDay,
        stocking_date: form.stocking_date || null,
        harvest_date: form.harvest_date || null,
        status: form.status as Tank["status"],
      })
      setOpen(false)
      onSuccess()
    } catch (err) {
      setError(err instanceof Error ? err.message : t.journalX.updateFailed)
    } finally {
      setSaving(false)
    }
  }

  const STATUS_OPTIONS: { value: Tank["status"]; label: string; color: string }[] = [
    { value: "active",   label: t.dashboard.normal,        color: "text-emerald-500" },
    { value: "warning",  label: t.dashboard.warning,       color: "text-amber-500" },
    { value: "danger",   label: t.dashboard.danger,        color: "text-red-500" },
    { value: "inactive", label: t.farms.tankStatusInactive, color: "text-muted-foreground" },
  ]

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button className="p-2 min-h-[44px] min-w-[44px] rounded-lg hover:bg-accent text-muted-foreground hover:text-foreground transition-colors flex items-center justify-center" title={t.farms.editTank} aria-label={t.farms.editTank}>
          <Edit2 className="w-3.5 h-3.5" />
        </button>
      </DialogTrigger>
      <DialogContent className="bg-card border-border text-foreground max-w-[95vw] sm:max-w-md w-full">
        <DialogHeader>
          <DialogTitle className="text-foreground flex items-center gap-2">
            <Edit2 className="w-4 h-4 text-teal-500" /> {t.farms.editTank}
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4 mt-2">
          <div className="space-y-2">
            <Label className="text-muted-foreground">{t.farms.tankName} *</Label>
            <Input value={form.name} onChange={e => setForm(p => ({ ...p, name: e.target.value }))} required className="bg-muted border-border text-foreground placeholder:text-muted-foreground" />
          </div>
          <div className="space-y-2">
            <Label className="text-muted-foreground">{t.common.type}</Label>
            <div className="flex gap-2">
              {(["노지", "실내", "반실내"] as const).map(type => (
                <button
                  key={type}
                  type="button"
                  onClick={() => setForm(p => ({ ...p, tank_type: type }))}
                  className={`flex-1 h-9 rounded-lg text-xs font-medium border transition-all
                    ${form.tank_type === type
                      ? "bg-ocean-500 border-ocean-500 text-white"
                      : "bg-muted border-border text-muted-foreground hover:bg-accent"
                    }`}
                >
                  {tankTypeLabel(t, type)}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label className="text-muted-foreground">{t.farms.tankVolume} ({t.farms.tankVolumeUnit})</Label>
              <Input type="number" value={form.volume} onChange={e => setForm(p => ({ ...p, volume: e.target.value }))} className="bg-muted border-border text-foreground" />
            </div>
            <div className="space-y-2">
              <Label className="text-muted-foreground">{t.farms.tankDensity} ({t.farms.tankDensityUnit})</Label>
              <Input type="number" value={form.density} onChange={e => setForm(p => ({ ...p, density: e.target.value }))} className="bg-muted border-border text-foreground" />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label className="text-muted-foreground">{t.production.stockingDate}</Label>
              <Input type="date" value={form.stocking_date} onChange={e => setForm(p => ({ ...p, stocking_date: e.target.value }))} className="bg-muted border-border text-foreground" />
            </div>
            <div className="space-y-2">
              <Label className="text-muted-foreground">{t.farmsX.plannedHarvestDate}</Label>
              <Input type="date" value={form.harvest_date} onChange={e => setForm(p => ({ ...p, harvest_date: e.target.value }))} className="bg-muted border-border text-foreground" />
            </div>
          </div>
          <div className="space-y-2">
            <Label className="text-muted-foreground">{t.common.status}</Label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {STATUS_OPTIONS.map(opt => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setForm(p => ({ ...p, status: opt.value }))}
                  aria-label={`${t.farmsX.tankStatusAria}: ${opt.label}`}
                  aria-pressed={form.status === opt.value}
                  className={`py-1.5 min-h-[44px] rounded-lg text-xs font-medium border transition-colors ${
                    form.status === opt.value
                      ? `${opt.color} border-current bg-current/10`
                      : "text-muted-foreground border-border hover:border-border/60"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">{t.farmsX.statusAutoNote}</p>
          </div>
          {error && <p className="text-sm text-red-500">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)} className="border-border text-muted-foreground w-full sm:w-auto">{t.common.cancel}</Button>
            <Button type="submit" disabled={saving} className="bg-teal-600 hover:bg-teal-700 text-white w-full sm:w-auto">
              {saving ? t.farms.saving : t.common.save}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// ─── Delete Tank Dialog ───────────────────────────────────────────────────────

function DeleteTankDialog({ tank, onSuccess }: { tank: Tank; onSuccess: () => void }) {
  const { t } = useT()
  const [open, setOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleDelete() {
    setDeleting(true)
    setError(null)
    try {
      await deleteTank(tank.id)
      setOpen(false)
      onSuccess()
    } catch (err) {
      setError(err instanceof Error ? err.message : t.farmsX.deleteFailed)
    } finally {
      setDeleting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button className="p-2 min-h-[44px] min-w-[44px] rounded-lg hover:bg-red-500/15 text-muted-foreground hover:text-red-500 transition-colors flex items-center justify-center" title={t.farms.deleteTank} aria-label={t.farms.deleteTank}>
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </DialogTrigger>
      <DialogContent className="bg-card border-border text-foreground max-w-[95vw] sm:max-w-sm w-full">
        <DialogHeader>
          <DialogTitle className="text-foreground flex items-center gap-2">
            <Trash2 className="w-4 h-4 text-red-500" /> {t.farms.deleteTank}
          </DialogTitle>
          <DialogDescription className="text-muted-foreground">
            <strong className="text-foreground">{tank.name}</strong> — {t.farms.deleteTankConfirm}
          </DialogDescription>
        </DialogHeader>
        {error && <p className="text-sm text-red-500 mt-2">{error}</p>}
        <DialogFooter className="mt-4">
          <Button variant="outline" onClick={() => setOpen(false)} className="border-border text-muted-foreground w-full sm:w-auto">{t.common.cancel}</Button>
          <Button onClick={handleDelete} disabled={deleting} className="bg-red-600 hover:bg-red-700 text-white w-full sm:w-auto">
            {deleting ? t.farms.saving : t.common.delete}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Device Section ───────────────────────────────────────────────────────────

function DeviceSection({ tank, refreshKey = 0, onDevicesChanged }: {
  tank: import("@/types").Tank
  /** 값이 바뀌면 기기 목록을 다시 읽는다 — 딥링크 연결창(PairDeepLink)에서 연결했을 때. */
  refreshKey?: number
  /** 기기를 연결·끄기·삭제했을 때 — 화면이 수조의 수신 상태(측정 전·수신 끊김)를 다시 읽는다. */
  onDevicesChanged?: () => void
}) {
  const { user } = useAuth()
  const { t } = useT()
  const [devices, setDevices] = useState<SensorDevice[]>([])
  const [expanded, setExpanded] = useState(false)
  const [loading, setLoading] = useState(false)
  // 기기 목록을 한 번이라도 읽었는가. 읽기 전에는 "기기 없음"으로 단정하지 않는다 —
  // 기기가 있는 수조에 연결 버튼이 깜빡 떴다 사라지면 안 된다.
  const [loaded, setLoaded] = useState(false)
  // 연결창 — 버튼 자리는 기기 수에 따라 바뀌지만 창은 하나다(아래 설명).
  const [pairOpen, setPairOpen] = useState(false)
  // 휴지통은 바로 지우지 않고 한 번 묻는다 — 바로 옆이 켜기/끄기 버튼이라 잘못 누르기 쉽고,
  // 지우면 기기를 처음부터 다시 연결해야 한다.
  const [pendingDelete, setPendingDelete] = useState<SensorDevice | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [toggleError, setToggleError] = useState<string | null>(null)
  // 배포된 최신 버전. 정적 파일이라 로그인 없이도 읽힌다.
  const [latest, setLatest] = useState<string | null>(null)

  useEffect(() => {
    if (!expanded || latest !== null) return
    fetch("/updates/manifest.json")
      .then(r => (r.ok ? r.json() : null))
      .then(m => setLatest(typeof m?.latest === "string" ? m.latest : ""))
      .catch(() => setLatest(""))
  }, [expanded, latest])

  function timeSince(iso: string | null) {
    if (!iso) return t.farmsX.notConnected
    const diff = Date.now() - new Date(iso).getTime()
    const mins = Math.floor(diff / 60000)
    if (mins < 1) return t.time.justNow
    if (mins < 60) return t.time.minutesAgo.replace("{{n}}", String(mins))
    const hrs = Math.floor(mins / 60)
    if (hrs < 24) return t.time.hoursAgo.replace("{{n}}", String(hrs))
    return t.time.daysAgo.replace("{{n}}", String(Math.floor(hrs / 24)))
  }

  async function loadDevices() {
    setLoading(true)
    try {
      const mock = isTestAccount(user?.email)
      const data = await getSensorDevices(tank.id)
      if (data.length > 0) {
        setDevices(data)
      } else if (mock) {
        setDevices(MOCK_SENSOR_DEVICES.filter(d => d.tank_id === tank.id))
      } else {
        setDevices([])
      }
    } catch {
      if (isTestAccount(user?.email)) {
        setDevices(MOCK_SENSOR_DEVICES.filter(d => d.tank_id === tank.id))
      }
    } finally {
      setLoading(false)
      setLoaded(true)
    }
  }

  useEffect(() => {
    loadDevices()
  }, [tank.id, refreshKey]) // eslint-disable-line react-hooks/exhaustive-deps

  async function confirmDelete() {
    if (!pendingDelete) return
    const id = pendingDelete.id
    setDeleting(true)
    setDeleteError(null)
    try {
      await deleteSensorDevice(id)
      setDevices(prev => prev.filter(d => d.id !== id))
      setPendingDelete(null)
      onDevicesChanged?.()
    } catch {
      setDeleteError(t.farmsX.deleteFailed)
    } finally {
      setDeleting(false)
    }
  }

  async function handleToggle(device: SensorDevice) {
    setToggleError(null)
    try {
      const updated = await toggleSensorDevice(device.id, !device.active)
      setDevices(prev => prev.map(d => d.id === updated.id ? updated : d))
      onDevicesChanged?.()
    } catch {
      setToggleError(t.farmsX.deviceActionFailed)
    }
  }

  const activeCount = devices.filter(d => d.active).length
  // 기기가 하나도 없는 수조 — 접힌 줄을 펼치게 하지 않고 연결 버튼을 바로 보여 준다.
  // 예전에는 높이 16px 의 "기기 연동" 줄을 눌러 펼쳐야 연결 메뉴가 나왔다(상용화 점검표 B1).
  const noDevices = loaded && devices.length === 0

  return (
    <div className="border-t border-border pt-3 mt-1">
      {noDevices ? (
        <PairTriggerButton variant="button" onClick={() => setPairOpen(true)} />
      ) : (<>
      <button
        onClick={() => setExpanded(v => !v)}
        className="w-full flex items-center justify-between text-xs text-muted-foreground hover:text-foreground transition-colors"
      >
        <span className="flex items-center gap-1.5">
          <Cpu className="w-3.5 h-3.5" />
          {t.farmsX.deviceSection}
          {activeCount > 0 && (
            <span className="flex items-center gap-1 text-emerald-500">
              <Wifi className="w-3 h-3" /> {t.farmsX.connectedN.replace("{{n}}", String(activeCount))}
            </span>
          )}
          {devices.length > 0 && activeCount === 0 && (
            <span className="flex items-center gap-1 text-muted-foreground">
              <WifiOff className="w-3 h-3" /> {t.farmsX.notConnected}
            </span>
          )}
        </span>
        {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
      </button>

      {expanded && (
        <div className="mt-3 space-y-2">
          {loading ? (
            <p className="text-xs text-muted-foreground text-center py-2">{t.farmsX.deviceLoading}</p>
          ) : devices.length === 0 ? (
            <p className="text-xs text-muted-foreground text-center py-2">{t.farmsX.noDevices}</p>
          ) : (
            devices.map(device => (
              <div key={device.id} className="bg-muted rounded-lg px-3 py-2">
                <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 min-w-0">
                  <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${device.active ? "bg-emerald-500 animate-pulse" : "bg-muted-foreground"}`} />
                  <div className="min-w-0">
                    <p className="text-xs text-foreground font-medium truncate">{device.name}</p>
                    <p className="text-[10px] text-muted-foreground">{timeSince(device.last_seen_at)}</p>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    onClick={() => handleToggle(device)}
                    className={`text-xs px-3 py-1 min-h-[44px] min-w-[44px] rounded-lg border transition-colors ${
                      device.active
                        ? "border-emerald-500/30 text-emerald-500 hover:bg-red-500/10 hover:text-red-500 hover:border-red-500/30"
                        : "border-border text-muted-foreground hover:text-emerald-500 hover:border-emerald-500/30"
                    }`}
                    title={device.active ? t.farmsX.deactivateTitle : t.farmsX.activateTitle}
                  >
                    {device.active ? t.farmsX.deviceActive : t.farmsX.deviceInactive}
                  </button>
                  <button
                    type="button"
                    onClick={() => { setDeleteError(null); setPendingDelete(device) }}
                    className="p-2 min-h-[44px] min-w-[44px] rounded-lg hover:bg-red-500/15 text-muted-foreground hover:text-red-500 transition-colors flex items-center justify-center"
                    title={t.common.delete}
                    aria-label={`${t.farmsX.deleteDeviceAria}: ${device.name}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
                </div>
                <DeviceIdentity device={device} />
                {/* 장비 위치 — 좌표가 없으면 [위치 기록] 버튼, 있으면 "위치 기록됨 · 다시 기록". */}
                <DeviceLocationButton
                  device={device}
                  onSaved={updated => setDevices(prev => prev.map(d => d.id === updated.id ? updated : d))}
                />
                <DeviceUpdate device={device} latest={latest} onChanged={loadDevices} />
              </div>
            ))
          )}
          {toggleError && <p role="alert" className="text-xs text-red-500">{toggleError}</p>}
          <PairTriggerButton variant="dashed" onClick={() => setPairOpen(true)} />
        </div>
      )}
      </>)}

      {/* 연결창은 위 가지(기기 0대 / 있음) **밖에 하나만** 둔다. 연결에 성공하면 기기가 1대가 되어
          가지가 바뀌는데, 창이 가지 안에 있으면 그 순간 통째로 사라져 "연결 완료" 화면을 못 본다. */}
      <PairDeviceDialog tank={tank} trigger="none" open={pairOpen} onOpenChange={setPairOpen} onSuccess={() => { loadDevices(); onDevicesChanged?.() }} />

      <Dialog open={pendingDelete !== null} onOpenChange={v => { if (!v && !deleting) { setPendingDelete(null); setDeleteError(null) } }}>
        <DialogContent className="bg-card border-border text-foreground max-w-[95vw] sm:max-w-sm w-full">
          <DialogHeader>
            <DialogTitle className="text-foreground flex items-center gap-2">
              <Trash2 className="w-4 h-4 text-red-500" /> {t.farmsX.deleteDeviceTitle}
            </DialogTitle>
            <DialogDescription className="text-muted-foreground">
              <strong className="text-foreground break-all">{pendingDelete?.name}</strong> — {t.farmsX.deleteDeviceConfirm}
            </DialogDescription>
          </DialogHeader>
          {deleteError && (
            <p role="alert" className="text-sm text-red-500 bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2">{deleteError}</p>
          )}
          <DialogFooter className="mt-2 gap-2 sm:gap-0">
            <Button type="button" variant="outline" disabled={deleting} onClick={() => setPendingDelete(null)} className="border-border text-muted-foreground w-full sm:w-auto min-h-[44px]">{t.common.cancel}</Button>
            <Button type="button" onClick={confirmDelete} disabled={deleting} className="bg-red-600 hover:bg-red-700 text-white w-full sm:w-auto min-h-[44px]">
              {deleting ? t.farms.saving : t.common.delete}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

// ─── Device Identity ─────────────────────────────────────────────────────────

// API 키는 등록 직후 한 번만 보여 주므로, 화면에서 "이 카드가 어느 장비인지"를
// 알 수 있는 값이 필요하다. 라즈베리파이가 보고한 CPU 시리얼(보드마다 고정)을 쓴다.
function payloadLabels(t: Dict): Record<string, { label: string; unit: string }> {
  return {
    temperature:   { label: t.waterQuality.temperature, unit: "°C" },
    ph:            { label: "pH",     unit: "" },
    do_level:      { label: "DO",     unit: "ppm" },
    salinity:      { label: t.waterQuality.salinity,   unit: "‰" },
    conductivity:  { label: t.waterQualityX.conductivity, unit: "µS/cm" },
    tds:           { label: "TDS",    unit: "ppm" },
    do_saturation: { label: t.waterQualityX.doSaturation, unit: "%" },
    orp:           { label: "ORP",    unit: "mV" },
    // 유량·차압 — 새우 모드에서도 무해(장비가 안 보내면 안 보임).
    flow_rate:     { label: t.waterQualityX.flowRate, unit: "L/min" },
    diff_pressure: { label: t.waterQualityX.diffPressure, unit: "kPa" },
  }
}

function DeviceIdentity({ device }: { device: SensorDevice }) {
  const { t } = useT()
  const PAYLOAD_LABELS = payloadLabels(t)
  const payload = device.last_payload ?? {}
  const measured = Object.entries(payload).filter(
    ([k, v]) => typeof v === "number" && k in PAYLOAD_LABELS
  ) as [string, number][]

  const faults = readSensorFaults(payload, t)

  if (!device.serial && measured.length === 0 && faults.length === 0) return null

  return (
    <div className="mt-2 pt-2 border-t border-border/60 space-y-1.5">
      {device.serial && (
        <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
          <Cpu className="w-3 h-3 shrink-0" aria-hidden="true" />
          <span className="font-mono truncate" title={device.serial}>{device.serial}</span>
          {device.firmware && <span className="opacity-70 shrink-0">· {device.firmware}</span>}
        </div>
      )}
      {measured.length > 0 && (
        <div className="flex flex-wrap gap-x-3 gap-y-1">
          {measured.map(([key, value]) => {
            const meta = PAYLOAD_LABELS[key]
            return (
              <span key={key} className="text-[10px] text-muted-foreground tabular-nums">
                {meta.label} <span className="text-foreground font-semibold">{value}</span>
                {meta.unit && <span className="opacity-70">{meta.unit}</span>}
              </span>
            )
          })}
        </div>
      )}
      {/* 값이 빠진 이유 — 장비가 함께 보낸 사유를 그대로 알려 준다.
          이게 없으면 "왜 pH 가 안 보이지" 를 현장에 가서야 알 수 있다. */}
      {faults.length > 0 && (
        <div className="space-y-0.5">
          {faults.map(f => (
            <p key={f.sensor} className="text-[10px] text-red-500 flex items-start gap-1">
              <AlertTriangle className="w-3 h-3 shrink-0 mt-px" aria-hidden="true" />
              <span><span className="font-semibold">{f.sensor}</span> · {f.reason}</span>
            </p>
          ))}
        </div>
      )}
    </div>
  )
}

// ─── Device Update ───────────────────────────────────────────────────────────

// 원격 업데이트는 승인제다. 여기서 누른 기기만 다음 확인 때(5분마다)
// 새 버전을 받아 간다. 누르지 않으면 장비는 지금 버전 그대로 돈다.
//
// 꾸러미가 진짜인지는 이 화면이 아니라 서명이 보장한다. 장비는 서명을
// 확인한 뒤에만 적용하고, 적용 후 자리를 잡지 못하면 스스로 되돌린다.

/** "1.2.3" 을 견줄 수 있는 형태로. 형식이 아니면 null. */
function parseVersion(v: string | null): number[] | null {
  if (!v || !/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(v)) return null
  return v.split(".").map(Number)
}

function isNewer(candidate: string | null, current: string | null): boolean {
  const a = parseVersion(candidate)
  const b = parseVersion(current)
  if (!a) return false
  if (!b) return true // 버전을 아직 모르는 기기 — 일단 올릴 수 있게 둔다
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i]
  }
  return false
}

function updateStatusLabels(t: Dict): Record<string, string> {
  return {
    requested: t.farmsX.updateRequested,
    downloading: t.farmsX.updateDownloading,
    applied: t.farmsX.updateApplied,
    failed: t.farmsX.updateFailedStatus,
    rolled_back: t.farmsX.updateRolledBack,
  }
}

function DeviceUpdate({
  device, latest, onChanged,
}: {
  device: SensorDevice
  latest: string | null
  onChanged: () => void
}) {
  const { t } = useT()
  const UPDATE_STATUS_LABELS = updateStatusLabels(t)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const current = device.agent_version
  const pending = device.update_to
  const canUpdate = !pending && isNewer(latest, current)
  // 이미 최신이면 업데이트를 권하지 않는다(승인제라 자동 적용도 없다).
  const upToDate = !pending && !!current && !!latest && !isNewer(latest, current)
  const failed = device.update_status === "failed" || device.update_status === "rolled_back"

  // 보여줄 것이 아무것도 없으면 자리를 차지하지 않는다.
  if (!current && !pending && !canUpdate && !failed) return null

  async function handle(version: string | null) {
    setBusy(true)
    setError(null)
    try {
      await requestDeviceUpdate(device.id, version)
      onChanged()
    } catch {
      setError(t.farmsX.updateRequestFailed)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-2 pt-2 border-t border-border/60 space-y-1.5">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[10px] text-muted-foreground">
          {t.farmsX.version} <span className="text-foreground font-mono">{current ?? t.farmsX.versionUnknown}</span>
        </span>

        {canUpdate && (
          <>
            <span className="text-[10px] text-emerald-500 font-medium">
              {t.farmsX.newVersion} {latest}
            </span>
            <button
              onClick={() => handle(latest)}
              disabled={busy}
              className="text-[10px] px-2 py-1 min-h-[28px] rounded border border-ocean-500/40 text-ocean-500 hover:bg-ocean-500/10 transition-colors disabled:opacity-50"
            >
              {busy ? t.farmsX.requesting : t.farmsX.updateBtn}
            </button>
          </>
        )}

        {pending && (
          <>
            <span className="text-[10px] text-ocean-500 font-medium">
              {UPDATE_STATUS_LABELS[device.update_status ?? "requested"] ?? t.farmsX.updatePending} → {pending}
            </span>
            <button
              onClick={() => handle(null)}
              disabled={busy}
              className="text-[10px] px-2 py-1 min-h-[28px] rounded border border-border text-muted-foreground hover:text-red-500 hover:border-red-500/30 transition-colors disabled:opacity-50"
              title={t.farmsX.cancelPendingTitle}
            >
              {t.common.cancel}
            </button>
          </>
        )}

        {upToDate && (
          <span className="text-[10px] text-emerald-500 font-medium">
            {t.farmsX.upToDate} · v{latest}
          </span>
        )}

        {!pending && failed && (
          <span className="text-[10px] text-amber-500 font-medium">
            {UPDATE_STATUS_LABELS[device.update_status!]}
          </span>
        )}
      </div>

      {pending && (
        <p className="text-[10px] text-muted-foreground leading-relaxed">
          {t.farmsX.autoApplyNote}
        </p>
      )}

      {!pending && failed && device.update_message && (
        <p className="text-[10px] text-muted-foreground leading-relaxed break-words">
          {device.update_message}
        </p>
      )}

      {error && <p className="text-[10px] text-red-500">{error}</p>}
    </div>
  )
}

// ─── Tank Card ───────────────────────────────────────────────────────────────

/** 측정 전·수신 끊김 수조의 카드 색 — 정상(초록)도 위험도 아닌 중립. */
const NEUTRAL_META = { dot: "bg-muted-foreground/50", text: "text-muted-foreground", bg: "bg-muted", border: "border-border" }

function TankCard({ tank, onRefresh, deviceEpoch = 0, freshness, onDevicesChanged }: {
  tank: Tank
  onRefresh: () => void
  deviceEpoch?: number
  /** 이 수조의 수신 상태 — 홈·대시보드와 같은 판정(lib/device-offline.ts). */
  freshness: Freshness
  onDevicesChanged?: () => void
}) {
  const { t } = useT()
  const STATUS_META = useStatusMeta()
  // 측정값이 한 번도 없거나 수신이 끊긴 수조를 초록 "정상"으로 그리지 않는다. 주의·위험은 그대로다.
  const shown = tankDisplayStatus(tank.status, freshness.state)
  const neutral = shown === "pending" || shown === "offline"
  const meta = neutral ? { ...STATUS_META[tank.status], ...NEUTRAL_META } : STATUS_META[tank.status]
  const isPulsing = tank.status === "warning" || tank.status === "danger"

  return (
    <Card className={`bg-card border transition-all hover:border-border hover:bg-card group ${meta.border}`}>
      <CardContent className="p-4 space-y-3">
        {/* Header row */}
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <span className={`w-2.5 h-2.5 rounded-full ${meta.dot} ${isPulsing ? "animate-pulse" : ""} shrink-0 mt-0.5`} />
            <h3 className="text-foreground font-semibold text-base leading-tight truncate">{tank.name}</h3>
          </div>
          {neutral ? (
            <FreshnessBadge freshness={freshness} className="shrink-0 text-xs" />
          ) : (
            <span
              className={`text-xs font-semibold px-2 py-0.5 rounded-full border shrink-0 ${meta.bg} ${meta.border} ${meta.text}`}
              aria-label={`${t.farmsX.tankStatusAria}: ${meta.label}`}
            >
              {meta.label}
            </span>
          )}
        </div>

        {/* Cycle day */}
        <div className={`flex items-center gap-1.5 text-xs font-medium px-2.5 py-1.5 rounded-lg ${meta.bg} ${meta.text} w-fit`}>
          <TrendingUp className="w-3.5 h-3.5" />
          {tank.stocking_date
            ? t.farmsX.stockingDayN.replace("{{n}}", String(computeCycleDay(tank.stocking_date)))
            : t.waterQualityX.dayN.replace("{{n}}", String(tank.cycle_day))}
        </div>

        {/* Stats grid */}
        <div className="grid grid-cols-2 gap-2">
          <div className="bg-muted rounded-lg p-2.5">
            <p className="text-muted-foreground text-xs mb-0.5 flex items-center gap-1">
              <Droplets className="w-3 h-3" /> {t.farms.tankVolume}
            </p>
            <p className="text-foreground font-bold text-sm">{tank.volume.toLocaleString()} {t.farms.tankVolumeUnit}</p>
          </div>
          <div className="bg-muted rounded-lg p-2.5">
            <p className="text-muted-foreground text-xs mb-0.5 flex items-center gap-1">
              <Layers className="w-3 h-3" /> {t.waterQualityX.density}
            </p>
            <p className="text-foreground font-bold text-sm">{tank.stocking_density} {t.farms.tankDensityUnit}</p>
          </div>
          <div className="col-span-2 bg-muted rounded-lg p-2.5">
            <p className="text-muted-foreground text-xs mb-0.5 flex items-center gap-1">
              <Fish className="w-3 h-3" /> {t.farmsX.shrimpCount}
            </p>
            <p className="text-foreground font-bold text-sm">{tank.shrimp_count.toLocaleString()} {t.journalX.unitFish}</p>
          </div>
          {tank.stocking_date && (
            <div className="bg-muted rounded-lg p-2.5">
              <p className="text-muted-foreground text-xs mb-0.5 flex items-center gap-1">
                <Calendar className="w-3 h-3" />
                {t.production.stockingDate}
              </p>
              <p className="text-foreground font-bold text-sm">{formatDate(tank.stocking_date)}</p>
            </div>
          )}
          {tank.harvest_date && (
            <div className="bg-muted rounded-lg p-2.5">
              <p className="text-muted-foreground text-xs mb-0.5 flex items-center gap-1">
                <ShoppingCart className="w-3 h-3" />
                {t.farmsX.plannedHarvest}
              </p>
              <p className={`font-bold text-sm ${new Date(tank.harvest_date) <= new Date() ? "text-red-500" : "text-foreground"}`}>
                {formatDate(tank.harvest_date)}
              </p>
            </div>
          )}
        </div>

        {/* Action row */}
        <div className="flex items-center justify-between pt-1 border-t border-border">
          <p className="text-muted-foreground text-xs">{t.farmsX.registered} {formatDate(tank.created_at)}</p>
          <div className="flex items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
            <EditTankDialog tank={tank} onSuccess={onRefresh} />
            <DeleteTankDialog tank={tank} onSuccess={onRefresh} />
          </div>
        </div>

        {/* Device Section */}
        <DeviceSection tank={tank} refreshKey={deviceEpoch} onDevicesChanged={onDevicesChanged} />
      </CardContent>
    </Card>
  )
}

// ─── Farm Card ───────────────────────────────────────────────────────────────

function FarmCard({
  farm,
  selected,
  onClick,
  tanks,
  shownOf,
}: {
  farm: Farm
  selected: boolean
  onClick: () => void
  tanks: Tank[]
  /** 수조를 어느 칸에 셀지(수신 상태를 얹은 것). */
  shownOf: (tank: Tank) => TankDisplayStatus
}) {
  const { t } = useT()
  // 초록 점은 "정상"만 센다 — 측정 전·수신 끊김 수조는 빠진다.
  const active = tanks.filter(tk => shownOf(tk) === "normal").length
  const warning = tanks.filter(tk => shownOf(tk) === "warning").length
  const danger = tanks.filter(tk => shownOf(tk) === "danger").length
  const hasIssues = warning > 0 || danger > 0

  return (
    <button
      onClick={onClick}
      className={`w-full text-left rounded-xl border p-4 transition-all hover:border-ocean-500/50 hover:bg-ocean-500/5 ${
        selected
          ? "bg-ocean-500/10 border-ocean-500/40 ring-1 ring-ocean-500/20"
          : "bg-muted border-border hover:bg-accent"
      }`}
    >
      <div className="flex items-start justify-between mb-3 gap-2">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${selected ? "bg-ocean-500/20" : "bg-muted"}`}>
            <Building2 className={`w-4.5 h-4.5 ${selected ? "text-ocean-500" : "text-muted-foreground"}`} />
          </div>
          <div className="min-w-0 flex-1">
            <p className={`font-semibold text-sm leading-tight truncate ${selected ? "text-foreground" : "text-foreground/80"}`}>{farm.name}</p>
            <p className="text-muted-foreground text-xs mt-0.5 flex items-center gap-1">
              <MapPin className="w-3 h-3 shrink-0" />
              <span className="truncate">{farm.location}</span>
            </p>
          </div>
        </div>
        {hasIssues && (
          <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse shrink-0 mt-1" />
        )}
      </div>

      <div className="grid grid-cols-2 gap-2 text-xs">
        <div className="bg-background rounded-lg px-2.5 py-1.5">
          <p className="text-muted-foreground mb-0.5">{t.farms.area}</p>
          <p className="text-foreground font-medium">{farm.area.toLocaleString()} {t.farms.areaUnit}</p>
        </div>
        <div className="bg-background rounded-lg px-2.5 py-1.5">
          <p className="text-muted-foreground mb-0.5">{t.waterQuality.tank}</p>
          <p className="text-foreground font-medium">{tanks.length}{t.farms.tankCount}</p>
        </div>
      </div>

      {tanks.length > 0 && (
        <div className="flex items-center gap-2 mt-2.5">
          {active > 0 && (
            <span className="flex items-center gap-1 text-xs text-emerald-500">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
              {active}
            </span>
          )}
          {warning > 0 && (
            <span className="flex items-center gap-1 text-xs text-amber-500">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
              {warning}
            </span>
          )}
          {danger > 0 && (
            <span className="flex items-center gap-1 text-xs text-red-500">
              <span className="w-1.5 h-1.5 rounded-full bg-red-400" />
              {danger}
            </span>
          )}
        </div>
      )}
    </button>
  )
}

// ─── Status Summary Bar ──────────────────────────────────────────────────────

function StatusSummary({ tanks, shownOf }: { tanks: Tank[]; shownOf: (tank: Tank) => TankDisplayStatus }) {
  const { t } = useT()
  const count = (s: TankDisplayStatus) => tanks.filter(tk => shownOf(tk) === s).length
  // "정상"은 측정값이 있고 수신 중인 수조만 센다(홈·대시보드와 같은 판정).
  const counts = {
    active: count("normal"),
    warning: count("warning"),
    danger: count("danger"),
  }
  const pending = count("pending")
  const offline = count("offline")
  const total = tanks.length

  const items = [
    { key: "active" as const, label: t.dashboard.normal, color: "text-emerald-500", bg: "bg-emerald-500/10 border-emerald-500/20", dot: "bg-emerald-400", Icon: CheckCircle },
    { key: "warning" as const, label: t.dashboard.warning, color: "text-amber-500", bg: "bg-amber-500/10 border-amber-500/20", dot: "bg-amber-400", Icon: AlertCircle },
    { key: "danger" as const, label: t.dashboard.danger, color: "text-red-500", bg: "bg-red-500/10 border-red-500/20", dot: "bg-red-400", Icon: XCircle },
  ]

  return (
    <div className="flex items-center gap-2 flex-wrap">
      <span className="text-muted-foreground text-xs font-medium">{t.common.all} {total}{t.farms.tankCount}</span>
      <div className="hidden sm:block w-px h-4 bg-border" />
      {items.map(({ key, label, color, bg, dot, Icon }) => (
        <div key={key} className={`flex items-center gap-1.5 px-2 py-1 rounded-lg border text-xs font-medium ${bg} ${color}`}>
          <span className={`w-1.5 h-1.5 rounded-full ${dot} ${key !== "active" ? "animate-pulse" : ""}`} />
          {label} {counts[key]}
        </div>
      ))}
      {/* 측정 전·수신 끊김 — 정상도 위험도 아닌 칸. 중립색으로, 있을 때만. */}
      {offline > 0 && (
        <div className="flex items-center gap-1.5 px-2 py-1 rounded-lg border border-border bg-muted text-xs font-medium text-muted-foreground tabular-nums">
          <WifiOff className="w-3 h-3" aria-hidden="true" />
          {t.freshness.offlineN.replace("{{n}}", String(offline))}
        </div>
      )}
      {pending > 0 && (
        <div className="flex items-center gap-1.5 px-2 py-1 rounded-lg border border-border bg-muted text-xs font-medium text-muted-foreground tabular-nums">
          <CircleDashed className="w-3 h-3" aria-hidden="true" />
          {t.freshness.pendingN.replace("{{n}}", String(pending))}
        </div>
      )}
    </div>
  )
}

// ─── Page ────────────────────────────────────────────────────────────────────

export function FarmsView() {
  const { user } = useAuth()
  const { t } = useT()
  const [farms, setFarms] = useState<Farm[]>([])
  const [tanksMap, setTanksMap] = useState<Record<string, Tank[]>>({})
  // 지도용 전체 수조 — 펼치지 않은 양식장도 마커 색이 상태를 반영해야 한다.
  const [allTanks, setAllTanks] = useState<Tank[]>([])
  // 전체 수조를 한 번이라도 읽었는가 — 딥링크 연결창(?pair=)이 "수조 없음"으로 잘못 읽지 않게.
  const [allTanksLoaded, setAllTanksLoaded] = useState(false)
  // 딥링크 연결창에서 기기를 연결하면 올린다 — 수조 카드의 기기 목록이 다시 읽힌다.
  const [deviceEpoch, setDeviceEpoch] = useState(0)
  // 수조별 수신 신호(기기·마지막 기록 시각) — 카드와 상단 칩이 "측정 전"·"수신 끊김"을 가린다.
  const [signals, setSignals] = useState<TankSignals>(NO_SIGNALS)
  // 카드에서 기기를 연결·끄기·삭제하면 올린다 — 신호를 다시 읽는다.
  const [signalEpoch, setSignalEpoch] = useState(0)
  // "N분 전"·끊김 판정의 기준 시각(1분마다 올라간다).
  const now = useNow()
  const [selectedFarmId, setSelectedFarmId] = useState<string>("")
  const [loadingFarms, setLoadingFarms] = useState(true)
  const [loadingTanks, setLoadingTanks] = useState(false)
  // 유형을 스마트팜으로 저장한 뒤 한 줄 — 농장이 목록에서 사라진 이유를 알려 준다.
  const [toast, setToast] = useState<string | null>(null)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current) }, [])
  const showToast = useCallback((message: string) => {
    setToast(message)
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), 3000)
  }, [])

  const loadFarms = useCallback(async () => {
    const mock = isTestAccount(user?.email)
    setLoadingFarms(true)
    if (mock) {
      const list = MOCK_FARMS.filter(isShrimp)
      setFarms(list)
      if (!selectedFarmId && list.length > 0) setSelectedFarmId(list[0].id)
      setLoadingFarms(false)
      return
    }
    try {
      const data = (await getFarms()).filter(isShrimp)
      setFarms(data)
      if (!selectedFarmId && data.length > 0) setSelectedFarmId(data[0].id)
    } catch { } finally {
      setLoadingFarms(false)
    }
  }, [selectedFarmId, user?.email])

  const loadAllTanks = useCallback(async () => {
    if (isTestAccount(user?.email)) {
      setAllTanks(MOCK_TANKS.filter(isShrimp))
      setAllTanksLoaded(true)
      return
    }
    try {
      setAllTanks((await getAllTanks()).filter(isShrimp))
      setAllTanksLoaded(true)
    } catch { /* 지도만 영향 — 치명적이지 않다 */ }
  }, [user?.email])

  const loadTanksForFarm = useCallback(async (farmId: string) => {
    if (!farmId) return
    const mock = isTestAccount(user?.email)
    setLoadingTanks(true)
    if (mock) {
      setTanksMap(prev => ({ ...prev, [farmId]: MOCK_TANKS.filter(t => t.farm_id === farmId) }))
      setLoadingTanks(false)
      return
    }
    try {
      const data = await getTanksByFarm(farmId)
      setTanksMap(prev => ({ ...prev, [farmId]: data }))
    } catch { } finally {
      setLoadingTanks(false)
    }
  }, [user?.email])

  useEffect(() => {
    loadFarms()
    loadAllTanks()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (selectedFarmId) {
      loadTanksForFarm(selectedFarmId)
    }
  }, [selectedFarmId, loadTanksForFarm])

  // 수신 신호 — 수조 목록이 바뀌거나 기기가 바뀔 때 다시 읽는다. 데모 계정은 고정 데이터라
  // 읽지 않는다(모름 → 예전처럼 그린다). 실패해도 던지지 않는다(loadTankSignals).
  const isDemo = isTestAccount(user?.email)
  useEffect(() => {
    if (isDemo || allTanks.length === 0) return
    let alive = true
    loadTankSignals(allTanks.map(tk => tk.id)).then(sig => { if (alive) setSignals(sig) })
    return () => { alive = false }
  }, [allTanks, isDemo, deviceEpoch, signalEpoch])
  const freshnessOf = (tk: Tank) => signalFreshness(signals, tk.id, now)
  const shownOf = (tk: Tank) => tankDisplayStatus(tk.status, freshnessOf(tk).state)

  // 선택 농장은 파생값이다 — 유형 변경·삭제로 목록에서 빠지면 첫 농장으로 돌아간다.
  const selectedFarm = farms.find(f => f.id === selectedFarmId) ?? farms[0]
  const selectedTanks = tanksMap[selectedFarm?.id ?? selectedFarmId] ?? []

  const handleFarmAdded = (movedToAgri = false) => {
    loadFarms()
    loadAllTanks()
    // 스마트팜으로 저장한 농장은 이 목록에서 걸러진다(isShrimp) — 어디 갔는지 한 줄.
    if (movedToAgri) showToast(t.farmsX.managedInFarm365)
  }

  const handleTankAdded = () => {
    if (selectedFarmId) {
      loadTanksForFarm(selectedFarmId)
    }
    loadAllTanks()
  }

  if (loadingFarms) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-2 border-ocean-500/30 border-t-ocean-500 rounded-full animate-spin" />
          <p className="text-muted-foreground text-sm">{t.common.loading}</p>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Page Header */}
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <h1 className="text-xl font-bold text-foreground flex items-center gap-2">
            <Building2 className="w-5 h-5 text-ocean-500 shrink-0" />
            <span className="truncate">{t.farms.title}</span>
          </h1>
          <p className="text-muted-foreground text-sm mt-0.5">
            {t.farms.subtitle}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {/* 도면 기반 3D 배치도. 수조 상태를 평면이 아니라 실제 배치로 본다. */}
          <Button asChild variant="outline" size="sm">
            <Link href="/farms/3d">
              <Box className="w-4 h-4 mr-1.5" /> 3D 도면
            </Link>
          </Button>
          <AddFarmDialog onSuccess={type => handleFarmAdded(type === "agriculture")} />
        </div>
      </div>

      {/* 양식장 위치 — 여러 곳을 운영할 때 급한 곳이 어디인지 한눈에 */}
      {farms.length > 0 && (
        <FarmMap farms={farms} tanks={allTanks} />
      )}

      {/* Main layout: left list + right tank grid */}
      <div className="flex flex-col lg:flex-row gap-5 items-start">
        {/* ── Left: Farm List ── */}
        <div className="w-full lg:w-72 lg:shrink-0 space-y-3">
          <p className="text-muted-foreground text-xs font-semibold uppercase tracking-wider px-1">
            {t.nav.farms} ({farms.length})
          </p>
          {farms.map(farm => (
            <FarmCard
              key={farm.id}
              farm={farm}
              selected={selectedFarmId === farm.id}
              onClick={() => setSelectedFarmId(farm.id)}
              tanks={tanksMap[farm.id] ?? []}
              shownOf={shownOf}
            />
          ))}

          {/* Farm info card */}
          {selectedFarm && (
            <Card className="bg-card border-border mt-2">
              <CardContent className="p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <p className="text-muted-foreground text-xs font-semibold uppercase tracking-wider">{t.farms.title}</p>
                  <div className="flex items-center gap-0.5">
                    <EditFarmDialog farm={selectedFarm} onSuccess={({ movedToAgri }) => { if (movedToAgri) setSelectedFarmId(""); handleFarmAdded(movedToAgri) }} />
                    <DeleteFarmDialog farm={selectedFarm} onSuccess={() => { setSelectedFarmId(""); handleFarmAdded() }} />
                  </div>
                </div>
                <div className="space-y-2 text-xs">
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground shrink-0">{t.farms.farmName}</span>
                    <span className="text-foreground font-medium text-right truncate max-w-[10rem]">{selectedFarm.name}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground shrink-0">{t.farms.location}</span>
                    <span className="text-foreground font-medium text-right truncate max-w-[10rem]">{selectedFarm.location}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground shrink-0">{t.farms.area}</span>
                    <span className="text-foreground font-medium">{selectedFarm.area.toLocaleString()} {t.farms.areaUnit}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground shrink-0">{t.farmsX.registeredDate}</span>
                    <span className="text-foreground font-medium">{formatDate(selectedFarm.created_at)}</span>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}
        </div>

        {/* ── Right: Tank Grid ── */}
        <div className="flex-1 min-w-0 space-y-4">
          {/* Tank section header */}
          <div className="flex items-start justify-between gap-3">
            <div className="flex flex-col gap-2 min-w-0 flex-1">
              <h2 className="text-foreground font-semibold flex items-center gap-1.5 min-w-0">
                <Layers className="w-4 h-4 text-teal-500 shrink-0" />
                <span className="truncate">{t.farmsX.farmTanksHeading.replace("{{name}}", selectedFarm?.name ?? "")}</span>
              </h2>
              {selectedTanks.length > 0 && <StatusSummary tanks={selectedTanks} shownOf={shownOf} />}
            </div>
            {selectedFarm && <AddTankDialog farm={selectedFarm} onSuccess={handleTankAdded} />}
          </div>

          {/* Tanks */}
          {loadingTanks ? (
            <div className="flex items-center justify-center h-40">
              <div className="flex flex-col items-center gap-3">
                <div className="w-6 h-6 border-2 border-teal-500/30 border-t-teal-500 rounded-full animate-spin" />
                <p className="text-muted-foreground text-sm">{t.common.loading}</p>
              </div>
            </div>
          ) : selectedTanks.length === 0 ? (
            <Card className="bg-card border-border border-dashed">
              <CardContent className="py-16 flex flex-col items-center gap-3 text-center">
                <div className="w-14 h-14 rounded-2xl bg-muted flex items-center justify-center">
                  <Layers className="w-7 h-7 text-muted-foreground" />
                </div>
                <p className="text-muted-foreground font-medium">{t.farms.noTanks}</p>
                <p className="text-muted-foreground text-sm">{t.farms.noTanksMsg}</p>
              </CardContent>
            </Card>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
              {selectedTanks.map(tank => (
                <TankCard
                  key={tank.id}
                  tank={tank}
                  onRefresh={handleTankAdded}
                  deviceEpoch={deviceEpoch}
                  freshness={freshnessOf(tank)}
                  onDevicesChanged={() => setSignalEpoch(n => n + 1)}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 딥링크(/farms?pair=…) — 등록 완료 화면·홈·대시보드의 "기기 연결" 버튼이 여기로 온다.
          수조가 하나면 바로 연결창, 여럿이면 어느 수조인지 먼저 묻는다. */}
      <PairDeepLink
        tanks={allTanks}
        ready={allTanksLoaded}
        labels={t.pairGuide}
        farmNameOf={farms.length > 1 ? tk => farms.find(f => f.id === tk.farm_id)?.name : undefined}
        onPaired={tk => {
          // 연결한 수조가 보이게 그 양식장을 고르고, 카드의 기기 목록을 다시 읽힌다.
          setSelectedFarmId(tk.farm_id)
          setDeviceEpoch(n => n + 1)
        }}
      />

      {/* 유형 변경 토스트 — 3초 뒤 사라진다. */}
      <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-20 sm:bottom-6 z-50 flex justify-center px-4">
        {toast && (
          <div className="pointer-events-auto rounded-xl border border-border bg-card text-foreground text-sm font-medium shadow-lg px-4 py-3 animate-fade-in">
            {toast}
          </div>
        )}
      </div>
    </div>
  )
}
