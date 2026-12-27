"""엣지 제어기 실행 진입점.

현장 제어함의 라즈베리파이에서 도는 실행 루프다. 사업계획서의 핵심 작동구조
다섯 단계를 5분 주기로 되풀이한다.

    ① 데이터 입력 → ② 데이터 정리 → ③ AI 위험판단 → ④ 조치 결정 → ⑤ 현장 실행·기록

통신이 끊겨도 혼자 돌아야 하므로, 서버를 부르지 않고 로컬에 쌓는다. 판단
이력은 JSON Lines 로 한 줄에 하나씩 적어 두었다가 복구되면 시간순으로 올린다.

사용 예::

    python -m ofdf.cli edge  --config configs/weather.yaml      # 상주 실행
    python -m ofdf.cli once  --config configs/weather.yaml      # 한 번만
"""

from __future__ import annotations

import argparse
import datetime
import logging
import os
import signal
import sys
import time
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pandas as pd

from ofdf import __version__
from ofdf.action.journal import Journal, RiskJudgement, record_from_decision, record_time
from ofdf.action.recommend import (
    CONFIDENCE_THRESHOLD,
    DEFAULT_FIELD_RULES,
    FieldRules,
    SensorState,
    apply_user_responses,
    decide,
)
from ofdf.data import field as field_data
from ofdf.features.derived import add_derived
from ofdf.features.weather import build_features
from ofdf.models import weather_risk
from ofdf.labels.risk import RISK_LABELS_KO, compose_compound, compound_reasons
from ofdf import settings_sync as settings_mod
from ofdf import site as site_mod
from ofdf import upload as upload_mod

LOG = logging.getLogger("ofdf.edge")

BASE_RISKS = ["heat_dry", "rain_wet", "disease", "frost"]
#: 2등급 유형 전용학습 모델을 모델 묶음에 실을 때 쓰는 열쇠 꼬리
BINARY_SUFFIX = "__binary"
#: 복합위험 점수용 위험 확률 앙상블(3등급 유형)을 실을 때 쓰는 열쇠 꼬리
RISKCV_SUFFIX = "__riskcv"
#: 복합위험 점수 경계를 모델 묶음에 실을 때 쓰는 열쇠
COMPOUND_THRESHOLD_KEY = "compound__threshold"
LEVEL_NAMES = {0: "정상", 1: "주의", 2: "경계"}

#: 추론 주기(초). 사업계획서의 'AI 선행판단 L2 5분 주기'.
DEFAULT_PERIOD = 300

#: 피처 계산에 필요한 과거 시간. 구간 통계가 최대 24시간이라 여유를 둔다.
WINDOW_HOURS = 48

#: 예측 시계
#: 엣지가 쓰는 예측시계(시간). 짧은 것부터 적는다 — 예상시점을 '위험이
#: 처음 넘어서는 시계'로 잡기 때문에 순서가 뜻을 가진다.
#:
#: 전에는 3시간 하나만 읽었다. 1시간 모델을 학습해 놓고 엣지가 쓰지 않아,
#: 화면이 1·3시간 두 칸을 보여주게 돼 있는데도 3시간만 채워졌고 예상시점은
#: 언제나 '지금+3시간' 이었다.
HORIZONS = (1, 3)
HORIZON = HORIZONS[-1]      # 조치 판단에 쓰는 대표 시계

#: 경로·구간 기본값. 명령행에 적지 않고 설정 YAML 에도 없을 때 쓴다.
#: (명령행 → YAML → 이 값. load_config 참조)
DEFAULTS = {
    "field_dir": "data/field",
    "model_dir": "artifacts/weather",
    "journal_path": "logs/journal.jsonl",
    "dashboard_path": "dashboard/data.json",
    "devices_path": "configs/devices.yaml",
    "zone": "treatment",
    "station": "실증포장",
    "state_dir": "state",
}

#: 적용·비교구간 비교 그래프(화면 M1)에 올리는 항목 (키, 이름, 단위, 소수점).
#: 구간 안에서 직접 재는 값만 넣는다 — 일사·강우·풍속은 두 구간이 같은
#: 마스트 값을 쓰므로 비교하면 언제나 같은 선 두 개가 나온다.
COMPARE_FIELDS = (
    ("canopy_temp", "초관부 온도", "℃", 1),
    ("t_air", "기온", "℃", 1),
    ("rh", "상대습도", "%", 0),
    ("soil_moisture", "토양수분", "%", 1),
    ("soil_temp", "지온", "℃", 1),
    ("leaf_wetness", "엽면습윤", "", 2),
)
#: 화면 환경 칸의 단위. 전에는 변수 이름(t_air)을 그대로, 단위 없이 내보냈다.
ENVIRONMENT_UNITS = {
    "t_air": "℃", "canopy_temp": "℃", "rh": "%", "solar_w": "W/m²",
    "rain": "mm", "soil_moisture": "%", "wind_speed": "m/s",
}
#: 비교 대상 구간. 적용구간이 판단 구간(config.zone)이 아니어도 비교는 이 둘이다.
COMPARE_ZONES = (field_data.ZONE_TREATMENT, field_data.ZONE_CONTROL)
#: 화면 그래프에 보내는 과거 시간
SERIES_HOURS = 24
#: 화면 제어 이력(M3)에 보내는 최근 판단 건수
HISTORY_RECORDS = 36


@dataclass
class EdgeConfig:
    """엣지 실행 설정."""

    field_dir: Path
    model_dir: Path
    journal_path: Path
    dashboard_path: Path | None = None
    zone: str = "treatment"
    period: int = DEFAULT_PERIOD
    station: str = "실증포장"
    #: 구동부가 실제로 달린 장치. ``None`` 이면 전부 달린 것으로 본다.
    #:
    #: 1차 구매분은 관수밸브와 전원차단(스마트 차단기)만 덮는다. 차광막·
    #: 야간피복·살수 구동부는 별도 발주다. 이것을 적어 두지 않으면 엔진이
    #: '차광막 차광 한정 전개'를 **실행**으로 기록한다. 실행된 것은 없는데
    #: 제어 이력에는 남고, 그 이력이 그대로 성능평가의 제어응답 측정
    #: 대상이 된다. 구동부가 들어오면 설정에 이름을 더하면 된다.
    installed_devices: frozenset[str] | None = None
    #: 기상청 단기예보 인증키. 저장소에 두지 않는다 — 환경변수
    #: ``OFDF_KMA_SERVICE_KEY`` 나 설정파일에서 받는다. 없으면 예보 없이
    #: 관측만으로 판단한다(판단이 멈추지는 않는다).
    kma_service_key: str | None = None
    #: Zigbee 장치 설치 정보. 화면의 '센서 상태' 칸이 쓴다.
    devices_path: Path | None = None
    #: 화면 서버가 쓰는 상태 디렉터리 — 화면에서 바꾼 설정(M6)과 농가의
    #: 승인·거부(M2). ``None`` 이면 읽지 않는다(설정 파일 값만 쓴다).
    state_dir: Path | None = None
    #: 권고모드 신뢰도 기준 (``configs/fusion.yaml`` control.confidence_threshold)
    confidence_threshold: float = CONFIDENCE_THRESHOLD
    #: 현장 즉응규칙(L1) 기준 (``configs/fusion.yaml`` control.field_rules)
    field_rules: FieldRules = DEFAULT_FIELD_RULES
    #: 설정 화면이 읽기 전용으로 보여 주는 위험 판정 기준값(weather.yaml thresholds)
    thresholds: dict | None = None

    def site_settings(self) -> "site_mod.SiteSettings":
        """이번 주기에 쓸 현장 설정 — 설정 파일 + 화면에서 바꾼 값."""
        base = site_mod.SiteSettings(
            confidence_threshold=self.confidence_threshold,
            field_rules=self.field_rules,
            installed_devices=self.installed_devices,
        )
        return site_mod.effective_settings(base, self.state_dir)

    def base_settings(self) -> "site_mod.SiteSettings":
        """설정 파일만 본 값(화면에서 '기본값으로' 를 눌렀을 때 돌아갈 곳)."""
        return site_mod.SiteSettings(
            confidence_threshold=self.confidence_threshold,
            field_rules=self.field_rules,
            installed_devices=self.installed_devices,
        )


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    p = argparse.ArgumentParser(prog="ofdf.cli", description=__doc__)
    sub = p.add_subparsers(dest="command", required=True)

    # 경로·구간 인자의 기본값은 argparse 가 아니라 load_config 의 DEFAULTS 가
    # 쥔다. argparse 에 기본값을 두면 '명시하지 않았다'와 '기본값을 적었다'가
    # 구별되지 않아 설정 YAML(data.field_dir 등)이 언제나 덮였다 — 설정 파일에
    # 수집 경로를 적어도 엣지는 data/field 만 읽었다.
    for name, help_text in (
        ("edge", "5분 주기로 상주 실행"), ("once", "한 번만 실행"),
        ("serve", "현장 화면 서버 — 화면 + 승인·조회·설정·리포트"),
    ):
        s = sub.add_parser(name, help=help_text)
        s.add_argument("--config", default=None, help="설정 YAML (없으면 아래 인자를 쓴다)")
        s.add_argument("--field", default=None,
                       help=f"현장 수집 디렉터리 (기본 {DEFAULTS['field_dir']}, "
                            "YAML data.field_dir)")
        s.add_argument("--models", default=None,
                       help=f"모델 디렉터리 (기본 {DEFAULTS['model_dir']}, YAML edge.model_dir)")
        s.add_argument("--journal", default=None,
                       help=f"판단 이력 (기본 {DEFAULTS['journal_path']}, YAML edge.journal_path)")
        s.add_argument("--dashboard", default=None,
                       help=f"화면 데이터 출력 경로 (기본 {DEFAULTS['dashboard_path']}, "
                            "YAML edge.dashboard_path). 빈 문자열이면 쓰지 않는다")
        s.add_argument("--zone", default=None, help=f"판단 구간 (기본 {DEFAULTS['zone']})")
        s.add_argument("--period", type=int, default=None,
                       help=f"주기(초) (기본 {DEFAULT_PERIOD})")
        s.add_argument("--station", default=None, help=f"지점 이름 (기본 {DEFAULTS['station']})")
        s.add_argument("--devices", default=None,
                       help=f"Zigbee 장치 설치 정보 YAML (기본 {DEFAULTS['devices_path']})")
        s.add_argument("--installed-devices", default=None,
                       help="구동부가 달린 장치를 쉼표로. 생략하면 설정파일, "
                            "그것도 없으면 전부 달린 것으로 본다")
        s.add_argument("--state", default=None,
                       help=f"화면 상태 디렉터리 — 설정 변경·농가 승인 "
                            f"(기본 {DEFAULTS['state_dir']}, YAML edge.state_dir)")
        s.add_argument("--fusion-config", default=None,
                       help="조치 설정 YAML (기본: --config 와 같은 폴더의 fusion.yaml)")
        s.add_argument("--verbose", action="store_true")
        if name == "serve":
            s.add_argument("--port", type=int, default=8080)
            # 0.0.0.0 으로 열어야 농가 휴대폰이 같은 공유기에서 들어온다.
            # 포장 내부망 전용이다. 공인 IP 로 포트를 열지 않는다.
            s.add_argument("--bind", default="0.0.0.0")
            s.add_argument("--dashboard-dir", default=None,
                           help="화면 파일 폴더 (기본: 화면 데이터 파일이 있는 폴더)")

    # 시연 — 과거 실제 관측 사례를 다시 흘려 넣어 상황별 판단·조치를 보여 준다.
    # 현장 기록(판단 이력·업로드·data.json)에는 아무것도 쓰지 않는다(ofdf.demo).
    dm = sub.add_parser("demo", help="상황별 시연 — 특정 상황에서 무엇을 판단하고 어떤 조치를 내는지")
    dm.add_argument("--list", action="store_true", help="시연 사례 목록만 보인다")
    dm.add_argument("--case", default="all",
                    help="보여 줄 사례 id (쉼표로 여럿, 기본 all). 목록은 --list")
    dm.add_argument("--config", default=None, help="설정 YAML (모델 위치·설치 장치를 읽는다)")
    dm.add_argument("--models", default=None,
                    help=f"모델 디렉터리 (기본 {DEFAULTS['model_dir']}, YAML edge.model_dir)")
    dm.add_argument("--installed-devices", default=None,
                    help="구동부가 달린 장치를 쉼표로. 생략하면 설정파일, "
                         "그것도 없으면 전부 달린 것으로 본다")
    dm.add_argument("--export", default="dashboard/demo.json",
                    help="시연 화면(dashboard/demo.html)이 읽을 파일. 빈 문자열이면 쓰지 않는다")
    dm.add_argument("--pause", type=float, default=0.0,
                    help="시점 사이에 쉬는 시간(초). 사람 앞에서 한 줄씩 보여 줄 때 쓴다")
    dm.add_argument("--verbose", action="store_true")

    # 모델 없이도 돌아야 한다. 센서를 달고 처음 확인하는 명령이기 때문이다.
    chk = sub.add_parser("sensors", help="수집 범위 점검 — 어느 변수가 어느 경로로 들어오는지")
    chk.add_argument("--devices", default="configs/devices.yaml")
    chk.add_argument("--field", default="data/field",
                     help="수집 디렉터리. 실제로 들어온 값을 '수신확인'으로 올린다")
    chk.add_argument("--json", action="store_true", help="표 대신 JSON 으로")
    chk.add_argument("--strict", action="store_true",
                     help="장비없음 변수가 있으면 1 을 돌려준다(CI 용)")
    chk.add_argument("--verbose", action="store_true")
    return p.parse_args(argv)


def _pick(cli_value, yaml_value, default):
    """명령행에 **명시된** 값 → 설정 YAML → 기본값 순서로 고른다.

    원본은 ``args.field or data.get("field_dir", ...)`` 이었는데 argparse 기본값
    ``"data/field"`` 가 항상 참이라 YAML 의 ``data.field_dir`` 는 읽히지 않았다.
    """
    if cli_value is not None:
        return cli_value
    if yaml_value is not None:
        return yaml_value
    return default


def load_config(args: argparse.Namespace) -> EdgeConfig:
    """명령행 인자와 설정 파일을 합친다. **명시된** 명령행 인자가 이기고,
    적지 않은 것은 설정 YAML(``data.field_dir``, ``edge.*``), 그것도 없으면
    :data:`DEFAULTS` 를 쓴다."""
    settings: dict = {}
    if args.config and Path(args.config).exists():
        try:
            import yaml
            settings = yaml.safe_load(Path(args.config).read_text(encoding="utf-8")) or {}
        except ImportError:
            LOG.warning("pyyaml 이 없어 설정 파일을 건너뛴다")

    data = settings.get("data") or {}
    edge = settings.get("edge") or {}

    # 조치 설정(fusion.yaml) — 신뢰도 기준과 현장 즉응규칙. 전에는 이 파일을
    # 아무도 읽지 않아, 고쳐도 제어기는 코드에 박힌 0.70 과 7·9·14m/s 로 돌았다.
    fusion: dict = {}
    fusion_path = getattr(args, "fusion_config", None)
    if fusion_path is None and args.config:
        fusion_path = Path(args.config).with_name("fusion.yaml")
    if fusion_path and Path(fusion_path).exists():
        try:
            import yaml
            fusion = yaml.safe_load(Path(fusion_path).read_text(encoding="utf-8")) or {}
        except ImportError:
            LOG.warning("pyyaml 이 없어 조치 설정 파일을 건너뛴다")
    base = site_mod.base_settings(None, fusion)
    state = _pick(getattr(args, "state", None), edge.get("state_dir"), DEFAULTS["state_dir"])

    dashboard = _pick(args.dashboard, edge.get("dashboard_path"), DEFAULTS["dashboard_path"])
    devices = _pick(args.devices, edge.get("devices_path"), DEFAULTS["devices_path"])
    return EdgeConfig(
        field_dir=Path(_pick(args.field, data.get("field_dir"), DEFAULTS["field_dir"])),
        model_dir=Path(_pick(args.models, edge.get("model_dir"), DEFAULTS["model_dir"])),
        journal_path=Path(_pick(args.journal, edge.get("journal_path"), DEFAULTS["journal_path"])),
        dashboard_path=Path(dashboard) if dashboard else None,
        zone=str(_pick(args.zone, edge.get("zone"), DEFAULTS["zone"])),
        period=int(_pick(args.period, edge.get("period"), DEFAULT_PERIOD)),
        station=str(_pick(args.station, edge.get("station"), DEFAULTS["station"])),
        installed_devices=_installed_devices(args, settings),
        kma_service_key=(
            os.environ.get("OFDF_KMA_SERVICE_KEY")
            or edge.get("kma_service_key")
        ),
        devices_path=Path(devices) if devices else None,
        state_dir=Path(state) if state else None,
        confidence_threshold=base.confidence_threshold,
        field_rules=base.field_rules,
        thresholds=settings.get("thresholds"),
    )


def _installed_devices(
    args: argparse.Namespace, settings: dict
) -> frozenset[str] | None:
    """구동부가 달린 장치 목록을 정한다. 명령행이 설정파일을 이긴다.

    아무 데도 적혀 있지 않으면 ``None`` 을 돌려 전부 달린 것으로 본다.
    현장에 내보낼 때는 반드시 적어야 하는 값이지만, 기본값을 '아무것도
    없다'로 두면 설정을 깜빡한 제어기가 조용히 아무것도 실행하지 않는다.
    그쪽이 더 위험하므로 기본은 '다 있다'로 두고 문서에서 못을 박는다.
    """
    raw = getattr(args, "installed_devices", None)
    if raw is None:
        raw = settings.get("edge", {}).get("installed_devices")
    if raw is None:
        return None
    names = raw.split(",") if isinstance(raw, str) else list(raw)
    return frozenset(n.strip() for n in names if n.strip())


def load_models(model_dir: Path, horizons: tuple[int, ...] = HORIZONS) -> dict:
    """위험유형별 모델을 예측시계마다 읽는다. ``{시계: {위험: 모델}}``."""
    import lightgbm as lgb

    models: dict[int, dict] = {}
    for horizon in horizons:
        bucket = {}
        for risk in BASE_RISKS:
            path = model_dir / f"model_{risk}_h{horizon}.txt"
            if path.exists():
                # 판정 가중치를 함께 싣는다. 이것이 빠지면 제어기가 argmax 로
                # 판정해 공인시험에서 잰 것과 다르게 동작한다.
                bucket[risk] = (
                    lgb.Booster(model_file=str(path)),
                    weather_risk.load_decision_weight(path),
                )
                # 2등급 유형의 전용학습 모델(교차검증 접힘 앙상블) — 있으면 위험
                # 여부를 이것으로 판정한다(weather_risk.combine_binary). 성능평가서의
                # 목표 판정이 이 앙상블로 잰 값이므로 현장도 같은 모델을 써야 한다.
                stem = f"model_{risk}_h{horizon}_binary"
                members = weather_risk.ensemble_paths(model_dir, stem)
                if members:
                    bucket[f"{risk}{BINARY_SUFFIX}"] = (
                        [lgb.Booster(model_file=str(m)) for m in members],
                        None,
                        weather_risk.load_risk_threshold(model_dir / f"{stem}.txt"),
                    )
                # 복합위험 점수용 위험 확률 앙상블(병해)
                members = weather_risk.ensemble_paths(model_dir, f"model_{risk}_h{horizon}_risk")
                if members:
                    bucket[f"{risk}{RISKCV_SUFFIX}"] = [
                        lgb.Booster(model_file=str(m)) for m in members
                    ]
            else:
                LOG.warning("모델 없음: %s", path)
        if bucket:
            # 복합위험 점수 경계 — 학습 때 교차검증에서 고른 값(train_weather)
            threshold = weather_risk.load_compound_threshold(model_dir, horizon)
            if threshold is not None:
                bucket[COMPOUND_THRESHOLD_KEY] = threshold
            models[horizon] = bucket
    return models


def sensor_status(config: EdgeConfig) -> list[dict]:
    """장치별 최근 상태를 화면용으로 만든다.

    배터리와 전파세기는 작물 위험과 무관하지만, **자료가 끊기기 전에 알려
    주는 유일한 신호**다. 값이 사라진 뒤에 알면 그 사이 판단은 이미 비어
    있었던 것이다.
    """
    if not config.devices_path or not Path(config.devices_path).exists():
        return []
    try:
        from ofdf.data import zigbee

        devices = zigbee.load_devices(config.devices_path)
        raw = read_field_long(config.field_dir)
        if raw is None or raw.empty:
            return []
        status = zigbee.device_status(
            raw, devices, extra=non_zigbee_devices(config.devices_path))
    except Exception as exc:                 # 화면 한 칸 때문에 판단이 멈추면 안 된다
        LOG.warning("센서 상태를 만들지 못했다: %s", exc)
        return []

    now = pd.Timestamp.now()
    out = []
    for _, row in status.iterrows():
        last = pd.Timestamp(row["last_seen"])
        minutes = (now - last).total_seconds() / 60.0
        out.append({
            "sensorId": row["sensor_id"],
            "zone": row["zone"],
            "note": row["note"],
            "lastSeen": last.isoformat(),
            "minutesAgo": round(minutes, 1),
            "battery": None if pd.isna(row["battery_pct"]) else float(row["battery_pct"]),
            # WS90 은 배터리를 % 가 아니라 전압으로 준다. 태양광 슈퍼캡이
            # 비어 가는 것이 송신이 끊기기 전의 신호다.
            "batteryMv": None if pd.isna(row.get("battery_mv", float("nan")))
                         else float(row["battery_mv"]),
            "supercap": None if pd.isna(row.get("supercap_v", float("nan")))
                        else float(row["supercap_v"]),
            "batteryV": None if pd.isna(row.get("battery_v", float("nan")))
                        else float(row["battery_v"]),
            "link": None if pd.isna(row["linkquality"]) else float(row["linkquality"]),
            "rssi": None if pd.isna(row.get("rssi", float("nan")))
                    else float(row["rssi"]),
            "variables": list(row["variables"]),
            # 구동부 되읽기 값. '열어라'를 보냈는데 정말 열렸는지는 이것으로만
            # 확인된다 — 지시(actions)와 달리 장치가 스스로 보고한 사실이다.
            "states": list(row["states"]),
        })
    return out


def non_zigbee_devices(devices_path: Path) -> dict[str, tuple[str, str]]:
    """433MHz·에코윗 장치의 ``{센서이름: (구간, 메모)}``.

    이 장치들은 Zigbee 목록에 없다. 화면의 센서 상태 칸이 Zigbee 만 보면
    기상 마스트가 조용히 죽어도 아무도 모른다.
    """
    from ofdf.data import ecowitt, rtl433

    out: dict[str, tuple[str, str]] = {}
    try:
        for device in rtl433.load_rf_devices(devices_path).values():
            out[device.sensor_id] = (device.zone, device.note)
        gateway, channels = ecowitt.load_channels(devices_path)
        if gateway is not None:
            out.setdefault(gateway.sensor_id, (gateway.zone, gateway.note))
        for channel in channels.values():
            out[channel.sensor_id] = (channel.zone, channel.note)
        from ofdf.data import modbus
        rs = modbus.load_rs485(devices_path)
        if rs.enabled:
            out[rs.sensor_id] = (rs.zone, rs.note)
    except Exception as exc:                 # 설정이 깨져도 화면은 떠야 한다
        LOG.warning("비 Zigbee 장치 목록을 읽지 못했다: %s", exc)
    return out


def read_field_long(field_dir: Path) -> pd.DataFrame | None:
    """수집 디렉터리의 세로 형식 자료를 그대로 읽는다(집계 전)."""
    from ofdf.data import field as field_mod

    files = sorted(Path(field_dir).glob("*.csv"))
    if not files:
        return None
    parts = []
    for path in files:
        try:
            parts.append(field_mod.read_field(path))
        except (ValueError, KeyError):
            continue
    if not parts:
        return None
    return pd.concat(parts, ignore_index=True)


def read_hourly(config: EdgeConfig) -> pd.DataFrame | None:
    """현장 수집을 시간 단위로 집계해 읽는다(전 구간)."""
    try:
        return field_data.load(config.field_dir, freq="h")
    except FileNotFoundError:
        LOG.error("수집 파일이 없다: %s", config.field_dir)
        return None


def read_window(config: EdgeConfig, hourly: pd.DataFrame | None = None) -> pd.DataFrame | None:
    """현장 수집에서 최근 관측창을 만든다."""
    if hourly is None:
        hourly = read_hourly(config)
    if hourly is None:
        return None

    zone = field_data.zone_frame(hourly, config.zone)
    if zone.empty:
        LOG.error("구간 '%s' 자료가 비었다", config.zone)
        return None

    # 일사 단위는 add_derived 가 solar_w / solar_mj / solar 중에서 고른다
    for required in ("t_air", "rh", "rain", "wind_speed"):
        if required not in zone.columns:
            zone[required] = np.nan

    window = zone.tail(WINDOW_HOURS + 1)
    return add_derived(window)


def judge_all(models: dict, features: pd.DataFrame) -> dict[int, tuple[dict, dict, dict]]:
    """예측시계마다 판단한다. ``{시계: (등급, 신뢰도, 판단근거)}``."""
    return {h: judge(bucket, features) for h, bucket in sorted(models.items())}


def earliest_onset(
    by_horizon: dict[int, tuple[dict, dict, dict]], risk: str, now: pd.Timestamp
) -> str | None:
    """위험이 처음 주의 이상으로 올라오는 시계를 예상시점으로 돌려준다.

    1시간 모델이 이미 주의라면 한 시간 안의 일이고, 1시간은 정상인데
    3시간이 경계라면 그 사이에 온다. 전에는 시계와 무관하게 '지금+3시간'
    을 적었다 — 예상이 아니라 상수였다.
    """
    for horizon in sorted(by_horizon):
        levels, _, _ = by_horizon[horizon]
        if levels.get(risk, 0) > 0:
            return (now + pd.Timedelta(hours=horizon)).isoformat()
    return None


def _mean_risk(boosters, row: pd.DataFrame) -> float:
    """접힘 모델들의 P(주의 이상) 평균(weather_risk.ensemble_risk_probability 와 같은 값)."""
    if not isinstance(boosters, (list, tuple)):
        boosters = [boosters]
    return float(np.mean([
        weather_risk.risk_probability(b.predict(row.reindex(columns=b.feature_name())))[0]
        for b in boosters
    ]))


def judge(models: dict, features: pd.DataFrame) -> tuple[dict, dict, dict]:
    """위험등급·신뢰도·판단근거를 낸다."""
    row = features.iloc[[-1]]
    levels, confidences, evidence = {}, {}, {}
    risk_proba: dict[str, float] = {}

    for risk, entry in models.items():
        if risk.endswith((BINARY_SUFFIX, RISKCV_SUFFIX)) or risk == COMPOUND_THRESHOLD_KEY:
            continue
        model, weight = entry if isinstance(entry, tuple) else (entry, None)
        columns = model.feature_name()
        proba = model.predict(row.reindex(columns=columns))[0]
        level = int(weather_risk.decide_levels(proba.reshape(1, -1), weight)[0])
        risk_proba[risk] = float(weather_risk.risk_probability(proba.reshape(1, -1))[0])
        binary_entry = models.get(f"{risk}{BINARY_SUFFIX}")
        if binary_entry is not None:
            b_models, _, b_threshold = (tuple(binary_entry) + (None,))[:3]
            p_risk = _mean_risk(b_models, row)
            if b_threshold is None:
                b_threshold = 0.5
            level = int(weather_risk.combine_binary([int(p_risk >= b_threshold)], [level])[0])
            risk_proba[risk] = p_risk
        elif f"{risk}{RISKCV_SUFFIX}" in models:
            risk_proba[risk] = _mean_risk(models[f"{risk}{RISKCV_SUFFIX}"], row)
        levels[risk] = level
        # 신뢰도는 가중치를 적용하지 않은 원래 확률로 적는다 — 농가와
        # 운영자가 보는 값은 모델이 그 등급을 얼마나 확신하는가이지,
        # 판정 규칙이 얼마나 보수적인가가 아니다.
        if binary_entry is not None:
            # 위험 여부를 정한 모델은 전용학습 모델이다. 신뢰도도 그 모델의
            # 확률로 적어야 판정과 신뢰도가 같은 모델에서 나온다. 2등급 유형은
            # 주의와 경계가 같은 조치이므로 '위험일 확률'이 곧 조치의 확신이다.
            p_risk = risk_proba[risk]
            confidences[risk] = p_risk if level > 0 else 1.0 - p_risk
        else:
            confidences[risk] = float(proba[level])

        if level > 0:
            contrib = model.predict(row.reindex(columns=columns), pred_contrib=True)[0]
            n = len(columns)
            values = np.asarray(contrib)[level * (n + 1) : level * (n + 1) + n]
            order = np.argsort(-np.abs(values))[:3]
            evidence[risk] = [
                {
                    "feature": columns[i],
                    "value": float(row.iloc[0].get(columns[i], float("nan"))),
                    "contribution": float(values[i]),
                }
                for i in order
            ]

    threshold = models.get(COMPOUND_THRESHOLD_KEY)
    if threshold is not None and not (
        all(f"{r}{BINARY_SUFFIX}" in models for r in ("rain_wet", "frost"))
        and f"disease{RISKCV_SUFFIX}" in models
    ):
        # 경계는 전용학습 확률로 고른 값이다. 전용학습 모델이 빠진 부분 배포에서
        # 3등급 확률과 비교하면 시험한 규칙이 아니므로 등급 조합으로 물러난다.
        LOG.warning("복합위험 경계가 있으나 전용학습 모델이 없어 등급 조합으로 판정한다")
        threshold = None
    if threshold is not None and {"rain_wet", "disease", "frost"} <= risk_proba.keys():
        # 학습 평가(train_weather)와 같은 규칙 — 구성 위험 확률로 점수를 내고
        # 교차검증에서 고른 경계와 비교한다.
        score = weather_risk.compound_score(
            [risk_proba["rain_wet"]], [risk_proba["disease"]], [risk_proba["frost"]]
        )
        levels["compound"] = int(weather_risk.compound_level(
            score, threshold,
            [levels.get("rain_wet", 0)], [levels.get("disease", 0)], [levels.get("frost", 0)],
        )[0])
        # 점수는 신뢰도(자동 실행 0.70 기준)에 넣지 않는다 — 뜻이 다르다.
        # 판단근거로만 남긴다.
        evidence["compound"] = [
            {"feature": "compound_score", "value": float(score[0]), "contribution": float(threshold)}
        ]
    else:
        levels["compound"] = int(compose_compound(
            [levels.get("rain_wet", 0)], [levels.get("disease", 0)], [levels.get("frost", 0)]
        )[0])
    return levels, confidences, evidence


def sensors_from(
    features: pd.DataFrame, now: pd.Timestamp,
    soil_upper_limit: float = DEFAULT_FIELD_RULES.soil_upper_limit,
) -> SensorState:
    """현장 즉응규칙(L1)이 보는 실측값을 모은다."""
    last = features.iloc[-1]

    def value(name: str, default: float = 0.0) -> float:
        got = last.get(name)
        return default if got is None or pd.isna(got) else float(got)

    # 강풍 판정은 순간최대풍속으로만 한다. 평균 풍속으로는 판정할 수 없다.
    #
    # 참 3초 계측값이 있으면 그것을 쓰고, 없으면 WS90 의 28초 창 최댓값으로
    # 물러선다. 둘은 **다른 통계량**이라 — 28초 창 값이 참 순간최대보다
    # 낮게 나올 수 있다 — 어느 쪽을 썼는지 조치 사유에 적는다. 농가 화면이
    # '3초 순간최대'라고 적는데 실제로는 28초 창 값인 상태를 막는다.
    gust = last.get("wind_gust_3s")
    gust_source = "3초 순간최대"
    if gust is None or pd.isna(gust):
        gust = last.get("wind_gust_window")
        gust_source = "순간최대(28초 창)"
    return SensorState(
        gust_3s=None if gust is None or pd.isna(gust) else float(gust),
        gust_source=gust_source,
        rain_detected=value("rain") > 0 or value("rain_detect") > 0.5,
        soil_above_limit=value("soil_moisture", -1) >= 0 and value("soil_moisture") >= soil_upper_limit,
        hour=int(now.hour),
        shade_deployed_minutes=value("shade_deployed_minutes"),
        shade_open=value("shade_position") > 0.5,
    )


def _round_list(values, digits: int) -> list:
    return [None if pd.isna(v) else round(float(v), digits) for v in values]


def screen_series(observations: pd.DataFrame, hours: int = SERIES_HOURS) -> dict:
    """24시간 추이 그래프(화면 M1)용 — 판단 구간의 기온과 초관부 온도."""
    recent = observations.tail(hours + 1)
    out = {"time": [pd.Timestamp(t).isoformat() for t in recent.index]}
    for key in ("t_air", "canopy_temp"):
        out[key] = (_round_list(recent[key], 1) if key in recent.columns
                    else [None] * len(recent))
    return out


def compare_series(hourly: pd.DataFrame | None, hours: int = SERIES_HOURS) -> dict | None:
    """적용구간과 비교구간의 환경값을 나란히 놓는다(화면 M1 비교 그래프).

    시제품을 단 적용구간과 달지 않은 일반 노지 비교구간이 얼마나 다른지가
    실증의 결과다. 두 구간은 대칭 위치에 같은 센서를 달았으므로, 같은 시각의
    같은 항목을 나란히 그리면 조치의 효과가 그대로 보인다.

    **구간 안에서 직접 잰 값만 쓴다.** ``field.zone_frame`` 은 구간에 없는
    항목을 마스트 값으로 채우는데, 그것을 비교하면 같은 값 두 줄이 겹쳐
    '차이 없음'으로 읽힌다. 센서가 없으면 그 항목은 빼고, 비교구간 자료가
    아예 없으면 ``None`` 을 돌려 화면이 그래프를 숨기게 한다.
    """
    if hourly is None or hourly.empty:
        return None
    recent = hourly.tail(hours + 1)
    variables = []
    for key, name, unit, digits in COMPARE_FIELDS:
        columns = [f"{zone}.{key}" for zone in COMPARE_ZONES]
        if any(c not in recent.columns or recent[c].notna().sum() == 0 for c in columns):
            continue
        treatment, control = (recent[c] for c in columns)
        gap = (treatment - control).dropna()
        variables.append({
            "key": key, "name": name, "unit": unit,
            "treatment": _round_list(treatment, digits),
            "control": _round_list(control, digits),
            # 적용구간 − 비교구간. 양수면 적용구간이 높다.
            "meanDiff": round(float(gap.mean()), 2) if len(gap) else None,
            "lastDiff": round(float(gap.iloc[-1]), 2) if len(gap) else None,
        })
    if not variables:
        return None
    return {
        "time": [pd.Timestamp(t).isoformat() for t in recent.index],
        "variables": variables,
    }


def screen_judgements(
    by_horizon: dict, levels: dict, confidences: dict, evidence: dict, now: pd.Timestamp,
) -> list[dict]:
    """AI 판단 상세(화면 M2)용 — 주의 이상인 위험의 근거·신뢰도·예상시점.

    위험이 높은 것부터 놓는다. 화면은 첫 번째 것을 크게 보여 준다.
    """
    out = []
    for risk, level in sorted(levels.items(), key=lambda kv: -kv[1]):
        if level <= 0:
            continue
        out.append({
            "risk": risk, "name": RISK_LABELS_KO[risk],
            "level": level, "levelName": LEVEL_NAMES[level],
            "confidence": round(confidences.get(risk, 1.0), 3),
            "modelVersion": f"ofdf-weather-{__version__}",
            "expectedOnset": earliest_onset(by_horizon, risk, now),
            "evidence": [
                {"feature": e["feature"], "label": upload_mod.feature_label(e["feature"]),
                 "value": None if pd.isna(e["value"]) else round(e["value"], 2),
                 "contribution": round(e["contribution"], 3)}
                # 복합위험의 근거는 변수 기여도가 아니라 점수와 경계다. 막대로
                # 그리면 뜻이 달라지므로 화면의 기여도 목록에는 넣지 않는다.
                for e in evidence.get(risk, []) if e["feature"] != "compound_score"
            ],
        })
    return out


def screen_history(journal: Journal, count: int = HISTORY_RECORDS) -> list[dict]:
    """제어 이력(화면 M3)용 — 최근 판단들의 조치를 시간순으로 편다."""
    history = []
    for record in journal.tail(count):
        blocked = {(a.get("device"), a.get("command")): a.get("rejected_by", "")
                   for a in record.get("rejected", [])}
        for action in record.get("recommended", []):
            key = (action.get("device"), action.get("command"))
            history.append({
                "time": record_time(record), "layer": action.get("layer"),
                "device": action.get("device"), "command": action.get("command"),
                "reason": action.get("reason", ""), "riskType": action.get("risk_type", ""),
                "executed": key not in blocked and not action.get("advisory"),
                "rejectedBy": blocked.get(key, ""),
                "advisory": bool(action.get("advisory")),
                "userResponse": action.get("user_response"),
            })
    return history


def wall_clock() -> datetime.datetime:
    """판단을 내린 벽시계 시각(초 단위). 시험이 갈아 끼울 수 있게 함수로 둔다."""
    return datetime.datetime.now().replace(microsecond=0)


def write_dashboard(path: Path, payload: dict) -> None:
    """화면이 읽을 파일을 통째로 바꿔 쓴다(읽는 중 깨지지 않게 임시파일 경유)."""
    import json

    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix(path.suffix + ".tmp")
    temp.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    temp.replace(path)


def upload_judgements(
    uploader: "upload_mod.Uploader", now: pd.Timestamp, by_horizon: dict,
    observations: pd.DataFrame, decision,
) -> str:
    """이번 주기의 판단을 큐에 넣고 보낸다. 돌려주는 값은 화면 바닥줄 문구.

    어떤 예외도 밖으로 내지 않는다 — 업로드는 부가 기능이고, 그것 때문에
    제어기의 주기가 깨지면 안 된다.
    """
    try:
        items = upload_mod.build_judgements(
            now, by_horizon,
            model_version=f"ofdf-weather-{__version__}",
            level_names=LEVEL_NAMES,
            environment=observations.iloc[-1],
            decision=decision,
            expected_onset=lambda risk: earliest_onset(by_horizon, risk, now),
        )
        uploader.enqueue(items)
        result = uploader.flush()
        if result.error:
            LOG.warning("서버 업로드 실패: %s · 대기 %d건", result.error, result.pending)
        elif result.sent:
            LOG.info("서버 업로드 %d건 · 대기 %d건", result.sent, result.pending)
        return uploader.status()
    except Exception as exc:                            # noqa: BLE001
        LOG.warning("서버 업로드 중 오류 — 다음 주기에 재시도: %s", exc)
        return f"업로드 오류 · {exc.__class__.__name__}"


def applied_control(
    site: "site_mod.SiteSettings", remote: "settings_mod.RemoteSettings | None",
) -> tuple[float, bool, str]:
    """이번 주기에 실제로 쓸 ``(신뢰도 기준, 권고 고정, 기준의 출처)``.

    신뢰도 기준이 오는 길은 둘이다.

    - **현장 설정** ``site`` — ``configs/fusion.yaml`` 값 위에 현장 화면(``ofdf serve``)
      에서 바꾼 값을 덮은 것. 범위 0.60 ~ 0.95.
    - **Farm365 화면 설정** ``remote`` — 엣지가 가져온 값(``ofdf.settings_sync``).
      범위 0.70 ~ 0.95. 동기화가 꺼져 있으면 ``None``.

    우선순위: 동기화가 꺼져 있으면 현장 설정만 쓴다. 켜져 있으면 **둘 중 더 높은
    (더 조심스러운) 값**을 쓴다. 어느 쪽 화면에서든 기준을 올리면 곧바로 먹고,
    한쪽에서 내린 값이 다른 쪽이 정한 기준 아래로 자동 실행 범위를 넓히지 못한다.
    권고 고정은 Farm365 화면 설정에만 있는 값이다.
    """
    if remote is None:
        return site.confidence_threshold, False, settings_mod.SOURCE_SITE
    # 규칙은 settings_sync.effective_threshold 한 곳에 있다 — 적용 보고도 같은 함수를 쓴다.
    threshold, source = settings_mod.effective_threshold(site.confidence_threshold, remote)
    return threshold, remote.advisory_only, source


def assess(
    models: dict, observations: pd.DataFrame, features: pd.DataFrame,
    now: pd.Timestamp, installed_devices: frozenset[str] | None = None,
    adjust_sensors=None, site: "site_mod.SiteSettings | None" = None,
    confidence_threshold: float | None = None, force_advisory: bool = False,
):
    """관측창 하나를 판단하고 조치를 정한다.

    돌려주는 값은 ``(시계별 판단, 대표 등급, 신뢰도, 판단근거, 조치결정)``.
    상주 실행(:func:`run_once`)과 시연(:mod:`ofdf.demo`)이 **같은 함수**를 쓴다 —
    시연이 따로 판단 로직을 가지면 보여주는 것과 실제 동작이 어긋난다.

    ``adjust_sensors`` 는 시연 전용이다. 현장 즉응규칙(L0·L1)이 보는 실측값을
    바꿔 넣어 강풍·통신두절 같은 상황을 모사한다. 상주 실행은 넘기지 않는다.

    ``site`` 는 현장 설정(신뢰도 기준·즉응규칙 기준, 화면 M6 에서 바꾼 값 포함)이다.
    없으면 사업계획서 초기 기준으로 판단한다(시연이 그렇다).

    ``confidence_threshold`` 를 주면 ``site`` 의 신뢰도 기준 대신 그 값을 쓴다.
    상주 실행이 현장 설정과 Farm365 화면 설정을 합친 값(:func:`applied_control`)을
    넘기는 자리다. ``force_advisory`` 는 권고 고정 — AI(L2) 조치를 전부 농가 승인
    대기로 둔다. 둘 다 생략하면 기존 동작이다.
    """
    rules = site.field_rules if site is not None else DEFAULT_FIELD_RULES
    threshold = site.confidence_threshold if site is not None else CONFIDENCE_THRESHOLD
    if confidence_threshold is not None:
        threshold = confidence_threshold
    by_horizon = judge_all(models, features)
    # 조치는 대표 시계(가장 먼 것)로 정한다. 더 멀리 보는 쪽이 선행시간을
    # 확보하고, 짧은 시계는 예상시점을 좁히는 데 쓴다.
    levels, confidences, evidence = by_horizon[max(by_horizon)]
    reasons = compound_reasons(
        levels.get("rain_wet", 0), levels.get("disease", 0), levels.get("frost", 0)
    )
    if levels.get("compound", 0) > 0 and not reasons:
        # 점수 판정은 구성 위험이 각각 주의 경계를 넘기 전에도 복합을 부를 수
        # 있다. 그때도 근거 없이 알리지 않도록 확률 조합을 근거로 적는다.
        reasons = [
            f"강우·과습과 병해 유리환경·저온·서리 위험이 함께 높아지는 중"
            f" (복합 점수 {evidence.get('compound', [{}])[0].get('value', 0):.2f})"
        ]
    sensors = sensors_from(observations, now, rules.soil_upper_limit)
    if adjust_sensors is not None:
        sensors = adjust_sensors(sensors)
    decision = decide(levels, sensors, confidence=confidences, compound_reasons=reasons,
                      confidence_threshold=threshold, installed_devices=installed_devices,
                      field_rules=rules, force_advisory=force_advisory)

    return by_horizon, levels, confidences, evidence, decision


def run_once(
    config: EdgeConfig, models: dict, journal: Journal,
    forecast_gate: "ForecastGateway | None" = None,
    uploader: "upload_mod.Uploader | None" = None,
    settings: "settings_mod.SettingsSync | None" = None,
) -> bool:
    """한 주기를 수행한다. 성공하면 True.

    ``uploader`` 가 있으면 끝에서 판단을 Farm365 서버로 올린다(``ofdf.upload``).
    없으면(환경변수 미설정) 원본과 똑같이 로컬 기록만 한다.

    ``settings`` 가 있으면 판단 전에 Farm365 화면 설정(신뢰도 기준·권고 고정)을
    가져온다(``ofdf.settings_sync``). 가져오기에 실패하면 직전 값으로 돈다. 없으면
    현장 설정(``fusion.yaml`` + 현장 화면에서 바꾼 값)만으로 돈다. 둘이 함께 있을 때의
    우선순위는 :func:`applied_control` 에 있다.
    """
    hourly = read_hourly(config)
    observations = read_window(config, hourly)
    if observations is None or observations.empty:
        return False
    # 화면에서 바꾼 설정은 매 주기 다시 읽는다 — 재시작 없이 다음 판단부터 반영.
    # 상태 파일이 어떻게 깨져 있어도 판단은 돈다. 못 읽으면 설정 파일 값으로 간다.
    try:
        site = config.site_settings()
    except Exception:                                      # noqa: BLE001
        LOG.exception("화면 설정을 읽지 못했다 — 설정 파일 값으로 판단한다")
        site = config.base_settings()

    features = build_features(observations)
    now = pd.Timestamp(features.index[-1])

    # 예보는 보조 입력이다. 못 받아도 판단을 멈추지 않는다 — 제어기는
    # 통신이 끊긴 채로도 돌아야 하고, 예보를 못 받아 서리 판단이 멈추면
    # 그것이 더 큰 사고다.
    forecast_status = "미연동"
    if forecast_gate is not None:
        forecast_gate.fetch(now, tuple(sorted(models)) or HORIZONS)
        forecast_status = forecast_gate.status
        if forecast_gate.last_error:
            LOG.warning("예보 실패: %s (%s)", forecast_gate.last_error, forecast_status)

    # Farm365 화면 설정 — 판단 직전에 가져온다. 실패·범위 밖이면 sync 가 직전 값을
    # 돌려준다(예외를 내지 않는다). 적용 보고에는 실제로 쓰는 구동부 목록(현장 화면에서
    # 바꾼 것 포함)과, 현장 설정과 견줘 실제로 쓰는 신뢰도 기준을 싣는다.
    remote = (settings.sync(site.installed_devices, site.confidence_threshold)
              if settings is not None else None)
    threshold, advisory_only, threshold_source = applied_control(site, remote)

    by_horizon, levels, confidences, evidence, decision = assess(
        models, observations, features, now, site.installed_devices, site=site,
        confidence_threshold=threshold, force_advisory=advisory_only,
    )
    # 농가가 화면에서 누른 승인·거부(L3). 유효시간은 벽시계로 잰다 — 자료의
    # 마지막 시각(now)은 수집이 밀리면 과거에 머문다.
    try:
        responses = site_mod.active_responses(config.state_dir)
    except Exception:                                      # noqa: BLE001
        LOG.exception("농가 응답을 읽지 못했다 — 응답 없이 판단한다")
        responses = {}
    applied = apply_user_responses(
        decision, {key: item["response"] for key, item in responses.items()})

    judgements = [
        RiskJudgement(
            risk_type=risk, horizon_hours=HORIZON, level=level,
            level_name=LEVEL_NAMES[level], confidence=confidences.get(risk, 1.0),
            expected_onset=earliest_onset(by_horizon, risk, now),
            evidence=evidence.get(risk, []),
        )
        for risk, level in levels.items() if level > 0
    ]
    journal.append(record_from_decision(
        now.to_pydatetime(), config.station, f"ofdf-weather-{__version__}",
        {k: float(observations.iloc[-1][k])
         for k in ("t_air", "rh", "canopy_temp", "soil_moisture", "soil_index")
         if k in observations.columns and pd.notna(observations.iloc[-1][k])},
        judgements, decision, user_responses=applied, recorded_at=wall_clock(),
    ))

    active = [f"{RISK_LABELS_KO[r]} {LEVEL_NAMES[l]}" for r, l in levels.items() if l > 0]
    LOG.info(
        "%s · %s · 조치 %d건(거부 %d) · %s",
        now.strftime("%m-%d %H시"), ", ".join(active) or "전 유형 정상",
        len(decision.executable()),
        sum(1 for a in decision.actions if a.rejected_by), decision.mode,
    )

    # 서버 업로드 — 저널에 적은 뒤에, 화면을 쓰기 전에. 업로드가 실패해도
    # 판단·기록·화면은 끝난 뒤라 영향이 없고, 실패 사실만 화면 바닥줄에 남는다.
    upload_status = upload_mod.STATUS_DISABLED
    if uploader is not None:
        upload_status = upload_judgements(
            uploader, now, by_horizon, observations, decision,
        )

    if config.dashboard_path:
        write_dashboard(config.dashboard_path, {
            "generated": datetime.datetime.now().isoformat(),
            "station": config.station, "now": now.isoformat(),
            "modelVersion": f"ofdf-weather-{__version__}", "mode": decision.mode,
            "forecastStatus": forecast_status,
            "uploadStatus": upload_status,
            "sensors": sensor_status(config),
            "environment": [
                {"key": k, "name": upload_mod.feature_label(k),
                 "unit": ENVIRONMENT_UNITS.get(k, ""),
                 "value": round(float(observations.iloc[-1][k]), 2)}
                # soil_moisture 는 센서 실측, soil_index 는 물수지 대리지표다.
                # 둘 다 보내고 화면이 실측을 먼저 쓴다 — 센서를 달아 놓고
                # 추정값을 보여주면 안 된다.
                for k in ("t_air", "canopy_temp", "rh", "leaf_wetness",
                          "solar_w", "rain", "soil_moisture", "soil_index",
                          "wind_speed")
                if k in observations.columns and pd.notna(observations.iloc[-1][k])
            ],
            "cards": [
                {"risk": r, "name": RISK_LABELS_KO[r],
                 "horizons": {
                     str(h): {
                         "level": by_horizon[h][0].get(r, 0),
                         "levelName": LEVEL_NAMES[by_horizon[h][0].get(r, 0)],
                         "confidence": round(by_horizon[h][1].get(r, 1.0), 3),
                     }
                     for h in sorted(by_horizon) if r in by_horizon[h][0]
                 }}
                for r, l in levels.items()
            ],
            "judgements": screen_judgements(by_horizon, levels, confidences, evidence, now),
            "actions": [
                {"id": a.action_id,
                 "device": a.device, "command": a.command, "layer": int(a.layer),
                 "reason": a.reason, "riskType": a.risk_type,
                 "executed": not a.rejected_by and not a.advisory,
                 "rejectedBy": a.rejected_by, "advisory": a.advisory,
                 # 농가가 승인하면 기계가 실행할 수 있는 권고에만 단추가 붙는다
                 "needsApproval": a.needs_approval,
                 "userResponse": a.user_response or None,
                 "respondedAt": (responses.get(a.action_id) or {}).get("at")
                                if a.user_response else None}
                for a in decision.actions
            ],
            "history": screen_history(journal),
            "series": screen_series(observations),
            "compare": compare_series(hourly),
            "settings": site.values(),
            # 이번 판단에 실제로 쓴 값. 현장 설정과 Farm365 화면 설정을 합친 결과라
            # 위 settings(현장 화면이 고치는 값)와 다를 수 있다.
            "applied": {
                "confidenceThreshold": threshold,
                "advisoryOnly": advisory_only,
                "thresholdSource": threshold_source,
                "remoteSync": settings is not None,
            },
        })
    return True


def run_sensors(args: argparse.Namespace) -> int:
    """수집 범위를 점검해 보여 준다.

    '모든 센서 데이터를 받는다'는 말은 확인할 수 있어야 한다. 센서를 달고
    화면에 뭔가 나오는 것을 보고 끝내면, 빠진 변수는 비가 오는 날이나 서리가
    내리는 날에야 드러난다. 그때는 이미 늦다.
    """
    import json as json_mod

    from ofdf.data import coverage as coverage_mod

    observed = None
    field_dir = Path(args.field)
    if field_dir.exists():
        observed = read_field_long(field_dir)

    frame = coverage_mod.coverage(args.devices, observed=observed)

    if args.json:
        records = []
        for _, row in frame.iterrows():
            last = row["last_seen"]
            records.append({
                "variable": row["variable"], "unit": row["unit"],
                "status": row["status"], "paths": list(row["paths"]),
                "note": row["note"], "rows": int(row["rows"]),
                "lastSeen": None if pd.isna(last) else pd.Timestamp(last).isoformat(),
            })
        points = coverage_mod.points_per_zone(args.devices)
        print(json_mod.dumps(
            {"summary": coverage_mod.summary(frame), "variables": records,
             "conflicts": coverage_mod.conflicts(args.devices),
             "unconfigured": coverage_mod.unconfigured_devices(
                 args.devices, field_dir / "capture"),
             "points": [
                 {"zone": r["zone"], "variable": r["variable"],
                  "points": int(r["points"]), "sensors": list(r["sensors"])}
                 for _, r in points.iterrows()]},
            ensure_ascii=False, indent=2))
    else:
        print(coverage_mod.format_report(frame))
        if observed is None:
            print("수집 디렉터리가 비어 있다. 브리지를 띄우면 '수신확인'이 채워진다.")

    problems = coverage_mod.conflicts(args.devices)
    capture_dir = field_dir / "capture"
    missing = coverage_mod.unconfigured_devices(args.devices, capture_dir)
    if not args.json:
        points = coverage_mod.points_per_zone(args.devices)
        single = points[points["points"] < 2]
        if not points.empty:
            print("[측정점] 구간·변수별 센서 수 — 1점은 그 센서가 죽으면 판단이 빈다")
            for _, row in points.iterrows():
                mark = "  " if row["points"] >= 2 else "▲ "
                print(f"  {mark}{row['zone']:<10} {row['variable']:<16} "
                      f"{row['points']}점  {', '.join(row['sensors'])}")
            if not single.empty:
                print(f"  ▲ 외줄 {len(single)}곳")
            print()
        if missing:
            print(f"[미설정 장치] 페어링은 됐는데 설정에 없다 — 값이 버려지고 있다")
            for d in missing:
                print(f"  · {d['friendly_name']}  {d['vendor']} {d['model']}  "
                      f"{d['description']}")
            print(f"  configs/devices.yaml 의 devices: 에 한 줄씩 적는다 "
                  f"(kind·zone·sensor_id)")
            print()
        if problems:
            print("[설정 확인]")
            for note in problems:
                print(f"  · {note}")
            print()

    if args.strict and ((frame["status"] == "장비없음").any() or problems or missing):
        return 1
    return 0


def run_demo(args: argparse.Namespace) -> int:
    """상황별 시연을 돌린다. 현장 기록에는 아무것도 쓰지 않는다."""
    from ofdf import demo

    cases = demo.load_cases()
    if args.list:
        for case in cases:
            print(f"{case.id:14s} {case.title}  [{case.kind}]")
        return 0

    if args.case != "all":
        try:
            cases = [demo.find_case(cases, name.strip())
                     for name in args.case.split(",") if name.strip()]
        except KeyError as exc:
            LOG.error("%s", exc.args[0])
            return 2

    # 모델 위치와 설치 장치는 상주 실행과 같은 순서(명령행 → 설정 YAML → 기본값)로
    # 정한다. 현장 설정을 그대로 물려야 '이 현장이면 이렇게 한다'가 된다.
    for name in ("field", "journal", "dashboard", "zone", "period", "station", "devices"):
        setattr(args, name, None)
    config = load_config(args)
    models = load_models(config.model_dir)
    if not models:
        LOG.error("모델이 하나도 없다: %s", config.model_dir)
        return 1

    payloads = []
    for number, case in enumerate(cases, start=1):
        steps = demo.replay(case, models, config.installed_devices)
        text = demo.render_text(case, steps, number, len(cases))
        if args.pause > 0:
            # 시점(■) 단위로 끊어 찍는다
            for block in text.split("\n\n"):
                print(block + "\n", flush=True)
                time.sleep(args.pause)
        else:
            print(text, flush=True)
        payloads.append(demo.case_payload(case, steps))

    print()
    print("※ 위는 과거 실제 관측을 다시 흘려 넣은 시연이다. 현장 판단 이력·서버·현장 화면에는 "
          "기록하지 않았고 장치도 움직이지 않았다.")
    if args.export:
        demo.write_export(Path(args.export), payloads, config.model_dir)
        print(f"※ 시연 화면 자료: {args.export}  (dashboard/demo.html 에서 본다)")
    return 0


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    logging.basicConfig(
        level=logging.DEBUG if args.verbose else logging.INFO,
        format="%(asctime)s %(levelname)s %(message)s",
    )
    if args.command == "sensors":
        return run_sensors(args)
    if args.command == "demo":
        return run_demo(args)

    config = load_config(args)

    if args.command == "serve":
        # 화면 서버는 모델을 읽지 않는다. 판단이 죽어도 화면은 떠 있어야 한다.
        from ofdf import server

        directory = Path(args.dashboard_dir) if args.dashboard_dir else (
            config.dashboard_path.parent if config.dashboard_path else Path("dashboard"))
        return server.serve(config, directory, host=args.bind, port=args.port)

    models = load_models(config.model_dir)

    from ofdf.data.forecast import ForecastGateway, build_provider
    gate = ForecastGateway(build_provider(config.kma_service_key))
    if config.kma_service_key:
        LOG.info("기상청 단기예보 연동 (격자 %s)", "나주 남평")
    else:
        LOG.info("예보 인증키 없음 — 관측만으로 판단한다")
    if not models:
        LOG.error("모델이 하나도 없다: %s", config.model_dir)
        return 1
    # models 는 {시계: {위험유형: 모델}} 이라 len() 은 시계 수다. 모델 수를
    # 묻는 자리이므로 실제 개수를 센다.
    LOG.info("ofdf %s · 모델 %d개(시계 %s) · 구간 '%s' · 주기 %d초",
             __version__, sum(
                 sum(len(v[0]) if k.endswith(BINARY_SUFFIX) else len(v) if k.endswith(RISKCV_SUFFIX) else 1
                     for k, v in b.items() if k != COMPOUND_THRESHOLD_KEY)
                 for b in models.values()),
             "·".join(f"{h}h" for h in sorted(models)),
             config.zone, config.period)

    journal = Journal(config.journal_path)

    # Farm365 서버 업로드 — OFDF_UPLOAD_URL / OFDF_DEVICE_KEY_FILE 둘이 다
    # 있을 때만 켜진다. 큐는 저널 옆(logs/upload_queue.jsonl)에 둔다.
    uploader = upload_mod.Uploader.from_env(
        config.journal_path.parent / "upload_queue.jsonl",
        agent_version=f"ofdf-{__version__}",
    )
    if uploader is not None:
        LOG.info("서버 업로드 연동: %s (큐 %s)", uploader.url, uploader.queue_path)
    else:
        LOG.info("서버 업로드 미설정 — 로컬 기록만 한다")

    # 화면 설정 동기화 — OFDF_SETTINGS_URL / OFDF_DEVICE_KEY_FILE 둘이 다 있을 때만.
    # 받은 값은 저널 옆(logs/remote_settings.json)에 둔다.
    settings = settings_mod.SettingsSync.from_env(
        config.journal_path.parent / "remote_settings.json",
        agent_version=f"ofdf-{__version__}",
    )
    if settings is not None:
        LOG.info("화면 설정 동기화: %s (저장 %s)", settings.url, settings.store_path)
    else:
        LOG.info("Farm365 화면 설정 동기화 미설정 — 현장 설정(fusion.yaml·현장 화면)으로 돈다")

    if args.command == "once":
        return 0 if run_once(config, models, journal, gate, uploader, settings) else 1

    stopping = False

    def stop(signum, _frame):
        nonlocal stopping
        LOG.info("신호 %d 수신 — 이번 주기를 마치고 멈춘다", signum)
        stopping = True

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)

    while not stopping:
        started = time.monotonic()
        try:
            run_once(config, models, journal, gate, uploader, settings)
        except Exception:                                  # noqa: BLE001
            # 한 주기가 실패해도 멈추지 않는다. 통신이 끊겨도 혼자 돌아야 한다.
            LOG.exception("주기 수행 실패 — 다음 주기에 다시 시도한다")

        remaining = config.period - (time.monotonic() - started)
        while remaining > 0 and not stopping:
            time.sleep(min(1.0, remaining))
            remaining -= 1.0
    LOG.info("정지")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
