"""조치추천 및 제어 우선순위 엔진.

사업계획서의 '제어 우선순위 4계층'과 '충돌 해소 및 반복작동 방지 규칙'을
구현한다. AI는 앞으로의 위험과 필요한 조치를 **추천**할 뿐이고, 실제로
무엇이 실행되는지는 계층 우선순위가 정한다.

    L0 하드웨어 안전 : 비상정지·과전류 차단. 전원·접점 단독 작동(소프트웨어 무관)
    L1 현장 즉응 규칙 : 강풍 회수, 강우 시 관수·살수 중단. AI가 멈춰도 작동
    L2 AI 선행판단   : 서리 야간 피복, 강우 전 관수 중단, 고온 차광 한정
    L3 사용자 제어   : 농가 승인·거부, 수동 조작, 임계값 설정

상위 계층이 금지한 동작은 하위 계층이 요청해도 거부하고 사유를 남긴다.
판단 신뢰도가 기준 미만이면 자동 실행하지 않고 농가 승인을 받는다.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import IntEnum

from ofdf.labels.risk import CAUTION, NORMAL, WARNING

#: 자동 실행을 허용하는 최소 판단 신뢰도. 미만이면 권고모드로 떨어진다.
CONFIDENCE_THRESHOLD = 0.70

#: 차광 제한 운영 — 대파는 양광성 작물이라 과도한 차광이 연약 생육을 부른다.
#: 사업계획서: '10시 이전·16시 이후 차광 금지', '고온 경계 30분 지속 시에만
#: 최대 2시간 차광', 해제조건 '2시간·16시 도달'.
#: 사유 문구로만 적어 두면 지켜지지 않는다. 엔진이 직접 막는다.
SHADE_EARLIEST_HOUR = 10
SHADE_LATEST_HOUR = 16
SHADE_MAX_MINUTES = 120


@dataclass(frozen=True)
class FieldRules:
    """현장 즉응규칙(L1)의 기준값 — 설정 화면(M6)에서 바꾸는 값이다.

    기본값은 사업계획서의 초기 기준이고 ``configs/fusion.yaml`` 의
    ``control.field_rules`` 와 같다. 전에는 이 숫자들이 코드에만 박혀 있어
    설정 파일을 고쳐도 제어기가 따라오지 않았다.
    """

    wind_no_deploy: float = 7.0     # m/s, 순간최대. 차광막·피복 전개 금지
    wind_recover: float = 9.0       # 즉시 완전 회수
    wind_lock: float = 14.0         # 경보·구동 잠금
    spray_stop_wind: float = 4.0    # 살수 중 이 풍속 초과 시 즉시 중지
    #: 토양수분 농가 상한(%). 이 값 이상이면 관수를 금지한다.
    soil_upper_limit: float = 90.0


DEFAULT_FIELD_RULES = FieldRules()

#: 농가가 화면에서 거부한 조치에 남는 사유. 계층표의 L3(사용자 제어)다.
USER_REJECT_NOTE = "농가 거부 (L3 사용자 제어)"
#: 농가가 화면에서 승인한 조치의 사유 뒤에 붙는 말.
USER_APPROVE_NOTE = "농가 승인"


class Layer(IntEnum):
    """제어 계층. 숫자가 작을수록 우선한다."""

    HARDWARE = 0
    FIELD_RULE = 1
    AI = 2
    USER = 3


@dataclass
class Action:
    """장치 하나에 대한 조치."""

    device: str
    command: str
    layer: Layer
    reason: str
    risk_type: str = ""
    advisory: bool = False      # True 면 농가 승인 후 실행(권고모드)
    rejected_by: str = ""       # 상위 계층에 막힌 경우 그 사유
    #: 농가가 승인하면 기계가 실행할 수 있는 권고인가. 신뢰도가 낮아 권고로
    #: 내려간 조치만 해당한다 — 구동부가 없어 권고가 된 조치는 승인해도
    #: 움직일 기계가 없으므로 단추를 내지 않는다.
    needs_approval: bool = False
    #: 농가 응답("approve" / "reject"). 응답이 없으면 빈 문자열.
    user_response: str = ""

    @property
    def action_id(self) -> str:
        """화면과 응답 기록이 조치를 가리키는 이름.

        같은 장치·같은 명령이면 같은 조치다. 주기(5분)마다 조치 객체는 새로
        만들어지므로, 농가가 누른 승인이 다음 주기에도 같은 조치에 붙으려면
        내용으로 가리켜야 한다.

        위험유형은 넣지 않는다. 같은 명령을 여러 위험이 함께 부르면 유형이
        ``disease+compound`` 처럼 합쳐지는데, 유형을 이름에 넣으면 두 번째
        위험이 나타나는 순간 이름이 바뀌어 앞서 누른 승인이 조용히 떨어진다.
        """
        return f"{self.device}|{self.command}"

    def describe(self) -> str:
        mark = "권고" if self.advisory else "실행"
        if self.rejected_by:
            return f"[거부] {self.device} {self.command} — {self.rejected_by}"
        return f"[{mark}] {self.device} {self.command} — {self.reason}"


@dataclass
class SensorState:
    """현장 즉응규칙(L1)이 보는 실측값."""

    gust_3s: float | None = None        # 순간최대풍속 m/s
    #: 그 값이 어느 계측에서 왔는지. 사유 문구에 그대로 들어간다.
    #: WS90 은 2초 간격으로 재어 28초 창의 최댓값을 주므로 사업계획서가
    #: 말하는 3초 순간최대와 다른 통계량이다. 그것을 숨기지 않는다.
    gust_source: str = "3초 순간최대"
    rain_detected: bool = False
    soil_above_limit: bool = False      # 토양수분 농가 상한 초과
    spraying: bool = False              # 살수 가동 중
    hour: int = 12
    emergency_stop: bool = False
    overcurrent: bool = False
    comms_down: bool = False
    #: 오늘 차광막을 전개한 **누적** 시간(분). 자정에 0으로 돌아간다.
    #: 2시간 제한은 하루 총량이다. 걷었다가 다시 펴는 것으로 늘릴 수 없다.
    shade_deployed_minutes: float = 0.0
    #: 차광막이 지금 펴져 있는지. 누적시간과 다른 값이다 —
    #: 2시간을 다 쓰고 걷은 상태는 누적 120분이면서 열려 있지 않다.
    shade_open: bool = False


@dataclass
class Decision:
    """판단 결과 묶음."""

    actions: list[Action] = field(default_factory=list)
    alerts: list[str] = field(default_factory=list)
    mode: str = "자동"

    def executable(self) -> list[Action]:
        return [a for a in self.actions if not a.rejected_by and not a.advisory]


# --------------------------------------------------------------------------
# 위험유형별 추천 조치 (사업계획서 '위험 정답값 정의' 표의 추천조치 열)
# --------------------------------------------------------------------------

def _heat_dry_actions(
    level: int, hour: int, shade_minutes: float, shade_open: bool
) -> list[Action]:
    if level < CAUTION:
        return []
    actions = [
        Action("관수밸브", "관수 준비·실행", Layer.AI, "고온·건조로 수분 스트레스 예상", "heat_dry"),
        Action("알림", "고온·건조 주의 알림", Layer.AI, "농가 확인 요청", "heat_dry"),
    ]

    within_window = SHADE_EARLIEST_HOUR <= hour < SHADE_LATEST_HOUR
    within_budget = shade_minutes < SHADE_MAX_MINUTES
    allowed = within_window and within_budget

    if shade_open and not allowed:
        reason = (
            f"{SHADE_LATEST_HOUR}시 도달 — 차광 종료" if not within_window
            else f"당일 누적 {shade_minutes:.0f}분 — 최대 {SHADE_MAX_MINUTES}분 소진"
        )
        actions.append(Action("차광막", "차광 회수", Layer.AI, reason, "heat_dry"))
    elif level >= WARNING and allowed and not shade_open:
        remaining = SHADE_MAX_MINUTES - shade_minutes
        actions.append(
            Action("차광막", "차광 한정 전개", Layer.AI,
                   f"고온 경계 — {SHADE_EARLIEST_HOUR}~{SHADE_LATEST_HOUR}시 한정, "
                   f"당일 잔여 {remaining:.0f}분", "heat_dry")
        )
    return actions


def _rain_wet_actions(level: int) -> list[Action]:
    if level < CAUTION:
        return []
    return [
        Action("관수밸브", "관수 중단", Layer.AI, "강우·과습 예상 — 과습 가중 방지", "rain_wet"),
        Action("살수", "살수 금지", Layer.AI, "강우 중 살수 중복 방지", "rain_wet"),
        Action("알림", "배수로·고랑 확인, 무름·뿌리피해 예찰", Layer.AI,
               "과습 지속 시 뿌리활력 저하", "rain_wet"),
    ]


def _disease_actions(level: int) -> list[Action]:
    if level < CAUTION:
        return []
    actions = [
        Action("살수", "살수 금지", Layer.AI, "잎 젖음 시간 연장 방지", "disease"),
        Action("알림", "노균병·잎마름병 예찰·방제 준비", Layer.AI,
               "엽면습윤 지속 + 고습 — 병해 유리환경", "disease"),
    ]
    if level >= WARNING:
        actions.append(
            Action("알림", "방제 일정 조정 권고", Layer.AI, "경계 등급 도달", "disease")
        )
    return actions


def _frost_actions(level: int, hour: int) -> list[Action]:
    if level < CAUTION:
        return []
    actions = [
        Action("야간피복", "야간 피복 전개", Layer.AI, "초관부 복사냉각으로 서리 예상", "frost"),
        Action("관수밸브", "야간·새벽 관수 금지", Layer.AI, "관수가 동결피해를 키움", "frost"),
        Action("알림", "서리 경보 — 익일 동해 예찰", Layer.AI, "잎 끝 황화·동해 확인", "frost"),
    ]
    if hour is not None and not (hour >= 18 or hour < 8):
        # 주간에는 피복을 전개하지 않는다(광합성 저해)
        actions[0] = Action("야간피복", "일몰 후 피복 준비", Layer.AI,
                            "주간 전개는 광 부족을 유발", "frost")
    return actions


def _compound_actions(level: int, reasons: list[str]) -> list[Action]:
    if level < CAUTION:
        return []
    detail = " / ".join(reasons) if reasons else "구성 위험 동시 발생"
    return [
        Action("관수밸브", "관수 중단 유지", Layer.AI, detail, "compound"),
        Action("살수", "살수 금지", Layer.AI, detail, "compound"),
        Action("알림", "방제 준비·배수 확인·야간 피복 권고 동시 발송", Layer.AI, detail, "compound"),
    ]


RISK_ACTION_BUILDERS = {
    "heat_dry": lambda level, ctx: _heat_dry_actions(
        level, ctx.get("hour", 12), ctx.get("shade_deployed_minutes", 0.0),
        ctx.get("shade_open", False),
    ),
    "rain_wet": lambda level, ctx: _rain_wet_actions(level),
    "disease": lambda level, ctx: _disease_actions(level),
    "frost": lambda level, ctx: _frost_actions(level, ctx.get("hour", 12)),
    "compound": lambda level, ctx: _compound_actions(level, ctx.get("compound_reasons", [])),
}


# --------------------------------------------------------------------------
# L0 / L1 안전규칙
# --------------------------------------------------------------------------

def hardware_actions(sensors: SensorState) -> list[Action]:
    """L0 — 소프트웨어와 무관하게 작동하는 하드웨어 안전."""
    actions = []
    if sensors.emergency_stop:
        actions.append(Action("전 구동부", "전원 차단", Layer.HARDWARE,
                              "비상정지 접점 개방 — 물리 복구 + 리셋 필요"))
    if sensors.overcurrent:
        actions.append(Action("해당 구동부", "정지·경보", Layer.HARDWARE,
                              "정격 전류 1.3배 3초 초과 — 수동 확인 후 리셋"))
    return actions


def field_rule_actions(
    sensors: SensorState, rules: FieldRules | None = None
) -> list[Action]:
    """L1 — AI가 멈춰도 작동하는 현장 즉응규칙."""
    rules = rules or DEFAULT_FIELD_RULES
    actions = []
    gust = sensors.gust_3s

    if gust is not None:
        if gust >= rules.wind_lock:
            actions.append(Action("전 구동부", "경보·구동 잠금", Layer.FIELD_RULE,
                                  f"{sensors.gust_source}풍속 {gust:.1f}m/s — 현장 확인 후 수동 해제"))
        if gust >= rules.wind_recover:
            actions.append(Action("차광막·피복", "즉시 완전 회수(5분 이내)", Layer.FIELD_RULE,
                                  f"{sensors.gust_source}풍속 {gust:.1f}m/s"))
        elif gust >= rules.wind_no_deploy:
            actions.append(Action("차광막·피복", "전개 금지", Layer.FIELD_RULE,
                                  f"{sensors.gust_source}풍속 {gust:.1f}m/s"))

    if sensors.rain_detected:
        actions.append(Action("관수밸브", "관수 즉시 중단", Layer.FIELD_RULE, "강우 감지"))
        actions.append(Action("살수", "살수 즉시 중단", Layer.FIELD_RULE, "강우 감지"))
        actions.append(Action("차광막", "차광 회수", Layer.FIELD_RULE,
                              "젖은 차광망은 풍하중이 커짐"))

    if sensors.soil_above_limit:
        actions.append(Action("관수밸브", "관수 금지", Layer.FIELD_RULE, "토양수분 농가 상한 초과"))
        actions.append(Action("알림", "배수 상태 확인", Layer.FIELD_RULE, "토양수분 상한 초과"))

    if sensors.spraying and (sensors.gust_3s or 0) > rules.spray_stop_wind:
        actions.append(Action("살수", "살수 즉시 중지", Layer.FIELD_RULE,
                              f"풍속 {rules.spray_stop_wind:g}m/s 초과 — 도로·인근 주택 비산 방지"))

    if sensors.comms_down:
        actions.append(Action("제어기", "로컬 독립운전", Layer.FIELD_RULE,
                              "서버 응답 3분 미수신 — 데이터 큐 적재"))
    return actions


#: 장치 묶음 — 같은 구동부를 공유하거나 한 명령이 함께 거는 장치들.
#: 차광막과 야간피복은 같은 권취 구동부를 쓰므로(차광 스크린 겸용 피복)
#: 강풍 회수 명령 하나가 둘 다 건다.
#: 조치엔진이 명령하는 장치 전부.
#:
#: 판단은 하드웨어 사정과 무관하게 같아야 한다. 차광막이 아직 없다고 해서
#: '지금 차광이 필요하다'는 판단이 달라지지는 않는다. 그래서 엔진의 기본은
#: 전체 장치이고, 무엇이 실제로 달렸는지는 **현장 설정**이 말한다.
ALL_DEVICES: frozenset[str] = frozenset({
    "관수밸브", "살수", "차광막", "야간피복", "차광막·피복",
    "전 구동부", "해당 구동부", "제어기", "알림",
})

#: 알림·기록처럼 구동부가 없어도 언제나 되는 것. 설치 장치를 좁게 잡아도
#: 이들은 실행으로 남아야 농가가 통보를 받는다.
ALWAYS_AVAILABLE: frozenset[str] = frozenset({"알림", "제어기"})

#: 구동부가 없어 손으로 해야 하는 조치에 붙는 사유.
NO_ACTUATOR_NOTE = "구동부 미설치 — 농가가 직접"

DEVICE_GROUPS = {
    "차광막": {"차광막", "차광막·피복", "야간피복", "전 구동부"},
    "야간피복": {"야간피복", "차광막·피복", "차광막", "전 구동부"},
    "차광막·피복": {"차광막", "야간피복", "차광막·피복", "전 구동부"},
    "관수밸브": {"관수밸브", "전 구동부"},
    "살수": {"살수", "전 구동부"},
}

#: 상위 계층 금지 명령이 하위 계층 명령을 막는 규칙.
#:
#: ``(차단하는 명령 키워드, 막히는 장치, 막히는 명령 키워드)``
#:
#: 중요 — 관수(점적)와 살수(증발냉각 미세살수)는 다른 장치다. 병해
#: 유리환경에서 금지되는 것은 잎을 적시는 **살수**이고, 잎을 적시지 않는
#: 점적관수는 막지 않는다. 그래서 막히는 장치를 규칙에 명시한다.
BLOCKING_RULES = [
    ("차광 회수", "차광막", ["전개"]),
    ("회수", "차광막", ["전개"]),
    ("회수", "야간피복", ["전개"]),
    ("전개 금지", "차광막", ["전개"]),
    ("전개 금지", "야간피복", ["전개"]),
    ("구동 잠금", "차광막", ["전개"]),
    ("구동 잠금", "야간피복", ["전개"]),
    ("관수 즉시 중단", "관수밸브", ["관수 준비", "관수 실행"]),
    ("관수 중단", "관수밸브", ["관수 준비", "관수 실행"]),
    ("관수 금지", "관수밸브", ["관수 준비", "관수 실행"]),
    ("살수 즉시 중단", "살수", ["살수 시작"]),
    ("살수 즉시 중지", "살수", ["살수 시작"]),
    ("살수 중단", "살수", ["살수 시작"]),
    ("살수 금지", "살수", ["살수 시작"]),
    ("전원 차단", "*", ["전개", "관수 준비", "관수 실행", "살수 시작", "피복"]),
]


def _same_device(a: str, b: str) -> bool:
    """두 장치 이름이 같은 구동부를 가리키는지 본다."""
    return a == b or b in DEVICE_GROUPS.get(a, {a}) or a in DEVICE_GROUPS.get(b, {b})


def _is_blocked(action: Action, higher: list[Action]) -> str:
    """상위 계층 명령에 막히는지 확인하고 사유를 돌려준다.

    같은 장치(또는 같은 구동부를 공유하는 장치)에 대한 금지 명령만 막는다.
    알림은 어떤 경우에도 막지 않는다(위험을 알리는 것 자체는 안전하다).
    """
    if action.device == "알림":
        return ""

    for blocker in higher:
        if blocker.rejected_by or blocker.layer >= action.layer:
            continue
        for forbid, blocked_device, blocked_commands in BLOCKING_RULES:
            if forbid not in blocker.command:
                continue
            if blocked_device != "*" and not _same_device(action.device, blocked_device):
                continue
            if blocked_device == "*" and not _same_device(action.device, blocker.device):
                continue
            if any(k in action.command for k in blocked_commands):
                return (
                    f"L{int(blocker.layer)} '{blocker.device} {blocker.command}' 우선 "
                    f"({blocker.reason})"
                )
    return ""


def _deduplicate(actions: list[Action]) -> list[Action]:
    """같은 장치에 같은 명령이 여러 위험유형에서 나오면 하나로 합친다.

    복합위험과 구성 위험이 같은 조치를 요구하는 경우가 많다. 제어기에
    같은 명령을 두 번 보내지 않도록 합치고, 사유는 함께 남긴다.
    """
    merged: dict[tuple[str, str], Action] = {}
    for action in actions:
        key = (action.device, action.command)
        if key in merged:
            existing = merged[key]
            if action.risk_type and action.risk_type not in existing.risk_type:
                existing.risk_type = f"{existing.risk_type}+{action.risk_type}".strip("+")
            # 하나라도 자동 실행이면 자동으로 둔다(더 낮은 계층이 이미 요구)
            existing.advisory = existing.advisory and action.advisory
            continue
        merged[key] = action
    return list(merged.values())


def levels_change_action(risk: str, *, hour: int = 13) -> bool:
    """이 위험유형에서 주의와 경계가 **다른 조치**를 내는지 본다.

    평가 설계에 쓰인다. 두 등급이 같은 조치를 낸다면 농가가 겪는 일은
    똑같으므로, 둘을 가려내지 못한 것을 성능 미달로 세는 것은 맞지 않다.

    실제 조치 엔진을 돌려 비교하므로 규칙을 바꾸면 결과도 따라 바뀐다.
    기준을 두 군데에 적어 두고 어긋나는 일이 없다.

    Parameters
    ----------
    hour
        조치가 시각에 따라 달라지는 유형이 있다(차광은 10~16시만).
        해당 유형이 실제로 작동하는 시각을 준다.
    """
    def commands(level: int) -> set[tuple[str, str]]:
        decision = decide({risk: level}, SensorState(hour=hour))
        return {(a.device, a.command) for a in decision.actions}

    return commands(CAUTION) != commands(WARNING)


#: 각 위험유형의 조치가 실제로 작동하는 시각(평가 설계 판정용)
RISK_ACTIVE_HOUR = {
    "heat_dry": 13, "rain_wet": 14, "disease": 22, "frost": 22, "compound": 22,
}


def action_distinct_levels() -> dict[str, bool]:
    """위험유형별로 주의/경계가 다른 조치를 내는지 한 번에 본다."""
    return {
        risk: levels_change_action(risk, hour=hour)
        for risk, hour in RISK_ACTIVE_HOUR.items()
    }


def decide(
    risk_levels: dict[str, int],
    sensors: SensorState,
    *,
    confidence: dict[str, float] | None = None,
    compound_reasons: list[str] | None = None,
    confidence_threshold: float = CONFIDENCE_THRESHOLD,
    installed_devices: frozenset[str] | set[str] | None = None,
    field_rules: FieldRules | None = None,
    force_advisory: bool = False,
) -> Decision:
    """위험판단 결과와 현장 실측값으로 최종 조치를 정한다.

    Parameters
    ----------
    risk_levels : 위험유형 -> 등급(0 정상 / 1 주의 / 2 경계)
    sensors : 현장 즉응규칙이 보는 실측값
    confidence : 위험유형 -> AI 판단 신뢰도(0~1)
    compound_reasons : 복합위험 판단근거 문구
    installed_devices : 구동부가 실제로 달린 장치 이름. 생략하면
        :data:`ALL_DEVICES` — 판단은 하드웨어 사정과 무관해야 하므로
        엔진의 기본은 '다 있다'이다. 현장 설정이 좁혀 넘기면, 여기 없는
        장치로 가는 조치는 실행이 아니라 **권고**로 내려간다. 거부가 아니다 —
        해야 할 일은 그대로이고 손이 바뀔 뿐이다.
    field_rules : 현장 즉응규칙(L1) 기준값. 생략하면 사업계획서 초기 기준.
    force_advisory : 권고 고정(화면 설정). 참이면 신뢰도와 무관하게 **AI(L2) 조치를
        전부 권고**로 낸다 — 농가 승인 뒤에 실행한다. L0(하드웨어 안전)·L1(현장
        즉응규칙)의 조치와 그 거부 판정에는 손대지 않는다. 기본값(거짓)이 기존 동작이다.

    Returns
    -------
    Decision
        계층 우선순위와 충돌 규칙을 적용한 조치 목록. 상위 계층에 막힌
        조치도 사유와 함께 남겨 운영기록에 쓴다.
    """
    confidence = confidence or {}
    context = {
        "hour": sensors.hour,
        "shade_deployed_minutes": sensors.shade_deployed_minutes,
        "shade_open": sensors.shade_open,
        "compound_reasons": compound_reasons or [],
    }

    hardware = hardware_actions(sensors)
    field_rule_list = field_rule_actions(sensors, field_rules)

    ai_actions: list[Action] = []
    alerts: list[str] = []
    low_confidence = False

    for risk, level in risk_levels.items():
        if level <= NORMAL or risk not in RISK_ACTION_BUILDERS:
            continue
        score = confidence.get(risk, 1.0)
        below = score < confidence_threshold
        advisory = force_advisory or below
        low_confidence |= advisory

        for action in RISK_ACTION_BUILDERS[risk](level, context):
            action.advisory = advisory
            if below:
                action.reason += f" (신뢰도 {score:.2f} — 농가 승인 후 실행)"
            elif advisory:
                # 신뢰도는 충분하다. 사유에 신뢰도를 대면 거짓이 된다.
                action.reason += " (운영 모드 권고 고정 — 농가 승인 후 실행)"
            ai_actions.append(action)

        if level >= WARNING:
            alerts.append(f"{risk} 경계")
        else:
            alerts.append(f"{risk} 주의")

    # 상위 계층부터 차례로 쌓으면서 충돌을 거른다
    resolved: list[Action] = list(hardware)
    for action in _deduplicate(field_rule_list):
        action.rejected_by = _is_blocked(action, resolved)
        resolved.append(action)
    for action in _deduplicate(ai_actions):
        action.rejected_by = _is_blocked(action, resolved)
        resolved.append(action)

    # 구동부가 없는 장치는 자동으로 움직일 수 없다. 거부가 아니라 권고다 —
    # 해야 할 일은 그대로이고 손이 바뀔 뿐이므로, 화면에서 지우면 안 된다.
    installed = (
        ALL_DEVICES if installed_devices is None
        else frozenset(installed_devices) | ALWAYS_AVAILABLE
    )
    manual = False
    for action in resolved:
        if action.rejected_by or action.device in installed:
            continue
        action.advisory = True
        manual = True
        if NO_ACTUATOR_NOTE not in action.reason:
            action.reason = f"{action.reason} ({NO_ACTUATOR_NOTE})"

    # 농가가 승인하면 기계가 실행할 수 있는 권고에 표시를 붙인다. 이 시점에
    # 구동부가 달린 장치의 권고는 신뢰도가 낮거나 권고 고정(force_advisory)으로
    # 내려간 것뿐이다 — 둘 다 농가가 승인하면 실행한다.
    #
    # 안전정지(L0)나 강풍 구동 잠금(L1)이 걸려 있으면 승인을 받지 않는다.
    # 충돌 규칙(BLOCKING_RULES)은 장치·명령 짝으로만 막아서, 과전류 정지 중의
    # 피복 전개나 잠금 중의 관수는 '거부'로 잡히지 않는다. 그 상태에서 승인
    # 단추를 내주면 농가의 손으로 잠긴 구동부를 움직이게 된다.
    locked = safety_lock(resolved)
    for action in resolved:
        action.needs_approval = (
            not locked
            and action.advisory and not action.rejected_by
            and action.layer == Layer.AI and action.device in installed
            and action.device not in ALWAYS_AVAILABLE
        )

    mode = "권고(농가 승인 필요)" if low_confidence else "자동"
    if manual and not low_confidence:
        mode = "일부 수동(구동부 미설치)"
    if sensors.emergency_stop or sensors.overcurrent:
        mode = "안전정지"
    elif sensors.comms_down:
        mode = "로컬 독립운전"

    return Decision(actions=resolved, alerts=alerts, mode=mode)


def safety_lock(actions: list[Action]) -> str:
    """안전정지(L0)나 구동 잠금(L1)이 걸려 있으면 그 사유, 아니면 빈 문자열."""
    for action in actions:
        if action.rejected_by:
            continue
        if action.layer == Layer.HARDWARE:
            return f"L0 '{action.device} {action.command}' ({action.reason})"
        if action.layer == Layer.FIELD_RULE and "구동 잠금" in action.command:
            return f"L1 '{action.device} {action.command}' ({action.reason})"
    return ""


def _conflict(action: Action, others: list[Action]) -> str:
    """지금 실행 중인 다른 조치의 금지 명령과 부딪히면 그 사유.

    :func:`_is_blocked` 은 더 높은 계층만 본다. 승인으로 뒤늦게 실행에
    들어오는 조치는 **같은 계층**의 금지와도 부딪힐 수 있다 — 강우·과습이
    '관수 중단'을 실행 중인데 고온·건조의 '관수 준비·실행'을 승인하면 같은
    밸브에 열라는 명령과 닫으라는 명령이 함께 나간다. 금지가 이긴다.
    """
    if action.device == "알림":
        return ""
    for other in others:
        if other is action or other.rejected_by or other.advisory:
            continue
        for forbid, blocked_device, blocked_commands in BLOCKING_RULES:
            if forbid not in other.command:
                continue
            if blocked_device != "*" and not (
                _same_device(action.device, blocked_device)
                and _same_device(other.device, blocked_device)
            ):
                continue
            if blocked_device == "*" and not _same_device(action.device, other.device):
                continue
            if any(k in action.command for k in blocked_commands):
                return (f"L{int(other.layer)} '{other.device} {other.command}' 우선 "
                        f"({other.reason})")
    return ""


def apply_user_responses(decision: Decision, responses: dict[str, str]) -> list[dict]:
    """농가의 승인·거부(L3)를 판단 결과에 반영한다.

    ``responses`` 는 ``{조치 이름(Action.action_id): "approve" | "reject"}`` 다.
    승인 대기 중인 권고(``needs_approval``)에만 적용한다 — 상위 계층(L0·L1)이
    이미 막은 조치는 농가가 승인해도 풀리지 않는다. L3 는 가장 낮은 계층이다.

    안전정지·구동 잠금이 걸려 있으면 아무것도 반영하지 않는다. 승인한
    조치가 지금 실행 중인 금지 명령과 부딪히면 실행하지 않고 그 사유로
    거부한다.

    반영한 응답을 ``[{"id", "device", "command", "risk_type", "response"}]`` 로
    돌려준다. 판단 이력에 '사용자 승인 여부'로 남기는 값이다.
    """
    applied: list[dict] = []
    if safety_lock(decision.actions):
        for action in decision.actions:
            action.needs_approval = False
        return applied
    for action in decision.actions:
        if not action.needs_approval:
            continue
        response = responses.get(action.action_id)
        if response == "approve":
            conflict = _conflict(action, decision.actions)
            if conflict:
                action.rejected_by = conflict
                action.needs_approval = False
                continue
            action.advisory = False
            action.reason = f"{action.reason} — {USER_APPROVE_NOTE}"
        elif response == "reject":
            action.rejected_by = USER_REJECT_NOTE
        else:
            continue
        action.needs_approval = False
        action.user_response = response
        applied.append({
            "id": action.action_id, "device": action.device,
            "command": action.command, "risk_type": action.risk_type,
            "response": response,
        })

    if applied and decision.mode.startswith("권고"):
        waiting = any(a.needs_approval for a in decision.actions)
        decision.mode = "권고(농가 승인 필요)" if waiting else "권고(농가 응답 반영)"
    return applied
