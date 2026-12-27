"""엣지 실행 루프 검증."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from ofdf import cli
from ofdf.action.journal import Journal
from ofdf.action.recommend import SensorState
from ofdf.features.derived import add_derived


@pytest.fixture
def field_dir(tmp_path):
    """현장 수집 디렉터리를 흉내 낸다 — 서리가 오는 밤."""
    ts = pd.date_range("2025-11-20", periods=60 * 60, freq="1min")
    rows = []
    hours = ts.hour.to_numpy()
    night = (hours >= 18) | (hours < 8)
    base_t = np.where(night, 3.0, 12.0)

    for zone, variables in [
        ("mast", {"t_air": base_t, "rh": 95.0, "solar": np.where(night, 0.0, 400.0),
                  "rain": 0.0, "wind_speed": 0.5, "wind_gust_3s": 1.0}),
        ("treatment", {"t_air": base_t - 0.5, "rh": 97.0,
                       "canopy_temp": base_t - np.where(night, 2.5, 0.0),
                       "leaf_wetness": 0.9, "soil_moisture": 30.0}),
    ]:
        for variable, value in variables.items():
            rows.append(pd.DataFrame({
                "ts": ts, "zone": zone, "sensor_id": f"{zone}-{variable}",
                "variable": variable, "value": value, "quality": "ok",
            }))
    pd.concat(rows, ignore_index=True).to_csv(tmp_path / "field.csv", index=False)
    return tmp_path


@pytest.fixture
def models(tmp_path):
    """작은 모델 4종을 만들어 둔다."""
    import lightgbm as lgb

    rng = np.random.default_rng(0)
    out = tmp_path / "models"
    out.mkdir()
    index = pd.date_range("2025-10-01", periods=900, freq="h")
    frame = pd.DataFrame({
        "t_air": rng.normal(10, 6, 900), "rh": rng.uniform(40, 100, 900),
        "rain": 0.0, "solar_w": 0.0, "wind_speed": 1.0,
        "canopy_temp": rng.normal(8, 6, 900), "soil_index": 50.0,
        "leaf_wetness": 1.0, "vpd": 0.3, "dew_point": 5.0,
        "cloud_cover": 0.3, "et0": 0.1,
    }, index=index)
    from ofdf.features.weather import build_features
    features = build_features(add_derived(frame))

    for risk in cli.BASE_RISKS:
        y = (features["t_air"] < 5).astype(int) if risk == "frost" else np.zeros(len(features), int)
        y[:3] = [0, 1, 2]                       # 세 등급이 모두 나오게 한다
        booster = lgb.train(
            {"objective": "multiclass", "num_class": 3, "verbose": -1, "num_leaves": 4},
            lgb.Dataset(features, label=y), num_boost_round=5,
        )
        booster.save_model(str(out / f"model_{risk}_h3.txt"))
    return out


def test_once_writes_journal_and_dashboard(field_dir, models, tmp_path):
    journal = tmp_path / "journal.jsonl"
    dashboard = tmp_path / "data.json"
    code = cli.main([
        "once", "--field", str(field_dir), "--models", str(models),
        "--journal", str(journal), "--dashboard", str(dashboard),
    ])
    assert code == 0
    assert journal.exists() and dashboard.exists()

    record = json.loads(journal.read_text(encoding="utf-8").splitlines()[0])
    assert record["station"] and record["model_version"].startswith("ofdf-weather-")
    assert "recommended" in record

    payload = json.loads(dashboard.read_text(encoding="utf-8"))
    assert {"station", "now", "mode", "cards", "actions"} <= payload.keys()
    assert len(payload["cards"]) == len(cli.BASE_RISKS) + 1      # 복합위험 포함


def test_missing_models_fail_loudly(field_dir, tmp_path):
    assert cli.main([
        "once", "--field", str(field_dir), "--models", str(tmp_path / "없음"),
        "--journal", str(tmp_path / "j.jsonl"), "--dashboard", "",
    ]) == 1


def test_missing_field_data_does_not_crash(models, tmp_path):
    """수집 파일이 없어도 예외로 죽지 않는다 — 제어기는 계속 돌아야 한다."""
    assert cli.main([
        "once", "--field", str(tmp_path / "없음"), "--models", str(models),
        "--journal", str(tmp_path / "j.jsonl"), "--dashboard", "",
    ]) == 1


def test_sensors_without_gust_do_not_fake_wind():
    """3초 순간최대풍속이 없으면 강풍을 판정하지 않는다.

    평균 풍속으로 순간최대 기준을 대신하면 강풍 안전규칙이 틀린 값으로 돈다.
    """
    index = pd.date_range("2025-11-20 22:00", periods=2, freq="h")
    frame = pd.DataFrame({"wind_speed": [3.0, 3.0], "rain": [0.0, 0.0]}, index=index)
    state = cli.sensors_from(frame, pd.Timestamp("2025-11-20 23:00"))
    assert state.gust_3s is None


def test_sensors_use_measured_gust():
    index = pd.date_range("2025-11-20 22:00", periods=2, freq="h")
    frame = pd.DataFrame({"wind_gust_3s": [2.0, 9.4], "rain": [0.0, 0.0]}, index=index)
    state = cli.sensors_from(frame, pd.Timestamp("2025-11-20 23:00"))
    assert state.gust_3s == pytest.approx(9.4)


def test_dashboard_write_is_atomic(tmp_path):
    """화면이 읽는 중 깨진 파일을 보지 않도록 임시파일을 거친다."""
    path = tmp_path / "data.json"
    cli.write_dashboard(path, {"a": 1})
    cli.write_dashboard(path, {"a": 2})
    assert json.loads(path.read_text(encoding="utf-8"))["a"] == 2
    assert not list(tmp_path.glob("*.tmp"))


def test_add_derived_accepts_both_solar_units():
    """관측소는 MJ/m², 현장 일사계는 W/m² 를 준다. 둘 다 받아야 한다."""
    index = pd.date_range("2025-10-01", periods=3, freq="h")
    base = {"t_air": 15.0, "rh": 70.0, "rain": 0.0, "wind_speed": 1.0, "et0": 0.1}

    station = add_derived(pd.DataFrame({**base, "solar_mj": 1.0}, index=index))
    field = add_derived(pd.DataFrame({**base, "solar": 277.8}, index=index))
    # WS90 은 일사계가 아니라 조도계라 lux 로 들어온다.
    lux = add_derived(pd.DataFrame({**base, "illuminance": 35197.0}, index=index))

    assert station["solar_w"].iloc[0] == pytest.approx(277.8, rel=1e-3)
    assert field["solar_w"].iloc[0] == pytest.approx(277.8, rel=1e-3)
    assert lux["solar_w"].iloc[0] == pytest.approx(277.8, rel=1e-3)


def test_measured_irradiance_wins_over_lux_conversion():
    """lux 환산은 근사다. 일사계 실측이 있으면 그쪽을 써야 한다."""
    index = pd.date_range("2025-10-01", periods=2, freq="h")
    frame = pd.DataFrame(
        {
            "t_air": 15.0, "rh": 70.0, "rain": 0.0, "wind_speed": 1.0, "et0": 0.1,
            "solar": 500.0,
            "illuminance": 35197.0,   # 환산하면 277.8 W/m^2 — 쓰이면 안 된다
        },
        index=index,
    )
    assert add_derived(frame)["solar_w"].iloc[0] == pytest.approx(500.0)


def test_measured_canopy_temp_is_not_overwritten_by_proxy():
    """초관부 온도센서를 달았으면 추정값이 아니라 실측으로 판단해야 한다."""
    index = pd.date_range("2025-10-01", periods=3, freq="h")
    frame = pd.DataFrame(
        {
            "t_air": 2.0, "rh": 90.0, "rain": 0.0,
            "wind_speed": 0.5, "solar": 0.0, "et0": 0.1,
            # 복사냉각으로 2m 기온보다 훨씬 낮게 측정된 값
            "canopy_temp": [-2.5, -3.0, np.nan],
        },
        index=index,
    )
    out = add_derived(frame)

    assert out["canopy_temp"].iloc[0] == pytest.approx(-2.5)
    assert out["canopy_temp"].iloc[1] == pytest.approx(-3.0)
    assert list(out["canopy_temp_source"]) == ["measured", "measured", "proxy"]
    # 결측 시각은 대리지표로 메워서 판단이 비지 않아야 한다.
    assert not pd.isna(out["canopy_temp"].iloc[2])


def test_proxy_is_used_when_sensor_column_is_absent_or_empty():
    """센서가 없거나 통째로 결측이면 종전처럼 대리지표로 돌아간다."""
    index = pd.date_range("2025-10-01", periods=2, freq="h")
    base = {
        "t_air": 2.0, "rh": 90.0, "rain": 0.0,
        "wind_speed": 0.5, "solar": 0.0, "et0": 0.1,
    }
    absent = add_derived(pd.DataFrame(base, index=index))
    empty = add_derived(pd.DataFrame({**base, "canopy_temp": np.nan}, index=index))

    assert set(absent["canopy_temp_source"]) == {"proxy"}
    assert set(empty["canopy_temp_source"]) == {"proxy"}
    assert absent["canopy_temp"].notna().all()
    assert absent["canopy_temp"].equals(empty["canopy_temp"])


def test_source_columns_do_not_leak_into_model_features():
    """출처 컬럼은 기록용이다. 모델 입력으로 새면 안 된다."""
    from ofdf.features.weather import build_features

    index = pd.date_range("2025-10-01", periods=4, freq="h")
    frame = pd.DataFrame(
        {
            "t_air": 2.0, "rh": 90.0, "rain": 0.0,
            "wind_speed": 0.5, "solar": 0.0, "et0": 0.1,
            "canopy_temp": -2.0, "leaf_wetness": 1.0,
        },
        index=index,
    )
    features = build_features(add_derived(frame))
    assert not [c for c in features.columns if c.endswith("_source")]


# ---------------------------------------------------------------------------
# 설정 합치기 — 명시된 명령행 인자 → YAML → 기본값
# ---------------------------------------------------------------------------

def test_yaml_field_dir_is_honoured_when_cli_is_silent(tmp_path):
    """원본은 argparse 기본값이 YAML data.field_dir 를 항상 덮었다."""
    config_path = tmp_path / "weather.yaml"
    config_path.write_text(
        "data:\n  field_dir: /srv/field\nedge:\n  model_dir: /srv/models\n"
        "  journal_path: /var/log/ofdf/journal.jsonl\n  station: 공산면\n  period: 120\n",
        encoding="utf-8",
    )
    config = cli.load_config(cli.parse_args(["once", "--config", str(config_path)]))
    assert config.field_dir == Path("/srv/field")
    assert config.model_dir == Path("/srv/models")
    assert config.journal_path == Path("/var/log/ofdf/journal.jsonl")
    assert config.station == "공산면" and config.period == 120
    # YAML 에 없는 것은 기본값
    assert config.dashboard_path == Path(cli.DEFAULTS["dashboard_path"])
    assert config.zone == cli.DEFAULTS["zone"]


def test_explicit_cli_beats_yaml(tmp_path):
    config_path = tmp_path / "weather.yaml"
    config_path.write_text("data:\n  field_dir: /srv/field\n", encoding="utf-8")
    config = cli.load_config(cli.parse_args(
        ["once", "--config", str(config_path), "--field", "/mnt/usb/field"]))
    assert config.field_dir == Path("/mnt/usb/field")


def test_defaults_without_config_or_cli():
    config = cli.load_config(cli.parse_args(["once"]))
    assert config.field_dir == Path("data/field")
    assert config.model_dir == Path("artifacts/weather")
    assert config.journal_path == Path("logs/journal.jsonl")
    assert config.dashboard_path == Path("dashboard/data.json")
    assert config.devices_path == Path("configs/devices.yaml")
    assert config.period == cli.DEFAULT_PERIOD


def test_empty_dashboard_argument_disables_dashboard(tmp_path):
    config_path = tmp_path / "weather.yaml"
    config_path.write_text("edge:\n  dashboard_path: /srv/www/data.json\n", encoding="utf-8")
    assert cli.load_config(cli.parse_args(
        ["once", "--config", str(config_path)])).dashboard_path == Path("/srv/www/data.json")
    assert cli.load_config(cli.parse_args(
        ["once", "--config", str(config_path), "--dashboard", ""])).dashboard_path is None


# ---------------------------------------------------------------------------
# 서버 업로드 연동 — 환경변수가 없으면 동작 무변, 있으면 큐에 넣고 보낸다
# ---------------------------------------------------------------------------

def test_once_without_upload_env_is_unchanged(field_dir, models, tmp_path, monkeypatch):
    monkeypatch.delenv("OFDF_UPLOAD_URL", raising=False)
    monkeypatch.delenv("OFDF_DEVICE_KEY_FILE", raising=False)
    journal = tmp_path / "logs" / "journal.jsonl"
    dashboard = tmp_path / "data.json"
    assert cli.main(["once", "--field", str(field_dir), "--models", str(models),
                     "--journal", str(journal), "--dashboard", str(dashboard)]) == 0
    payload = json.loads(dashboard.read_text(encoding="utf-8"))
    assert payload["uploadStatus"] == "미연동"
    assert not (tmp_path / "logs" / "upload_queue.jsonl").exists()


def test_once_uploads_when_configured(field_dir, models, tmp_path, monkeypatch):
    from ofdf import upload

    key_file = tmp_path / "device.key"
    key_file.write_text("abc\n", encoding="utf-8")
    monkeypatch.setenv("OFDF_UPLOAD_URL", "https://example.test/api/field/device/judgements")
    monkeypatch.setenv("OFDF_DEVICE_KEY_FILE", str(key_file))

    calls = []

    class Response:
        status_code = 200
        text = '{"accepted": 10, "duplicates": 0}'

    def fake_post(url, *, json, headers, timeout):
        calls.append((url, json, headers))
        return Response()

    monkeypatch.setattr(upload.requests, "post", fake_post)

    journal = tmp_path / "logs" / "journal.jsonl"
    dashboard = tmp_path / "data.json"
    assert cli.main(["once", "--field", str(field_dir), "--models", str(models),
                     "--journal", str(journal), "--dashboard", str(dashboard)]) == 0

    assert len(calls) == 1
    url, body, headers = calls[0]
    assert url == "https://example.test/api/field/device/judgements"
    assert headers["X-Device-Key"] == "abc"
    assert body["agent_version"] == f"ofdf-{cli.__version__}"
    # 모델 픽스처는 3시간 시계만 → 위험 5종(복합 포함) × 1
    assert len(body["judgements"]) == len(cli.BASE_RISKS) + 1
    first = body["judgements"][0]
    assert first["ts"].endswith("+09:00") and first["horizon_h"] == 3
    assert first["model_version"].startswith("ofdf-weather-")
    assert set(first["environment"]) <= set(upload.ENVIRONMENT_KEYS)

    # 큐는 저널 옆에 생기고 성공분은 비워진다
    queue = tmp_path / "logs" / "upload_queue.jsonl"
    assert queue.exists() and queue.read_text(encoding="utf-8") == ""
    payload = json.loads(dashboard.read_text(encoding="utf-8"))
    assert payload["uploadStatus"].startswith("업로드 0분 전")
    assert "대기 0건" in payload["uploadStatus"]


def test_once_keeps_queue_when_server_is_down(field_dir, models, tmp_path, monkeypatch):
    """서버가 죽어도 판단·기록·화면은 그대로 끝나고, 판단은 큐에 남는다."""
    import requests

    from ofdf import upload

    key_file = tmp_path / "device.key"
    key_file.write_text("abc", encoding="utf-8")
    monkeypatch.setenv("OFDF_UPLOAD_URL", "https://example.test/x")
    monkeypatch.setenv("OFDF_DEVICE_KEY_FILE", str(key_file))

    def dead(url, **kwargs):
        raise requests.ConnectionError("down")

    monkeypatch.setattr(upload.requests, "post", dead)
    journal = tmp_path / "logs" / "journal.jsonl"
    dashboard = tmp_path / "data.json"
    assert cli.main(["once", "--field", str(field_dir), "--models", str(models),
                     "--journal", str(journal), "--dashboard", str(dashboard)]) == 0
    assert journal.exists()
    queued = (tmp_path / "logs" / "upload_queue.jsonl").read_text(encoding="utf-8").splitlines()
    assert len(queued) == len(cli.BASE_RISKS) + 1
    payload = json.loads(dashboard.read_text(encoding="utf-8"))
    assert "실패" in payload["uploadStatus"] and f"대기 {len(queued)}건" in payload["uploadStatus"]


# ---------------------------------------------------------------------------
# 화면 설정 동기화 — run_once 가 받은 값을 decide 에 실제로 넘기는가
# ---------------------------------------------------------------------------

def _run_with_settings(field_dir, models, tmp_path, monkeypatch, post, *, env=True):
    from ofdf import settings_sync

    key_file = tmp_path / "device.key"
    key_file.write_text("abc", encoding="utf-8")
    monkeypatch.delenv("OFDF_UPLOAD_URL", raising=False)
    if env:
        monkeypatch.setenv("OFDF_SETTINGS_URL", "https://example.test/api/field/device/settings")
        monkeypatch.setenv("OFDF_DEVICE_KEY_FILE", str(key_file))
    else:
        monkeypatch.delenv("OFDF_SETTINGS_URL", raising=False)
        monkeypatch.delenv("OFDF_DEVICE_KEY_FILE", raising=False)
    monkeypatch.setattr(settings_sync.requests, "post", post)

    seen = {}
    real_decide = cli.decide

    def spy(*args, **kwargs):
        seen.update(kwargs)
        return real_decide(*args, **kwargs)

    monkeypatch.setattr(cli, "decide", spy)
    journal = tmp_path / "logs" / "journal.jsonl"
    assert cli.main(["once", "--field", str(field_dir), "--models", str(models),
                     "--journal", str(journal), "--dashboard", ""]) == 0
    return seen, journal


def test_once_without_settings_env_uses_code_defaults(field_dir, models, tmp_path, monkeypatch):
    """환경변수가 없으면 서버를 부르지 않고, 기준은 코드 상수(0.70)·자동 그대로다."""
    calls = []

    def post(url, **kwargs):
        calls.append(url)
        raise AssertionError("설정 동기화가 꺼져 있는데 서버를 불렀다")

    seen, journal = _run_with_settings(field_dir, models, tmp_path, monkeypatch, post, env=False)
    assert calls == []
    assert seen["confidence_threshold"] == 0.70 and seen["force_advisory"] is False
    assert not (journal.parent / "remote_settings.json").exists()


def test_once_passes_fetched_settings_to_decide(field_dir, models, tmp_path, monkeypatch):
    """민준이 찾은 문제: run_once 가 신뢰도 기준을 decide 에 넘기지 않아 0.70 만 쓰였다."""
    class Response:
        status_code = 200
        text = '{"version": 2, "confidence_threshold": 0.9, "advisory_only": true}'

    seen, journal = _run_with_settings(field_dir, models, tmp_path, monkeypatch,
                                       lambda url, **kw: Response())
    assert seen["confidence_threshold"] == 0.9 and seen["force_advisory"] is True
    stored = json.loads((journal.parent / "remote_settings.json").read_text(encoding="utf-8"))
    assert stored == {"version": 2, "confidence_threshold": 0.9, "advisory_only": True}


def test_once_keeps_previous_settings_when_server_is_down(field_dir, models, tmp_path, monkeypatch):
    import requests

    logs = tmp_path / "logs"
    logs.mkdir()
    (logs / "remote_settings.json").write_text(
        '{"version": 3, "confidence_threshold": 0.88, "advisory_only": false}', encoding="utf-8")

    def dead(url, **kwargs):
        raise requests.ConnectionError("down")

    seen, _ = _run_with_settings(field_dir, models, tmp_path, monkeypatch, dead)
    assert seen["confidence_threshold"] == 0.88 and seen["force_advisory"] is False


def test_once_rejects_out_of_range_settings(field_dir, models, tmp_path, monkeypatch):
    class Response:
        status_code = 200
        text = '{"version": 9, "confidence_threshold": 0.3, "advisory_only": false}'

    seen, journal = _run_with_settings(field_dir, models, tmp_path, monkeypatch,
                                       lambda url, **kw: Response())
    assert seen["confidence_threshold"] == 0.70 and seen["force_advisory"] is False
    assert not (journal.parent / "remote_settings.json").exists()


def test_once_reports_the_threshold_it_actually_runs_on(field_dir, models, tmp_path, monkeypatch):
    """현장 설정 0.85 · Farm365 0.75 — 엣지는 0.85 로 돌고, 적용 보고도 0.85 여야 한다.

    보고가 Farm365 에서 받은 0.75 그대로면 웹 화면이 '장비가 0.75 를 쓴다'고 보이는데
    실제 판단은 0.85 다(병합 뒤 리뷰 지적).
    """
    from ofdf import site as site_mod

    logs = tmp_path / "logs"
    logs.mkdir()
    (logs / "remote_settings.json").write_text(
        '{"version": 3, "confidence_threshold": 0.75, "advisory_only": false}', encoding="utf-8")
    base = cli.EdgeConfig.site_settings
    monkeypatch.setattr(cli.EdgeConfig, "site_settings", lambda self: site_mod.SiteSettings(
        confidence_threshold=0.85, field_rules=base(self).field_rules,
        installed_devices=base(self).installed_devices))

    bodies = []

    class Response:
        status_code = 200
        text = '{"version": 3, "confidence_threshold": 0.75, "advisory_only": false}'

    def post(url, **kwargs):
        bodies.append(kwargs["json"])
        return Response()

    seen, _ = _run_with_settings(field_dir, models, tmp_path, monkeypatch, post)
    assert seen["confidence_threshold"] == 0.85
    assert bodies[0]["applied_version"] == 3
    assert bodies[0]["effective"]["confidence_threshold"] == 0.85


def test_upload_carries_mode_and_action_risk_type():
    """판단마다 그 주기의 운영 모드를, 조치마다 위험유형을 싣는다(월간 리포트·사례 조회용)."""
    from ofdf import upload
    from ofdf.action.recommend import decide

    decision = decide({"frost": 2}, SensorState(hour=23), confidence={"frost": 0.5})
    items = upload.build_judgements(
        pd.Timestamp("2026-11-10 05:00"), {3: ({"frost": 2}, {"frost": 0.5}, {})},
        model_version="m", level_names={2: "경계"}, decision=decision,
    )
    assert items and all(item["mode"] == "권고(농가 승인 필요)" for item in items)
    assert all(a["risk_type"] == "frost" for a in items[0]["actions"])
    # 판단이 없으면(decision None) mode 는 null — 서버가 받아도 깨지지 않는다
    bare = upload.build_judgements(pd.Timestamp("2026-11-10 05:00"), {3: ({"frost": 0}, {}, {})},
                                   model_version="m", level_names={0: "정상"})
    assert bare[0]["mode"] is None
