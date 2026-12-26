"""화면 설정 동기화 — Farm365 ``POST /api/field/device/settings``.

Farm365 웹의 [노지 설정] 화면에서 농장 소유자가 바꾼 값을 엣지가 **가져온다**.
서버가 밀지 않는다 — 통신이 끊겨도 엣지는 마지막으로 받은 값으로 계속 돈다.
설계는 ``docs/plans/ofdf-m5-m7.md`` 4장.

가져오는 값은 **둘뿐**이다.

- ``confidence_threshold``  자동 실행을 허용하는 최소 판단 신뢰도. 0.70 ~ 0.95.
- ``advisory_only``         권고 고정. 참이면 AI(L2) 조치를 전부 농가 승인 대기로 둔다.

L0(하드웨어 안전)·L1(현장 즉응규칙)은 이 경로로 **바꿀 수 없다.** 서버 테이블에
그 칸 자체가 없고, 여기서도 위 두 키 말고는 읽지 않는다.

설계 원칙:

- 환경변수 ``OFDF_SETTINGS_URL`` 과 ``OFDF_DEVICE_KEY_FILE`` 둘 중 하나라도 없으면
  **완전히 비활성**이다(:meth:`SettingsSync.from_env` 가 ``None``). 기존 동작이 그대로다.
- **가져오기에 실패하면 기존 값을 유지한다.** 타임아웃·연결 실패·4xx·5xx·깨진 JSON
  어느 것이든, 직전에 받아 저장해 둔 값(``logs/remote_settings.json``)으로 돈다.
  저장해 둔 값도 없으면 코드 기본값(0.70 · 자동)이다.
- **범위 밖 값은 거부한다.** 서버가 틀린 값을 주더라도 엣지가 한 번 더 막는다
  (화면 → 서버 라우트·DB CHECK → 여기, 세 겹의 마지막). 신뢰도 기준이 0.70 ~ 0.95 를
  벗어나거나 형이 다르면 **받은 것 전체를 버리고** 직전 값을 유지한다 — 한 칸만
  골라 받으면 화면이 보여 주는 조합과 엣지가 쓰는 조합이 달라진다.
- 저장 파일도 믿지 않는다. 읽을 때 같은 검증을 다시 한다(손으로 고친 파일 대비).
- 어떤 예외도 밖으로 내지 않는다. 설정 동기화 때문에 판단 주기가 깨지면 안 된다.
- 요청은 **적용 보고**를 겸한다. 지금 엣지가 실제로 쓰고 있는 값과 설치 구동부를
  본문에 실어 보내면 서버가 화면의 "장비 적용됨(시각)"에 쓴다. 새 값은 받은 그
  주기부터 쓰고, 적용 보고는 다음 주기 요청에 실린다(화면 표시가 한 주기 늦다).
  신뢰도 기준은 **실제로 판단에 쓰는 값**을 보고한다 — 현장 설정(``ofdf serve`` M6)이
  Farm365 값보다 높으면 그 값이다(:func:`effective_threshold`). 받은 값을 그대로
  되돌려 보내면 화면이 "장비가 0.75 를 쓴다"고 하는데 엣지는 0.85 로 돈다.
"""

from __future__ import annotations

import json
import logging
import math
import os
import tempfile
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import requests

from ofdf.action.recommend import CONFIDENCE_THRESHOLD
from ofdf.upload import ENV_KEY_FILE, HEADER_KEY, TIMEOUT_SECONDS

LOG = logging.getLogger("ofdf.settings")

ENV_URL = "OFDF_SETTINGS_URL"

#: 화면에서 고를 수 있는 신뢰도 기준의 범위. 서버 라우트·DB CHECK 와 같은 값이다
#: (app/api/field/_lib/settings.ts · supabase/migrations/field_settings.sql).
#: 하한은 코드 기본값과 같다 — 이 경로로는 자동 실행 범위를 넓힐 수 없다.
CONFIDENCE_MIN = CONFIDENCE_THRESHOLD
CONFIDENCE_MAX = 0.95


@dataclass(frozen=True)
class RemoteSettings:
    """엣지가 판단에 쓰는 화면 설정. 기본값이 곧 '설정 동기화가 없을 때'의 동작이다."""

    version: int = 0
    confidence_threshold: float = CONFIDENCE_THRESHOLD
    advisory_only: bool = False


DEFAULTS = RemoteSettings()


#: 신뢰도 기준의 출처 이름. 화면 자료(``data.json`` 의 ``applied.thresholdSource``)에 그대로 나간다.
SOURCE_SITE = "현장 설정"
SOURCE_REMOTE = "Farm365 화면 설정"


def effective_threshold(site_threshold: float | None, remote: RemoteSettings) -> tuple[float, str]:
    """현장 설정과 Farm365 화면 설정 중 **실제로 쓸** ``(신뢰도 기준, 출처)``.

    둘 중 더 높은(더 조심스러운) 값이다. 판단(``cli.applied_control``)과 적용 보고
    (:meth:`SettingsSync.sync`)가 이 함수 하나를 쓴다 — 규칙이 두 곳에 있으면 엣지가
    쓰는 값과 화면에 보고하는 값이 다시 어긋난다. ``site_threshold`` 가 ``None`` 이면
    현장 설정을 모르는 호출이라 Farm365 값 그대로다.
    """
    if site_threshold is None or remote.confidence_threshold > site_threshold:
        return remote.confidence_threshold, SOURCE_REMOTE
    return site_threshold, SOURCE_SITE


def validate(payload: Any) -> RemoteSettings | None:
    """서버 응답(또는 저장 파일)을 검증한다. 하나라도 어긋나면 ``None`` — 전체를 버린다.

    형을 엄격히 본다. ``True`` 는 파이썬에서 정수 1 이기도 해서, 형을 느슨하게 보면
    ``"confidence_threshold": true`` 가 1.0 으로, ``"advisory_only": "false"`` 가 참으로
    읽힌다.
    """
    if not isinstance(payload, Mapping):
        return None
    version = payload.get("version")
    threshold = payload.get("confidence_threshold")
    advisory = payload.get("advisory_only")

    if isinstance(version, bool) or not isinstance(version, int) or version < 0:
        return None
    if isinstance(threshold, bool) or not isinstance(threshold, (int, float)):
        return None
    threshold = float(threshold)
    if not math.isfinite(threshold) or not (CONFIDENCE_MIN <= threshold <= CONFIDENCE_MAX):
        return None
    if not isinstance(advisory, bool):
        return None
    return RemoteSettings(version=version, confidence_threshold=threshold, advisory_only=advisory)


def _default_post(url: str, *, json: Any, headers: Mapping[str, str], timeout: float):
    return requests.post(url, json=json, headers=headers, timeout=timeout)


@dataclass
class SettingsSync:
    """화면 설정을 가져와 파일에 둔다. :meth:`from_env` 로 만든다."""

    url: str
    key_file: Path
    store_path: Path
    agent_version: str = "ofdf"
    timeout: float = TIMEOUT_SECONDS
    post: Callable[..., Any] = field(default=_default_post, repr=False)

    last_error: str | None = field(default=None, init=False)

    @classmethod
    def from_env(
        cls, store_path: str | Path, *, agent_version: str = "ofdf",
        environ: Mapping[str, str] | None = None, **kwargs,
    ) -> SettingsSync | None:
        """환경변수 둘이 다 있을 때만 만든다. 아니면 ``None`` (비활성)."""
        env = os.environ if environ is None else environ
        url = (env.get(ENV_URL) or "").strip()
        key_file = (env.get(ENV_KEY_FILE) or "").strip()
        if not url or not key_file:
            return None
        return cls(url=url, key_file=Path(key_file), store_path=Path(store_path),
                   agent_version=agent_version, **kwargs)

    # -- 저장 -----------------------------------------------------------

    def load(self) -> RemoteSettings:
        """저장해 둔 값을 읽는다. 없거나 깨졌거나 범위 밖이면 코드 기본값."""
        try:
            raw = json.loads(self.store_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return DEFAULTS
        stored = validate(raw)
        if stored is None:
            LOG.warning("저장된 화면 설정이 범위 밖이거나 깨졌다 — 기본값으로 돈다: %s", self.store_path)
            return DEFAULTS
        return stored

    def _save(self, settings: RemoteSettings) -> None:
        """임시파일에 쓰고 바꿔치기한다 — 쓰다 전원이 나가도 반쪽 파일이 남지 않는다."""
        self.store_path.parent.mkdir(parents=True, exist_ok=True)
        payload = {
            "version": settings.version,
            "confidence_threshold": settings.confidence_threshold,
            "advisory_only": settings.advisory_only,
        }
        fd, tmp = tempfile.mkstemp(dir=str(self.store_path.parent), prefix=".remote_settings.", suffix=".tmp")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                json.dump(payload, handle, ensure_ascii=False)
            os.replace(tmp, self.store_path)
        except OSError:
            try:
                os.unlink(tmp)
            except OSError:
                pass
            raise

    # -- 동기화 ---------------------------------------------------------

    def _read_key(self) -> str | None:
        try:
            key = self.key_file.read_text(encoding="utf-8").strip()
        except OSError:
            return None
        return key or None

    def sync(
        self, installed_devices: Iterable[str] | None = None,
        site_threshold: float | None = None,
    ) -> RemoteSettings:
        """서버에서 설정을 가져온다. 돌려주는 값이 이번 주기에 쓸 Farm365 화면 설정이다.

        ``site_threshold`` 는 현장 설정의 신뢰도 기준이다. 적용 보고에 **실제로 쓰는
        값**(:func:`effective_threshold`)을 싣는 데만 쓴다 — 돌려주는 값은 바꾸지 않는다.

        실패하면(통신·형식·범위) 직전 값을 그대로 돌려준다. 예외를 내지 않는다.
        """
        current = self.load()
        try:
            return self._sync(current, installed_devices, site_threshold)
        except Exception as exc:                            # noqa: BLE001
            self.last_error = exc.__class__.__name__
            LOG.warning("화면 설정 동기화 중 오류 — 기존 값 유지: %s", exc)
            return current

    def _sync(
        self, current: RemoteSettings, installed_devices: Iterable[str] | None,
        site_threshold: float | None = None,
    ) -> RemoteSettings:
        key = self._read_key()
        if key is None:
            self.last_error = "기기 키 없음"
            return current

        # 직전 주기에 판단에 쓴 값 — Farm365 값이 아니라 현장 설정과 견준 결과다.
        threshold, _ = effective_threshold(site_threshold, current)
        body = {
            "agent_version": self.agent_version,
            "applied_version": current.version,
            "effective": {
                "confidence_threshold": threshold,
                "advisory_only": current.advisory_only,
                # None = 구동부가 전부 달린 것으로 본다(설정에 적지 않음). 빈 목록과 다르다.
                "installed_devices": None if installed_devices is None else sorted(installed_devices),
            },
        }
        try:
            response = self.post(self.url, json=body, headers={HEADER_KEY: key}, timeout=self.timeout)
        except requests.RequestException as exc:
            self.last_error = exc.__class__.__name__
            LOG.warning("화면 설정을 가져오지 못했다 — 기존 값 유지: %s", exc)
            return current

        status = getattr(response, "status_code", 0)
        if status != 200:
            self.last_error = f"HTTP {status}"
            LOG.warning("화면 설정 응답 %s — 기존 값 유지", status)
            return current
        try:
            payload = json.loads(response.text)
        except (TypeError, ValueError):
            self.last_error = "깨진 응답"
            LOG.warning("화면 설정 응답이 JSON 이 아니다 — 기존 값 유지")
            return current

        received = validate(payload)
        if received is None:
            self.last_error = "범위 밖 값"
            LOG.warning("화면 설정이 범위 밖이거나 형이 다르다 — 거부하고 기존 값 유지: %r", payload)
            return current

        self.last_error = None
        if received != current:
            self._save(received)
            LOG.info(
                "화면 설정 적용(v%d): 신뢰도 기준 %.2f · %s",
                received.version, received.confidence_threshold,
                "권고 고정" if received.advisory_only else "자동",
            )
        return received
