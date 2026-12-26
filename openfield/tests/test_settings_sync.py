"""화면 설정 동기화(ofdf.settings_sync) 검증.

지켜야 할 것은 셋이다 — 환경변수가 없으면 아무 일도 하지 않는다, 가져오기에
실패하면 기존 값을 유지한다, 범위 밖 값은 거부한다. 그리고 그 설정이 L0·L1 을
건드리지 못한다(``decide`` 의 ``force_advisory``).
"""

from __future__ import annotations

import json

import numpy as np
import pytest
import requests

from ofdf import settings_sync
from ofdf.action.recommend import CONFIDENCE_THRESHOLD, Layer, SensorState, decide
from ofdf.evaluation import scenario
from ofdf.settings_sync import DEFAULTS, RemoteSettings, SettingsSync, validate


class Response:
    def __init__(self, status_code=200, payload=None, text=None):
        self.status_code = status_code
        self.text = json.dumps(payload) if text is None else text


def make(tmp_path, post, key="abc"):
    key_file = tmp_path / "device.key"
    if key is not None:
        key_file.write_text(key + "\n", encoding="utf-8")
    return SettingsSync(url="https://example.test/api/field/device/settings",
                        key_file=key_file, store_path=tmp_path / "logs" / "remote_settings.json",
                        agent_version="ofdf-test", post=post)


def answering(payload, calls=None, status=200):
    def post(url, *, json, headers, timeout):
        if calls is not None:
            calls.append((url, json, headers, timeout))
        return Response(status, payload)
    return post


# ---------------------------------------------------------------------------
# 검증 — 범위와 형
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("threshold, ok", [
    (0.69, False), (0.699999, False), (0.70, True), (0.7, True), (0.83, True),
    (0.95, True), (0.950001, False), (0.96, False), (0.0, False), (1.0, False), (-0.8, False),
])
def test_confidence_threshold_range(threshold, ok):
    got = validate({"version": 3, "confidence_threshold": threshold, "advisory_only": False})
    assert (got is not None) is ok
    if ok:
        assert got.confidence_threshold == pytest.approx(threshold)


@pytest.mark.parametrize("payload", [
    None, [], "x", {},
    {"version": 1, "confidence_threshold": 0.8},                               # advisory_only 없음
    {"version": 1, "advisory_only": False},                                    # 기준 없음
    {"confidence_threshold": 0.8, "advisory_only": False},                     # 버전 없음
    {"version": 1, "confidence_threshold": "0.8", "advisory_only": False},     # 문자열
    {"version": 1, "confidence_threshold": True, "advisory_only": False},      # True 는 1.0 이 아니다
    {"version": 1, "confidence_threshold": None, "advisory_only": False},
    {"version": 1, "confidence_threshold": float("nan"), "advisory_only": False},
    {"version": 1, "confidence_threshold": float("inf"), "advisory_only": False},
    {"version": 1, "confidence_threshold": 0.8, "advisory_only": "false"},     # 문자열 "false" 는 참이 아니다
    {"version": 1, "confidence_threshold": 0.8, "advisory_only": 1},
    {"version": 1, "confidence_threshold": 0.8, "advisory_only": None},
    {"version": -1, "confidence_threshold": 0.8, "advisory_only": False},
    {"version": 1.5, "confidence_threshold": 0.8, "advisory_only": False},
    {"version": True, "confidence_threshold": 0.8, "advisory_only": False},
])
def test_malformed_settings_are_rejected(payload):
    assert validate(payload) is None


def test_lower_bound_is_the_code_default():
    """이 경로로는 자동 실행 범위를 넓힐 수 없다 — 하한이 코드 기본값이다."""
    assert settings_sync.CONFIDENCE_MIN == CONFIDENCE_THRESHOLD == 0.70
    assert settings_sync.CONFIDENCE_MAX == 0.95
    assert DEFAULTS == RemoteSettings(version=0, confidence_threshold=0.70, advisory_only=False)


def test_extra_keys_are_ignored_not_applied():
    """L0·L1 수치를 실어 보내도 읽지 않는다 — 받는 키는 셋뿐이다."""
    got = validate({"version": 2, "confidence_threshold": 0.8, "advisory_only": True,
                    "wind_lock": 99.0, "field_rules": {"wind_recover": 99.0}})
    assert got == RemoteSettings(version=2, confidence_threshold=0.8, advisory_only=True)
    assert set(vars(got)) == {"version", "confidence_threshold", "advisory_only"}


# ---------------------------------------------------------------------------
# 환경변수 — 없으면 완전히 비활성
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("environ", [
    {},
    {"OFDF_SETTINGS_URL": "https://example.test/x"},
    {"OFDF_DEVICE_KEY_FILE": "/etc/ofdf/device.key"},
    {"OFDF_SETTINGS_URL": "  ", "OFDF_DEVICE_KEY_FILE": "/etc/ofdf/device.key"},
    # 업로드 주소만 있고 설정 주소가 없으면 설정 동기화는 꺼져 있다
    {"OFDF_UPLOAD_URL": "https://example.test/j", "OFDF_DEVICE_KEY_FILE": "/etc/ofdf/device.key"},
])
def test_disabled_without_both_env_vars(tmp_path, environ):
    assert SettingsSync.from_env(tmp_path / "s.json", environ=environ) is None


def test_enabled_with_both_env_vars(tmp_path):
    sync = SettingsSync.from_env(tmp_path / "s.json", environ={
        "OFDF_SETTINGS_URL": "https://example.test/x", "OFDF_DEVICE_KEY_FILE": "/k"})
    assert sync is not None and sync.url == "https://example.test/x"


# ---------------------------------------------------------------------------
# 동기화 — 받기·유지·거부
# ---------------------------------------------------------------------------

def test_fetch_applies_and_persists(tmp_path):
    calls = []
    sync = make(tmp_path, answering({"version": 4, "confidence_threshold": 0.85, "advisory_only": True}, calls))
    got = sync.sync(frozenset({"관수밸브", "전 구동부"}))
    assert got == RemoteSettings(version=4, confidence_threshold=0.85, advisory_only=True)
    assert sync.last_error is None

    # 파일에 남고, 임시파일은 남지 않는다
    stored = json.loads(sync.store_path.read_text(encoding="utf-8"))
    assert stored == {"version": 4, "confidence_threshold": 0.85, "advisory_only": True}
    assert [p.name for p in sync.store_path.parent.iterdir()] == ["remote_settings.json"]

    # 첫 요청은 '아직 아무것도 적용 안 함'을 보고한다 — 기기 키는 헤더로만
    url, body, headers, timeout = calls[0]
    assert headers == {"X-Device-Key": "abc"}
    assert body["applied_version"] == 0
    assert body["effective"] == {"confidence_threshold": 0.70, "advisory_only": False,
                                 "installed_devices": ["관수밸브", "전 구동부"]}
    assert timeout == settings_sync.TIMEOUT_SECONDS

    # 다음 주기 요청이 적용 보고를 싣는다
    sync.sync(None)
    assert calls[1][1]["applied_version"] == 4
    assert calls[1][1]["effective"] == {"confidence_threshold": 0.85, "advisory_only": True,
                                        "installed_devices": None}


def seeded(tmp_path, post):
    """0.85 · 권고 고정(v4)을 이미 받아 둔 엣지."""
    make(tmp_path, answering({"version": 4, "confidence_threshold": 0.85, "advisory_only": True})).sync()
    return make(tmp_path, post)


KEPT = RemoteSettings(version=4, confidence_threshold=0.85, advisory_only=True)


@pytest.mark.parametrize("error", [
    requests.ConnectionError("down"), requests.Timeout("slow"), requests.HTTPError("bad"),
    RuntimeError("뜻밖의 오류"),       # 무엇이 터져도 주기를 깨지 않는다
])
def test_fetch_failure_keeps_previous_values(tmp_path, error):
    def dead(url, **kwargs):
        raise error
    sync = seeded(tmp_path, dead)
    assert sync.sync() == KEPT
    assert sync.last_error
    assert sync.load() == KEPT


@pytest.mark.parametrize("status", [401, 404, 422, 500, 503])
def test_http_error_keeps_previous_values(tmp_path, status):
    sync = seeded(tmp_path, answering({"version": 9, "confidence_threshold": 0.9, "advisory_only": False}, status=status))
    assert sync.sync() == KEPT          # 본문이 그럴듯해도 200 이 아니면 받지 않는다
    assert sync.load() == KEPT


def test_broken_json_keeps_previous_values(tmp_path):
    sync = seeded(tmp_path, lambda url, **kw: Response(200, text="<html>502</html>"))
    assert sync.sync() == KEPT


@pytest.mark.parametrize("payload", [
    {"version": 5, "confidence_threshold": 0.69, "advisory_only": False},
    {"version": 5, "confidence_threshold": 0.96, "advisory_only": False},
    {"version": 5, "confidence_threshold": 0.50, "advisory_only": False},
    {"version": 5, "confidence_threshold": 0.80, "advisory_only": "false"},
    {"error": "설정 테이블이 없습니다"},
])
def test_out_of_range_is_rejected_whole(tmp_path, payload):
    """범위 밖 값은 거부한다 — 멀쩡한 칸만 골라 받지도 않는다."""
    sync = seeded(tmp_path, answering(payload))
    assert sync.sync() == KEPT
    assert sync.last_error == "범위 밖 값"
    assert sync.load() == KEPT          # 파일도 그대로다


def test_first_fetch_failure_falls_back_to_code_defaults(tmp_path):
    def dead(url, **kwargs):
        raise requests.ConnectionError("down")
    sync = make(tmp_path, dead)
    assert sync.sync() == DEFAULTS
    assert not sync.store_path.exists()


def test_missing_key_file_does_not_call_the_server(tmp_path):
    calls = []
    sync = make(tmp_path, answering({"version": 1, "confidence_threshold": 0.9, "advisory_only": False}, calls), key=None)
    assert sync.sync() == DEFAULTS
    assert calls == []


@pytest.mark.parametrize("content", [
    '{"version": 4, "confidence_threshold": 0.5, "advisory_only": false}',   # 손으로 낮춘 파일
    '{"version": 4, "confidence_threshold": 0.85',                           # 쓰다 만 파일
    "",
])
def test_tampered_store_is_not_trusted(tmp_path, content):
    def dead(url, **kwargs):
        raise requests.ConnectionError("down")
    sync = make(tmp_path, dead)
    sync.store_path.parent.mkdir(parents=True)
    sync.store_path.write_text(content, encoding="utf-8")
    assert sync.load() == DEFAULTS
    assert sync.sync() == DEFAULTS


def test_unchanged_settings_do_not_rewrite_the_file(tmp_path):
    payload = {"version": 4, "confidence_threshold": 0.85, "advisory_only": True}
    sync = make(tmp_path, answering(payload))
    sync.sync()
    before = sync.store_path.stat().st_mtime_ns
    sync.sync()
    assert sync.store_path.stat().st_mtime_ns == before


# ---------------------------------------------------------------------------
# 판단 엔진 — 권고 고정이 L0·L1 을 건드리지 못한다
# ---------------------------------------------------------------------------

def upper_layers(decision):
    """L0·L1 조치의 모든 칸. 한 글자도 달라지면 안 된다."""
    return [(a.device, a.command, int(a.layer), a.reason, a.risk_type, a.advisory, a.rejected_by)
            for a in decision.actions if a.layer != Layer.AI]


def everything(decision):
    return ([(a.device, a.command, int(a.layer), a.reason, a.risk_type, a.advisory, a.rejected_by)
             for a in decision.actions], decision.alerts, decision.mode)


def all_scenario_steps():
    rng = np.random.default_rng(42)
    generators = [gen for gen in (
        scenario.rain_overwet_steps, scenario.frost_steps, scenario.disease_steps,
        scenario.compound_rain_cold_steps, scenario.compound_wet_frost_steps,
        scenario.heat_dry_steps, scenario.wind_safety_steps,
    )] + [gen for _, gen in scenario.COMMS_VARIANTS]
    steps = []
    for gen in generators:
        for _ in range(8):                      # 생성기마다 난수를 바꿔 여러 번
            steps.extend(gen(rng))
    return steps


def test_default_arguments_are_the_old_behaviour():
    """force_advisory 를 넘기지 않으면(또는 거짓이면) 결과가 예전과 같다."""
    steps = all_scenario_steps()
    assert len(steps) > 300
    for step in steps:
        old = decide(step.risk_levels, step.sensors, confidence=step.confidence)
        new = decide(step.risk_levels, step.sensors, confidence=step.confidence,
                     confidence_threshold=CONFIDENCE_THRESHOLD, force_advisory=False)
        assert everything(new) == everything(old)


@pytest.mark.parametrize("threshold", [0.70, 0.95])
def test_force_advisory_never_touches_upper_layers(threshold):
    """권고 고정·신뢰도 기준을 바꿔도 L0·L1 조치와 그 거부 사유는 한 글자도 안 바뀐다.

    AI 조치가 무엇에 막히는가(``rejected_by``)도 같아야 한다 — 막는 쪽은 상위 계층이다.
    """
    steps = all_scenario_steps()
    upper_seen = 0
    for step in steps:
        base = decide(step.risk_levels, step.sensors, confidence=step.confidence)
        forced = decide(step.risk_levels, step.sensors, confidence=step.confidence,
                        confidence_threshold=threshold, force_advisory=True)
        assert upper_layers(forced) == upper_layers(base)
        upper_seen += len(upper_layers(base))

        # 조치의 집합·순서·거부 판정은 그대로, 달라지는 것은 AI 조치의 권고 여부와 사유 꼬리뿐
        assert [(a.device, a.command, int(a.layer), a.rejected_by) for a in forced.actions] == \
               [(a.device, a.command, int(a.layer), a.rejected_by) for a in base.actions]
        assert all(a.advisory for a in forced.actions if a.layer == Layer.AI)
        # 권고 고정이면 AI 조치는 하나도 자동 실행되지 않는다
        assert not [a for a in forced.executable() if a.layer == Layer.AI]
    assert upper_seen > 0, "L0·L1 조치가 한 건도 없는 입력으로는 이 시험이 아무것도 못 본다"


def test_force_advisory_reason_does_not_blame_confidence():
    """신뢰도가 충분한데 권고가 된 조치의 사유에 신뢰도를 대면 거짓이다."""
    d = decide({"frost": 2}, SensorState(hour=23), confidence={"frost": 0.99}, force_advisory=True)
    ai = [a for a in d.actions if a.layer == Layer.AI]
    assert ai and all(a.advisory for a in ai)
    assert all("권고 고정" in a.reason and "신뢰도" not in a.reason for a in ai)
    assert d.mode.startswith("권고")
    assert d.executable() == []

    low = decide({"frost": 2}, SensorState(hour=23), confidence={"frost": 0.5}, force_advisory=True)
    assert all("신뢰도 0.50" in a.reason for a in low.actions if a.layer == Layer.AI)


def test_safety_modes_still_win_over_advisory_lock():
    d = decide({"heat_dry": 2}, SensorState(emergency_stop=True, hour=14), force_advisory=True)
    assert d.mode == "안전정지"
    base = decide({"heat_dry": 2}, SensorState(emergency_stop=True, hour=14))
    assert upper_layers(d) == upper_layers(base)


@pytest.mark.parametrize("score, threshold, auto", [
    (0.69, 0.70, False), (0.70, 0.70, True), (0.94, 0.95, False), (0.95, 0.95, True), (0.80, 0.85, False),
])
def test_raised_threshold_only_reduces_automatic_execution(score, threshold, auto):
    d = decide({"frost": 2}, SensorState(hour=23), confidence={"frost": score}, confidence_threshold=threshold)
    assert bool(d.executable()) is auto
    assert (d.mode == "자동") is auto


def test_lowered_threshold_is_accepted_and_applied(tmp_path):
    """화면에서 기준을 **내린** 값도 범위 안이면 받는다 — 엣지는 방향이 아니라 범위만 본다.

    0.85 로 돌던 엣지가 0.72 를 받으면 그 주기부터 0.72 로 판단한다. 0.70 미만으로 내린
    값은(서버가 틀려서 내려보내더라도) 받지 않고 직전 값을 유지한다.
    """
    sync = seeded(tmp_path, answering({"version": 5, "confidence_threshold": 0.72, "advisory_only": False}))
    got = sync.sync()
    assert got == RemoteSettings(version=5, confidence_threshold=0.72, advisory_only=False)
    assert sync.load() == got and sync.last_error is None

    # 내린 기준이 실제로 자동 실행을 늘린다: 신뢰도 0.75 는 0.85 에서는 권고, 0.72 에서는 자동
    before = decide({"frost": 2}, SensorState(hour=23), confidence={"frost": 0.75}, confidence_threshold=0.85)
    after = decide({"frost": 2}, SensorState(hour=23), confidence={"frost": 0.75},
                   confidence_threshold=got.confidence_threshold)
    assert not before.executable() and after.executable()

    # 하한까지 내리는 것은 된다
    low = make(tmp_path, answering({"version": 6, "confidence_threshold": 0.70, "advisory_only": False}))
    assert low.sync().confidence_threshold == 0.70
    # 그 아래는 안 된다 — 직전 값(0.70) 유지
    below = make(tmp_path, answering({"version": 7, "confidence_threshold": 0.69, "advisory_only": False}))
    kept = below.sync()
    assert kept.version == 6 and kept.confidence_threshold == 0.70 and below.last_error == "범위 밖 값"


# ---------------------------------------------------------------------------
# 적용 보고 — 현장 설정이 더 높으면 실제로 쓰는 값을 보고한다
# ---------------------------------------------------------------------------

def test_effective_threshold_takes_the_higher_value():
    remote = RemoteSettings(version=1, confidence_threshold=0.75, advisory_only=False)
    assert settings_sync.effective_threshold(0.85, remote) == (0.85, settings_sync.SOURCE_SITE)
    assert settings_sync.effective_threshold(0.60, remote) == (0.75, settings_sync.SOURCE_REMOTE)
    assert settings_sync.effective_threshold(0.75, remote) == (0.75, settings_sync.SOURCE_SITE)
    assert settings_sync.effective_threshold(None, remote) == (0.75, settings_sync.SOURCE_REMOTE)


def test_report_carries_the_threshold_actually_in_use(tmp_path):
    """현장 0.85 · Farm365 0.75 면 엣지는 0.85 로 돈다 — 보고도 0.85 여야 한다."""
    calls = []
    answer = {"version": 3, "confidence_threshold": 0.75, "advisory_only": True}
    sync = make(tmp_path, answering(answer, calls))
    assert sync.sync(None, 0.85).confidence_threshold == 0.75      # 돌려주는 값은 Farm365 값 그대로
    sync.sync(None, 0.85)
    assert calls[1][1]["applied_version"] == 3
    assert calls[1][1]["effective"] == {"confidence_threshold": 0.85, "advisory_only": True,
                                        "installed_devices": None}
    # 현장 설정이 더 낮으면 Farm365 값을 보고한다
    sync.sync(None, 0.60)
    assert calls[2][1]["effective"]["confidence_threshold"] == 0.75
    # 저장 파일에는 Farm365 값만 남는다 — 현장 값이 섞이지 않는다
    assert json.loads(sync.store_path.read_text(encoding="utf-8"))["confidence_threshold"] == 0.75
