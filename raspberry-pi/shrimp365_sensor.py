#!/usr/bin/env python3
"""Shrimp365 수질 센서 수집기 (라즈베리파이용)

RS-485(MODBUS-RTU)로 연결된 디지털 센서에서 수온·pH·DO·염도를 읽어
Shrimp365 서버로 올린다.

지원 센서 (Nengshi 디지털 센서 프로토콜)
  - pH/ORP      기본 슬레이브 ID 1
  - DO          기본 슬레이브 ID 3
  - EC/TDS/염도  기본 슬레이브 ID 4

통신 규격: 9600bps, 8N1, RS-485, MODBUS-RTU
측정값 읽기: 기능코드 04 로 입력 레지스터 0x0000 부터 16개

레지스터는 "값"과 "소수점+단위"가 짝을 이룬다.
  예) 0x0000 = pH 원시값(0~1400), 0x0001 = 상위바이트 소수 자릿수 / 하위바이트 단위코드
  실제 값 = 원시값 / 10^소수자릿수
"""

from __future__ import annotations

import argparse
import configparser
import contextlib
import http.client
import json
import logging
import math
import os
import re
import select
import signal
import ssl
import struct
import subprocess
import sys
import termios
import threading
import time
import urllib.error
import urllib.request
from urllib.parse import urljoin, urlsplit
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path

try:
    import serial  # pyserial
except ImportError:  # pragma: no cover
    sys.exit("pyserial 이 필요합니다.  pip install pyserial")

# LCD·상태 페이지는 선택 사항. 파일이 없어도 수집은 그대로 동작해야 한다.
try:
    import display as display_mod
except ImportError:  # pragma: no cover
    display_mod = None

try:
    import webui
except ImportError as _exc:  # pragma: no cover
    # 조용히 넘기면 터치스크린만 꺼진 채 측정은 돌아, 현장에서는 "화면이 죽었다"
    # 로만 보이고 원인을 알 길이 없다. 꾸러미에 빠진 모듈 이름이라도 남긴다.
    webui = None
    _WEBUI_IMPORT_ERROR = str(_exc)
else:
    _WEBUI_IMPORT_ERROR = ""

# 에이엠피(AMP) 전용판 화면 — [brand] edition = amp 일 때만 쓴다. 없으면 기본 화면 그대로.
try:
    import webui_amp
except ImportError:  # pragma: no cover
    webui_amp = None

try:
    import wifi as wifi_mod
except ImportError:  # pragma: no cover
    wifi_mod = None

try:
    import buffer as buffer_mod
except ImportError:  # pragma: no cover
    buffer_mod = None

try:
    import history as history_mod
except ImportError:  # pragma: no cover
    history_mod = None

# 이상탐지·운전 권고. 이력(history)이 있어야 추세를 볼 수 있으므로 함께 선택사항이다.
try:
    import anomaly as anomaly_mod
except ImportError:  # pragma: no cover
    anomaly_mod = None

try:
    import advice as advice_mod
except ImportError:  # pragma: no cover
    advice_mod = None

# 운전 모드(양식장·스마트팜·MRV). 모드가 무엇을 켜고 끄는지는 modes.py 한 곳에서만
# 답한다 — 화면과 수집기가 각자 판단하면 반드시 어긋난다. 빠지면 양식장으로 돈다.
try:
    import modes as modes_mod
except ImportError:  # pragma: no cover
    modes_mod = None

try:
    import field_env as field_env_mod
except ImportError:  # pragma: no cover
    field_env_mod = None

try:
    import wireless as wireless_mod
except ImportError:  # pragma: no cover
    wireless_mod = None

try:
    import power_control as power_control_mod
except ImportError:  # pragma: no cover
    power_control_mod = None
try:
    import power_remote as power_remote_mod
except ImportError:  # pragma: no cover
    power_remote_mod = None

VERSION = "1.11.2"

#: 무선 센서 수집기가 쓰는 폴더(setup-wireless.sh). 서비스의 StateDirectory 아래라 읽고 쓸 수 있다.
FIELD_DATA_DIR = "/var/lib/shrimp365/field/data"

# 추세 판정을 몇 초마다 다시 돌릴지. 임계값 권고는 매 측정마다 즉시 나가고,
# 추세는 몇 분 늦어도 되므로 나눠 둔다 — 라즈베리 제로에서 1분마다 나흘치를
# 다시 훑으면 측정 주기를 잡아먹는다.
ANALYSIS_INTERVAL_S = 300
# 추세를 볼 구간. 날짜별 극값으로 보는 항목이 최소 3일을 요구해 나흘을 읽는다.
ANALYSIS_WINDOW_H = 96
log = logging.getLogger("shrimp365")

# 문자 LCD 첫 줄·로그 첫 줄에 쓰는 이름. main() 이 [brand] edition 을 읽어 바꾼다
# (기본 Shrimp365, edition = amp 면 webui_amp.PRODUCT_NAME).
LCD_BRAND = "Shrimp365"


# ── MODBUS-RTU ────────────────────────────────────────────────────────────────

def crc16(payload: bytes) -> bytes:
    """MODBUS CRC16. 반환은 전송 순서(하위 바이트 먼저)."""
    crc = 0xFFFF
    for byte in payload:
        crc ^= byte
        for _ in range(8):
            if crc & 1:
                crc = (crc >> 1) ^ 0xA001
            else:
                crc >>= 1
    return struct.pack("<H", crc)


class ModbusError(RuntimeError):
    pass


class ModbusClient:
    """센서 여러 대가 같은 RS-485 선을 공유하므로 포트 하나를 돌려 쓴다."""

    def __init__(self, port: str, baudrate: int = 9600, timeout: float = 1.0):
        self.port = port
        self.baudrate = baudrate
        self.timeout = timeout
        self._ser: serial.Serial | None = None
        # 마지막으로 선을 쓴 시각. 다음 프레임을 언제 보낼 수 있는지 계산한다.
        self._last_use = 0.0
        # 직전에 말을 건 슬레이브. 상대가 바뀔 때는 더 오래 쉰다(아래 참고).
        self._last_slave: int | None = None

    def _frame_gap(self) -> float:
        """MODBUS-RTU 가 요구하는 프레임 간 침묵(3.5 문자 시간).

        이 간격을 안 두면 앞 기기의 응답 꼬리가 아직 선에 남은 채로 다음
        질문을 보내게 된다. 그 잔여 바이트가 다음 기기의 응답으로 읽혀
        "응답 없음" 이나 CRC 오류가 난다. 센서를 여러 대 물렸을 때만
        나타나므로 배선 문제로 오해하기 쉽다.

        8N1 은 문자당 11비트다. 9600bps 에서 3.5문자 = 약 4ms.
        너무 짧으면 USB 변환기의 송수신 전환이 못 따라오므로 여유를 둔다.
        """
        return max(0.008, 3.5 * 11.0 / self.baudrate)

    # 상대를 바꿀 때 두는 여유. 규격상으로는 3.5문자면 되지만, 값싼 USB-RS485
    # 변환기는 송신에서 수신으로 넘어가는 데 그보다 오래 걸린다. 앞 기기가
    # 말을 끝낸 직후 다른 기기에게 물으면 변환기가 아직 송신 상태라 첫 바이트를
    # 놓치고, 그 결과 "응답 없음"·CRC 오류가 난다. 한 대만 물렸을 때는 상대가
    # 바뀌지 않아 드러나지 않고, 여러 대일 때만 한 대씩 돌아가며 실패한다.
    #
    # 50ms 는 반응이 느린 변환기까지 감안한 값이다. 센서 세 대라도 한 주기에
    # 100ms 남짓 더 쓸 뿐이라(측정 주기는 60초) 비용이 사실상 없다.
    SLAVE_SWITCH_GAP = 0.05

    def _await_gap(self, slave_id: int | None = None) -> None:
        idle = time.monotonic() - self._last_use
        gap = self._frame_gap()
        if slave_id is not None and self._last_slave is not None and slave_id != self._last_slave:
            gap = max(gap, self.SLAVE_SWITCH_GAP)
        if idle < gap:
            time.sleep(gap - idle)

    def _drain(self, quiet: float = 0.02, limit: float = 0.5) -> None:
        """오류가 난 뒤 선에 남은 바이트를 끝까지 걷어 낸다.

        센서 한 대가 늦게 답하거나 프레임이 깨지면, 그 잔여 바이트가 선에
        남는다. 곧바로 다음 센서에게 물으면 그 바이트가 먼저 읽혀 "다른
        기기가 응답함"·CRC 불일치로 이어진다. 한 대만 물렸을 때는 부딪힐
        상대가 없어 멀쩡하고, 두 대 이상일 때만 번갈아 실패하는 이유다.

        그래서 실패한 순간에는 선이 조용해질 때까지 비운 뒤 다음으로 넘어간다.
        조용해지면 바로 끝내므로 정상일 때는 시간을 쓰지 않는다.
        """
        if self._ser is None or not self._ser.is_open:
            return
        deadline = time.monotonic() + limit
        try:
            while time.monotonic() < deadline:
                pending = self._ser.in_waiting
                if pending:
                    self._ser.read(pending)
                    continue
                time.sleep(quiet)
                if not self._ser.in_waiting:
                    break
            self._ser.reset_input_buffer()
        except (OSError, serial.SerialException):
            pass          # 선이 빠졌을 수도 있다. 정리 실패가 수집을 막아선 안 된다.
        self._last_use = time.monotonic()

    def open(self) -> None:
        if self._ser and self._ser.is_open:
            return
        self._ser = serial.Serial(
            port=self.port,
            baudrate=self.baudrate,
            bytesize=serial.EIGHTBITS,
            parity=serial.PARITY_NONE,
            stopbits=serial.STOPBITS_ONE,
            timeout=self.timeout,
        )

    def close(self) -> None:
        if self._ser and self._ser.is_open:
            self._ser.close()
        self._ser = None

    @contextlib.contextmanager
    def _port_errors(self):
        """USB-RS485 변환기가 빠지면 pyserial 이 termios.error(OSError 아님)를 그대로 던져 수집 루프가 죽었다.
        포트 오류는 닫고 SerialException 으로 바꿔 올린다 — 부르는 쪽이 이미 잡고, 다음 측정에서 다시 연다."""
        try:
            yield
        except (OSError, termios.error) as exc:
            try:
                self.close()
            except Exception:  # noqa: BLE001 — 죽은 포트는 닫기도 실패한다
                self._ser = None
            if isinstance(exc, serial.SerialException):
                raise
            raise serial.SerialException(f"직렬 포트 오류: {exc}") from exc

    def read_input_registers(self, slave_id: int, start: int, count: int) -> list[int]:
        """기능코드 04. 반환은 부호 있는 16비트 정수 목록."""
        if self._ser is None or not self._ser.is_open:
            self.open()
        assert self._ser is not None

        request = struct.pack(">BBHH", slave_id, 0x04, start, count)
        frame = request + crc16(request)

        # 앞 프레임이 끝난 뒤 충분히 조용해질 때까지 기다렸다가 버퍼를 비운다.
        # 순서가 중요하다 — 먼저 비우면 그 뒤에 도착하는 꼬리를 못 걸러 낸다.
        expected = 5 + count * 2      # 응답: ID(1) 기능코드(1) 바이트수(1) 데이터(2*count) CRC(2)
        with self._port_errors():
            self._await_gap(slave_id)
            self._ser.reset_input_buffer()
            self._ser.write(frame)
            self._last_slave = slave_id
            response = self._ser.read(expected)
        self._last_use = time.monotonic()

        # 어긋난 프레임을 그대로 두면 다음 센서 차례를 망친다.
        # 실패로 판단하는 모든 길에서 선을 비우고 나간다.
        def fail(reason: str) -> ModbusError:
            self._drain()
            return ModbusError(f"ID {slave_id}: {reason}")

        if len(response) < 5:
            raise fail("응답 없음 (배선·전원·슬레이브 ID 확인)")
        if response[0] != slave_id:
            raise fail(f"다른 기기가 응답함({response[0]})")
        if response[1] & 0x80:
            raise fail(f"예외 응답 코드 {response[2]}")
        if crc16(response[:-2]) != response[-2:]:
            raise fail("CRC 불일치 (노이즈·종단저항 확인)")

        byte_count = response[2]
        data = response[3:3 + byte_count]
        return [struct.unpack(">h", data[i:i + 2])[0] for i in range(0, len(data), 2)]

    def write_register(self, slave_id: int, register: int, value: int) -> None:
        """기능코드 06. 센서 설정을 바꾼다(슬레이브 ID 변경 등).

        응답은 보낸 것을 그대로 되돌려주는 형태다. 그래서 정말 바뀌었는지
        확인할 수 있다.
        """
        if self._ser is None or not self._ser.is_open:
            self.open()
        assert self._ser is not None

        request = struct.pack(">BBHH", slave_id, 0x06, register, value)
        frame = request + crc16(request)

        with self._port_errors():
            self._await_gap()
            self._ser.reset_input_buffer()
            self._ser.write(frame)
            response = self._ser.read(8)
        self._last_use = time.monotonic()
        if len(response) < 8:
            raise ModbusError(f"ID {slave_id}: 응답 없음 (배선·전원·슬레이브 ID 확인)")
        if crc16(response[:-2]) != response[-2:]:
            raise ModbusError(f"ID {slave_id}: CRC 불일치 (노이즈·종단저항 확인)")
        if response[1] & 0x80:
            raise ModbusError(f"ID {slave_id}: 쓰기를 거부했습니다(코드 {response[2]})")

        echoed_reg, echoed_val = struct.unpack(">HH", response[2:6])
        if echoed_reg != register or echoed_val != value:
            raise ModbusError(
                f"되돌아온 값이 다릅니다 (레지스터 {echoed_reg:#06x}, 값 {echoed_val})")


# ── 값 해석 ───────────────────────────────────────────────────────────────────

# 프로토콜 문서 마지막 장의 단위 코드표
UNITS = {
    0x00: "mV", 0x01: "nA", 0x02: "uA", 0x03: "mA", 0x04: "ohm", 0x05: "kohm",
    0x06: "Mohm", 0x07: "uS", 0x08: "mS", 0x09: "S", 0x0A: "pH", 0x0B: "C",
    0x0C: "F", 0x0D: "ug/L", 0x0E: "mg/L", 0x0F: "g/L", 0x10: "ppb",
    0x11: "ppm", 0x12: "ppt", 0x13: "%", 0x14: "mbar", 0x15: "bar",
    0x16: "mmHg", 0x17: "ppt",
}


def decode(regs: list[int], value_idx: int) -> tuple[float, str] | None:
    """값 레지스터와 그 다음의 '소수점+단위' 레지스터를 함께 읽어 실수로 바꾼다.

    소수점+단위 레지스터는 상위 바이트가 소수 자릿수, 하위 바이트가 단위 코드다.
    """
    if value_idx + 1 >= len(regs):
        return None

    raw = regs[value_idx]
    meta = regs[value_idx + 1] & 0xFFFF  # 부호 없는 원래 비트로 되돌린다
    decimals = (meta >> 8) & 0xFF
    unit = UNITS.get(meta & 0xFF, "")

    if decimals > 4:  # 센서가 아직 준비되지 않았을 때 나오는 쓰레기값 방어
        return None

    return raw / (10 ** decimals), unit


# ── 센서 정의 ─────────────────────────────────────────────────────────────────

@dataclass
class SensorSpec:
    """센서 한 대에서 어떤 레지스터를 읽어 어떤 이름으로 보낼지."""
    key: str
    slave_id: int
    # {보낼 이름: 값 레지스터 번호}
    fields: dict[str, int] = field(default_factory=dict)
    # 설정 파일에 항목이 없을 때의 기본 사용 여부.
    # 기존 3종(pH/DO/EC)은 켬 — 예전 설정 파일과 동작이 같아야 한다.
    # 유량·차압은 수경재배 전용이라 끔 — 새우 장비가 없는 센서를 매 주기
    # 읽으려다 오류를 쌓으면 안 된다.
    default_enabled: bool = True


# 값 레지스터 위치는 프로토콜 문서 기준.
# 수온은 세 센서 모두 0x0008 에 있으므로 아래 우선순위대로 하나만 채택한다.
SENSOR_SPECS: dict[str, SensorSpec] = {
    "ph": SensorSpec("ph", 1, {"ph": 0x0000, "orp": 0x0004, "temperature": 0x0008}),
    "do": SensorSpec("do", 3, {"do_level": 0x0000, "do_saturation": 0x0002, "temperature": 0x0008}),
    # 염도(0x0006)는 읽지 않는다. 민물에서 132 ppt 처럼 말이 안 되는 값이 나와
    # 믿을 수 없다. 대신 전도도에서 직접 환산한다(아래 salinity_from_ec).
    "ec": SensorSpec("ec", 4, {"conductivity": 0x0000, "tds": 0x0002, "temperature": 0x0008}),
    # 유량·차압(수경재배) — 같은 RS-485 프로토콜 계열을 가정한 잠정 배치다.
    # 슬레이브 ID·레지스터는 하드웨어 스펙 확정 후 설정에서 맞춘다(설계서 6장).
    # 기본 꺼짐이라 켜기 전에는 어떤 장비에도 영향이 없다.
    "flow": SensorSpec("flow", 5, {"flow_rate": 0x0000}, default_enabled=False),
    "dp": SensorSpec("dp", 6, {"diff_pressure": 0x0000}, default_enabled=False),
}

# 화면에 띄울 이름. 코드 안의 key 를 그대로 보여 주면 알아보기 어렵다.
SENSOR_LABELS = {"ph": "pH / ORP", "do": "용존산소", "ec": "전도도 / 염도",
                 "flow": "유량", "dp": "차압"}

# 수온을 어느 센서 것으로 쓸지. 앞에 있는 것부터 우선.
#
# DO 를 먼저 본다. 용존산소는 수온에 따라 포화 농도가 크게 달라져서 변환기가
# 자기 수온으로 보정해 값을 낸다. 그 보정에 쓰인 수온과 화면·기록에 남는 수온이
# 다르면, 나중에 "이 DO 값이 왜 이런가" 를 따져 볼 때 근거가 어긋난다.
# DO 센서가 없을 때만 pH → EC 순으로 대신 쓴다.
TEMPERATURE_PRIORITY = ("do", "ph", "ec")

# 서버가 수질 기록으로 저장하는 항목. 나머지는 참고용으로 함께 보내되
# 기기 카드의 "마지막 수신값"에만 남는다.
STORED_FIELDS = {"temperature", "ph", "do_level", "salinity", "flow_rate", "diff_pressure"}


# 첫 레지스터의 단위 코드로 어떤 센서인지 짐작한다.
# 값을 읽는 데 쓰는 것이 아니라 "ID 3 에 뭐가 붙어 있나" 를 알려 주기 위함이다.
UNIT_TO_SENSOR = {
    "pH": "pH 센서", "mV": "ORP 센서",
    "mg/L": "DO 센서", "ug/L": "DO 센서",
    "uS": "EC 센서", "mS": "EC 센서", "S": "EC 센서",
    "ppm": "EC 센서(TDS)", "ppt": "EC 센서(염도)",
}


# 슬레이브 ID 가 들어 있는 설정 레지스터. 제조사 프로토콜 문서 기준.
#   예) 01 06 00 1E 00 04  →  1번 기기를 4번으로 바꾼다
SLAVE_ID_REGISTER = 0x001E


# 첫 레지스터의 단위로 어느 변환기인지 가른다.
# pH 변환기는 pH, DO 변환기는 mg/L, EC 변환기는 전도도 단위를 첫 값으로 낸다.
UNIT_TO_KEY = {
    "pH": "ph",
    "mg/L": "do", "ug/L": "do",
    "uS": "ec", "mS": "ec", "S": "ec",
}


def _pad(text: str, width: int) -> str:
    """한글은 터미널에서 두 칸을 차지한다. 그대로 ljust 하면 표가 어긋난다."""
    shown = sum(2 if ord(ch) > 0x2000 else 1 for ch in text)
    return text + " " * max(0, width - shown)


def classify(regs: list[int]) -> str | None:
    """읽어 온 레지스터를 보고 어느 변환기인지 가려낸다. 모르면 None."""
    decoded = decode(regs, 0x0000)
    if decoded is None:
        return None
    return UNIT_TO_KEY.get(decoded[1])


def auto_assign(client: ModbusClient, first: int = 1, last: int = 32) -> dict:
    """선을 훑어 어느 번호에 어떤 센서가 있는지 알아내고 배치를 제안한다.

    설정 파일에 적힌 번호가 실제와 다를 때, 사람이 하나씩 맞춰 보는 대신
    "값이 나오는 자리"를 그대로 쓰면 된다. 센서에 쓰기를 하지 않으므로
    잘못돼도 되돌릴 것이 없다 — 우리 쪽 설정만 고친다.
    """
    assign: dict[str, int] = {}
    conflicts: dict[str, list[int]] = {}
    others: list[dict] = []

    for slave_id in range(first, last + 1):
        try:
            regs = client.read_input_registers(slave_id, 0x0000, 16)
        except (ModbusError, serial.SerialException):
            continue

        key = classify(regs)
        decoded = decode(regs, 0x0000)
        note = f"{decoded[0]} {decoded[1]}".strip() if decoded else "값 해석 실패"

        if key is None:
            others.append({"id": slave_id, "note": note})
            continue
        if key in assign:
            # 같은 종류가 둘이면 어느 쪽을 쓸지 사람이 정해야 한다.
            conflicts.setdefault(key, [assign[key]]).append(slave_id)
            continue
        assign[key] = slave_id

    return {
        "assign": assign,
        "conflicts": conflicts,
        "others": others,
        "missing": [k for k in SENSOR_SPECS if k not in assign],
    }


def dump_registers(client: ModbusClient, slave_id: int) -> list[str]:
    """레지스터 16개를 있는 그대로 보여 준다.

    값이 이상할 때(민물인데 염도가 132 ppt 라든지) 우리 해석이 틀린 것인지
    센서가 이상한 것인지 가리려면 원본을 봐야 한다. 레지스터는 값과
    "소수점+단위" 가 짝이므로 짝수 자리마다 해석을 함께 붙인다.
    """
    regs = client.read_input_registers(slave_id, 0x0000, 16)
    lines = []
    for i in range(0, len(regs), 2):
        raw, meta = regs[i], regs[i + 1] & 0xFFFF
        decimals, unit_code = (meta >> 8) & 0xFF, meta & 0xFF
        unit = UNITS.get(unit_code, f"?({unit_code:#04x})")
        decoded = decode(regs, i)
        shown = f"{decoded[0]:g} {decoded[1]}".strip() if decoded else "해석 불가"
        lines.append(
            f"  0x{i:04X}  원시 {raw:>7}   소수 {decimals}자리  단위 {unit:<6}  →  {shown}"
        )
    return lines


def test_sensors(client: ModbusClient, enabled: dict[str, int],
                 ec_mode: str = "salinity") -> list[dict]:
    """켜 둔 센서를 지금 한 번 읽어 항목마다 상태를 매긴다.

    현장에서 값이 안 나올 때 SSH 로 --dump 를 치지 않고도 원인을 가리려고
    만들었다. 통신이 되는지, 전극이 값을 내는지, 값이 말이 되는지를 나눠
    보여 준다 — 셋은 고쳐야 할 곳이 서로 다르기 때문이다.

    돌려주는 것: [{key, label, slave_id, ok, error, fields:[{name, value,
    unit, raw, verdict}]}]
    """
    out: list[dict] = []
    for key, slave_id in enabled.items():
        spec = SENSOR_SPECS[key]
        entry: dict = {
            "key": key, "label": SENSOR_LABELS.get(key, key),
            "slave_id": slave_id, "ok": False, "error": None, "fields": [],
        }
        try:
            regs = client.read_input_registers(slave_id, 0x0000, 16)
        except (ModbusError, serial.SerialException) as exc:
            # 통신 자체가 안 된다 — 배선·전원·슬레이브 ID 를 봐야 한다.
            entry["error"] = "no_reply"
            log.info("[테스트] %s(ID %s) 응답 없음: %s", key, slave_id, exc)
            out.append(entry)
            continue

        entry["ok"] = True          # 변환기와는 이야기가 됐다
        water_t = None
        for name, idx in spec.fields.items():
            decoded = decode(regs, idx)
            raw = regs[idx] if idx < len(regs) else None
            item: dict = {"name": name, "raw": raw, "value": None, "unit": "", "verdict": "?"}
            if decoded is None:
                item["verdict"] = "undecodable"
                entry["fields"].append(item)
                continue
            raw_value, unit = decoded
            # 값은 normalize() 가 서버 단위로 바꾸므로 단위도 바꾼 쪽을 적는다.
            # 1.9.1 은 센서가 낸 단위(mS)를 그대로 두고 값만 uS 로 바꿔
            # "31460 mS" 처럼 1000배 틀리게 보였다. 센서 원래 단위는 따로 남긴다.
            item["unit"] = NORMALIZED_UNITS.get(name, unit)
            item["raw_unit"] = unit
            value = normalize(name, raw_value, unit)
            if value is None:
                item["verdict"] = "undecodable"
                entry["fields"].append(item)
                continue
            item["value"] = value
            if raw is not None and raw in (0x7FFF, -1, 0xFFFF):
                item["verdict"] = "probe"        # 변환기는 살아 있고 전극이 값을 못 냄
            elif not plausible(name, value):
                item["verdict"] = "range"
            else:
                item["verdict"] = "ok"
                if name == "temperature":
                    water_t = value
            entry["fields"].append(item)

        # 값 자체는 범위 안이어도 물에서 나올 수 없는 경우가 있다(전극이 공중).
        if water_t is not None:
            sat = do_saturation_mgl(water_t)
            for item in entry["fields"]:
                if item["name"] == "do_level" and item["verdict"] == "ok" and sat > 0:
                    pct = item["value"] / sat * 100.0
                    if pct > DO_SUPERSAT_LIMIT:
                        item["verdict"] = "supersat"
                        item["saturation"] = round(pct)
        out.append(entry)
    return out


def scan_bus(client: ModbusClient, first: int, last: int) -> list[tuple[int, str, str]]:
    """선에 물려 있는 슬레이브 ID 를 훑는다.

    센서 하나만 안 읽힐 때 원인은 대개 슬레이브 ID 다. 출고 기본값과 다르게
    설정되어 나오는 경우가 있고, 같은 ID 가 둘이면 서로를 가린다.
    설정을 고치기 전에 "지금 선에 무엇이 붙어 있는지" 부터 보는 편이 빠르다.
    """
    found: list[tuple[int, str, str]] = []
    for slave_id in range(first, last + 1):
        try:
            regs = client.read_input_registers(slave_id, 0x0000, 16)
        except (ModbusError, serial.SerialException):
            continue  # 응답 없음 — 그 자리에 아무것도 없다는 뜻

        decoded = decode(regs, 0x0000)
        if decoded is None:
            found.append((slave_id, "?", "응답함(값 해석 실패)"))
            continue
        value, unit = decoded
        kind = UNIT_TO_SENSOR.get(unit, "알 수 없음")
        found.append((slave_id, kind, f"첫 값 {value} {unit}".strip()))
    return found


# 전도도에서 염도를 환산할 때 쓰는 계수.
# 물에 녹은 소금이 많을수록 전기가 잘 통한다는 성질을 쓰는 것으로, TDS 계측기가
# 흔히 쓰는 NaCl 기준값이다. 물의 조성에 따라 0.5~0.7 사이에서 달라지므로
# 설정에서 바꿀 수 있게 해 둔다(정밀 측정이 필요하면 굴절계로 대조).
# 낮은 농도(민물·기수 초입)에서 쓰는 단순 환산 계수.
# TDS 계측기가 흔히 쓰는 NaCl 기준값이다. 아래 실용염분식이 다루지 못하는
# 2 ppt 미만 구간에서만 쓴다.
DEFAULT_EC_TO_PPM = 0.5

# 표준 해수(염분 35)의 15°C 전도도. 실용염분식의 기준값이다.
SEAWATER_REF_MS = 42.914


def practical_salinity(ms_per_cm: float, celsius: float) -> float | None:
    """전도도와 수온으로 실용염분(PSS-78)을 구한다. 단위는 ppt.

    바닷물의 염분은 전도도에 단순 비례하지 않고 수온에 따라서도 크게 달라진다.
    같은 물이라도 여름과 겨울의 전도도가 다르다. 그래서 계수 하나를 곱하는
    방식은 해수 구간에서 10% 넘게 어긋난다 — 흰다리새우 적정 범위가
    15~25 ppt 인 것을 생각하면 무시할 수 없는 차이다.

    PSS-78 은 해양학에서 쓰는 표준식으로, 염분 2~42 ppt 구간에서 유효하다.
    수심 보정은 생략한다(양식장 수조는 얕아 영향이 없다).
    """
    if ms_per_cm <= 0:
        return None

    ratio = ms_per_cm / SEAWATER_REF_MS

    # 수온 보정 — 기준인 15°C 로 되돌린다.
    t = celsius
    rt_denom = (0.6766097 + 2.00564e-2 * t + 1.104259e-4 * t * t
                - 6.9698e-7 * t ** 3 + 1.0031e-9 * t ** 4)
    if rt_denom <= 0:
        return None
    rt = ratio / rt_denom
    if rt <= 0:
        return None

    root = rt ** 0.5
    salinity = (0.0080 - 0.1692 * root + 25.3851 * rt
                + 14.0941 * rt ** 1.5 - 7.0261 * rt ** 2 + 2.7081 * rt ** 2.5)
    # 15°C 에서 벗어난 만큼을 다시 보정한다.
    salinity += ((t - 15.0) / (1.0 + 0.0162 * (t - 15.0))
                 * (0.0005 - 0.0056 * root - 0.0066 * rt
                    - 0.0375 * rt ** 1.5 + 0.0636 * rt ** 2 - 0.0144 * rt ** 2.5))
    return salinity


def salinity_from_ec(conductivity: float, unit: str, factor: float,
                     celsius: float | None = None) -> float | None:
    """전도도를 염도(ppm)로 환산한다.

    센서가 내는 염도 레지스터는 쓰지 않는다. 같은 변환기라도 염도 자리가
    엉뚱한 값을 내는 경우가 있는데, 전도도는 실제로 재는 값이라 믿을 만하다.

    수온을 알면 실용염분식(PSS-78)을 쓴다. 해수 양식에서는 이쪽이 정확하다.
    수온을 모르거나 너무 옅어 식이 다루지 못하는 구간이면 계수를 곱한다.
    """
    if unit == "uS":
        micro_siemens = conductivity
    elif unit == "mS":
        micro_siemens = conductivity * 1000.0
    elif unit == "S":
        micro_siemens = conductivity * 1_000_000.0
    else:
        return None

    if celsius is not None:
        ppt = practical_salinity(micro_siemens / 1000.0, celsius)
        # 식이 유효한 구간(2~42 ppt)에서만 쓴다. 민물은 아래 단순 환산으로.
        if ppt is not None and 2.0 <= ppt <= 42.0:
            return round(ppt, 2)

    # 낮은 농도 구간. 계수는 ppm 기준(TDS 계측기 관례)이라 1000 으로 나눠
    # ppt 로 맞춘다. 민물이면 0.1 ppt 아래라 소수 셋째 자리까지 남긴다.
    return round(micro_siemens * factor / 1000.0, 3)


# 물리적으로 있을 수 없는 값은 버린다.
# 센서 해석이 어긋나거나(레지스터 위치·단위) 전극이 물 밖에 있으면 터무니없는
# 숫자가 나오는데, 그대로 두면 화면에 뜨고 그래프를 망가뜨린다. 서버도 범위 밖
# 값을 조용히 버리므로, 화면에는 보이는데 기록에는 없는 상태가 되어 더 헷갈린다.
# 실제 양식 현장에서 나올 수 있는 폭보다 넉넉히 잡되, 명백한 오류는 거른다.
PLAUSIBLE = {
    "temperature":   (-5.0, 60.0),     # 서버와 같은 범위
    "ph":            (0.0, 14.0),
    "do_level":      (0.0, 30.0),
    "salinity":      (0.0, 50.0),      # ppt. 바닷물이 약 35 ppt
    "conductivity":  (0.0, 200000.0),  # uS/cm. 바닷물이 약 50,000
    "tds":           (0.0, 100000.0),  # ppm
    "do_saturation": (0.0, 200.0),
    "orp":           (-2000.0, 2000.0),
    "flow_rate":     (0.0, 1000.0),    # L/min — 서버 화이트리스트와 같은 범위
    "diff_pressure": (0.0, 1000.0),    # kPa
}


# normalize() 가 맞춰 주는 단위. 센서 테스트 화면이 값 옆에 적는다 — 값만
# 바꾸고 단위를 센서 원래 것으로 두면 화면이 1000배 틀린다(1.9.1 의 "31460 mS").
# 여기 없는 항목은 normalize() 가 단위를 바꾸지 않으므로 센서 단위 그대로다.
NORMALIZED_UNITS = {
    "temperature":   "C",
    "conductivity":  "uS/cm",
    "do_level":      "mg/L",
    "diff_pressure": "kPa",
    "flow_rate":     "L/min",
}


def plausible(name: str, value: float) -> bool:
    span = PLAUSIBLE.get(name)
    return span is None or span[0] <= value <= span[1]


def normalize(name: str, value: float, unit: str) -> float | None:
    """서버가 기대하는 단위로 맞춘다."""
    if name == "temperature":
        if unit == "F":
            return round((value - 32) * 5 / 9, 2)
        return round(value, 2)

    if name == "salinity":
        # 서버는 ppt 기준. 새우 양식의 관례 단위다(바닷물이 약 35 ppt).
        if unit == "ppm":
            return round(value / 1000.0, 3)
        if unit in ("ppt", "g/L"):
            return round(value, 2)
        return round(value, 2)

    if name == "conductivity":
        # uS/cm 로 통일한다. 민물은 수백~수천, 바닷물은 오만 단위라
        # mS 로 두면 민물이 소수점 아래로 뭉개진다.
        if unit == "mS":
            return round(value * 1000.0, 1)
        if unit == "S":
            return round(value * 1_000_000.0, 1)
        return round(value, 1)

    if name in ("do_level", "tds"):
        # ppm 으로 통일한다. 물에서 mg/L 과 ppm 은 수치가 같으므로 환산이 없다.
        if unit == "ug/L":
            return round(value / 1000, 3)
        return round(value, 2)

    if name == "diff_pressure":
        # kPa 로 통일한다(UV 살균기·필터 차압). 이 계열 변환기의 압력 단위 코드는
        # mbar/bar/mmHg — 그 밖의 단위(코드 없음 포함)는 kPa 로 간주한다.
        if unit == "bar":
            return round(value * 100.0, 2)
        if unit == "mbar":
            return round(value * 0.1, 2)
        if unit == "mmHg":
            return round(value * 0.133322, 2)
        return round(value, 2)

    if name == "flow_rate":
        # L/min 그대로 보낸다. 단위 코드표에 유량 단위가 없어 환산하지 않는다.
        return round(value, 2)

    return round(value, 3)


# ── 센서값 보정 ───────────────────────────────────────────────────────────────
# 전극은 쓰다 보면 실제와 조금씩 어긋난다. 휴대용 측정기 값에 맞추도록
# 항목마다 더할 값(offset)을 둔다.
#
# 1점 보정이다 — 한 지점에서 맞추므로 측정 범위 전체가 맞지는 않는다.
# 전극 자체의 영점·기울기 보정을 대신하지 못하며, 어긋남이 크면(예: 두 배)
# 보정으로 덮지 말고 전극을 손봐야 한다. 그래서 화면에서 큰 보정값을 넣으면
# 경고를 띄운다.
CALIBRATED = ("temperature", "ph", "do_level", "conductivity")


def apply_calibration(values: dict[str, float], offsets: dict[str, float]) -> dict[str, float]:
    """보정값을 더한 새 측정값을 돌려준다. 원본은 건드리지 않는다."""
    out = dict(values)
    for name in CALIBRATED:
        off = offsets.get(name, 0.0)
        if not off or name not in out:
            continue
        fixed = out[name] + off
        # 보정 때문에 있을 수 없는 값이 되면 보정을 접는다. 음수 용존산소 같은
        # 값을 만들어 내는 것보다 원값을 그대로 두는 편이 정직하다.
        if plausible(name, fixed):
            out[name] = round(fixed, 3)
        else:
            log.warning("%s 보정값(%+g)을 적용하면 범위를 벗어나 적용하지 않습니다.", name, off)
    return out


# ── 용존산소 타당성 ──────────────────────────────────────────────────────────
# 물이 품을 수 있는 산소량은 수온으로 정해진다(1기압 담수 기준, Benson-Krause).
# 24℃ 물은 8.4 mg/L 언저리가 한계다. 그보다 한참 높은 값이 나오면 물이 아니라
# 공기를 재고 있거나 보정이 틀어진 것이다 — 값을 버리지는 않되 알려 준다.
def do_saturation_mgl(celsius: float) -> float:
    """수온에서의 100% 포화 용존산소(mg/L). 계산 못 하면 0."""
    if celsius < -5 or celsius > 60:
        return 0.0
    t = celsius + 273.15
    try:
        return math.exp(-139.34411 + 1.575701e5 / t - 6.642308e7 / t ** 2
                        + 1.243800e10 / t ** 3 - 8.621949e11 / t ** 4)
    except (OverflowError, ValueError):
        return 0.0


# 이 배수를 넘으면 물에서 나올 수 없는 값으로 본다. 산소를 세게 불어넣는
# 수조도 120% 를 넘기 어렵고, 전극이 공기 중에 있으면 200% 를 훌쩍 넘는다.
DO_SUPERSAT_LIMIT = 150.0

# 센서 사이 수온이 이만큼(℃) 벌어지면 하나가 물 밖이라고 본다.
# 같은 수조에 담긴 전극들은 계절이 어떻든 이보다 가깝다.
TEMP_DISAGREE_C = 3.0

# 센서마다 "이게 없으면 못 쓰는" 주 항목. 부수 항목(포화도·TDS·ORP)이 값을
# 못 내는 것은 흔하고 해가 없으므로 오류로 올리지 않는다 — 그래야 진짜 고장이
# 잡음에 묻히지 않는다.
PRIMARY_FIELD = {"ph": "ph", "do": "do_level", "ec": "conductivity"}


# ── 양액(수경재배) EC 관리 ────────────────────────────────────────────────────
# EC 로 양액 농도를 보고 보충량을 계산한다. 계산식은 현장에서 쓰던 환산표
# (쪽파 수경재배 EC 자동계산)를 그대로 옮긴 것이다.
#
# 정확도는 전적으로 '교정 EC 상승폭' 에 달려 있다 — 실제 원액·원수로 재서
# 넣어야 한다. 그래서 실증 전에는 화면에 그 사실을 계속 알린다.

# EC 온도보정 계수 — 25℃ 기준, 1℃ 당 약 2%. 수용액의 통상값이다.
EC_TEMP_COEFF = 0.02


def ec_at_25c(ec_ms: float, water_temp: float | None) -> float:
    """측정 EC 를 25℃ 기준으로 환산한다(ATC).

    센서가 스스로 보정하는 모델이면 이 함수를 쓰지 않는다(이중 보정 방지).
    수온을 모르면 그대로 돌려준다 — 억지로 보정하는 것보다 낫다.
    """
    if water_temp is None:
        return ec_ms
    denom = 1.0 + EC_TEMP_COEFF * (water_temp - 25.0)
    if denom <= 0.1:          # 말이 안 되는 수온 — 보정하지 않는다
        return ec_ms
    return ec_ms / denom


def nutrient_plan(conductivity_us: float | None, water_temp: float | None,
                  cfg: dict) -> dict | None:
    """지금 EC 로 양액을 어떻게 손봐야 하는지 계산한다.

    돌려주는 것: 상대농도(%), 판단(low|ok|high), 보충량(A·B mL) 또는 교환량(L).
    계산할 수 없으면 None — 화면은 아무것도 띄우지 않는다.
    """
    if not cfg.get("enabled") or conductivity_us is None:
        return None

    ec = conductivity_us / 1000.0                      # uS/cm → mS/cm
    if cfg.get("atc", True):
        ec = ec_at_25c(ec, water_temp)

    target = float(cfg.get("target_ec", 1.8))
    source = float(cfg.get("source_ec", 0.3))
    span = target - source
    if span <= 0:                                      # 설정이 어긋났다
        return {"error": "target_lte_source", "ec": round(ec, 2)}

    # 상대농도 — 원수 자체의 전도도를 뺀, 양액 성분만의 농도.
    percent = (ec - source) / span * 100.0

    out = {
        "ec": round(ec, 2),
        "target": round(target, 2),
        "percent": round(max(percent, 0.0), 1),
        "atc": bool(cfg.get("atc", True)),
    }

    # 목표에 못 미치면 보충, 넘으면 원수로 교환. 사이면 그대로 둔다.
    # 0.05 mS/cm 는 센서 흔들림 수준이라 그 안쪽은 건드리지 않는다.
    DEADBAND = 0.05
    if ec < target - DEADBAND:
        rise = target - ec
        cal_rise = float(cfg.get("cal_ec_rise", 0.05))
        cal_ml = float(cfg.get("cal_ml", 10))
        cal_liters = float(cfg.get("cal_liters", 100))
        tank = float(cfg.get("tank_liters", 1000))
        if cal_rise <= 0 or cal_liters <= 0:
            return {**out, "verdict": "low", "error": "bad_calibration"}
        total_ml = rise / cal_rise * cal_ml * tank / cal_liters
        a_ratio = min(max(float(cfg.get("a_ratio", 50)), 0.0), 100.0)
        out.update({
            "verdict": "low",
            "need_rise": round(rise, 2),
            "dose_total": round(total_ml),
            "dose_a": round(total_ml * a_ratio / 100.0),
            "dose_b": round(total_ml * (100.0 - a_ratio) / 100.0),
        })
    elif ec > target + DEADBAND:
        tank = float(cfg.get("tank_liters", 1000))
        gap = ec - source
        if gap <= 0:
            return {**out, "verdict": "high", "error": "bad_source"}
        out.update({
            "verdict": "high",
            "exchange_l": round(tank * (ec - target) / gap),
        })
    else:
        out["verdict"] = "ok"
    return out


# 교정값의 출고 기본값. 이 값 그대로면 현장 실측을 하지 않았다고 본다.
NUT_CAL_DEFAULTS = {"cal_ml": 10.0, "cal_liters": 100.0, "cal_ec_rise": 0.05}


def nutrient_calibrated(cfg: dict) -> bool:
    """교정값을 현장에서 실측해 바꿨는지. 기본값 그대로면 미교정.

    우연히 실측값이 기본값과 같을 수도 있지만, 그때 '참고값' 표시가 남는 쪽이
    미교정인데 확정값처럼 보이는 쪽보다 낫다(보수적 판단).
    """
    for key, default in NUT_CAL_DEFAULTS.items():
        try:
            if abs(float(cfg.get(key, default)) - default) > 1e-9:
                return True
        except (TypeError, ValueError):
            continue
    return False


def nutrient_payload(plan: dict | None, cfg: dict) -> dict:
    """nutrient_plan 결과를 업로드 payload 용 평탄한 nut_* 키로 바꾼다.

    계산의 진실은 장비, 웹은 표시(설계서 4-4) — 서버의 sanitizePayload 가
    이 키들을 그대로 통과시켜 sensor_devices.last_payload 에 실리고,
    웹 대시보드의 양액 상태 카드가 그 값을 보여 준다.
    nut_target_ec 는 저장 원칙대로 µS/cm 로 보낸다(화면에서 ÷1000).
    """
    if not plan or plan.get("error") or "verdict" not in plan:
        return {}
    out = {
        "nut_percent": plan.get("percent"),
        "nut_verdict": plan.get("verdict"),
        "nut_target_ec": round(float(plan.get("target", 0.0)) * 1000),
        "nut_calibrated": nutrient_calibrated(cfg),
    }
    if plan.get("verdict") == "low":
        out["nut_dose_a_ml"] = plan.get("dose_a")
        out["nut_dose_b_ml"] = plan.get("dose_b")
    elif plan.get("verdict") == "high":
        out["nut_exchange_l"] = plan.get("exchange_l")
    # 값이 비어 있는 키는 보내지 않는다(서버가 어차피 버린다).
    return {k: v for k, v in out.items() if v is not None}


# ── 수집 ──────────────────────────────────────────────────────────────────────

def read_all(client: ModbusClient, enabled: dict[str, int],
             ec_to_ppm: float = DEFAULT_EC_TO_PPM,
             ec_mode: str = "salinity") -> tuple[dict[str, float], dict[str, str]]:
    """켜져 있는 센서를 모두 읽어 (측정값, 오류) 를 돌려준다."""
    values: dict[str, float] = {}
    temps: dict[str, float] = {}
    errors: dict[str, str] = {}
    raw_conductivity: tuple[float, str] | None = None

    for key, slave_id in enabled.items():
        spec = SENSOR_SPECS[key]
        # 한 번 어긋나면 한 번만 다시 물어본다. 선을 여럿이 나눠 쓰다 보면
        # 잡음이나 응답 겹침으로 한 프레임이 깨지는 일이 있는데, 그때마다
        # 한 주기를 통째로 버릴 이유는 없다.
        # 다시 물어볼 때는 점점 더 오래 쉰다.
        #
        # 반응이 느린 변환기는 앞 기기의 응답이 끝난 직후에는 대답을 못 하다가,
        # 선이 충분히 조용해지면 멀쩡히 답한다. 실제로 [선 훑기]에서는 잡히는데
        # [센서 테스트]에서는 응답 없음으로 나오는 일이 있었다 — 훑기는 빈 ID 를
        # 지나며 1초씩 쉬어 가는 반면, 테스트는 30ms 만에 다음 기기를 부르기
        # 때문이다. 그래서 짧게 두 번 더 시도하되 간격을 늘려 준다.
        # 정상일 때는 첫 시도에서 끝나므로 시간을 쓰지 않는다.
        RETRY_WAITS = (0.15, 0.4)
        regs = None
        last_exc: Exception | None = None
        for attempt in range(len(RETRY_WAITS) + 1):
            try:
                regs = client.read_input_registers(slave_id, 0x0000, 16)
                if attempt:
                    log.info("%s 센서: %d번째 시도에서 응답했습니다.", key, attempt + 1)
                break
            except (ModbusError, serial.SerialException) as exc:
                last_exc = exc
                if attempt < len(RETRY_WAITS):
                    log.debug("%s 센서 읽기 실패(%s) — %.2f초 뒤 다시 시도합니다.",
                              key, exc, RETRY_WAITS[attempt])
                    time.sleep(RETRY_WAITS[attempt])
                    continue
                errors[key] = "no_reply"
                log.warning("%s 센서 읽기 실패: %s", key, last_exc)
        if regs is None:
            continue

        for name, idx in spec.fields.items():
            decoded = decode(regs, idx)
            if decoded is None:
                continue
            raw_value, unit = decoded
            value = normalize(name, raw_value, unit)
            if value is None:
                continue
            # 값이 없다는 신호(16비트 최대치)는 나누기 전 원시 레지스터로 봐야
            # 한다. decode 가 소수점을 이미 적용해 돌려주므로 그 값과 비교하면
            # 영영 걸리지 않는다(1.7.1~1.7.8 의 결함).
            sentinel = idx < len(regs) and regs[idx] in (0x7FFF, -1, 0xFFFF)
            if sentinel and name != PRIMARY_FIELD.get(key):
                # 부수 항목이 값을 못 내는 것뿐이다. 조용히 넘긴다.
                log.debug("%s 의 %s 는 값을 내지 않습니다(원시 %s).", key, name, regs[idx])
                continue
            if not plausible(name, value):
                # 있을 수 없는 값이다. 담아 두면 화면·그래프가 망가지고,
                # 서버는 어차피 버리므로 여기서 이유를 남기고 끊는다.
                log.warning(
                    "%s 값이 범위를 벗어났습니다: %s = %s (원시 %s %s) — 버립니다. "
                    "--dump 으로 레지스터를 확인해 보세요.",
                    key, name, value, raw_value, unit or "단위없음",
                )
                # 원시값이 16비트 최대치면 값이 없다는 뜻이다. 변환기는 살아
                # 있는데 전극이 안 붙었거나 망가졌을 때 이 값을 내보낸다.
                # 배선을 뜯기 전에 전극부터 보라고 따로 알려 준다.
                if sentinel:
                    errors.setdefault(key, "probe")
                    log.warning("%s 전극이 값을 내지 못합니다(원시 %s) — 전극 연결을 확인하세요.",
                                key, regs[idx])
                else:
                    errors.setdefault(key, f"range:{value}")
                continue

            if name == "temperature":
                temps[key] = value
            else:
                values[name] = value
                if name == "conductivity":
                    # 염도를 계산하려면 단위까지 알아야 한다(uS 냐 mS 냐).
                    raw_conductivity = (raw_value, unit)

    # 수온은 한 값만 보낸다 — 센서마다 미세하게 다른 값을 겹쳐 보내면 혼란스럽다.
    # 센서마다 수온이 다르면 그중 하나가 물 밖이다.
    #
    # 전극들은 같은 물에 담겨 있으니 수온이 몇 도씩 벌어질 수 없다. 벌어졌다면
    # 그 전극만 공기 중(대개 함체 안이라 더 덥다)에 있다는 뜻이다. 실제로
    # DO 만 31.4℃, pH·EC 는 23~24℃ 로 온 적이 있는데, 우선순위상 DO 를 먼저
    # 쓰던 탓에 공기 온도가 수조 수온으로 기록되고 있었다.
    #
    # 그래서 튀는 전극은 수온 후보에서 빼고, 사람에게도 알린다. 값을 조용히
    # 고르기만 하면 전극이 물 밖에 있다는 사실 자체를 아무도 모르게 된다.
    trusted = dict(temps)
    if len(temps) >= 2:
        ordered = sorted(temps.values())
        if ordered[-1] - ordered[0] > TEMP_DISAGREE_C:
            mid = len(ordered) // 2
            median = ordered[mid] if len(ordered) % 2 else (ordered[mid - 1] + ordered[mid]) / 2
            outlier = max(temps, key=lambda k: abs(temps[k] - median))
            errors.setdefault(outlier, f"temp_off:{temps[outlier]:.1f}/{median:.1f}")
            log.warning(
                "%s 센서의 수온(%.1f℃)이 다른 센서(%.1f℃)와 %.1f도 차이 납니다 — "
                "그 전극이 물 밖에 있을 수 있습니다. 수온은 나머지 센서 값을 씁니다.",
                outlier, temps[outlier], median, abs(temps[outlier] - median),
            )
            trusted.pop(outlier, None)

    for key in TEMPERATURE_PRIORITY:
        if key in trusted:
            values["temperature"] = trusted[key]
            break
    else:
        # 전부 이상치로 걸러졌을 리는 없지만, 그래도 값은 남긴다.
        if temps:
            values["temperature"] = next(iter(temps.values()))

    # 용존산소가 물에서 나올 수 없는 값인지 본다. 값은 그대로 두고(사람이
    # 직접 봐야 판단이 된다) 이상하다는 사실만 함께 남긴다. 전극이 물에 안
    # 잠겼거나 보정이 틀어졌을 때 여기에 걸린다.
    do_val = values.get("do_level")
    water_t = values.get("temperature")
    if do_val is not None and water_t is not None:
        sat = do_saturation_mgl(water_t)
        if sat > 0:
            pct = do_val / sat * 100.0
            if pct > DO_SUPERSAT_LIMIT:
                # 센서가 스스로 보고하는 포화도(%)와 견줘 원인을 가른다.
                # 같은 전극에서 나온 두 값이라 서로 어긋나면 뜻이 분명하다.
                #   · 센서도 높다고 함  → 전극이 실제로 산소가 많은 곳(대개 공기)에 있다
                #   · 센서는 정상이라 함 → mg/L 눈금만 어긋났다(보정 문제)
                # 고칠 방법이 서로 달라서 뭉뚱그리면 헛수고를 시킨다.
                reported = values.get("do_saturation")
                if reported is not None and 60.0 <= reported <= 140.0:
                    errors.setdefault("do", f"do_scale:{round(pct)}/{round(reported)}")
                    log.warning(
                        "용존산소 mg/L 눈금이 어긋난 것으로 보입니다: %s mg/L 은 포화 %d%% 인데 "
                        "센서가 보고한 포화도는 %d%% 입니다 — 보정이 필요합니다.",
                        do_val, round(pct), round(reported),
                    )
                elif reported is not None and reported > 140.0:
                    errors.setdefault("do", f"do_air:{round(pct)}")
                    log.warning(
                        "용존산소가 물에서 나올 수 없는 값입니다: %s mg/L (포화 %d%%), "
                        "센서 보고 포화도도 %d%% — 전극이 물에 잠겼는지 확인하세요.",
                        do_val, round(pct), round(reported),
                    )
                else:
                    errors.setdefault("do", f"supersat:{round(pct)}")
                    log.warning(
                        "용존산소가 물에서 나올 수 없는 값입니다: %s mg/L (수온 %s℃ 포화 %.1f, %d%%) "
                        "— 전극이 물에 잠겼는지, 보정이 되어 있는지 확인하세요.",
                        do_val, water_t, sat, round(pct),
                    )

    # 염도는 전도도에서 환산한다. 센서의 염도 레지스터는 믿지 않는다.
    # 수온이 있어야 실용염분식을 쓸 수 있으므로 수온을 고른 뒤에 계산한다.
    #
    # ec_mode 가 conductivity 면 환산하지 않는다 — 양액처럼 EC 자체가 관리
    # 대상인 곳에서는 염도로 바꾼 값이 오히려 뜻을 흐린다. 전도도는 위에서
    # 이미 values["conductivity"] 에 담겼으므로 그대로 쓰인다.
    if raw_conductivity is not None and ec_mode != "conductivity":
        salinity = salinity_from_ec(
            raw_conductivity[0], raw_conductivity[1], ec_to_ppm,
            values.get("temperature"),
        )
        if salinity is not None and plausible("salinity", salinity):
            values["salinity"] = salinity
        elif salinity is not None:
            log.warning("환산한 염도가 범위를 벗어났습니다: %s ppm — 버립니다.", salinity)

    return values, errors


def board_serial() -> str:
    """라즈베리파이 CPU 시리얼. 보드마다 고정이라 기기 식별에 쓴다."""
    try:
        for line in Path("/proc/cpuinfo").read_text().splitlines():
            if line.startswith("Serial"):
                return line.split(":")[1].strip()
    except OSError:
        pass
    # 라즈베리파이가 아닌 환경(개발용 PC 등)에서도 값이 있도록.
    try:
        return Path("/etc/machine-id").read_text().strip()[:16]
    except OSError:
        return "unknown"


# ── 서버 통신 ─────────────────────────────────────────────────────────────────
#
# 측정값은 1분마다 0.5 KB 남짓이다. 그런데 1.9.1 까지는 urllib 로 **매번 새 TCP +
# TLS 연결**을 맺어, 보낼 것보다 연결을 맺는 데(인증서 체인·키 교환) 몇 배를 썼다.
# LTE 에그처럼 용량이 정해진 회선에서는 이것이 한 달 사용량의 대부분이다.
#
# 그래서 호스트마다 연결 하나를 붙잡아 두고 다시 쓴다(HTTP keep-alive). 서버가
# 쉬는 연결을 닫아 버렸으면 새로 맺되, 직전 TLS 세션을 이어 붙여(세션 재개)
# 인증서 체인을 다시 받지 않는다.
#
# 다시 보내기 규칙 — 서버(app/api/sensors/data)는 같은 측정이 두 번 와도 걸러내지
# 않는다(그냥 insert 한다). 그래서
#   · 요청을 **보내기 전에** 끊김을 알아챈 경우(쉬던 연결이 닫혀 있었음, 또는 요청을
#     다 써 넣지도 못하고 끊김)만 새 연결로 한 번 더 보낸다. 서버는 온전한 요청을
#     받지 못했으므로 두 번 저장될 수 없다.
#   · 요청을 다 보낸 뒤 응답을 못 받았으면 **POST 는 다시 보내지 않는다.** 서버가 이미
#     저장했을 수 있다. 실패로 돌려주면 수집 루프가 기존처럼 보관함에 넣는다.
#     GET(조회)은 몇 번 보내도 같으므로 한 번 더 보낸다.
#
# 프록시(HTTPS_PROXY 등)가 잡혀 있으면 예전 urllib 경로를 그대로 쓴다 — urllib 은
# 환경변수 프록시를 따르는데, 연결 재사용 경로는 프록시 터널을 다루지 않는다.


class NetError(OSError):
    """회선 문제 — 연결·전송·응답 대기 중 어디선가 끊겼다."""


def _uses_proxy(url: str) -> bool:
    parts = urlsplit(url)
    try:
        proxies = urllib.request.getproxies()
        if parts.scheme not in proxies:
            return False
        return not urllib.request.proxy_bypass(parts.hostname or "")
    except Exception:  # noqa: BLE001 — 판단이 안 서면 예전 길로 간다
        return True


def _urllib_request(method: str, url: str, body: bytes | None,
                    headers: dict, timeout: float) -> tuple[int, bytes]:
    """1.9.1 과 같은 경로(urllib, 매번 새 연결). 프록시 환경에서만 쓴다."""
    req = urllib.request.Request(url, data=body, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            return res.status, res.read(_HTTP_MAX_BODY)
    except urllib.error.HTTPError as exc:
        try:
            return exc.code, exc.read(_HTTP_MAX_BODY)
        except OSError:
            return exc.code, b""
    except (urllib.error.URLError, OSError, http.client.HTTPException) as exc:
        raise NetError(str(getattr(exc, "reason", exc))) from exc


# 응답 본문 상한. 이 장비가 받는 응답은 몇백 바이트다.
_HTTP_MAX_BODY = 1 << 20


def _still_open(sock) -> bool:
    """쉬던 연결이 아직 살아 있는가 — 요청을 보내기 **전에** 확인한다.

    서버가 쉬는 연결을 닫으면 소켓이 '읽을 것 있음'(EOF) 상태가 된다. 다만 TLS 1.3 은
    세션 티켓을 응답 뒤에 따로 보내기도 해서, 읽을 것이 있다고 다 닫힌 것은 아니다.
    한 바이트를 비차단으로 읽어 보아 앱 데이터가 없으면(SSLWantRead) 살아 있다.
    """
    try:
        readable, _, _ = select.select([sock], [], [], 0)
    except (OSError, ValueError):
        return False
    if not readable:
        return True
    prev = sock.gettimeout()
    try:
        sock.setblocking(False)
        sock.recv(1)           # b"" 든 바이트든 쉬던 연결로는 더 쓰지 않는다
    except (ssl.SSLWantReadError, BlockingIOError):
        return True            # 세션 티켓 같은 제어 기록만 와 있었다
    except OSError:
        return False
    finally:
        try:
            sock.settimeout(prev)
        except OSError:
            pass
    return False               # b"" = 서버가 닫음, 그 밖은 청하지 않은 바이트 — 버린다


class _ResumingHTTPSConnection(http.client.HTTPSConnection):
    """새로 맺을 때 직전 TLS 세션을 이어 붙이는 HTTPS 연결.

    세션이 재개되면 서버가 인증서 체인(수 KB)을 다시 보내지 않는다. 세션이 만료됐거나
    서버가 거절하면 OpenSSL 이 알아서 처음부터 맺으므로 실패하지 않는다.
    """

    def __init__(self, host: str, port: int, *, timeout: float,
                 context: ssl.SSLContext, sessions: dict):
        super().__init__(host, port, timeout=timeout, context=context)
        self._sessions = sessions
        self.resumed = False

    def connect(self) -> None:
        key = (self.host, self.port)
        for session in (self._sessions.get(key), None):
            http.client.HTTPConnection.connect(self)
            try:
                self.sock = self._context.wrap_socket(
                    self.sock, server_hostname=self.host, session=session)
            except ValueError:
                # 세션이 다른 컨텍스트 것 등 — 세션 없이 처음부터 맺는다.
                self._sessions.pop(key, None)
                self.close()
                if session is None:
                    raise
                continue
            self.resumed = bool(getattr(self.sock, "session_reused", False))
            return

    def remember_session(self, sock) -> None:
        """이어 붙일 수 있는 세션이면 챙긴다.

        TLS 1.3 은 세션 티켓이 핸드셰이크 뒤에 따로 오므로 응답을 읽은 뒤에 본다.
        티켓이 아직 없는 세션으로 덮으면 다음 재개가 안 되므로 그런 것은 버린다.
        """
        try:
            session = sock.session if sock is not None else None
        except (AttributeError, ValueError, OSError):
            return
        if session is not None and (session.has_ticket or session.id):
            self._sessions[(self.host, self.port)] = session


class _ApiClient:
    """호스트별로 연결 하나를 붙잡아 두고 다시 쓰는 HTTP 클라이언트."""

    def __init__(self) -> None:
        self._lock = threading.Lock()      # 수집 루프와 페어링 스레드가 함께 쓴다
        self._conns: dict[tuple[str, str, int], http.client.HTTPConnection] = {}
        self._sessions: dict[tuple[str, int], ssl.SSLSession] = {}
        self._ctx: ssl.SSLContext | None = None
        # 새 연결·세션 재개·연결 재사용 횟수 — 로그와 실측용.
        self.stats = {"connect": 0, "resumed": 0, "reused": 0, "retried": 0}

    def _context(self) -> ssl.SSLContext:
        if self._ctx is None:
            self._ctx = ssl.create_default_context()   # 인증서·호스트 이름 검증은 urllib 과 같다
        return self._ctx

    def close(self) -> None:
        with self._lock:
            for conn in self._conns.values():
                conn.close()
            self._conns.clear()

    def request(self, method: str, url: str, body: bytes | None = None,
                headers: dict | None = None, timeout: float = 10.0) -> tuple[int, bytes]:
        """(상태 코드, 본문). 회선 문제면 NetError.

        조회(GET)는 urllib 처럼 리디렉션을 따라간다. POST 는 따라가지 않는다 —
        urllib 은 301~303 에서 POST 를 GET 으로 바꿔 본문을 버린 채 성공으로 보았다.
        """
        with self._lock:
            for _hop in range(6):
                status, data, location = self._once(method, url, body, headers or {}, timeout)
                if method == "GET" and status in (301, 302, 303, 307, 308) and location:
                    url = urljoin(url, location)
                    continue
                return status, data
        raise NetError("리디렉션이 너무 많습니다")

    def _once(self, method: str, url: str, body: bytes | None,
              headers: dict, timeout: float) -> tuple[int, bytes, str | None]:
        parts = urlsplit(url)
        scheme = (parts.scheme or "").lower()
        if scheme not in ("http", "https") or not parts.hostname:
            raise NetError(f"주소가 올바르지 않습니다: {url}")
        port = parts.port or (443 if scheme == "https" else 80)
        key = (scheme, parts.hostname, port)
        path = (parts.path or "/") + (f"?{parts.query}" if parts.query else "")
        idempotent = method in ("GET", "HEAD")

        for attempt in (0, 1):
            conn = self._conns.get(key)
            reused = conn is not None and conn.sock is not None
            if reused and not _still_open(conn.sock):
                # 서버가 쉬던 연결을 닫았다. 아직 아무것도 보내지 않았으니 새로 맺으면 된다.
                conn.close()
                reused = False
            if conn is None:
                if scheme == "https":
                    conn = _ResumingHTTPSConnection(parts.hostname, port, timeout=timeout,
                                                    context=self._context(), sessions=self._sessions)
                else:
                    conn = http.client.HTTPConnection(parts.hostname, port, timeout=timeout)
                self._conns[key] = conn
            conn.timeout = timeout
            if conn.sock is not None:
                conn.sock.settimeout(timeout)
                self.stats["reused"] += 1

            fresh = conn.sock is None
            try:
                conn.request(method, path, body=body, headers=headers)
            except (OSError, http.client.HTTPException) as exc:
                conn.close()
                if reused and attempt == 0:
                    # 요청을 다 써 넣기 전에 끊겼다 — 서버는 온전한 요청을 받지 못했다.
                    self.stats["retried"] += 1
                    log.debug("쉬던 연결이 끊겨 있어 새로 맺어 다시 보냅니다: %s", exc)
                    continue
                raise NetError(str(exc) or exc.__class__.__name__) from exc
            if fresh:
                self.stats["connect"] += 1
                if getattr(conn, "resumed", False):
                    self.stats["resumed"] += 1

            sock = conn.sock   # 응답이 "Connection: close" 면 getresponse 가 conn.sock 을 비운다
            try:
                res = conn.getresponse()
                if isinstance(conn, _ResumingHTTPSConnection):
                    conn.remember_session(sock)
                data = res.read(_HTTP_MAX_BODY + 1)
            except (OSError, http.client.HTTPException) as exc:
                conn.close()
                if idempotent and attempt == 0:
                    self.stats["retried"] += 1
                    continue
                # POST 는 서버가 이미 저장했을 수 있다 — 다시 보내지 않는다.
                raise NetError(str(exc) or exc.__class__.__name__) from exc

            if len(data) > _HTTP_MAX_BODY or res.will_close:
                conn.close()
            elif isinstance(conn, _ResumingHTTPSConnection):
                conn.remember_session(conn.sock)   # 응답 뒤에 온 새 티켓
            return res.status, data[:_HTTP_MAX_BODY], res.getheader("Location")
        raise NetError("연결을 다시 맺지 못했습니다")


_API = _ApiClient()


def http_request(method: str, url: str, body: bytes | None = None,
                 headers: dict | None = None, timeout: float = 10.0) -> tuple[int, bytes]:
    """서버에 요청한다. (상태 코드, 본문) 을 돌려주고 회선 문제면 NetError."""
    headers = {"User-Agent": f"shrimp365-pi/{VERSION}", **(headers or {})}
    if _uses_proxy(url):
        return _urllib_request(method, url, body, headers, timeout)
    return _API.request(method, url, body, headers, timeout)


def _json_or_empty(data: bytes) -> dict:
    try:
        parsed = json.loads(data.decode("utf-8", "replace") or "{}")
    except ValueError:
        return {}
    return parsed if isinstance(parsed, dict) else {}


def post(endpoint: str, device_key: str, payload: dict, timeout: float = 10.0) -> tuple[bool, str]:
    body = json.dumps(payload).encode()
    try:
        status, data = http_request("POST", endpoint, body, {
            "Content-Type": "application/json",
            "X-Device-Key": device_key,
        }, timeout)
    except NetError as exc:
        # "연결 실패" 로 시작하는 문구는 수집 루프가 Wi‑Fi 재연결 판단에 쓴다.
        return False, f"연결 실패: {exc}"
    text = data.decode("utf-8", "replace")[:200]
    if 200 <= status < 300:
        return True, text
    return False, f"HTTP {status}: {text}"


def rejected_for_good(detail: str) -> bool:
    """서버가 이 줄을 **영영** 받지 않을 응답인가 — 400·413·422 등 4xx.
    다시 보내도 같다. 보관해 두면 재전송 맨 앞에서 매번 막혀 그 뒤의 밀린 값이 한 달 동안 안 올라간다.
    401(키)·403·408·429(잠시 제한)는 사정이 바뀌면 받으므로 아니다."""
    m = re.match(r"HTTP (\d{3})", detail or "")
    return bool(m) and 400 <= int(m.group(1)) < 500 and int(m.group(1)) not in (401, 403, 408, 429)


# ── 실행 ──────────────────────────────────────────────────────────────────────

def load_config(path: Path) -> configparser.ConfigParser:
    """설정 파일을 읽는다.

    **interpolation=None 으로 읽는다.** 기본값인 BasicInterpolation 은 값에 섞인
    `%` 를 치환 문법으로 보고 읽는 순간 터진다:

        visible_meters = m%20total
        →  InterpolationSyntaxError: '%' must be followed by '%' or '('

    이 예외는 `cfg.read()` 가 아니라 **값을 꺼낼 때** 난다. 꺼내는 자리가 main()
    본문이라 잡히지 않고 그대로 올라가고, 서비스가 Restart=always /
    RestartSec=15 이므로 장비가 15초마다 재시작하는 고리에 들어간다 — 전력뿐
    아니라 수질 수집·전송까지 멈춘다. 계측기 id 에 `%` 가 올 수 있는지와
    무관하게, **설정 파일의 한 글자로 장비가 멈춰서는 안 된다.**

    치환을 쓰는 값은 이 저장소에 없다(config.example.ini 의 `%` 는 주석 안의
    단위 표기 하나뿐이다). `%%` 로 적힌 값도 없으므로 뜻이 바뀌는 값도 없다.
    """
    if not path.exists():
        sys.exit(f"설정 파일이 없습니다: {path}\nconfig.example.ini 를 복사해 만드세요.")
    cfg = configparser.ConfigParser(interpolation=None)
    cfg.read(path, encoding="utf-8")
    return cfg



# ── 페어링 ────────────────────────────────────────────────────────────────────

def _api_base(endpoint: str) -> str:
    """측정 전송 주소에서 페어링 주소를 유도한다.
    설정 파일에 주소를 두 번 적게 하지 않기 위함."""
    return endpoint.rsplit("/api/", 1)[0] if "/api/" in endpoint else endpoint.rstrip("/")


def _host_of(base: str) -> str:
    """주소에서 사람에게 읽어 줄 호스트만 남긴다(화면 안내문에 쓴다)."""
    return base.replace("https://", "").replace("http://", "").rstrip("/")


def _get_json(url: str, timeout: float = 10.0) -> tuple[int, dict]:
    """(상태 코드, JSON). 회선 문제면 (0, {}). 연결은 측정 전송과 함께 쓴다."""
    try:
        status, data = http_request("GET", url, timeout=timeout)
    except NetError as exc:
        log.warning("페어링 조회 실패: %s", exc)
        return 0, {}
    return status, _json_or_empty(data)


def _post_json(url: str, payload: dict, timeout: float = 10.0) -> tuple[int, dict]:
    try:
        status, data = http_request("POST", url, json.dumps(payload).encode(),
                                    {"Content-Type": "application/json"}, timeout)
    except NetError as exc:
        log.warning("페어링 요청 실패: %s", exc)
        return 0, {}
    return status, _json_or_empty(data)


def _same_path(a: str, b: str) -> bool:
    """두 설정 경로가 같은 파일을 가리키는가.

    파일이 아직 없어도 판단해야 하므로 resolve(strict=False) 를 쓴다. 해석에
    실패하면 문자열로 견준다 — 모르면 '다르다' 가 아니라 적힌 그대로 본다.
    """
    try:
        return Path(a).expanduser().resolve() == Path(b).expanduser().resolve()
    except (OSError, RuntimeError, ValueError):
        return str(a).strip() == str(b).strip()


def _append_config_lines(lines: list[str], extra: list[str]) -> None:
    """구간이 파일 끝까지 이어진 경우 항목을 파일 끝에 붙인다.

    **마지막 줄이 개행으로 끝나지 않으면 개행을 먼저 넣는다.** 이것을 빠뜨리면
    적으려는 항목이 마지막 줄 뒤에 그대로 이어 붙어, 두 값이 한 줄로 뭉친다.
    실제로 터지는 모양:

        [mrv]
        buffer_path = /var/lib/shrimp365/mrv-power.db      ← 끝 개행 없음
        →  buffer_path = /var/lib/shrimp365/mrv-power.dbapi_key = K

    적으려던 키는 사라지고(함수는 True 를 돌려주므로 화면은 "연결 완료" 를
    적는다) 원래 있던 buffer_path 까지 깨져 오프라인 보관이 없어진다.

    같은 판단을 쓰는 곳이 여럿이라 한 곳에 둔다 — 한쪽만 고쳐지면 그쪽에서
    같은 일이 다시 일어난다.
    """
    if lines and not lines[-1].endswith("\n"):
        lines[-1] += "\n"
    lines.extend(extra)


def _cfg_section(line: str) -> str | None:
    """구간 머리글이면 구간 이름(소문자)을, 아니면 None 을 돌려준다.

    **configparser 와 같게 판정한다.** 그쪽의 SECTCRE 는 `\\[(?P<header>.+)\\]` 를
    탐욕적으로 맞추므로 꼬리 주석이 붙은 머리글도 정상 구간으로 받는다:

        [mrv]   ; 탄소 MRV      →  configparser 가 보는 구간: ['server', 'mrv']

    `stripped.startswith("[") and stripped.endswith("]")` 로 보면 이 줄은 머리글이
    아니다. 그러면 저장 코드는 [mrv] 를 **못 찾은 것으로 알고** 파일 끝에 [mrv] 를
    하나 더 만들어 붙이고, 다음 부팅의 load_config 가 DuplicateSectionError 로
    터진다. 서비스가 Restart=always / RestartSec=15 이므로 장비는 15초마다
    재시작하는 고리에 들어가 전력뿐 아니라 **수질 수집·전송까지 멈춘다** —
    그런데 화면은 그 순간 "저장했습니다" 를 적는다.

    같은 판단을 쓰는 저장 함수가 일곱이라 한 곳에 둔다. 한쪽만 고치면 그쪽에서
    같은 일이 다시 일어난다.
    """
    s = line.strip()
    if not s.startswith("[") or "]" not in s:
        return None
    return s[1:s.rindex("]")].strip().lower()


def _cfg_key(line: str) -> str | None:
    """`이름 = 값` 줄의 이름(소문자). 주석·머리글·값 없는 줄은 None.

    **이름은 정확히 비교해야 한다.** `startswith("visible_meters")` 로 보면
    사람이 적어 둔 `visible_meters_note = 매일 읽는 것` 이 함께 걸려 그 줄이
    통째로 사라진다. save_sensor_config 가 이미 쓰고 있던 올바른 방식을 여기로
    모았다 — 이름 비교를 두 가지로 두지 않는다.
    """
    s = line.strip()
    if not s or s.startswith((";", "#", "[")) or "=" not in s:
        return None
    return s.split("=", 1)[0].strip().lower()


def save_sensor_config(config_path: Path, settings: dict[str, dict]) -> bool:
    """[sensors] 구간의 사용 여부와 슬레이브 ID 를 설정 파일에 적는다.

    화면에서 고친 값이 재부팅 후에도 남아야 하므로 파일에 쓴다.
    configparser 로 다시 쓰면 주석이 전부 사라지므로 해당 줄만 바꿔 넣는다.
    """
    try:
        lines = config_path.read_text(encoding="utf-8").splitlines(keepends=True)
    except OSError as exc:
        log.error("설정 파일을 읽을 수 없습니다: %s", exc)
        return False

    wanted: dict[str, str] = {}
    for key, cfg in settings.items():
        wanted[f"{key}_enabled"] = "true" if cfg["enabled"] else "false"
        wanted[f"{key}_slave_id"] = str(cfg["slave_id"])

    in_sensors = False
    seen: set[str] = set()
    out: list[str] = []
    for line in lines:
        section = _cfg_section(line)
        if section is not None:
            # [sensors] 를 막 벗어나는 참이면, 없던 항목을 여기서 채워 넣는다.
            if in_sensors:
                for name, value in wanted.items():
                    if name not in seen:
                        out.append(f"{name} = {value}\n")
                out.append("\n")
            in_sensors = section == "sensors"
            out.append(line)
            continue

        name = _cfg_key(line) if in_sensors else None
        if name in wanted:
            seen.add(name)
            out.append(f"{name} = {wanted[name]}\n")
            continue
        out.append(line)

    if in_sensors:  # 파일이 [sensors] 로 끝난 경우
        _append_config_lines(out, [f"{name} = {value}\n"
                                   for name, value in wanted.items() if name not in seen])

    try:
        config_path.write_text("".join(out), encoding="utf-8")
        os.chmod(config_path, 0o600)
        return True
    except OSError as exc:
        log.error("설정 파일을 쓸 수 없습니다: %s (권한을 확인하세요)", exc)
        return False


def save_interval(config_path: Path, seconds: int) -> bool:
    """측정 주기를 설정 파일에 적는다. 화면에서 고친 값이 재부팅 후에도 남아야 한다."""
    try:
        lines = config_path.read_text(encoding="utf-8").splitlines(keepends=True)
    except OSError:
        return False
    for i, line in enumerate(lines):
        if _cfg_key(line) == "interval_seconds":
            lines[i] = f"interval_seconds = {seconds}\n"
            break
    else:
        return False
    try:
        config_path.write_text("".join(lines), encoding="utf-8")
        os.chmod(config_path, 0o600)
        return True
    except OSError:
        return False


def _save_webui_value(config_path: Path, key: str, value: str) -> bool:
    """[webui] 구간의 항목 하나를 적는다. 재부팅 후에도 고른 값이 남아야 한다.

    항목이 없으면 [webui] 안에 새로 끼워 넣는다. 주석을 지우지 않으려고
    configparser 로 통째로 다시 쓰지 않고 줄 단위로 손본다(save_interval 과 같은 방식).
    """
    try:
        lines = config_path.read_text(encoding="utf-8").splitlines(keepends=True)
    except OSError:
        return False
    in_webui = False
    for i, line in enumerate(lines):
        section = _cfg_section(line)
        if section == "webui":
            in_webui = True
            continue
        if in_webui:
            if _cfg_key(line) == key:
                lines[i] = f"{key} = {value}\n"   # 기존 값 교체
                break
            if section is not None:
                lines.insert(i, f"{key} = {value}\n")   # 다음 구간 직전에 삽입
                break
    else:
        if not in_webui:
            # [webui] 구간이 없는 옛 설정 파일. 끝에 만들어 붙인다 — 여기서 포기하면 화면에서
            # 고른 모드·언어가 재부팅과 함께 사라진다.
            _append_config_lines(lines, [f"\n[webui]\n{key} = {value}\n"])
        else:
            # [webui] 가 파일 끝까지 이어졌다
            _append_config_lines(lines, [f"{key} = {value}\n"])
    try:
        config_path.write_text("".join(lines), encoding="utf-8")
        os.chmod(config_path, 0o600)
        return True
    except OSError:
        return False


def save_section_value(config_path: Path, section: str, key: str, value: str) -> bool:
    """[section] 의 key 하나를 적는다 — 무선 센서 모듈과 같은 함수(외부 패키지 없이 쓸 수 있게 거기 둔다)."""
    if wireless_mod is None:
        return False
    return wireless_mod.save_section_value(config_path, section, key, value)


def save_language(config_path: Path, lang: str) -> bool:
    """화면 언어를 [webui] 구간에 적는다."""
    return _save_webui_value(config_path, "language", lang)


def save_mode(config_path: Path, mode: str) -> bool:
    """운전 모드(shrimp|agriculture|mrv)를 [webui] 구간에 적는다.

    모드는 장비 화면이 무엇을 먼저 보여 주는가의 설정이다 — 이름·라벨·강조색이
    바뀌고(MRV 는 기본 화면이 전력 입력 단말이 된다) 서버 통신·payload 는 그대로다.
    그래서 [sensors] 가 아니라 [webui] 에 둔다. 무엇을 켜고 끄는지는 modes.py 가 답한다.
    """
    return _save_webui_value(config_path, "mode", mode)


def save_ec_mode(config_path: Path, mode: str, unit: str) -> bool:
    """EC 센서 측정 항목·단위를 [sensors] 구간에 적는다.

    항목이 없으면 구간 안에 새로 끼워 넣는다. 주석을 지우지 않으려고
    configparser 로 통째로 다시 쓰지 않고 줄 단위로 손본다.
    """
    try:
        lines = config_path.read_text(encoding="utf-8").splitlines(keepends=True)
    except OSError:
        return False

    wanted = {"ec_mode": mode, "ec_unit": unit}
    seen: set[str] = set()
    in_sensors = False
    insert_at = None
    for i, line in enumerate(lines):
        section = _cfg_section(line)
        if section is not None:
            if in_sensors and insert_at is None:
                insert_at = i          # [sensors] 를 막 벗어나는 참
            in_sensors = section == "sensors"
            continue
        if in_sensors:
            key = _cfg_key(line)
            if key in wanted:
                lines[i] = f"{key} = {wanted[key]}\n"
                seen.add(key)
    missing = [f"{k} = {v}\n" for k, v in wanted.items() if k not in seen]
    if missing:
        if insert_at is not None:
            lines[insert_at:insert_at] = missing
        elif in_sensors:               # [sensors] 가 파일 끝까지 이어졌다
            _append_config_lines(lines, missing)
        else:
            return False               # [sensors] 구간이 없다
    try:
        config_path.write_text("".join(lines), encoding="utf-8")
        os.chmod(config_path, 0o600)
        return True
    except OSError:
        return False


def save_nutrient(config_path: Path, values: dict) -> bool:
    """양액 설정을 [nutrient] 구간에 적는다. 없는 항목은 새로 끼워 넣는다."""
    try:
        lines = config_path.read_text(encoding="utf-8").splitlines(keepends=True)
    except OSError:
        return False

    wanted = {k: ("true" if v is True else "false" if v is False else f"{v:g}")
              for k, v in values.items()}
    seen: set[str] = set()
    in_sec = False
    insert_at = None
    for i, line in enumerate(lines):
        section = _cfg_section(line)
        if section is not None:
            if in_sec and insert_at is None:
                insert_at = i
            in_sec = section == "nutrient"
            continue
        if in_sec:
            key = _cfg_key(line)
            if key in wanted:
                lines[i] = f"{key} = {wanted[key]}\n"
                seen.add(key)
    missing = [f"{k} = {v}\n" for k, v in wanted.items() if k not in seen]
    if missing:
        if insert_at is not None:
            lines[insert_at:insert_at] = missing
        elif in_sec:                  # [nutrient] 가 파일 끝까지 이어졌다
            _append_config_lines(lines, missing)
        else:
            # [nutrient] 구간이 아예 없는 예전 설정 파일 — 끝에 만들어 붙인다.
            _append_config_lines(lines, ["\n[nutrient]\n"] + missing)
    try:
        config_path.write_text("".join(lines), encoding="utf-8")
        os.chmod(config_path, 0o600)
        return True
    except OSError:
        return False


def save_calibration(config_path: Path, offsets: dict[str, float]) -> bool:
    """보정값을 [calibration] 구간에 적는다. 없으면 구간째 만들어 붙인다."""
    try:
        lines = config_path.read_text(encoding="utf-8").splitlines(keepends=True)
    except OSError:
        return False
    wanted = {f"{k}_offset": f"{v:g}" for k, v in offsets.items()}
    seen: set[str] = set()
    in_sec = False
    insert_at = None
    for i, line in enumerate(lines):
        section = _cfg_section(line)
        if section is not None:
            if in_sec and insert_at is None:
                insert_at = i
            in_sec = section == "calibration"
            continue
        if in_sec:
            key = _cfg_key(line)
            if key in wanted:
                lines[i] = f"{key} = {wanted[key]}\n"
                seen.add(key)
    missing = [f"{k} = {v}\n" for k, v in wanted.items() if k not in seen]
    if missing:
        if insert_at is not None:
            lines[insert_at:insert_at] = missing
        elif in_sec:                  # [calibration] 이 파일 끝까지 이어졌다
            _append_config_lines(lines, missing)
        else:
            _append_config_lines(lines, ["\n[calibration]\n"] + missing)
    try:
        config_path.write_text("".join(lines), encoding="utf-8")
        os.chmod(config_path, 0o600)
        return True
    except OSError:
        return False


def save_device_key(config_path: Path, key: str) -> bool:
    """받은 기기 키를 설정 파일에 적는다.

    configparser 로 다시 쓰면 주석이 전부 사라지므로, 해당 줄만 바꿔 넣는다.
    """
    try:
        lines = config_path.read_text(encoding="utf-8").splitlines(keepends=True)
    except OSError as exc:
        log.error("설정 파일을 읽을 수 없습니다: %s", exc)
        return False

    replaced = False
    for i, line in enumerate(lines):
        # 이름을 _cfg_key 로 정확히 본다 — 이름 비교를 이 파일에 두 가지로 두지
        # 않는다(startswith 로 보면 device_key_note 같은 줄이 함께 걸린다).
        if _cfg_key(line) == "device_key":
            lines[i] = f"device_key = {key}\n"
            replaced = True
            break
    if not replaced:
        lines.append(f"\ndevice_key = {key}\n")

    try:
        config_path.write_text("".join(lines), encoding="utf-8")
        os.chmod(config_path, 0o600)  # 키가 들어 있으므로 권한을 좁힌다
        return True
    except OSError as exc:
        log.error("설정 파일을 쓸 수 없습니다: %s (권한을 확인하세요)", exc)
        return False



def save_mrv_api_key(config_path: Path, key: str, site_id: str = "") -> bool:
    """MRV 수집 키와 사이트 번호를 [mrv] 구간에 적는다.

    save_device_key 와 같은 일을 하되 **구간을 가린다** — api_key 라는 이름은
    다른 구간에도 생길 수 있어 줄 이름만 보고 바꾸면 엉뚱한 값을 덮는다.
    항목이 없으면 구간 안에 새로 끼워 넣는다(save_ec_mode 와 같은 방식).
    주석을 지우지 않으려고 configparser 로 통째로 다시 쓰지 않는다.

    구간 머리글·항목 이름 판정은 _cfg_section / _cfg_key 한 곳에 모여 있다.
    그 머리말이 두 판정을 왜 여기서 직접 하지 않는지를 적어 두었다.
    """
    try:
        lines = config_path.read_text(encoding="utf-8").splitlines(keepends=True)
    except OSError as exc:
        log.error("설정 파일을 읽을 수 없습니다: %s", exc)
        return False

    wanted = {"api_key": key, "site_id": site_id}
    seen: set[str] = set()
    in_mrv = False
    insert_at = None
    for i, line in enumerate(lines):
        section = _cfg_section(line)
        if section is not None:
            if in_mrv and insert_at is None:
                insert_at = i          # [mrv] 를 막 벗어나는 참
            in_mrv = section == "mrv"
            continue
        if in_mrv:
            name = _cfg_key(line)
            if name in wanted:
                lines[i] = f"{name} = {wanted[name]}\n"
                seen.add(name)
    missing = [f"{k} = {v}\n" for k, v in wanted.items() if k not in seen]
    if missing:
        if insert_at is not None:
            lines[insert_at:insert_at] = missing
        elif in_mrv:                   # [mrv] 가 파일 끝까지 이어졌다
            _append_config_lines(lines, missing)
        else:
            # [mrv] 구간이 없는 옛 설정 파일. 끝에 만들어 붙인다 — 여기서 포기하면
            # 화면으로 페어링한 키가 재부팅과 함께 사라진다.
            _append_config_lines(lines, ["\n[mrv]\n"] + missing)

    try:
        config_path.write_text("".join(lines), encoding="utf-8")
        os.chmod(config_path, 0o600)  # 수집 키가 들어 있으므로 권한을 좁힌다
        return True
    except OSError as exc:
        log.error("설정 파일을 쓸 수 없습니다: %s (권한을 확인하세요)", exc)
        return False


def save_mrv_visible_meters(config_path: Path, picks: list[str]) -> bool:
    """이 장비 화면에 띄울 계측기 id 를 [mrv] visible_meters 에 적는다.

    save_mrv_api_key 와 같은 길이다 — **구간을 가려** 고치고, 항목이 없으면
    구간 안에 끼워 넣고, 구간이 파일 끝까지 이어졌으면 _append_config_lines()
    로 붙인다(끝 개행 결함을 그 함수에 모아 두었다. 여기서 직접 append 하면
    마지막 줄과 뭉쳐 buffer_path 까지 깨진다).

    빈 목록은 **빈 값으로 적는다.** 항목을 지우지 않는 것은, 다음 사람이 설정
    파일만 보고도 "이 장비는 거르개를 꺼 두었다" 를 알 수 있어야 하기 때문이다.

    구간 머리글은 _cfg_section, 항목 이름은 _cfg_key 로 판정한다 — 이름을
    `startswith("visible_meters")` 로 보면 사람이 적어 둔
    `visible_meters_note = …` 가 함께 걸려 그 줄이 통째로 사라진다.
    """
    try:
        lines = config_path.read_text(encoding="utf-8").splitlines(keepends=True)
    except OSError as exc:
        log.error("설정 파일을 읽을 수 없습니다: %s", exc)
        return False

    value = ", ".join(picks)
    seen = False
    in_mrv = False
    insert_at = None
    for i, line in enumerate(lines):
        section = _cfg_section(line)
        if section is not None:
            if in_mrv and insert_at is None:
                insert_at = i          # [mrv] 를 막 벗어나는 참
            in_mrv = section == "mrv"
            continue
        if in_mrv and _cfg_key(line) == "visible_meters":
            lines[i] = f"visible_meters = {value}\n"
            seen = True
    if not seen:
        new = [f"visible_meters = {value}\n"]
        if insert_at is not None:
            lines[insert_at:insert_at] = new
        elif in_mrv:                   # [mrv] 가 파일 끝까지 이어졌다
            _append_config_lines(lines, new)
        else:
            _append_config_lines(lines, ["\n[mrv]\n"] + new)

    try:
        config_path.write_text("".join(lines), encoding="utf-8")
        os.chmod(config_path, 0o600)   # 같은 파일에 수집 키가 들어 있다
        return True
    except OSError as exc:
        log.error("설정 파일을 쓸 수 없습니다: %s (권한을 확인하세요)", exc)
        return False


def fetch_device_info(endpoint: str, device_key: str) -> dict | None:
    """서버에 "나는 어느 계정·수조에 붙어 있나"를 묻는다.
    재부팅한 뒤에도 화면에 연결 정보를 띄우기 위한 것."""
    try:
        status, data = http_request("GET", endpoint, headers={"X-Device-Key": device_key}, timeout=10)
    except NetError as exc:
        # 인터넷이 없을 수도 있다. 측정·표시에는 영향을 주지 않는다.
        log.info("연결 정보를 확인하지 못했습니다: %s", exc)
        return None
    if not 200 <= status < 300:
        log.info("연결 정보를 확인하지 못했습니다: HTTP %s", status)
        return None
    try:
        return json.loads(data.decode("utf-8", "replace") or "{}")
    except ValueError as exc:
        log.info("연결 정보를 확인하지 못했습니다: %s", exc)
        return None


def run_pairing(
    endpoint: str,
    serial_no: str,
    config_path: Path,
    screen,
    columns: int,
    rows: int,
    should_stop,
    state=None,
    on_key=None,
) -> str | None:
    """기기 키가 없을 때 코드를 받아 화면에 띄우고, 승인될 때까지 기다린다.

    성공하면 기기 키를 돌려주고 설정 파일에도 저장한다.
    """
    base = _api_base(endpoint)
    pair_url = f"{base}/api/sensors/pair"
    host = base.replace("https://", "").replace("http://", "")

    while not should_stop():
        status, data = _post_json(pair_url, {"serial": serial_no, "firmware": f"pi-{VERSION}"})
        if status != 200 or "code" not in data:
            reason = data.get("error") or ("인터넷 연결을 확인하세요" if not status else f"서버 오류 {status}")
            log.error("코드를 받지 못했습니다: %s", reason)
            _show(screen, [LCD_BRAND.center(columns), "NO NETWORK"[:columns]], rows)
            if state is not None:
                state.update(pair_error=reason, pair_code=None)
            # 화면에 사유를 띄우고 사용자가 다시 시도하게 한다.
            # 여기서 자동 반복하면 요청 제한에 걸린다.
            return None

        code = str(data["code"])
        secret = data["pairing_secret"]
        if state is not None:
            state.update(pair_code=code, pair_url=host, pair_error=None, status="연결 대기 중",
                         status_code="pair_wait")
        spaced = " ".join(code)  # 화면에서 읽기 쉽게 자리마다 띄운다
        log.info("연결 코드: %s — Shrimp365 에 로그인해 이 코드를 입력하세요", code)

        # 코드는 15분간 유효하다. 5초 간격으로 승인 여부를 확인한다.
        deadline = time.monotonic() + 15 * 60
        while time.monotonic() < deadline and not should_stop():
            _show(screen, [
                "Pair this device".center(columns),
                spaced.center(columns),
                host[:columns],
                "waiting..."[:columns],
            ], rows)

            for _ in range(5):
                if should_stop():
                    return None
                time.sleep(1)

            status, info = _get_json(f"{pair_url}?secret={secret}")
            # 지역 변수 이름이 state 파라미터와 겹치지 않게 한다.
            pair_state = info.get("status")

            if pair_state == "linked":
                key = info.get("device_key")
                tank = info.get("tank_name") or ""
                log.info("연결 완료 — 수조: %s", tank or "(이름 없음)")
                # 문자 LCD 는 한글을 못 내므로 수조 이름에 한글이 섞이면 대신
                # 영문 안내를 띄운다(물음표만 늘어놓지 않기 위해).
                ascii_tank = tank if tank.isascii() else ""
                _show(screen, ["PAIRED".center(columns), (ascii_tank or "connected").center(columns)], rows)
                if state is not None:
                    state.update(
                        pairing=False, pair_code=None, pair_error=None,
                        linked=True, tank=tank, account=info.get("account"),
                        status="연결 완료", status_code="paired",
                    )
                if key:
                    save_device_key(config_path, key)
                    # 키를 받은 즉시 알린다. 아래 3초는 화면에 "PAIRED"를
                    # 보여 주기 위한 것이라, 그 사이 수집 루프가 아직
                    # 미연결로 판단하면 안 된다.
                    if on_key is not None:
                        on_key(key)
                time.sleep(3)
                return key

            if pair_state in ("expired", "not_found", "revoked"):
                log.info("코드가 만료되었습니다. 새 코드를 받습니다.")
                break

    return None


def _show(screen, lines: list[str], rows: int) -> None:
    if screen is None or display_mod is None:
        return
    try:
        screen.show(lines[:rows])
    except OSError as exc:
        log.warning("화면 출력 실패: %s", exc)



def _with_pending(base: str, store) -> tuple[str, dict]:
    """상태 줄에 밀린 건수를 함께 보여 준다. 몇 건이 대기 중인지 알아야
    '지금 안 올라가고 있다'는 사실이 실감난다.

    (문자열, 숫자) 를 돌려준다. 문자열은 문자 LCD·로그용이고(하위 호환), 터치
    화면은 숫자({"at", "pending"})와 상태 코드로 화면 언어 문장을 직접 만든다.
    """
    stamp = time.strftime("%H:%M")
    n = store.pending() if store is not None else 0
    args = {"at": stamp, "pending": n}
    if n:
        return f"{base} · 보관 {n}건 ({stamp})", args
    return f"{base} ({stamp})", args


def flush_buffer(store, endpoint: str, device_key: str, batch: int, should_stop) -> int:
    """끊겼던 동안 모아 둔 값을 오래된 것부터 다시 올린다.

    · 한 주기에 batch 건까지만 보낸다. 서버가 기기당 분당 60회로 제한하므로
      한꺼번에 쏟아부으면 429 로 막힌다.
    · 한 건이라도 실패하면 즉시 멈춘다. 회선이 다시 끊긴 것이므로 순서를
      지키려면 여기서 그만두는 편이 맞다.
    """
    if store is None:
        return 0

    sent = 0
    for row_id, recorded_at, payload in store.take(batch):
        if should_stop():
            break
        body = dict(payload)
        if recorded_at:
            body["recorded_at"] = recorded_at
        ok, detail = post(endpoint, device_key, body)
        if not ok and rejected_for_good(detail):
            log.warning("보관분 한 건을 서버가 받지 않아 버립니다(%s) — 뒤의 값은 이어서 보냅니다.", detail)
            store.drop([row_id])
            continue
        if not ok:
            log.info("보관분 재전송 중단(%s) — 다음 기회에 이어서 보냅니다.", detail)
            break
        store.drop([row_id])
        sent += 1
        # 서버 요청 제한에 걸리지 않도록 간격을 둔다.
        time.sleep(0.3)
    return sent


# ── MRV 전력 수기 입력 ────────────────────────────────────────────────────────
# 전력(kWh)은 사람이 계량기를 읽어 넣는다. 그 입력 창구를 기계실 터치스크린에
# 둔다 — 계량기 앞에서 적어 와 사무실 PC 에 다시 옮겨 적는 단계마다 오기가 끼고,
# 그 값이 되돌릴 수 없는 기준선의 근거가 된다.
#
# 수질 경로와 **완전히 분리**되어 있다. 키도(X-API-Key vs X-Device-Key), 보관
# 파일도, 재전송 루프도 따로다. 전력 입력이 수질 측정·전송을 건드리면 안 된다.

MRV_PAIR_POLL_S = 3.0
# 보관해 둔 전력 입력을 몇 초마다 다시 올려 볼지. 사람이 넣는 값은 하루 몇 건이라
# 자주 두드릴 필요가 없고, 회선이 돌아온 뒤 30초 안에는 올라간다.
MRV_FLUSH_INTERVAL_S = 30
MRV_FLUSH_BATCH = 20
# 보관분을 몇 번 거부당하면 '거부로 확정' 으로 보고 사람에게 알릴지. 재전송 주기가
# 30초이므로 1분 반쯤 지나 알린다 — 일시적인 서버 거부로 사람을 부르지 않기 위한
# 여유이고, 그 뒤로도 **지우는 것은 사람이** 한다(MrvRejected).
MRV_REJECT_RETRY_MAX = 3
# 적산 지침(계량기 지침)과 구간 사용량(그 구간에 쓴 양). 서버가 아는 이름 그대로 쓴다.
MRV_KINDS = ("cumulative_kwh", "interval_kwh")

# 계측값의 **자료유형**(`mrv_readings.measurement_basis`). 서버가 아는 이름 그대로 쓴다.
#   metered     계량기 지침·실측 — 계량기 눈금을 읽어 적은 값
#   calculated  산식 계산 — 명판 정격 × 운전 시간 따위로 낸 값
#   estimated   어림
#
# **왜 장비가 이것을 싣는가.** 실측과 계산값은 둘 다 유효한 증빙이지만 **같은 증빙이
# 아니다.** 사용자가 준 MRV 계산표의 전력은 계량기가 잰 값이 아니라 명판 정격으로 낸
# 값이었고(전력실측여부 = false), 그 구분이 DB 에 없으면 심사에서 "이 기준선의 전력이
# 실측인가" 에 답할 수 없다. 그런데 장비가 적지 않으면 **서버가 "장비에서 왔으니
# 실측이겠지" 하고 가정**하게 되고, 가정이 사실로 굳는 날 증빙이 무너진다. 그래서
# 가정하게 두지 않고 **장비가 스스로 선언한다.**
MRV_BASES = ("metered", "calculated", "estimated")
# 이 단말의 기본값. **계량기 옆에 서서 눈금을 읽어 넣는 창구**이므로 실측이 맞다.
MRV_BASIS_DEFAULT = "metered"

# 장비 시계가 이 해보다 이르면 전송하지 않는다.
#
# 근거: 라즈베리파이에는 RTC(배터리 달린 시계)가 없다. 전원이 끊기면 시계가
# 멈추고, 부팅 때 NTP 로 맞춘다. 그런데 정전 뒤 **회선이 아직 안 올라온 상태로**
# 재부팅하면 NTP 가 실패해 시계가 1970년이나 마지막 부팅 시점에 머문다. 그 시각이
# 박힌 전력값은 **기준선 기간을 조용히 오염시킨다** — 저장은 되고, 거부되지도
# 않고, 몇 달 뒤 리포트에서 "그 달 전력이 왜 이런가" 로만 드러난다.
# 2025 는 이 프로그램이 존재하기 시작한 해보다 이르므로, 2025 미만은 정상 운전에서
# 나올 수 없는 값이다. 상한을 두지 않는 이유는 미래로 틀어진 시계는 NTP 가
# 맞추는 순간 제자리로 오고, 아래로 틀어지는 경우(=전원 차단)가 압도적이기 때문.
MRV_CLOCK_MIN_YEAR = 2025

# 직전 전송 시각이 지금보다 이만큼(초) 넘게 앞서 있으면 시계가 뒤로 간 것으로 본다.
# 그 아래는 "같은 초에 두 번 눌렀다" 로 보고 시각을 1초씩 밀어 준다 — 그렇게 하지
# 않으면 (계측기, 시각)이 겹쳐 뒤 건이 중복으로 흡수돼 조용히 사라진다.
MRV_TS_SKEW_MAX_S = 60.0


def mrv_clock_ok(now: datetime | None = None) -> bool:
    """장비 시계를 믿을 수 있는가(연도만 본다). 그 아래는 정상 운전에 없는 값이다.

    **이것만으로는 부족하다.** RTC 없는 라즈베리파이는 1970년으로 올라오는 것이
    아니라, systemd-timesyncd 가 저장해 둔 **며칠~몇 주 전 시각**으로 올라오는 쪽이
    흔하다. 그 값은 이 검사를 그대로 통과한다. 뒤로 밀린 시계는
    mrv_clock_regressed 가 '지금까지 본 가장 늦은 전송 시각' 과 견주어 잡는다.
    """
    now = now or datetime.now(timezone.utc)
    return now.year >= MRV_CLOCK_MIN_YEAR


def mrv_clock_regressed(lasts: MrvLastReadings, now_iso: str) -> bool:
    """지금 시각이 이 장비가 이미 보낸 시각보다 뒤로 밀렸는가.

    계측기별 가드(mrv_submit_power 안)가 못 잡는 두 경우를 잡는다.
      · 시계가 밀린 뒤 **처음** 쓰는 계측기 — 그 계측기에는 직전 기록이 없다
      · mrv-last-reading.json 이 날아간 장비에 옛 시각으로 다시 쓰는 경우

    여유 MRV_TS_SKEW_MAX_S 초는 NTP 가 몇 초 되돌리는 정상 보정을 거부하지 않기
    위한 것이다. 그보다 크게 뒤로 가 있으면 지난 달 날짜가 박힌 kWh 가 되므로
    거부한다 — 기준선 기간에 섞이면 되돌릴 수 없다.
    """
    newest = lasts.max_ts()
    if not newest:
        return False
    return _mrv_gap_seconds(newest, now_iso) > MRV_TS_SKEW_MAX_S


def _mrv_parse_iso(ts: str) -> datetime | None:
    try:
        return datetime.fromisoformat(ts)
    except (TypeError, ValueError):
        return None


def _mrv_next_second(ts: str) -> str | None:
    """같은 초에 두 건이 겹치지 않게 1초 뒤로 민 시각."""
    parsed = _mrv_parse_iso(ts)
    if parsed is None:
        return None
    return (parsed + timedelta(seconds=1)).replace(microsecond=0).isoformat()


def _mrv_gap_seconds(later: str, earlier: str) -> float:
    """later 가 earlier 보다 몇 초 앞서 있나. 해석할 수 없으면 무한대로 본다."""
    a, b = _mrv_parse_iso(later), _mrv_parse_iso(earlier)
    if a is None or b is None:
        return float("inf")
    return (a - b).total_seconds()


def mrv_now_iso() -> str:
    """전송·보관·중복판정이 모두 같은 문자열을 쓰도록 한 곳에서 만든다.

    초 아래를 버린다 — 서버의 중복 판정 키가 (계측기, 시각)이라, 직전 지침을
    함께 보낼 때 같은 문자열이어야 중복으로 흡수된다.
    """
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


class MrvLastReadings:
    """계측기별 '마지막으로 보낸 적산 지침'. 설정이 아니라 상태라 별 파일에 둔다.

    **왜 필요한가.** 적산 지침은 한 배치 안의 직전 지침과의 차이로만 구간
    사용량이 된다(ADR 0001 — 저장값은 구간 kWh 뿐이고 원 카운터는 되살릴 수 없다).
    한 건씩 보내면 매번 배치 경계가 되어 suspect 로 들어가고, 그 건은 EI 산입
    목록에서 빠진다 — "저장은 됐는데 EI 가 그대로" 라는 가장 알아채기 어려운
    실패다. 그래서 새 지침을 보낼 때 직전 지침을 함께 실어 보낸다.

    계측기마다 두 가지를 든다.
      value·ts   마지막 **적산 지침**과 그 시각 — 다음 지침의 차분 기준(사슬)
      last_ts    종류와 무관하게 마지막으로 **보낸 시각** — 시각 겹침 방지용
    구간 사용량(interval_kwh)은 사슬을 건드리지 않는다. 그 값은 이미 구간값이라
    직전 지침이 필요 없고, 섞어 두면 다음 지침의 차분 기준이 어긋난다. 그래도
    last_ts 는 갱신한다 — 같은 초에 두 건을 넣으면 (계측기, 시각)이 겹쳐
    **뒤 건이 중복으로 흡수돼 조용히 사라진다.**

    같은 파일에 '오늘 보낸 건수' 도 함께 든다. 화면에만 두면 재부팅으로 0 이 되고,
    그 숫자는 작업자의 "오늘 이미 넣었나" 에 답하는 값이라 거짓이 되면 안 된다.

    **계측기와 무관한 전역 최대 전송 시각(max_ts)도 든다.** 계측기별 가드는 그
    계측기를 한 번이라도 쓴 뒤에만 듣는다 — 시계가 밀린 뒤 **처음** 쓰는 계측기는
    그 가드를 그대로 통과한다. 전역 값은 "이 장비가 지금까지 본 가장 늦은 시각" 이라
    계측기가 무엇이든 시계가 뒤로 간 것을 잡는다(mrv_clock_regressed).
    """

    def __init__(self, path: str | Path):
        self.path = Path(path)
        self._lock = threading.Lock()
        self._meters: dict[str, dict] = {}
        # 계측기와 무관한, 지금까지 본 가장 늦은 전송 시각(ISO 문자열).
        self._max_ts: str = ""
        # 오늘 보낸 건수. **파일에 남긴다** — 이 숫자는 작업자의 "오늘 지침을 이미
        # 넣었나" 에 답하는 값이라, 재부팅으로 0 이 되면 거짓을 말하게 된다.
        self._today: dict = {"date": "", "count": 0}
        try:
            raw = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            # 처음 쓰는 장비이거나 파일이 깨졌다. 비워 두면 다음 지침이 기준점이
            # 되고 그 사실은 화면이 알린다 — 수집을 막을 일은 아니다.
            raw = None
        if isinstance(raw, dict):
            meters = raw.get("meters")
            if not isinstance(meters, dict):
                # 계측기 지도만 담던 옛 모양. 그대로 읽어 들인다.
                meters = raw
            self._meters = {k: v for k, v in meters.items() if isinstance(v, dict)}
            today = raw.get("sent_today")
            if isinstance(today, dict):
                self._today = {"date": str(today.get("date") or ""),
                               "count": int(today.get("count") or 0)}
            self._max_ts = str(raw.get("max_ts") or "")
        # max_ts 를 적지 않던 옛 파일에서도 가드가 듣게, 계측기별 시각에서 끌어낸다.
        # 적힌 값보다 늦은 계측기 시각이 있으면 그쪽을 쓴다.
        for row in self._meters.values():
            for key in ("last_ts", "ts"):
                stamp = str(row.get(key) or "")
                if stamp > self._max_ts:
                    self._max_ts = stamp

    def get(self, meter_id: str) -> dict | None:
        with self._lock:
            row = self._meters.get(meter_id)
            return dict(row) if row else None

    def has_reading(self, meter_id: str) -> bool:
        """차분 기준으로 쓸 직전 지침을 들고 있는가(= 다음 지침이 첫 지침이 아닌가)."""
        row = self.get(meter_id)
        return bool(row and row.get("value") is not None and row.get("ts"))

    def max_ts(self) -> str:
        """계측기와 무관하게, 지금까지 본 가장 늦은 전송 시각."""
        with self._lock:
            return self._max_ts

    def put(self, meter_id: str, ts: str, value: float | None = None) -> None:
        """보낸 시각을 남긴다. value 를 주면 지침 사슬까지 갱신한다."""
        with self._lock:
            row = dict(self._meters.get(meter_id) or {})
            row["last_ts"] = ts
            if value is not None:
                row["value"] = float(value)
                row["ts"] = ts
            self._meters[meter_id] = row
            if ts > self._max_ts:
                self._max_ts = ts
        self._flush()

    def bump_today(self, n: int = 1) -> int:
        """서버까지 올라간 건수를 센다. 날짜가 바뀌면 0 에서 다시 센다."""
        today = time.strftime("%Y-%m-%d")
        with self._lock:
            if self._today.get("date") != today:
                self._today = {"date": today, "count": 0}
            self._today["count"] += n
            count = self._today["count"]
        self._flush()
        return count

    def today(self) -> int:
        with self._lock:
            return int(self._today["count"]) \
                if self._today.get("date") == time.strftime("%Y-%m-%d") else 0

    def _flush(self) -> None:
        with self._lock:
            payload = json.dumps({"meters": self._meters, "sent_today": self._today,
                                  "max_ts": self._max_ts}, ensure_ascii=False)
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            # 쓰다가 전원이 나가도 옛 파일이 남게 임시 파일에 쓰고 갈아 끼운다.
            tmp = self.path.with_suffix(".tmp")
            tmp.write_text(payload, encoding="utf-8")
            tmp.replace(self.path)
        except OSError as exc:
            # 파일에 못 남겨도 이번 세션의 메모리 값은 살아 있다. 재부팅하면
            # 다음 지침이 기준점이 될 뿐이라 수집을 막지 않는다.
            log.warning("마지막 지침을 파일에 남기지 못했습니다: %s", exc)


def _mrv_local_stamp(ts: str) -> str:
    """UTC ISO 시각을 화면용 지역 시각으로. 작업자는 UTC 를 읽지 않는다."""
    parsed = _mrv_parse_iso(ts)
    if parsed is None:
        return ""
    try:
        return parsed.astimezone().strftime("%m-%d %H:%M")
    except (OSError, OverflowError, ValueError):
        return ""


def mrv_recent_rows(meters: list[dict], lasts: MrvLastReadings) -> list[dict]:
    """MRV 기본 화면의 '마지막 지침' 줄. 계측기별로 값과 시각을 함께 준다.

    보낸 적 없는 계측기는 넣지 않는다 — 빈 줄을 '--' 로 채우면 "보냈는데 값이
    안 보인다" 와 "아직 안 보냈다" 가 화면에서 같아 보인다.
    """
    rows = []
    for m in meters:
        row = lasts.get(str(m.get("id") or "")) or {}
        if row.get("value") is None or not row.get("ts"):
            continue
        rows.append({
            "id": str(m.get("id")),
            "label": m.get("label") or str(m.get("id")),
            "is_aeration": bool(m.get("is_aeration")),
            "value": float(row["value"]),
            "at": _mrv_local_stamp(str(row["ts"])),
        })
    return rows


def _mrv_request(url: str, api_key: str, payload: dict | None = None,
                 timeout: float = 10.0) -> tuple[int, dict]:
    """X-API-Key 를 붙여 MRV 수집 창구를 부른다. payload 가 있으면 POST."""
    data = json.dumps(payload).encode() if payload is not None else None
    headers = {
        "X-API-Key": api_key,
        "User-Agent": f"shrimp365-pi/{VERSION}",
    }
    if data is not None:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers,
                                 method="POST" if data is not None else "GET")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            return res.status, json.loads(res.read().decode() or "{}")
    except urllib.error.HTTPError as exc:
        try:
            return exc.code, json.loads(exc.read().decode() or "{}")
        except (ValueError, OSError):
            return exc.code, {}
    except (urllib.error.URLError, TimeoutError, ValueError) as exc:
        log.info("MRV 요청 실패: %s", exc)
        return 0, {}


# ── 이 장비가 읽을 계측기(화면 거르개) ──────────────────────────────────────
# 펌프·모터가 여러 대인 현장은 사이트 전력 계측기가 15대가 되기도 한다. 그 전부를
# 기계실 화면에 띄우면 한 화면에 5대만 보이고, 키오스크에는 스크롤바가 없어
# (폭 0px) 몇 대가 있는지 화면 어디에도 적히지 않는다. 목록은 정상적으로 스크롤
# 되므로 **이것은 고장이 아니다** — 매일 읽는 1~3대만 띄우자는 선택이다.
#
# **거르개는 화면에만 적용한다.** 서버가 받는 것·거부하는 것은 하나도 달라지지
# 않는다. 전송 가드(ui_mrv_power 의 known)는 여전히 **서버가 준 목록 전체**를
# 기준으로 판정한다 — 거르개를 전송 가드로 쓰면 화면의 [전체 보기] 로 고른
# 계측기가 거부되는, 사람이 예상할 수 없는 실패가 생긴다.
#
# **왜 적게 고르는 것이 맞는가.** EI 산식은 기기별 계측기를 필요로 하지 않는다
# (lib/mrv/kpi/energy.ts 는 산입된 값의 합과 폭기 부분합만 쓴다). 기기별 등록은
# 진단용이고, 등록이 늘수록 기준선 잠금 가드의 **계측기·일당 0.8건**
# (lib/mrv/baseline-readiness.ts 의 readingDensity) 을 맞추기 어려워진다 —
# 15대면 7일에 84건을 사람이 손으로 넣어야 한다. 나머지 기기는 웹에서 CSV 로
# 월 1회 올리는 쪽이 맞다.
MRV_VISIBLE_MAX = 24


def mrv_parse_visible(raw: str) -> list[str]:
    """[mrv] visible_meters 를 계측기 id 목록으로 읽는다.

    **빈 값은 "전부 보여 준다" 다** — "아무것도 안 보여 준다" 가 아니다. 이
    항목이 없는 기존 설정 파일에서 기본값이 빈 목록이면, 업데이트 직후 작업자는
    계측기를 하나도 고를 수 없어 전력을 넣을 방법이 없어진다.

    **꼬리 주석과 따옴표를 떼고 읽는다.** configparser 는 기본값에서 인라인
    주석을 떼지 않으므로, 손으로 적은 다음 줄들이 그대로 값으로 들어온다
    (config.example.ini 가 손 편집을 권하고 있어 현실적인 입력이다):

        visible_meters = m_total  ; 매일 읽는 것   →  ['m_total', ';', '매일', …]
        visible_meters = "m_total", "m_blow"      →  ['"m_total"', '"m_blow"']

    그 조각들은 서버 목록에 없으므로 빨간 「고른 계측기 4대가 서버 목록에
    없습니다」가 상시 뜬다. **거짓 경고가 뜨면 진짜 경고가 묻힌다** — 이 화면의
    설계 의도가 바로 이 입력에서 깨지므로 읽는 쪽에서 떼어 낸다.
    """
    text = str(raw or "")
    for marker in (";", "#"):          # 꼬리 주석부터 자른다
        at = text.find(marker)
        if at >= 0:
            text = text[:at]
    ids: list[str] = []
    for token in text.replace(",", " ").split():
        token = token.strip().strip("\"'").strip()[:120]
        if token and token not in ids:
            ids.append(token)
        if len(ids) >= MRV_VISIBLE_MAX:
            break
    return ids


def mrv_parse_basis(raw: str) -> str:
    """[mrv] measurement_basis 를 자료유형 하나로 읽는다. 모르는 값은 기본값으로.

    **왜 설정 항목으로 두는가(그리고 왜 화면 버튼으로 두지 않는가).** 이 단말의 입력은
    계량기 지침이라 `metered` 가 맞다. 그런데 "맞다" 를 코드에 박아 두면, 계산값을 넣어야
    하는 현장에서 그 값이 **실측으로 거짓 기록된다.** 반대로 화면에 고르개를 두면 장갑
    낀 손이 한 번 잘못 눌러 실측이 계산값으로(또는 그 반대로) 기록되고, 그 오류는
    화면에 흔적을 남기지 않는다. 그래서 **입력 한 건마다 고르는 것이 아니라 그 단말이
    무엇을 받는 창구인지**를 설치할 때 한 번 적는다 — 손가락이 아니라 파일로.
    그리고 그 값을 **화면이 그대로 적는다**(pw_basis_*) — 설정이 조용히 틀려 있어도
    작업자가 자기가 넣는 값이 무엇으로 기록되는지 보고 알 수 있어야 한다.

    꼬리 주석·따옴표를 떼고 읽는 이유는 mrv_parse_visible 과 같다 — config.example.ini
    가 손 편집을 권하므로 `metered  ; 계량기 실측` 같은 값이 현실적으로 들어온다.
    모르는 값에서 입을 닫지 않고 기본값으로 내려오는 이유: 자료유형을 못 읽었다고
    전력 입력을 막으면, 오타 하나로 그 현장의 증빙 입력이 끊긴다.
    """
    text = str(raw or "")
    for marker in (";", "#"):          # 꼬리 주석부터 자른다
        at = text.find(marker)
        if at >= 0:
            text = text[:at]
    token = text.strip().strip("\"'").strip().lower()
    return token if token in MRV_BASES else MRV_BASIS_DEFAULT


def mrv_fill_basis(payload: dict, basis: str = MRV_BASIS_DEFAULT) -> dict:
    """보관된 payload 의 readings 에 자료유형이 없으면 채워 넣는다(재전송 경로).

    **왜 필요한가.** 이 항목이 생기기 전에 보관함(mrv-power.db)에 쌓인 건이 남아
    있을 수 있다. 회선이 몇 시간 끊긴 현장에서 업데이트가 올라가면 그런 행이 그대로
    재전송되는데, 그 건들도 **작업자가 계량기를 읽어 넣은 값**이다. 비워 둔 채 올리면
    서버에 '미기재(null)' 로 남아, 심사에서 근거를 댈 수 없는 행이 된다. 반대로
    **이미 적혀 있는 값은 덮지 않는다** — 그 행이 선언한 것이 그 행의 진실이다.

    모양이 깨진 행에서 터지지 않는다. 재전송 고리 안에서 예외가 나면 큐가 그 행에
    영원히 막히고, 그 뒤에 쌓인 지침이 전부 올라가지 못한다.
    """
    if not isinstance(payload, dict):
        return payload
    rows = payload.get("readings")
    if not isinstance(rows, list):
        return payload
    basis = basis if basis in MRV_BASES else MRV_BASIS_DEFAULT
    out = []
    for row in rows:
        if not isinstance(row, dict):
            out.append(row)
            continue
        if str(row.get("measurement_basis") or "") in MRV_BASES:
            out.append(row)
            continue
        out.append({**row, "measurement_basis": basis})
    return {**payload, "readings": out}


def mrv_missing_visible(items: list[dict], picks: list[str]) -> list[str]:
    """고른 계측기 가운데 **서버 목록에 없는** id.

    조용히 감추지 않는다. 운영자가 웹에서 그 계측기를 지웠다는 뜻이고, 어제
    넣던 계측기가 오늘 목록에 없다는 사실을 작업자가 알아야 한다 — 모르면 그
    기기의 전력은 아무도 넣지 않은 채로 달이 넘어간다.
    """
    known = {str(m.get("id")) for m in items if isinstance(m, dict) and m.get("id")}
    return [p for p in picks if p not in known]


def mrv_missing_for_screen(got: bool, items: list[dict], picks: list[str]) -> list[str]:
    """화면에 빨간 줄로 알릴 "사라진 계측기". **판정의 축은 got 이다.**

    got 은 "이 장비가 목록을 **한 번이라도 받았는가**" 다. 홀더가 비었는지로
    대신 보면 두 가지가 섞인다:

      · 받은 적이 없다(미연결·첫 부팅·조회 실패) → 지워진 것이 아니라 **모르는
        것**이다. 연결하지 않은 장비가 매번 빨간 경고를 띄우면 진짜 경고가 묻힌다.
      · 받았는데 0건이다(사이트에 계측기가 아직 없다) → 고른 id 는 **정말로**
        전부 없다. 여기서 입을 닫으면 그 경고는 영영 뜨지 않는다.

    main() 안의 _mrv_visible_state 가 쓰는 판정을 모듈 바깥에 둔다 — 그 안에
    두면 자체점검이 손댈 수 없고, 되돌려도 아무 검사가 울지 않는다.
    """
    return mrv_missing_visible(items, picks) if got else []


def mrv_fetch_meters(base: str, api_key: str) -> dict:
    """사이트의 전력 계측기 목록을 받아 온다.

    화면은 **이 목록에서만** 고르게 한다. 직접 입력 칸을 두면 등록되지 않은 id
    로 보낼 수 있고, 그 건은 서버가 스코프 밖으로 거부해 운영자는 "저장했는데
    KPI 가 안 변한다" 를 겪는다. 폭기 여부(is_aeration)도 함께 받아 화면에 적는다
    — 폭기 EI 가 그 플래그로 갈린다.
    """
    # code 는 화면이 번역하는 사유다(전력 패널의 pw_err_* 와 같은 규약). 이것이
    # 없으면 화면은 한국어 원문을 그대로 찍고, 베트남어·인도네시아어 작업자는
    # 왜 목록이 안 오는지 읽을 수 없다.
    if not api_key:
        return {"ok": False, "error": "연결되지 않았습니다", "code": "unlinked",
                "items": []}
    status, data = _mrv_request(f"{base}/api/mrv/ingest/meters", api_key)
    if status != 200:
        reason = (data.get("error") if isinstance(data, dict) else None) or (
            "인터넷 연결을 확인하세요" if not status else f"서버 오류 {status}")
        # 서버가 사유를 적어 보냈으면(HTTP 오류) 그 원문이 더 정확하다 — code 는
        # 회선이 끊긴 경우에만 준다.
        return {"ok": False, "error": str(reason)[:120], "items": [],
                **({"code": "offline"} if not status else {})}
    items = data.get("items") if isinstance(data, dict) else None
    return {
        "ok": True,
        "site_id": data.get("site_id") if isinstance(data, dict) else None,
        "items": [
            {
                "id": str(m.get("id")),
                "label": m.get("label") or str(m.get("id")),
                "unit": m.get("unit") or "",
                "is_aeration": bool(m.get("is_aeration")),
            }
            for m in (items if isinstance(items, list) else [])
            if isinstance(m, dict) and m.get("id")
        ],
    }


def _mrv_send_batch(base: str, api_key: str, body: dict) -> tuple[bool, dict, str]:
    """계측값 배치를 올린다. (HTTP 성공?, 서버 결과, 사유) 를 돌려준다.

    **첫 칸은 "서버가 받았다" 가 아니라 "요청이 200 으로 왔다" 다.** 수집 창구는
    일부 건이 거부돼도 200 에 {accepted, deduped, rejected} 로 결과를 적어 보낸다
    (app/api/mrv/ingest/readings/route.ts 머리말). 그 결과를 보지 않으면 **전부
    거부된 응답을 전송 성공으로 읽는다.** 판정은 _mrv_taken / _mrv_reject_reason.
    """
    status, data = _mrv_request(f"{base}/api/mrv/ingest/readings", api_key, body)
    if status == 200 and isinstance(data, dict):
        return True, data, ""
    reason = (data.get("error") if isinstance(data, dict) else None) or (
        "인터넷 연결을 확인하세요" if not status else f"서버 오류 {status}")
    return False, {}, str(reason)[:120]


def _mrv_count(result: dict, key: str) -> int:
    try:
        return int(result.get(key) or 0)
    except (TypeError, ValueError):
        return 0


def _mrv_taken(result: dict) -> int:
    """서버가 **받아들인** 건수 = 저장(accepted) + 중복 흡수(deduped).

    중복 흡수를 성공에 넣는 것은 그 건이 이미 서버에 있다는 뜻이기 때문이다 —
    적산 지침은 직전 건을 함께 보내므로 deduped 는 정상 동작이다.
    """
    return _mrv_count(result, "accepted") + _mrv_count(result, "deduped")


def _mrv_rejected(result: dict) -> tuple[int, str]:
    """거부된 건수와 그 첫 사유. 사유는 화면에 그대로 띄운다."""
    rows = result.get("rejected") if isinstance(result, dict) else None
    if isinstance(rows, list):
        reason = ""
        for row in rows:
            if isinstance(row, dict) and row.get("reason"):
                reason = str(row["reason"])[:120]
                break
        return len(rows), reason
    # 건수만 돌려주는 모양에도 대비한다(사유는 알 수 없다).
    return _mrv_count(result, "rejected"), ""


def mrv_submit_power(base: str, api_key: str, meter_id: str, value: float, kind: str,
                     lasts: MrvLastReadings, store=None,
                     basis: str = MRV_BASIS_DEFAULT) -> dict:
    """전력 수기 입력 한 건을 올린다. 화면이 결과를 그대로 보여 준다.

    적산 지침은 **[직전 지침, 지금 지침] 두 건을 한 요청으로** 보낸다. 직전 건은
    서버가 중복으로 흡수하므로(멱등) 안전하고, 그 덕에 지금 지침이 배치 안에서
    차분되어 ok 로 들어간다. 직전이 없는 첫 지침은 1건만 가고 기준점이 된다 —
    그 사실을 화면이 적는다.

    `basis` 는 이 건의 **자료유형**(measurement_basis)이고 readings 의 모든 건에
    실린다. 서버가 가정하지 않게 장비가 선언한다(MRV_BASES 머리말). 함께 싣는 직전
    지침에도 같은 값을 적는다 — 그 건은 보통 서버가 중복으로 흡수하므로 이미 저장된
    자기 자료유형을 지키고, 흡수되지 않는 경우(보관분이 쌍째로 처음 올라가는 때)에는
    같은 입력에서 나온 값이라 같은 자료유형이 맞다. 그래서 직전 건의 자료유형을
    MrvLastReadings 에 따로 적어 두지 않는다(파일 모양을 늘릴 값어치가 없다).

    돌려주는 것
      ok        서버가 **받아 저장했는가**. 200 을 받았어도 전부 거부됐으면 False 다.
      queued    회선이 끊겨 보관함에 쌓았는가 (값은 유실되지 않는다)
      countable KPI 에 산입될 수 있는 건이 있는가 (quality.ok)
      baseline  직전이 없어 기준점으로만 쓰이는가
      code      실패 사유 분류. 'refused' 는 서버가 받지 않은 것이다(보관하지 않는다).
    """
    if kind not in MRV_KINDS:
        return {"ok": False, "error": "알 수 없는 입력 종류입니다", "code": "kind"}
    # 모르는 자료유형에서 입을 닫지 않는다 — 설정 오타 하나로 그 현장의 증빙 입력이
    # 끊기는 것이, 기본값(이 단말의 실제 성격)으로 적는 것보다 나쁘다.
    if basis not in MRV_BASES:
        log.warning("알 수 없는 자료유형 %r — %s 로 적습니다.", basis, MRV_BASIS_DEFAULT)
        basis = MRV_BASIS_DEFAULT
    try:
        value = float(value)
    except (TypeError, ValueError):
        return {"ok": False, "error": "숫자가 아닙니다", "code": "nan"}
    if not math.isfinite(value):
        return {"ok": False, "error": "숫자가 아닙니다", "code": "nan"}
    # ③ 0 은 받는다 — 구간 사용량 0 kWh 는 "그 구간에 돌리지 않았다" 는 실제 계측이고,
    # 적산 지침 0 은 새 계량기의 첫 지침이다. 음수만 거부한다.
    if value < 0:
        return {"ok": False, "error": "전력은 음수가 될 수 없습니다", "code": "negative"}
    # ② 시계가 수상하면 전송도 보관도 하지 않는다. 쌓아 두면 회선이 돌아온 뒤
    #    틀린 시각 그대로 올라가, 거부되지 않고 기준선 기간에 섞인다.
    if not mrv_clock_ok():
        return {"ok": False, "error": "장비 시계가 맞지 않아 보내지 않았습니다",
                "code": "clock"}
    if not api_key:
        return {"ok": False, "error": "연결되지 않았습니다", "code": "unlinked"}

    ts = mrv_now_iso()
    prev = lasts.get(meter_id)

    # ②-2 계측기와 무관하게 시계가 뒤로 밀렸는지 먼저 본다. 아래 계측기별 가드는
    #     그 계측기를 한 번이라도 쓴 뒤에만 들으므로, 시계가 밀린 뒤 처음 쓰는
    #     계측기(그리고 마지막 지침 파일이 날아간 장비)를 그냥 통과시킨다.
    if mrv_clock_regressed(lasts, ts):
        return {"ok": False, "error": "장비 시계가 뒤로 갔습니다(시각 확인 필요)",
                "code": "clock"}

    # 같은 계측기에 같은 시각으로 두 건을 보내면 (계측기, 시각)이 겹쳐 **뒤 건이
    # 중복으로 흡수된다** — 저장은 성공으로 보이고 값만 사라진다. 그래서 계측기별로
    # 시각을 반드시 앞으로만 간다. 초 단위로 적으므로 같은 초에 두 번 누르면
    # 실제로 일어난다.
    if prev:
        latest = max(str(prev.get("last_ts") or ""), str(prev.get("ts") or ""))
        if latest >= ts:
            bumped = _mrv_next_second(latest)
            # 직전 전송이 지금보다 한참 뒤였다면 시계가 뒤로 간 것이다. 그 때는
            # 밀어 주지 않고 거부한다 — 몇 분을 당겨 적는 것은 ② 가 막으려는
            # "조용한 오염" 과 같은 일이다.
            if bumped is None or _mrv_gap_seconds(latest, ts) > MRV_TS_SKEW_MAX_S:
                return {"ok": False, "error": "장비 시계가 뒤로 갔습니다(시각 확인 필요)",
                        "code": "clock"}
            ts = bumped

    readings = [{"meter_id": meter_id, "ts": ts, "value": value, "reading_kind": kind,
                 "measurement_basis": basis}]
    baseline = False
    if kind == "cumulative_kwh":
        # 직전 지침을 함께 싣는다. 서버는 이 건을 중복으로 흡수하고, 그 덕에
        # 지금 지침이 배치 안에서 차분되어 ok 로 들어간다(①).
        if prev and prev.get("value") is not None and str(prev.get("ts") or "") < ts:
            readings.insert(0, {
                "meter_id": meter_id,
                "ts": str(prev["ts"]),
                "value": float(prev["value"]),
                "reading_kind": kind,
                "measurement_basis": basis,
            })
        else:
            baseline = True

    body = {"source": "manual", "readings": readings}

    # 보관함에 밀린 것이 있으면 이 건도 보관함에 넣는다. 순서를 지키지 않으면
    # 뒤 지침이 먼저 도착해, 먼저 넣은 지침의 구간값이 중복으로 흡수돼 사라진다.
    backlog = bool(store is not None and store.pending())
    ok, result, reason = (False, {}, "보관 중인 입력이 먼저 올라갑니다") if backlog \
        else _mrv_send_batch(base, api_key, body)

    # ③ 200 을 받았어도 서버가 **아무것도 저장하지 않았을 수 있다.** 저장된 건이
    #    하나도 없고 거부가 있으면 실패로 분류한다 — 성공으로 읽으면 화면은 초록
    #    「전송했습니다」를 적고, 사슬(lasts.put)이 **서버에 없는 값**으로 전진해
    #    다음 지침의 차분 기준이 틀어진다. 보관함에도 넣지 않는다: 스코프 밖
    #    계측기처럼 거부가 확정된 건은 몇 번을 다시 올려도 들어가지 않고 큐만 막는다.
    accepted = _mrv_count(result, "accepted") if ok else 0
    rejected_n, reject_reason = _mrv_rejected(result) if ok else (0, "")
    if ok and accepted == 0 and rejected_n > 0:
        log.warning("전력 입력이 서버에서 거부되었습니다(%s).", reject_reason or "사유 미확인")
        return {"ok": False, "queued": False, "baseline": baseline,
                "accepted": 0, "deduped": _mrv_count(result, "deduped"),
                "rejected": rejected_n, "rejected_reason": reject_reason or None,
                "error": reject_reason or "서버가 받지 않았습니다", "code": "refused"}

    # 보관으로 돌아가도 남긴다 — 보관된 payload 가 이미 [직전, 지금] 쌍을
    # 들고 있으므로, 다음 지침은 '지금' 을 직전으로 삼아야 사슬이 이어진다.
    # 구간 사용량은 사슬을 건드리지 않고 시각만 남긴다.
    lasts.put(meter_id, ts, value if kind == "cumulative_kwh" else None)

    if ok:
        # 오늘 보낸 건수는 **서버까지 올라간 것만** 센다. 보관된 건을 함께 세면
        # "오늘 3건 보냄" 과 "미전송 3건" 이 같은 건을 두 번 말하게 된다.
        lasts.bump_today(1)
        quality = result.get("quality") if isinstance(result.get("quality"), dict) else {}
        return {
            "ok": True,
            "queued": False,
            "baseline": baseline,
            "accepted": accepted,
            "deduped": _mrv_count(result, "deduped"),
            "rejected": rejected_n,
            "rejected_reason": reject_reason or None,
            "quality": {k: int(quality.get(k) or 0) for k in ("ok", "suspect", "bad")},
            "countable": int((quality or {}).get("ok") or 0) > 0,
        }

    # ④ 회선이 끊겨도 작업자가 넣은 지침은 유실되지 않는다.
    queued = False
    if store is not None:
        store.append(body, ts)
        queued = True
    log.info("전력 입력을 보관했습니다(%s) — 회선이 돌아오면 순서대로 올립니다.", reason)
    return {"ok": False, "queued": queued, "baseline": baseline,
            "error": reason, "code": "backlog" if backlog else "offline"}


class MrvRejected:
    """재전송에서 **서버가 받지 않은** 보관 행을 세어 둔다.

    왜 세는가. 거부된 행을 지우면 사람이 적은 지침이 조용히 사라지고(🔴), 안 지우면
    큐가 영원히 그 행에 막힌다. 계측기가 정말 지워졌거나 다른 사이트로 재페어링한
    뒤라면 그 행은 무엇을 해도 들어가지 않는다. 그래서 몇 번 다시 시도해 본 뒤
    **'거부로 확정' 으로 표시만 하고 지우지는 않는다** — 화면이 사유와 함께 알리고,
    사람이 [치우기] 를 눌러야 지워진다.

    횟수를 메모리에만 두는 이유: buffer.py 에는 시도 횟수를 적을 자리가 없고, 그
    파일은 수질 전송도 함께 쓰므로 손대지 않는다. 재부팅하면 다시 0 에서 세므로,
    틀리는 방향은 '조용히 버린다' 가 아니라 '한 번 더 시도한다' 쪽이다.
    """

    def __init__(self, limit: int = MRV_REJECT_RETRY_MAX):
        self.limit = limit
        self._tries: dict[int, int] = {}
        self._confirmed: dict[int, str] = {}

    def count(self, row_id: int, reason: str) -> bool:
        """거부를 한 번 세고, 확정 단계에 이르렀는지 돌려준다."""
        self._tries[row_id] = self._tries.get(row_id, 0) + 1
        if self._tries[row_id] >= self.limit:
            self._confirmed[row_id] = reason
            return True
        return False

    def forget(self, row_id: int) -> None:
        """올라갔거나 지워진 행은 잊는다."""
        self._tries.pop(row_id, None)
        self._confirmed.pop(row_id, None)

    def ids(self) -> list[int]:
        return sorted(self._confirmed)

    def reason(self) -> str:
        for row_id in sorted(self._confirmed):
            if self._confirmed[row_id]:
                return self._confirmed[row_id]
        return ""

    def count_confirmed(self) -> int:
        return len(self._confirmed)

    def clear(self) -> None:
        self._tries.clear()
        self._confirmed.clear()


def mrv_flush(store, base: str, api_key: str, batch: int, should_stop,
              lasts: MrvLastReadings | None = None,
              rejected: MrvRejected | None = None,
              basis: str = MRV_BASIS_DEFAULT) -> int:
    """보관해 둔 전력 입력을 오래된 것부터 올린다. 수질 flush 와 독립이다.

    한 건이라도 실패하면 멈춘다 — 적산 지침은 순서가 바뀌면 구간값이 어긋난다.

    **200 을 받은 것과 서버가 받은 것은 다르다.** 수집 창구는 일부 건이 거부돼도
    200 에 {accepted, deduped, rejected} 로 결과를 적는다. 그 결과를 보지 않고
    행을 지우면, 계측기가 지워졌거나 다른 사이트로 재페어링한 장비에서 **보관분이
    전부 거부됐는데 큐에서 사라지고 화면에는 「전송 완료」가 뜬다.** 전력은 되돌릴
    수 없는 기준선의 근거이므로, 보낸 건수가 전부 받아들여졌을 때만 행을 지운다.

    **옛 보관분을 함께 다룬다.** measurement_basis 가 생기기 전에 쌓인 행에는 그 칸이
    없다. 그 건들도 이 단말에서 사람이 계량기를 읽어 넣은 값이므로, 비워 둔 채 올려
    서버에 '미기재' 로 남기지 않고 mrv_fill_basis 로 채워 보낸다 — 이미 적혀 있는
    행은 덮지 않는다.
    """
    if store is None or not api_key:
        return 0
    sent = 0
    for row_id, _recorded_at, payload in store.take(batch):
        if should_stop():
            break
        readings = payload.get("readings") if isinstance(payload, dict) else None
        if not isinstance(readings, list) or not readings:
            store.drop([row_id])      # 깨진 행 하나가 전체를 막으면 안 된다
            if rejected is not None:
                rejected.forget(row_id)
            continue
        ok, result, reason = _mrv_send_batch(base, api_key,
                                             mrv_fill_basis(payload, basis))
        if not ok:
            log.info("전력 보관분 재전송 중단(%s) — 다음 기회에 이어서 보냅니다.", reason)
            break
        if _mrv_taken(result) < len(readings):
            # 보낸 건수만큼 받아들여지지 않았다. 행을 남기고 멈춘다.
            _n, why = _mrv_rejected(result)
            why = why or "서버가 받지 않았습니다"
            confirmed = rejected.count(row_id, why) if rejected is not None else False
            log.warning("전력 보관분이 거부되었습니다(%s) — 큐를 멈춥니다.%s",
                        why, " 거부로 확정했습니다(화면에서 치울 수 있습니다)."
                        if confirmed else "")
            break
        store.drop([row_id])
        if rejected is not None:
            rejected.forget(row_id)
        sent += 1
        if lasts is not None:
            lasts.bump_today(1)       # 늦게라도 올라갔으면 오늘 보낸 건수에 든다
        time.sleep(0.3)               # 서버 요청 제한에 걸리지 않도록
    return sent


def mrv_run_pairing(base: str, serial_no: str, config_path: Path, state,
                    should_stop, on_linked=None) -> str | None:
    """MRV 수집 키가 없을 때 6자리 코드를 받아 화면에 띄우고 승인을 기다린다.

    승인은 사람이 웹 「탄소 MRV → 설정 → 현장 장비 연결」 카드에서 한다. 코드만
    알아낸 제3자는 아무것도 못 한다 — 승인에 로그인과 쓰기 권한이 필요하다.

    수질 페어링(run_pairing)과 창구·테이블·키가 모두 다르므로 함수를 따로 둔다.
    하나로 합치면 수질 장치 키가 탄소 증빙 창구를 열 수 있게 된다.
    """
    pair_url = f"{base}/api/mrv/pair"
    status, data = _post_json(pair_url, {"serial": serial_no, "firmware": f"pi-{VERSION}"})
    if status not in (200, 201) or "code" not in data:
        reason = data.get("error") or ("인터넷 연결을 확인하세요" if not status
                                       else f"서버 오류 {status}")
        log.error("MRV 코드를 받지 못했습니다: %s", reason)
        if state is not None:
            state.update(mrv_pairing=True, mrv_pair_code=None,
                         mrv_pair_error=str(reason)[:120])
        # 여기서 자동 반복하면 발급 빈도 제한에 걸린다. 사람이 다시 누르게 한다.
        return None

    code = str(data["code"])
    secret = str(data.get("pairing_secret") or "")
    try:
        ttl = float(data.get("expires_in_sec") or 900)
    except (TypeError, ValueError):
        ttl = 900.0
    if state is not None:
        state.update(mrv_pairing=True, mrv_pair_code=code, mrv_pair_error=None)
    log.info("MRV 연결 코드: %s — 웹 [탄소 MRV → 설정] 에서 입력하세요", code)

    deadline = time.monotonic() + ttl
    while time.monotonic() < deadline and not should_stop():
        for _ in range(int(MRV_PAIR_POLL_S)):
            if should_stop():
                return None
            time.sleep(1)

        poll_status, info = _get_json(f"{pair_url}?secret={secret}")
        pair_state = info.get("status")

        if pair_state == "linked":
            key = str(info.get("api_key") or "")
            site_id = str(info.get("site_id") or "")
            if not key:
                # 키는 한 번만 내준다. 비어 있다면 이미 누가 가져갔다는 뜻이다.
                if state is not None:
                    state.update(mrv_pair_error="키를 이미 받아 갔습니다 — 코드를 다시 받으세요")
                return None
            saved = save_mrv_api_key(config_path, key, site_id)
            log.info("MRV 연결 완료 — 사이트 %s (파일 저장 %s)", site_id or "(미확인)", saved)
            if state is not None:
                state.update(mrv_pairing=False, mrv_pair_code=None, mrv_pair_error=None,
                             mrv_linked=True, mrv_site_id=site_id or None)
            if on_linked is not None:
                on_linked(key, site_id)
            return key

        if pair_state in ("expired", "not_found", "already_claimed") or poll_status == 404:
            log.info("MRV 코드가 더 이상 유효하지 않습니다(%s).", pair_state or poll_status)
            if state is not None:
                state.update(mrv_pair_code=None,
                             mrv_pair_error="코드가 만료되었습니다 — 다시 받으세요")
            return None

    if state is not None and not should_stop():
        state.update(mrv_pair_code=None,
                     mrv_pair_error="코드가 만료되었습니다 — 다시 받으세요")
    return None


def _render(screen, values: dict[str, float], columns: int, rows: int, status: str, page: int) -> None:
    """화면 갱신. LCD 가 빠져도 수집은 멈추면 안 되므로 실패를 삼킨다."""
    if display_mod is None:
        return
    try:
        screen.show(display_mod.compose(values, columns, rows, page, status, brand=LCD_BRAND))
    except OSError as exc:
        log.warning("화면 출력 실패: %s", exc)


def main() -> int:
    parser = argparse.ArgumentParser(description="Shrimp365 수질 센서 수집기")
    parser.add_argument("-c", "--config", default="/etc/shrimp365/config.ini", type=Path)
    parser.add_argument("--pair", action="store_true",
                        help="연결 코드를 띄우고 계정에 연결될 때까지 기다림(화면 없는 설치용)")
    parser.add_argument("--scan", action="store_true",
                        help="선에 물려 있는 슬레이브 ID 를 훑어봄(센서가 안 읽힐 때)")
    parser.add_argument("--scan-range", default="1-32", metavar="처음-끝",
                        help="훑을 ID 범위 (기본 1-32)")
    parser.add_argument("--set-id", nargs=2, type=int, metavar=("지금ID", "바꿀ID"),
                        help="센서의 슬레이브 ID 변경 — 센서를 한 대만 연결하고 실행하세요")
    parser.add_argument("--auto", action="store_true",
                        help="센서를 꽂아 둔 채로 훑어 슬레이브 ID 를 자동 배치")
    parser.add_argument("--dump", nargs="?", const=-1, type=int, metavar="ID",
                        help="레지스터를 있는 그대로 출력(값이 이상할 때). ID 생략 시 켜진 센서 전부")
    parser.add_argument("--once", action="store_true", help="한 번만 측정하고 종료(설치 점검용)")
    parser.add_argument("--dry-run", action="store_true", help="서버로 보내지 않고 값만 출력")
    parser.add_argument("-v", "--verbose", action="store_true")
    args = parser.parse_args()

    logging.basicConfig(
        level=logging.DEBUG if args.verbose else logging.INFO,
        format="%(asctime)s %(levelname)s %(message)s",
    )

    cfg = load_config(args.config)
    # 에디션 — [brand] edition = shrimp365(기본) | amp. 화면·LCD·로그 첫 줄의 이름과
    # 장비 화면(webui / webui_amp)만 바뀐다. 측정·전송·업데이트는 에디션을 모른다.
    global LCD_BRAND
    if webui_amp is not None:
        brand = webui_amp.read_brand(cfg)
    else:
        brand = {"edition": "shrimp365", "name": "Shrimp365"}
        if cfg.get("brand", "edition", fallback="", raw=True).strip().lower() == "amp":
            log.error("[brand] edition = amp 이지만 webui_amp.py 가 없습니다 — 기본 화면으로 띄웁니다.")
    LCD_BRAND = brand["name"]
    endpoint = cfg.get("server", "endpoint")
    device_key = cfg.get("server", "device_key")
    interval = cfg.getint("server", "interval_seconds", fallback=60)

    port = cfg.get("serial", "port", fallback="/dev/ttyUSB0")
    baudrate = cfg.getint("serial", "baudrate", fallback=9600)
    ec_to_ppm = cfg.getfloat("sensors", "ec_to_ppm", fallback=DEFAULT_EC_TO_PPM)
    # EC 센서로 무엇을 잴지 — salinity(염도) 또는 conductivity(전도도).
    # 화면에서 바꿀 수 있으므로 값 하나를 여러 곳에서 함께 본다.
    _mode = cfg.get("sensors", "ec_mode", fallback="salinity").strip().lower()
    _unit = cfg.get("sensors", "ec_unit", fallback="us").strip().lower()
    ec_holder = {
        "mode": _mode if _mode in ("salinity", "conductivity") else "salinity",
        "unit": _unit if _unit in ("us", "ms") else "us",
    }
    # 양액 관리 설정. 화면에서 바꿀 수 있어 값 하나를 여러 곳에서 함께 본다.
    def _nf(key, default):
        try:
            return cfg.getfloat("nutrient", key, fallback=default)
        except ValueError:
            return default
    # 센서값 보정(더할 값). 화면에서 실측값을 넣으면 여기에 반영된다.
    cal_holder = {
        name: cfg.getfloat("calibration", f"{name}_offset", fallback=0.0)
        for name in CALIBRATED
    }
    # 보정 전 원값 — 보정 화면이 "지금 센서가 읽은 값" 을 보여 줄 때 쓴다.
    raw_holder: dict[str, float] = {}

    nut_holder = {
        "enabled": cfg.getboolean("nutrient", "enabled", fallback=False),
        "target_ec": _nf("target_ec", 1.8),
        "source_ec": _nf("source_ec", 0.3),
        "tank_liters": _nf("tank_liters", 1000),
        "cal_ml": _nf("cal_ml", 10),
        "cal_liters": _nf("cal_liters", 100),
        "cal_ec_rise": _nf("cal_ec_rise", 0.05),
        "a_ratio": _nf("a_ratio", 50),
        "atc": cfg.getboolean("nutrient", "atc", fallback=True),
    }

    # 운전 모드 — shrimp(양식장) | agriculture(스마트팜) | mrv(탄소 MRV 전력 입력 단말).
    # 무엇을 켜고 끄는지는 modes.py 한 곳에서만 답한다. [webui] mode 에 적히고, 옛 설정의
    # [device] mode 도 읽는다(이름이 다르면 modes.resolve 가 맞춘다). 값이 없거나 모르는
    # 값이면 양식장이다 — 기존 장비는 그대로 돌아야 한다. 화면에서 바꿀 수 있어 홀더에 든다.
    _declared_mode = cfg.get("webui", "mode", fallback="").strip() or (
        cfg.get("device", "mode", fallback="") if cfg.has_section("device") else "")
    mode_holder = {
        "mode": modes_mod.resolve(_declared_mode) if modes_mod is not None else "shrimp",
    }
    log.info("운전 모드: %s%s", mode_holder["mode"],
             "" if _declared_mode.strip() else " (설정에 적혀 있지 않아 양식장)")

    # 슬레이브 ID 변경. 같은 ID 를 쓰는 센서가 둘일 때 쓴다.
    if args.set_id:
        old_id, new_id = args.set_id
        for label, value in (("지금 ID", old_id), ("바꿀 ID", new_id)):
            if not 1 <= value <= 247:
                sys.exit(f"{label} 는 1~247 사이여야 합니다: {value}")
        if old_id == new_id:
            sys.exit("같은 번호로는 바꿀 수 없습니다.")

        client = ModbusClient(port, baudrate, timeout=1.0)
        try:
            client.open()
        except serial.SerialException as exc:
            sys.exit(f"시리얼 포트를 열 수 없습니다: {port}\n  {exc}")

        try:
            # 바꾸려는 번호를 이미 누가 쓰고 있으면 그대로 충돌이 난다.
            # 바꾸고 나서 아는 것보다 여기서 막는 편이 낫다.
            try:
                client.read_input_registers(new_id, 0x0000, 2)
                sys.exit(f"ID {new_id} 는 이미 다른 센서가 쓰고 있습니다. "
                         f"비어 있는 번호를 고르세요.\n"
                         f"  --scan 으로 사용 중인 번호를 볼 수 있습니다.")
            except ModbusError:
                pass  # 응답이 없다 = 비어 있다. 우리가 원하는 상태다.

            print(f"ID {old_id} → {new_id} 로 바꿉니다.")
            print("센서를 여러 대 연결한 채로 하면 엉뚱한 센서가 바뀔 수 있습니다.\n")
            client.write_register(old_id, SLAVE_ID_REGISTER, new_id)
        except ModbusError as exc:
            sys.exit(f"바꾸지 못했습니다: {exc}")
        finally:
            client.close()

        print(f"바꿨습니다. 설정 파일의 슬레이브 ID 도 {new_id} 로 고치세요.")
        print(f"  sudo nano {args.config}")
        print()
        print("전원을 껐다 켜야 적용되는 제품도 있습니다. 확인:")
        print(f"  ... --scan")
        return 0

    # 값이 이상할 때 원본 레지스터를 본다.
    if args.dump is not None:
        client = ModbusClient(port, baudrate)
        try:
            client.open()
        except serial.SerialException as exc:
            sys.exit(f"시리얼 포트를 열 수 없습니다: {port}\n  {exc}")

        if args.dump > 0:
            targets = [(f"ID {args.dump}", args.dump)]
        else:
            targets = [
                (f"{SENSOR_LABELS[k]} (ID {cfg.getint('sensors', f'{k}_slave_id', fallback=v.slave_id)})",
                 cfg.getint("sensors", f"{k}_slave_id", fallback=v.slave_id))
                for k, v in SENSOR_SPECS.items()
                if cfg.getboolean("sensors", f"{k}_enabled", fallback=v.default_enabled)
            ]

        try:
            for label, slave_id in targets:
                print(f"\n=== {label} ===")
                try:
                    for line in dump_registers(client, slave_id):
                        print(line)
                except (ModbusError, serial.SerialException) as exc:
                    print(f"  읽지 못했습니다: {exc}")
        finally:
            client.close()
        print()
        return 0

    # 꽂아 둔 센서를 훑어 설정을 자동으로 맞춘다.
    if args.auto:
        client = ModbusClient(port, baudrate, timeout=0.4)
        try:
            client.open()
        except serial.SerialException as exc:
            sys.exit(f"시리얼 포트를 열 수 없습니다: {port}\n  {exc}")

        print(f"{port} 를 훑는 중입니다. 잠시 기다리세요…\n")
        try:
            result = auto_assign(client)
        finally:
            client.close()

        assign, conflicts = result["assign"], result["conflicts"]
        if not assign and not conflicts:
            print("응답하는 센서가 없습니다.")
            print("  · 센서 전원(DC 9~24V)이 들어와 있는지")
            print("  · A/B 두 선이 바뀌지 않았는지 (가장 흔한 원인입니다)")
            return 1

        for key, slave_id in assign.items():
            print(f"  {_pad(SENSOR_LABELS[key], 16)} → ID {slave_id}")
        for item in result["others"]:
            print(f"  {_pad('(알 수 없는 기기)', 16)} → ID {item['id']}  {item['note']}")
        for key in result["missing"]:
            print(f"  {_pad(SENSOR_LABELS[key], 16)} → 찾지 못함")
        print()

        if conflicts:
            for key, ids in conflicts.items():
                print(f"{SENSOR_LABELS[key]} 가 {ids} 두 자리에서 응답합니다.")
            print("같은 종류가 둘이면 어느 쪽을 쓸지 사람이 정해야 합니다. "
                  "설정을 바꾸지 않았습니다.")
            return 1

        settings = {
            key: {"enabled": key in assign,
                  "slave_id": assign.get(key, SENSOR_SPECS[key].slave_id)}
            for key in SENSOR_SPECS
        }
        if save_sensor_config(args.config, settings):
            print(f"설정에 반영했습니다: {args.config}")
            print("  sudo systemctl restart shrimp365-sensor")
        else:
            print("설정 파일에 쓰지 못했습니다. 권한을 확인하세요.")
            return 1

        if result["missing"]:
            print()
            print("찾지 못한 센서는 꺼 두었습니다. 달아 두셨는데 안 잡혔다면")
            print("전원과 A/B 배선을 확인하거나, 같은 번호를 쓰는 센서가 없는지 보세요")
            print("(같은 번호가 둘이면 하나가 다른 하나를 가립니다).")
        return 0

    # 센서가 안 읽힐 때 쓰는 진단. 설정과 무관하게 선을 직접 훑으므로
    # [sensors] 가 어떻게 되어 있든 먼저 처리한다.
    if args.scan:
        try:
            first, _, last = args.scan_range.partition("-")
            first, last = int(first), int(last or first)
        except ValueError:
            sys.exit(f"범위 형식이 잘못됐습니다: {args.scan_range!r} (예: 1-32)")
        if not (1 <= first <= last <= 247):
            sys.exit("ID 는 1~247 사이여야 합니다.")

        # 없는 ID 마다 기본 1초를 기다리면 훑는 데만 몇 분이 걸린다.
        client = ModbusClient(port, baudrate, timeout=0.4)
        # 포트를 먼저 열어 본다. 훑는 중에 나는 오류는 "그 ID 에 아무것도 없다"
        # 는 뜻이라 조용히 넘기는데, 포트 자체가 없는 것은 전혀 다른 문제다.
        # 구분하지 않으면 변환기를 안 꽂았는데 "센서가 없다" 고 나온다.
        try:
            client.open()
        except serial.SerialException as exc:
            sys.exit(f"시리얼 포트를 열 수 없습니다: {port}\n"
                     f"  {exc}\n"
                     f"  · USB-RS485 변환기가 꽂혀 있는지 확인하세요.\n"
                     f"  · 포트 이름 확인:  ls -l /dev/serial/by-id/\n"
                     f"  · 이름이 다르면 config.ini 의 [serial] port 를 고치세요.")

        print(f"{port} 에서 ID {first}~{last} 를 훑습니다. 잠시 기다리세요…\n")
        try:
            found = scan_bus(client, first, last)
        finally:
            client.close()

        if not found:
            print("응답하는 센서가 없습니다.")
            print("  · 센서 전원(DC 9~24V)이 들어와 있는지")
            print("  · A/B 두 선이 바뀌지 않았는지 (가장 흔한 원인입니다)")
            print("  · 센서 0V 와 파이 GND 가 공통으로 묶여 있는지")
            return 1

        print("  ID   추정             비고")
        print("  ---  ---------------  ------------------------")
        for slave_id, kind, note in found:
            print(f"  {slave_id:<3}  {kind:<15}  {note}")
        print()
        print("설정의 슬레이브 ID 와 견줘 보세요 — /etc/shrimp365/config.ini 의 [sensors]")
        for key, spec in SENSOR_SPECS.items():
            configured = cfg.getint("sensors", f"{key}_slave_id", fallback=spec.slave_id)
            on = cfg.getboolean("sensors", f"{key}_enabled", fallback=spec.default_enabled)
            mark = "" if any(f[0] == configured for f in found) else "   ← 응답 없음"
            print(f"  {key}_slave_id = {configured}"
                  f"{'' if on else '  (꺼져 있음)'}{mark}")
        return 0

    enabled: dict[str, int] = {}
    for key, spec in SENSOR_SPECS.items():
        # 기본값은 스펙별로 다르다 — 기존 3종은 켬, 유량·차압은 끔(위 SENSOR_SPECS 주석).
        if cfg.getboolean("sensors", f"{key}_enabled", fallback=spec.default_enabled):
            enabled[key] = cfg.getint("sensors", f"{key}_slave_id", fallback=spec.slave_id)

    # 수질 센서를 하나도 안 켠 장비는 환경·기상이나 전력을 켰을 때만 돈다(노지 — 수질 없이 기상·토양만).
    if not enabled and not (cfg.getboolean("environment", "enabled", fallback=False)
                            or cfg.getboolean("power", "enabled", fallback=False)):
        sys.exit("활성화된 센서가 없습니다. config.ini 의 [sensors] 를 확인하세요.")

    # 화면(LCD) — 없으면 조용히 넘어간다.
    screen = None
    page_seconds = cfg.getint("display", "page_seconds", fallback=5) if cfg.has_section("display") else 5
    lcd_columns = cfg.getint("display", "columns", fallback=16) if cfg.has_section("display") else 16
    lcd_rows = cfg.getint("display", "rows", fallback=2) if cfg.has_section("display") else 2
    if display_mod is not None:
        screen = display_mod.make_display(
            cfg.get("display", "type", fallback="none") if cfg.has_section("display") else "none",
            bus=cfg.getint("display", "i2c_bus", fallback=1) if cfg.has_section("display") else 1,
            address=int(cfg.get("display", "i2c_address", fallback="0x27"), 16) if cfg.has_section("display") else 0x27,
            columns=lcd_columns,
            rows=lcd_rows,
        )

    serial_no = board_serial()
    log.info("%s 센서 수집기 %s 시작 — 보드 %s, 센서 %s", LCD_BRAND, VERSION, serial_no, list(enabled))
    # AMP판인데 [brand] 의 고객센터·앱 이름·포털 주소가 **모두** 비어 있으면 납품 준비가
    # 덜 된 장비다 — [기기 연결] 에 "어디에 접속하라" 는 줄이 아예 없고 [기기 정보] 에
    # 문의할 곳도 없다. 화면은 빈 줄을 숨길 뿐이라 눈에 띄지 않으므로 시작 로그에 남긴다
    # (--once --dry-run 점검에서도 같은 줄이 뜬다).
    if brand["edition"] == "amp" and webui_amp is not None and webui_amp.brand_unfilled(brand):
        log.warning("AMP판인데 [brand] support_phone · app_name · pair_url 이 모두 비어 있습니다 — "
                    "납품 전 [brand] 값을 채우세요 (%s, docs/amp/INSTALL-AMP.md)", args.config)

    if screen is not None:
        screen.show([LCD_BRAND.center(lcd_columns), "starting..."[:lcd_columns]])

    stop = False

    # 측정 루프와 화면이 같은 시리얼 선을 쓴다. 훑는 중에 측정이 끼어들면
    # 둘 다 엉뚱한 응답을 받으므로 자물쇠로 한 번에 하나만 쓰게 한다.
    serial_lock = threading.Lock()
    client_holder: dict[str, ModbusClient] = {}
    # 화면에서 고칠 수 있으므로 값 하나를 여러 곳에서 함께 본다.
    interval_holder = {"seconds": interval}
    # 화면 언어(ko/en/vi/id). 화면에서 고르면 config 에도 남긴다.
    lang_holder = {"lang": cfg.get("webui", "language", fallback="ko")}
    # 운전 모드(mode_holder)는 위 설정 읽기에서 이미 정했다 — 화면에서 바꾸면 ui_set_mode 가 고친다.
    # AMP판은 양식장 전용 — 모드 메뉴가 없으므로 설정 파일에 무엇이 있든 양식장 판정으로 돈다.
    if brand["edition"] == "amp":
        mode_holder["mode"] = "shrimp"
    # 환경·기상 센서(지그비 온습도·토양수분, 기상센서 WS90). 노지 수집기가 쌓는 CSV 를
    # 이어 읽어 화면에 띄우고, upload 가 켜져 있으면 수질 값과 같은 줄로 서버에 올린다.
    #
    # 전력 회로(Zigbee 계측 차단기·클램프 전력계)도 같은 수집기 파일에서 읽는다 — 양식장·
    # 스마트팜 공통. 회로 종류(순환펌프·히터…)는 화면 [설정] → [전력 회로] 에서 고르며
    # [power_circuits] 구간에 "센서이름 = 종류" 로 남는다.
    field_env = None
    env_on = cfg.getboolean("environment", "enabled", fallback=False)
    env_upload = False
    power_on = cfg.getboolean("power", "enabled", fallback=False)
    power_upload = cfg.getboolean("power", "upload", fallback=True)
    # 서버로는 5분마다(과열 중이면 매번) — 화면은 매 측정마다 갱신한다.
    power_every_s = max(60, int(cfg.getfloat("power", "upload_minutes", fallback=5) * 60))
    power_types: dict[str, str] = (
        {k.upper(): v.strip() for k, v in cfg.items("power_circuits")}
        if cfg.has_section("power_circuits") else {})
    power_sent = {"at": 0.0}
    # 관수 밸브(지그비 밸브 + 유량계) — 5분마다, 열림·닫힘이 바뀌면 바로 올린다.
    irr_sent: dict = {"at": 0.0, "states": {}}
    # 전력 회로 켜고 끄기(수동·시간 예약·반복 간격) — 지그비 차단기에 Zigbee2MQTT 로 명령한다.
    # [power] control = false 로 끌 수 있다. 규칙은 상태 폴더의 power_control.json 에 남는다.
    pctl = None
    if (power_on and power_control_mod is not None and wireless_mod is not None
            and cfg.getboolean("power", "control", fallback=True)):
        _pc_devices = Path(cfg.get("wireless", "devices", fallback=str(wireless_mod.DEFAULT_DEVICES)))
        _pc_host = cfg.get("wireless", "mqtt_host", fallback="127.0.0.1")
        _pc_port = cfg.getint("wireless", "mqtt_port", fallback=1883)

        def _pc_names() -> dict[str, str]:
            return {(c.get("sensor_id") or n).upper(): n
                    for n, c in wireless_mod.read_registered(_pc_devices).items()}

        pctl = power_control_mod.PowerControl(
            Path(cfg.get("power", "control_file", fallback=str(power_control_mod.DEFAULT_PATH))),
            send=power_control_mod.mqtt_sender(lambda: wireless_mod._mqtt(_pc_host, _pc_port, 3.0),
                                               cfg.get("wireless", "base_topic", fallback="zigbee2mqtt")),
            names=_pc_names)
    # 센서별 환경 값(env_each)은 5분에 한 번 — 웹 그래프 24시간이 서버 1,000행 상한 안에 들게.
    env_each_sent = {"at": 0.0}
    _wl_devices = (Path(cfg.get("wireless", "devices", fallback=str(wireless_mod.DEFAULT_DEVICES)))
                   if wireless_mod is not None else None)
    # 무선 센서를 설치한 장비(devices.yaml 이 있다)는 환경·전력을 꺼 두어도 관수 밸브를 읽는다.
    if field_env_mod is not None and (env_on or power_on or (_wl_devices is not None and _wl_devices.exists())):
        # 두 기능이 같은 수집기 폴더를 읽는다. 폴더는 [environment] dir 이 정하고,
        # 전력만 켠 장비는 [power] dir(없으면 같은 기본값)을 쓴다.
        _dir = (cfg.get("environment", "dir", fallback=None) if env_on else None) \
            or cfg.get("power", "dir", fallback=FIELD_DATA_DIR)
        # 이 서비스는 ProtectHome=yes 로 돈다 — /home 아래 폴더는 아예 보이지 않는다.
        # 예전 기본값(/home/pi/openfield/...)을 그대로 둔 장비는 값이 영영 '없음'이었다.
        if _dir.startswith("/home/"):
            log.warning("수집기 폴더 %s 는 서비스가 읽을 수 없습니다(ProtectHome). %s 를 씁니다 — "
                        "setup-wireless.sh 가 수집기를 그곳에 쓰게 설치합니다.", _dir, FIELD_DATA_DIR)
            _dir = FIELD_DATA_DIR
        field_env = field_env_mod.FieldEnv(
            _dir,
            cfg.get("environment", "zone", fallback=""),
            cfg.getfloat("environment", "stale_minutes", fallback=30),
        )
        env_upload = cfg.getboolean("environment", "upload", fallback=True)
    # 연속 전송 실패 횟수. 회선이 끊긴 채 안 돌아올 때 무선을 다시 깨우는 기준.
    net_fail = {"count": 0}

    def sensors_on_list() -> list[str]:
        """[센서 설정]에서 켜 둔 것 — 수질 센서 키(ph·do·ec·flow·dp)와 env·power·nutrient.
        화면과 웹이 꺼 둔 칸을 그리지 않는 근거다. 값이 없는 것(고장)과 꺼 둔 것을 가른다."""
        return ([k for k in SENSOR_SPECS if k in enabled]
                + (["env"] if env_on else []) + (["power"] if power_on else [])
                + (["nutrient"] if nut_holder.get("enabled") else []))

    def handle_signal(signum, _frame):
        nonlocal stop
        log.info("종료 신호(%s) 수신 — 정리 중", signum)
        stop = True

    # 연결 대기 중에도 systemd stop / Ctrl+C 가 바로 먹히도록 먼저 등록한다.
    # 메인 스레드가 아니면(테스트·임베드) 등록이 안 되지만, 그 때문에
    # 수집이 죽어서는 안 된다.
    try:
        signal.signal(signal.SIGTERM, handle_signal)
        signal.signal(signal.SIGINT, handle_signal)
    except ValueError:
        log.debug("메인 스레드가 아니라 종료 신호를 등록하지 않았습니다.")

    # 화면 없이 설치한 경우. 터치스크린이 있으면 화면의 "기기 연결" 버튼을
    # 누르면 되지만, 화면이 없으면 코드를 띄울 방법이 없어 연결할 수가 없다.
    # 그래서 SSH 에서 한 줄로 연결할 수 있는 길을 따로 둔다.
    if args.pair:
        if device_key:
            log.info("이미 계정에 연결되어 있습니다. "
                     "다시 연결하려면 설정의 device_key 를 비우고 실행하세요.")
            return 0
        key = run_pairing(
            endpoint, serial_no, args.config, screen, lcd_columns, lcd_rows,
            should_stop=lambda: stop,
        )
        if not key:
            log.error("연결하지 못했습니다.")
            return 1
        log.info("연결되었습니다. 이제 시작하세요:  sudo systemctl restart shrimp365-sensor")
        return 0

    def _stopped() -> bool:
        # 페어링 대기용 — 취소 버튼을 누르면 즉시 빠져나온다.
        return stop or not pairing["active"]

    def _stopped_global() -> bool:
        # 재전송용 — 종료 신호에만 반응한다.
        return stop

    # 인증 정보는 페어링 스레드가 바꿀 수 있으므로 한 곳에 모아 둔다.
    auth = {"key": device_key if device_key and not device_key.startswith("여기에") else ""}
    pairing = {"active": False, "thread": None}

    # 그래프용 이력. 재전송 큐와 달리 올린 뒤에도 남는다.
    hist = None
    if history_mod is not None and cfg.getboolean("history", "enabled", fallback=True):
        hist = history_mod.History(
            cfg.get("history", "path", fallback="/var/lib/shrimp365/history.db")
            if cfg.has_section("history") else "/var/lib/shrimp365/history.db",
            cfg.getint("history", "retention_days", fallback=history_mod.DEFAULT_RETENTION_DAYS)
            if cfg.has_section("history") else history_mod.DEFAULT_RETENTION_DAYS,
        )
        if not hist.available:
            hist = None

    # ── MRV 전력 수기 입력 준비 ───────────────────────────────────────────────
    # 수질 경로와 **독립**이다 — 키도, 보관 파일도, 재전송 루프도 따로다.
    # 화면에서 페어링한 키를 페어링 스레드가 채우므로 홀더에 모아 둔다.
    def _mrv_cfg(key: str, default: str = "") -> str:
        """[mrv] 의 한 값. **읽다 터져도 장비를 멈추지 않는다.**

        load_config 가 interpolation=None 으로 읽으므로 `%` 때문에 터질 일은
        없어졌다. 그래도 여기서 한 번 더 받는다 — 이 호출은 main() 본문에 있어
        예외가 그대로 올라가면 서비스가 15초마다 재시작하는 고리가 되고, 그
        고리에서는 수질 수집·전송까지 멈춘다. 값 하나를 못 읽는 것과 장비가
        멈추는 것은 비교할 일이 아니다. 대신 **무엇을 못 읽었는지 로그에 남긴다.**
        """
        if not cfg.has_section("mrv"):
            return default
        try:
            return (cfg.get("mrv", key, fallback=default) or "").strip()
        except configparser.Error as exc:
            log.error("[mrv] %s 를 읽을 수 없습니다: %s — 기본값(%r)으로 갑니다. "
                      "설정 파일의 그 줄을 고쳐 주세요.", key, exc, default)
            return default

    mrv_auth = {"key": _mrv_cfg("api_key"), "site": _mrv_cfg("site_id")}
    mrv_lasts = MrvLastReadings(
        _mrv_cfg("last_reading_path", "/var/lib/shrimp365/mrv-last-reading.json"))
    # 전력 보관함은 수질 큐와 **다른 파일**이다. 같은 파일에 담으면 수질 재전송이
    # 전력 payload 를 수질 창구로 올리게 된다(buffer.py 는 임의 payload 를 담는다).
    #
    # [buffer] enabled 를 따르지 않는다 — 그 설정은 수질 측정값(1분마다 기계가 내는
    # 값)을 쌓을지 말지에 대한 것이고, 여기 담기는 것은 **사람이 계량기 앞에서 적은
    # 값**이다. 그것을 조용히 버리는 선택지는 두지 않는다.
    mrv_store = None
    mrv_buffer_path = _mrv_cfg("buffer_path", "/var/lib/shrimp365/mrv-power.db")
    wq_buffer_path = (cfg.get("buffer", "path", fallback="/var/lib/shrimp365/queue.db")
                      if cfg.has_section("buffer") else "/var/lib/shrimp365/queue.db")
    if _same_path(mrv_buffer_path, wq_buffer_path):
        # 위 주석이 설명하는 사고를 **검사로** 막는다. 같은 파일을 쓰면 수질
        # flush_buffer 가 전력 payload({"source":"manual","readings":[…]})를 수질
        # 창구로 올리고, 그 요청이 실패하면 수질 재전송 루프가 첫 실패에서 멈춰
        # **수질 전송이 영구히 막힌다.** 조용히 고쳐 쓰지 않고 분명히 알린다.
        log.error("[mrv] buffer_path 가 수질 보관함([buffer] path)과 같습니다: %s — "
                  "전력 보관함을 열지 않습니다. 설정에서 두 경로를 다르게 적으세요. "
                  "(그때까지 회선이 끊기면 전력 입력을 보관하지 못하고 화면이 실패로 알립니다.)",
                  mrv_buffer_path)
    elif buffer_mod is not None:
        mrv_store = buffer_mod.Buffer(mrv_buffer_path)
        if not mrv_store.available:
            mrv_store = None
    # 재전송에서 서버가 받지 않은 보관 행. 조용히 지우지 않고 사람에게 알린다.
    mrv_rejected = MrvRejected()

    def _mrv_blocked_state() -> dict:
        """거부로 확정된 보관 행을 화면에 알릴 값. 화면과 재전송 루프가 함께 쓴다."""
        return {"mrv_blocked": mrv_rejected.count_confirmed(),
                "mrv_blocked_reason": mrv_rejected.reason() or None}
    mrv_pairing = {"active": False}
    # 마지막으로 받은 계측기 목록. 성공했을 때만 갈아 끼운다 — 회선이 끊긴 사이에도
    # 직전 목록으로 입력할 수 있어야 하고, 실패했다고 목록을 비우면 작업자는
    # 멀쩡한 계측기를 고를 수 없게 된다.
    # got: **한 번이라도 조회에 성공했는가.** items 가 비어 있다는 것만으로는
    # "받은 적이 없다" 와 "받았는데 0건이다" 를 구분할 수 없다 — 사이트에 계측기가
    # 하나도 없으면 조회가 성공해도 items 는 빈다. 그 둘을 섞으면 _mrv_visible_state
    # 가 "사라진 계측기" 를 말해야 하는 자리에서 입을 닫는다.
    mrv_meters_holder: dict = {"items": [], "error": None, "got": False}
    # 화면에 띄울 계측기. 비어 있으면 **전부** 띄운다(mrv_parse_visible 머리말).
    mrv_visible: dict = {"ids": mrv_parse_visible(_mrv_cfg("visible_meters"))}
    # 이 단말이 받는 값의 자료유형. 기본은 실측(계량기 옆 창구이므로). 적지 않은
    # 기존 설정 파일도 그대로 실측이 된다 — 이 단말의 성격이 바뀐 적이 없기 때문이다.
    mrv_basis = mrv_parse_basis(_mrv_cfg("measurement_basis", MRV_BASIS_DEFAULT))
    if mrv_basis != MRV_BASIS_DEFAULT:
        # 기본값이 아니면 **로그에 남긴다.** 이 한 줄이 "이 장비의 전력은 왜 실측이
        # 아닌가" 에 답하는 유일한 흔적이다(화면은 지금 상태만 말한다).
        log.warning("이 장비의 전력 자료유형: %s — 계량기 실측이 아닙니다.", mrv_basis)
    else:
        log.info("이 장비의 전력 자료유형: %s", mrv_basis)
    mrv_base = _api_base(endpoint)

    def _mrv_visible_state() -> dict:
        """거르개를 화면에 알릴 값.

        목록 자체는 거르지 않고 **서버가 준 전부**를 보낸다. 거르개는 화면이
        적용한다 — 그래야 [전체 보기] 가 네트워크를 다시 타지 않고, 서버가 받는
        것과 화면이 보여 주는 것이 어긋났을 때 그 사실을 화면이 말할 수 있다.
        """
        # 목록을 **한 번도 받지 못한** 상태(미연결·첫 부팅·조회만 실패)에서는
        # "사라졌다" 고 말하지 않는다. 그것은 지워진 것이 아니라 모르는 것이고,
        # 연결하지 않은 장비가 매번 빨간 경고를 띄우면 진짜 경고가 묻힌다.
        #
        # 판정은 **holder["got"] 로 한다.** 홀더가 비어 있다는 것만으로는 "받은
        # 적이 없다" 를 말할 수 없다 — 조회가 성공하면서 items 가 0건일 때도
        # (사이트에 계측기가 아직 없을 때) 홀더는 빈다. 그때는 고른 id 가 정말로
        # 전부 없는 것이므로 경고가 맞다.
        return {
            "mrv_visible": list(mrv_visible["ids"]),
            # 상한의 정본은 이 상수 하나다. 화면이 토글 시점에 막을 수 있게 넘긴다 —
            # 24대를 다 고른 뒤 [저장] 에서 처음 막으면 무엇을 빼야 하는지 알 수 없다.
            "mrv_vis_max": MRV_VISIBLE_MAX,
            "mrv_meters_missing": mrv_missing_for_screen(
                mrv_meters_holder["got"], mrv_meters_holder["items"],
                mrv_visible["ids"]),
        }

    # 터치스크린용 상태 페이지.
    # 연결 화면은 사용자가 버튼을 눌렀을 때만 뜬다 — 연결하지 않은 장비도
    # 계측기로는 멀쩡히 쓸 수 있어야 하기 때문이다.
    # 기본값은 켬. 127.0.0.1 에만 열리므로 화면이 없는 장비에서도 해가 없고,
    # 나중에 화면을 붙였을 때 설정을 고칠 필요가 없다. 끄려면 enabled = false.
    state = None
    if webui is None and _WEBUI_IMPORT_ERROR:
        log.error("장비 화면을 띄울 수 없습니다 — %s. 설치 꾸러미에 모듈이 빠졌는지 확인하세요.",
                  _WEBUI_IMPORT_ERROR)

    if webui is not None and cfg.getboolean("webui", "enabled", fallback=True):
        state = webui.State()

        def start_pairing() -> None:
            if pairing["active"]:
                return
            pairing["active"] = True
            if state is not None:
                state.update(pairing=True, pair_code=None, pair_error=None)

            def worker() -> None:
                def apply_key(key: str) -> None:
                    auth["key"] = key

                try:
                    key = run_pairing(
                        endpoint, serial_no, args.config, screen,
                        lcd_columns, lcd_rows, _stopped, state, apply_key,
                    )
                    if key:
                        auth["key"] = key
                finally:
                    pairing["active"] = False
                    if state is not None and not auth["key"]:
                        state.update(pairing=False)

            pairing["thread"] = threading.Thread(target=worker, daemon=True)
            pairing["thread"].start()

        def cancel_pairing() -> None:
            pairing["active"] = False
            if state is not None:
                state.update(pairing=False, pair_code=None, pair_error=None)

        def unlink_account() -> None:
            # 계정 연결을 화면에서 끊는다. 지금까지는 SSH 로 설정 파일의
            # device_key 를 지워야 했는데, 그럴 필요 없이 버튼으로 한다.
            # 키를 비우고(재부팅해도 유지) 곧바로 새 연결 코드를 띄워, 화면만으로
            # 다른 계정에 옮겨 붙일 수 있게 한다. 측정은 그대로 계속되고, 못 올린
            # 값은 보관했다가 새 계정에 연결되면 함께 올라간다.
            auth["key"] = ""
            save_device_key(args.config, "")
            if state is not None:
                state.update(linked=False, account=None, tank=None, farm=None,
                             status="계정 연결 해제됨 — 새 코드로 연결하세요",
                             status_code="unlinked_by_user")
            log.info("화면에서 계정 연결을 해제했습니다. 새 연결을 시작합니다.")
            start_pairing()

        # ── 화면에서 센서 설정 고치기 ────────────────────────────────────────
        # 지금까지는 SSH 로 들어가 설정 파일을 고쳐야 했다. 현장에서는 수조
        # 옆에 선 채로 화면만 보고 고칠 수 있어야 한다.
        #
        # 선(시리얼 포트)은 측정 루프가 쓰고 있으므로 자물쇠로 겹침을 막는다.
        # 훑는 중에 측정이 끼어들면 둘 다 엉뚱한 응답을 받는다.

        def ui_scan() -> list[dict]:
            with serial_lock:
                try:
                    found = scan_bus(client_holder["client"], 1, 32)
                except serial.SerialException as exc:
                    return [{"error": str(exc)}]
            return [{"id": i, "kind": k, "note": n} for i, k, n in found]

        def ui_save_sensors(payload: dict) -> dict:
            """화면에서 고친 센서 설정을 적용하고 파일에도 남긴다."""
            settings: dict[str, dict] = {}
            for key in SENSOR_SPECS:
                item = payload.get(key) or {}
                try:
                    slave_id = int(item.get("slave_id", SENSOR_SPECS[key].slave_id))
                except (TypeError, ValueError):
                    return {"ok": False, "error": f"{key}: 슬레이브 ID 가 숫자가 아닙니다"}
                if not 1 <= slave_id <= 247:
                    return {"ok": False, "error": f"{key}: 슬레이브 ID 는 1~247"}
                settings[key] = {"enabled": bool(item.get("enabled")), "slave_id": slave_id}

            on = {k: v["slave_id"] for k, v in settings.items() if v["enabled"]}
            _ext = payload.get("extras") if isinstance(payload.get("extras"), dict) else {}
            # MRV 단말은 기계실 계량기 옆에 놓여 수질 센서가 아예 없을 수 있다. 그 모드와
            # 환경·기상/전력을 켠 장비만 전부 끌 수 있다 — 그 밖에서 센서를 다 끄면
            # 그 장비는 아무것도 재지 않는 채로 조용히 돌게 된다.
            _mrv_terminal = modes_mod is not None and mode_holder["mode"] == "mrv"
            if not on and not (_mrv_terminal or bool(_ext.get("env", env_on)) or bool(_ext.get("power", power_on))):
                return {"ok": False, "error": "센서를 하나 이상 켜 주세요. (환경·기상이나 전력을 켜면 수질 센서 없이도 됩니다)"}
            dupes = [i for i in on.values() if list(on.values()).count(i) > 1]
            if dupes:
                return {"ok": False, "error": f"슬레이브 ID {dupes[0]} 가 중복입니다."}

            try:
                new_interval = int(payload.get("interval", interval_holder["seconds"]))
            except (TypeError, ValueError):
                return {"ok": False, "error": "측정 주기가 숫자가 아닙니다"}
            if not 60 <= new_interval <= 3600:
                return {"ok": False, "error": "측정 주기는 60~3600초"}

            # EC 센서 측정 항목(염도/전도도)과 표시 단위.
            mode = payload.get("ec_mode")
            unit = payload.get("ec_unit")
            if mode in ("salinity", "conductivity"):
                ec_holder["mode"] = mode
            if unit in ("us", "ms"):
                ec_holder["unit"] = unit
            if state is not None:
                state.update(ec_unit=ec_holder["unit"])

            # 파일 저장이 실패해도 지금 화면에서는 동작해야 하므로 먼저 적용한다.
            enabled.clear()
            enabled.update(on)
            interval_holder["seconds"] = new_interval
            saved = save_sensor_config(args.config, settings)
            if saved:
                save_interval(args.config, new_interval)
                save_ec_mode(args.config, ec_holder["mode"], ec_holder["unit"])
            log.info("화면에서 센서 설정을 바꿨습니다: %s, 주기 %d초", on, new_interval)

            # 환경·기상, 전력, 양액 켜고 끄기. 양액은 바로 적용되지만 환경·기상과 전력은
            # 수집기 파일을 읽는 준비를 시작할 때만 하므로 저장한 뒤 프로그램을 다시 시작한다.
            extras = payload.get("extras") if isinstance(payload.get("extras"), dict) else {}
            if "nutrient" in extras and bool(extras["nutrient"]) != bool(nut_holder.get("enabled")):
                nut_holder["enabled"] = bool(extras["nutrient"])
                saved = save_nutrient(args.config, dict(nut_holder)) and saved
            restart = False
            for section, cur in (("environment", env_on), ("power", power_on)):
                key = "env" if section == "environment" else "power"
                if key in extras and bool(extras[key]) != cur:
                    # 파일에 못 쓰면 다시 시작해도 옛 설정으로 돌아온다 — 그때는 알리고 멈춘다.
                    # 수질 센서 변경도 파일에 남지 않았으면 재시작이 그것까지 되돌린다.
                    if not saved or not save_section_value(args.config, section, "enabled",
                                                           "true" if extras[key] else "false"):
                        return {"ok": False, "error": "설정 파일에 쓰지 못해 환경·기상/전력 켜기·끄기를 "
                                                      "적용하지 못했습니다"}
                    restart = True
            if state is not None:
                state.update(sensors_on=sensors_on_list())
            if restart:
                log.info("환경·기상/전력 켜기·끄기를 바꿨습니다: %s — 다시 시작합니다", extras)
                ui_restart()
                return {"ok": True, "saved": saved, "restarting": True}
            return {"ok": True, "saved": saved}

        def ui_set_id(old_id: int, new_id: int) -> dict:
            if not (1 <= old_id <= 247 and 1 <= new_id <= 247):
                return {"ok": False, "error": "ID 는 1~247 사이여야 합니다"}
            if old_id == new_id:
                return {"ok": False, "error": "같은 번호로는 바꿀 수 없습니다"}
            with serial_lock:
                client = client_holder["client"]
                try:
                    client.read_input_registers(new_id, 0x0000, 2)
                    return {"ok": False, "error": f"ID {new_id} 는 이미 쓰이고 있습니다"}
                except ModbusError:
                    pass  # 비어 있다 — 우리가 원하는 상태
                except serial.SerialException as exc:
                    return {"ok": False, "error": str(exc)}
                try:
                    client.write_register(old_id, SLAVE_ID_REGISTER, new_id)
                except (ModbusError, serial.SerialException) as exc:
                    return {"ok": False, "error": str(exc)}
            log.info("화면에서 슬레이브 ID 를 바꿨습니다: %d → %d", old_id, new_id)
            return {"ok": True}

        def ui_test() -> list[dict]:
            """화면의 [센서 테스트]. 측정 차례와 겹치지 않게 자물쇠를 잡는다."""
            with serial_lock:
                try:
                    return test_sensors(client_holder["client"], dict(enabled),
                                        ec_holder["mode"])
                except serial.SerialException as exc:
                    return [{"key": "_", "label": "", "slave_id": 0, "ok": False,
                             "error": str(exc)[:120], "fields": []}]

        def ui_auto() -> dict:
            """꽂아 둔 센서를 훑어 배치를 제안한다. 저장은 사람이 누른다."""
            with serial_lock:
                try:
                    return auto_assign(client_holder["client"])
                except serial.SerialException as exc:
                    return {"error": str(exc)}

        def ui_sensors() -> dict:
            return {
                "interval": interval_holder["seconds"],
                "port": port,
                "ec_mode": ec_holder["mode"],
                "ec_unit": ec_holder["unit"],
                # 수질 센서 말고 켜고 끄는 것 — 끄면 장비·웹 대시보드에서 그 칸을 그리지 않는다.
                "extras": {"env": env_on, "power": power_on, "nutrient": bool(nut_holder.get("enabled"))},
                "sensors": [
                    {
                        "key": key,
                        "label": SENSOR_LABELS[key],
                        "enabled": key in enabled,
                        "slave_id": enabled.get(key, SENSOR_SPECS[key].slave_id),
                    }
                    for key in SENSOR_SPECS
                ],
            }

        # ── 화면에서 Wi‑Fi 붙이기 ────────────────────────────────────────────
        # 무선은 시리얼 선과 무관하므로 자물쇠가 필요 없다. nmcli 가 직접
        # NetworkManager 와 이야기한다(wifi.py 주석 참고).
        def ui_wifi_status() -> dict:
            if wifi_mod is None:
                return {"available": False, "reason": "이 기기에서 Wi‑Fi 설정을 지원하지 않습니다."}
            return wifi_mod.status()

        def ui_wifi_scan(rescan: bool = True) -> dict:
            if wifi_mod is None:
                return {"available": False, "networks": []}
            return wifi_mod.scan(rescan)

        def ui_wifi_connect(ssid: str, password: str = "") -> dict:
            if wifi_mod is None:
                return {"ok": False, "error": "이 기기에서 Wi‑Fi 설정을 지원하지 않습니다."}
            return wifi_mod.connect(ssid, password)

        def ui_calibration() -> dict:
            """보정 화면에 필요한 것 — 지금 읽은 값(보정 전), 보정값, 보정 후."""
            raw = {k: raw_holder.get(k) for k in CALIBRATED}
            fixed = apply_calibration(
                {k: v for k, v in raw_holder.items() if v is not None}, cal_holder)
            return {
                "offsets": dict(cal_holder),
                "raw": raw,
                "corrected": {k: fixed.get(k) for k in CALIBRATED},
            }

        def ui_save_calibration(payload: dict) -> dict:
            """보정값을 정한다.

            사람은 오프셋을 계산하지 않는다. 휴대용 측정기로 잰 값(actual)을
            넣으면 지금 센서값과의 차이를 장비가 구한다. offset 을 직접 주는
            길도 열어 두되(초기화·미세조정), 화면은 실측값 쪽을 쓴다.
            """
            name = payload.get("name")
            if name not in CALIBRATED:
                return {"ok": False, "error": "알 수 없는 항목입니다."}

            if "offset" in payload:                     # 직접 지정(초기화 포함)
                try:
                    offset = float(payload["offset"])
                except (TypeError, ValueError):
                    return {"ok": False, "error": "숫자가 아닙니다."}
            else:                                       # 실측값으로 계산
                measured = raw_holder.get(name)
                if measured is None:
                    return {"ok": False, "error": "지금 센서값이 없어 보정할 수 없습니다."}
                try:
                    actual = float(payload.get("actual"))
                except (TypeError, ValueError):
                    return {"ok": False, "error": "숫자가 아닙니다."}
                offset = actual - measured

            # 터무니없는 보정은 막는다. 이만큼 어긋났다면 보정으로 덮을 일이
            # 아니라 전극을 손봐야 한다 — 덮어 두면 잘못된 값을 믿게 된다.
            LIMIT = {"temperature": 10.0, "ph": 3.0, "do_level": 5.0, "conductivity": 5000.0}
            if abs(offset) > LIMIT[name]:
                return {"ok": False,
                        "error": f"보정값이 너무 큽니다({offset:+.2f}). 전극 상태를 먼저 확인하세요."}

            cal_holder[name] = round(offset, 3)
            saved = save_calibration(args.config, dict(cal_holder))
            log.info("보정값을 바꿨습니다: %s %+g (파일 저장 %s)", name, offset, saved)
            return {"ok": True, "saved": saved, "offset": cal_holder[name]}

        def ui_nutrient() -> dict:
            return dict(nut_holder)

        def ui_save_nutrient(payload: dict) -> dict:
            """화면에서 고친 양액 설정을 적용하고 파일에도 남긴다."""
            LIMITS = {
                "target_ec":   (0.1, 20.0),
                "source_ec":   (0.0, 20.0),
                "tank_liters": (1.0, 1_000_000.0),
                "cal_ml":      (0.1, 100_000.0),
                "cal_liters":  (0.1, 100_000.0),
                "cal_ec_rise": (0.001, 20.0),
                "a_ratio":     (0.0, 100.0),
            }
            new_vals: dict = {}
            for key, (lo, hi) in LIMITS.items():
                if key not in payload:
                    continue
                try:
                    val = float(payload[key])
                except (TypeError, ValueError):
                    return {"ok": False, "error": f"{key}: 숫자가 아닙니다"}
                if not lo <= val <= hi:
                    return {"ok": False, "error": f"{key}: {lo:g}~{hi:g} 사이여야 합니다"}
                new_vals[key] = val

            if new_vals.get("target_ec", nut_holder["target_ec"]) <= \
               new_vals.get("source_ec", nut_holder["source_ec"]):
                return {"ok": False, "error": "목표 EC 는 원수 EC 보다 커야 합니다."}

            for flag in ("enabled", "atc"):
                if flag in payload:
                    new_vals[flag] = bool(payload[flag])

            nut_holder.update(new_vals)
            saved = save_nutrient(args.config, dict(nut_holder))
            log.info("화면에서 양액 설정을 바꿨습니다: %s (파일 저장 %s)", new_vals, saved)
            return {"ok": True, "saved": saved}

        def ui_restart() -> dict:
            """프로그램만 다시 시작한다.

            권한이 필요 없다 — 스스로 곱게 끝내면 systemd 가 되살린다
            (shrimp365-sensor.service 의 Restart=always, RestartSec=15).
            측정값·보관함은 종료 절차에서 정상적으로 닫힌다.
            """
            nonlocal stop
            log.info("화면에서 프로그램 다시 시작을 요청했습니다.")
            if state is not None:
                state.update(status="다시 시작하는 중… 약 15초", status_code="restarting")
            stop = True          # 메인 루프가 정리하고 빠져나온다
            return {"ok": True, "seconds": 15}

        def ui_reboot() -> dict:
            """기기를 재부팅한다. polkit 규칙으로 이 사용자에게만 열어 두었다."""
            log.info("화면에서 기기 재부팅을 요청했습니다.")
            if state is not None:
                state.update(status="재부팅하는 중… 약 1분", status_code="rebooting")
            try:
                res = subprocess.run(["systemctl", "reboot"],
                                     capture_output=True, text=True, timeout=15)
            except (OSError, subprocess.SubprocessError) as exc:
                log.error("재부팅 실패: %s", exc)
                return {"ok": False, "error": str(exc)[:120]}
            if res.returncode != 0:
                msg = (res.stderr or "").strip()[:120]
                log.error("재부팅 실패: %s", msg)
                return {"ok": False, "error": msg or "권한이 없어 재부팅하지 못했습니다."}
            return {"ok": True, "seconds": 60}

        # ── 화면에서 MRV 전력 입력 ───────────────────────────────────────────
        # 수질 쪽 콜백과 이름·동작이 겹치지 않게 mrv_ 로 묶는다. 전력 입력이
        # 수질 측정·전송 경로를 건드리는 일이 없어야 한다.

        def _mrv_push_meters(result: dict) -> None:
            """받아 온 목록을 화면이 볼 수 있게 옮긴다. 성공했을 때만 갈아 끼운다."""
            if result.get("ok"):
                # 계측기마다 "이 장비가 직전 지침을 들고 있나" 를 함께 넘긴다.
                # 화면이 첫 지침인지 아닌지를 정확히 말할 수 있어야 한다 —
                # 매번 "첫 지침입니다" 라고 적으면 아무도 읽지 않게 된다.
                items = []
                for m in (result.get("items") or []):
                    row = dict(m)
                    row["has_prev"] = mrv_lasts.has_reading(row["id"])
                    items.append(row)
                mrv_meters_holder["items"] = items
                mrv_meters_holder["error"] = None
                # 0건을 받아도 "받았다" 다. 홀더가 비었는지로 이것을 대신 판정하면
                # 계측기가 없는 사이트에서 "사라진 계측기" 경고가 영영 뜨지 않는다.
                mrv_meters_holder["got"] = True
            else:
                mrv_meters_holder["error"] = result.get("error")
            if state is not None:
                state.update(mrv_meters=list(mrv_meters_holder["items"]),
                             mrv_recent=mrv_recent_rows(
                                 mrv_meters_holder["items"], mrv_lasts),
                             **_mrv_visible_state())

        def ui_mrv_meters() -> dict:
            """전력 화면을 열 때 목록을 갱신한다.

            설정 파일에 계측기 목록을 적어 두지 않는 이유: 운영자가 웹에서
            계측기를 하나 더 등록한 날 장비는 그것을 모르고, 지워진 id 로 계속
            보내면 그 건들이 조용히 거부된다.
            """
            result = mrv_fetch_meters(mrv_base, mrv_auth["key"])
            _mrv_push_meters(result)
            vis = _mrv_visible_state()
            return {
                "ok": bool(result.get("ok")),
                "error": result.get("error"),
                "code": result.get("code"),
                # 거르개와 무관하게 **전부** 보낸다. 거르는 것은 화면의 일이다.
                "items": list(mrv_meters_holder["items"]),
                "visible": vis["mrv_visible"],
                "missing": vis["mrv_meters_missing"],
                "clock_ok": mrv_clock_ok(),
                # 작업자가 "지금 내가 넣는 값이 무엇으로 기록되는가" 를 보고 알도록
                # 화면에 넘긴다. 화면은 이것을 **보여만** 주고 되돌려 보내지 않는다.
                "basis": mrv_basis,
                "pending": mrv_store.pending() if mrv_store is not None else 0,
                "blocked": mrv_rejected.count_confirmed(),
                "blocked_reason": mrv_rejected.reason() or None,
            }

        def ui_mrv_visible(payload: dict) -> dict:
            """화면에서 고른 "이 장비가 읽을 계측기" 를 적용하고 파일에 남긴다.

            ui_save_sensors 와 같은 모양이다 — 화면이 보낸 것을 검사한 뒤 먼저
            적용하고, 파일 저장 실패는 알리되 이번 세션은 살려 둔다.

            **고를 수 있는 것은 서버가 준 목록 안의 id 뿐이다**(화면과 같은 규칙:
            ui_mrv_power 의 known). 목록이 아직 없을 때 저장을 받아 주면 낡은
            id 가 설정 파일에 굳어 "고른 계측기가 사라졌다" 경고가 영구히 뜬다.
            빈 목록은 정상 입력이고 **거르개를 끄는 것**을 뜻한다.

            이 규칙은 그대로 둔다. 목록 밖 id 를 들고 있던 화면이 저장할 길이
            없던 것은 이쪽이 느슨해서가 아니라 화면이 거르지 않고 보냈기
            때문이다 — 지금은 화면이 받는 자리에서 거른다(webui.py mrvVisKeep).
            """
            raw = payload.get("ids")
            if not isinstance(raw, list):
                return {"ok": False, "error": "계측기 목록이 아닙니다",
                        "code": "vis_payload"}
            picks: list[str] = []
            for item in raw:
                mid = str(item or "").strip()[:120]
                if mid and mid not in picks:
                    picks.append(mid)
            if len(picks) > MRV_VISIBLE_MAX:
                # code 를 함께 준다 — 없으면 화면이 번역할 길이 없어 한국어
                # 원문만 뜬다(전력 패널의 pw_err_* 와 같은 규약).
                return {"ok": False, "code": "vis_max", "max": MRV_VISIBLE_MAX,
                        "error": f"한 번에 {MRV_VISIBLE_MAX}대까지만 고를 수 있습니다"}
            known = {m["id"] for m in mrv_meters_holder["items"]}
            # 판정은 **"받은 적이 있는가"** 로 한다. known 이 비었는지로 보면
            # 계측기가 0건인 사이트에서 "목록을 먼저 받아 주세요" 가 영영 뜬다.
            if picks and not mrv_meters_holder["got"]:
                return {"ok": False, "error": "계측기 목록을 먼저 받아 주세요",
                        "code": "no_meters"}
            unknown = [p for p in picks if p not in known]
            if unknown:
                return {"ok": False, "error": "목록에 없는 계측기입니다",
                        "code": "unknown_meter", "unknown": unknown}

            mrv_visible["ids"] = picks
            saved = save_mrv_visible_meters(args.config, picks)
            if state is not None:
                state.update(**_mrv_visible_state())
            log.info("화면에 띄울 계측기를 %s (파일 저장 %s)",
                     f"{len(picks)}대로 골랐습니다" if picks else "전부로 되돌렸습니다",
                     saved)
            return {"ok": True, "saved": saved, "visible": list(picks)}

        def ui_mrv_pair_start() -> dict:
            if mrv_pairing["active"]:
                return {"ok": True}
            mrv_pairing["active"] = True
            if state is not None:
                state.update(mrv_pairing=True, mrv_pair_code=None, mrv_pair_error=None)

            def worker() -> None:
                try:
                    key = mrv_run_pairing(
                        mrv_base, serial_no, args.config, state,
                        should_stop=lambda: stop or not mrv_pairing["active"],
                        on_linked=_mrv_linked,
                    )
                    if key:
                        # 연결 직후 목록을 받아 둔다. 전력 화면을 열었을 때
                        # 빈 목록이 먼저 보이면 "등록하라" 는 안내가 거짓이 된다.
                        _mrv_push_meters(mrv_fetch_meters(mrv_base, key))
                finally:
                    mrv_pairing["active"] = False
                    # 오류가 적혀 있으면 **화면을 닫지 않는다.** 여기서
                    # mrv_pairing 을 내리면 webui 의 오류·만료 분기(d.mrv_pairing
                    # 이 참일 때만 보인다)가 영영 보이지 않아, 회선이 끊긴 장비에서
                    # [코드 받기] 가 아무 반응 없이 되돌아간다. 사람이 [닫기] 나
                    # [다시 시도] 를 누를 때까지 사유를 띄워 둔다.
                    if state is not None and not mrv_auth["key"] \
                            and not state.snapshot().get("mrv_pair_error"):
                        state.update(mrv_pairing=False)

            threading.Thread(target=worker, daemon=True).start()
            return {"ok": True}

        def _mrv_linked(key: str, site_id: str) -> None:
            mrv_auth["key"] = key
            mrv_auth["site"] = site_id
            if state is not None:
                state.update(mrv_linked=True, mrv_site_id=site_id or None)

        def ui_mrv_pair_cancel() -> dict:
            mrv_pairing["active"] = False
            if state is not None:
                state.update(mrv_pairing=False, mrv_pair_code=None, mrv_pair_error=None)
            return {"ok": True}

        def ui_mrv_unlink() -> dict:
            """MRV 연결만 끊는다. 수질 연결(device_key)은 건드리지 않는다.

            보관해 둔 전력 입력은 지우지 않는다 — 같은 사이트에 다시 연결하면
            그대로 올라가야 하고, 사람이 적은 값을 장비가 조용히 버리면 안 된다.
            """
            mrv_auth["key"] = ""
            mrv_auth["site"] = ""
            saved = save_mrv_api_key(args.config, "", "")
            mrv_meters_holder["items"] = []
            mrv_meters_holder["error"] = None
            # 연결을 끊었으면 **목록을 모르는 상태로 되돌린다.** got 를 True 로
            # 남겨 두면 고른 id 전부가 "사라졌다" 로 보여, 연결되지 않은 장비에
            # 빨간 경고가 상시 뜬다(그 경고가 가리키는 고르기 화면은 연결되지
            # 않은 동안 열 수도 없다).
            mrv_meters_holder["got"] = False
            if state is not None:
                # 고른 계측기는 지우지 않는다 — 같은 사이트에 다시 연결하면
                # 그대로 쓰여야 한다. 다른 사이트로 연결했다면 그 id 들이
                # 목록에 없게 되고, 화면이 그 사실을 알린다.
                state.update(mrv_linked=False, mrv_site_id=None, mrv_meters=[],
                             mrv_pairing=False, mrv_pair_code=None, mrv_pair_error=None,
                             **_mrv_visible_state())
            log.info("화면에서 MRV 연결을 해제했습니다(파일 저장 %s).", saved)
            return {"ok": True, "saved": saved}

        def ui_mrv_discard() -> dict:
            """거부로 확정된 보관 행을 사람의 확인을 받아 치운다.

            계측기가 지워졌거나 다른 사이트로 재페어링한 뒤라면 그 행은 몇 번을
            올려도 들어가지 않고 큐만 막는다. 그렇다고 장비가 조용히 버릴 수는
            없으므로, **확정된 행만** 사람이 눌렀을 때 지운다. 아직 확정되지 않은
            행(재시도 중)은 손대지 않는다.
            """
            ids = mrv_rejected.ids()
            if not ids or mrv_store is None:
                return {"ok": False, "dropped": 0}
            mrv_store.drop(ids)
            for row_id in ids:
                mrv_rejected.forget(row_id)
            pending = mrv_store.pending()
            log.warning("거부로 확정된 전력 보관분 %d건을 화면에서 치웠습니다.", len(ids))
            if state is not None:
                state.update(mrv_pending=pending,
                             mrv_last=f"거부된 {len(ids)}건을 치웠습니다 ({time.strftime('%H:%M')})",
                             **_mrv_blocked_state())
            return {"ok": True, "dropped": len(ids), "pending": pending}

        def ui_mrv_power(payload: dict) -> dict:
            """화면에서 넣은 전력 한 건을 올린다.

            ⑤ 계측기는 **목록에 있는 것만** 받는다. 등록되지 않은 id 로 보내면
            서버가 스코프 밖으로 거부하고, 운영자는 "저장했는데 KPI 가 안 변한다"
            를 겪는다. 화면에 직접 입력 칸이 없으니 여기 걸리는 일은 목록이
            낡았을 때뿐인데, 그 때는 다시 받으라고 알려 주는 편이 맞다.
            """
            meter_id = str(payload.get("meter_id") or "")
            kind = str(payload.get("kind") or "")
            known = {m["id"] for m in mrv_meters_holder["items"]}
            if not known:
                return {"ok": False, "error": "계측기 목록을 먼저 받아 주세요",
                        "code": "no_meters"}
            if meter_id not in known:
                return {"ok": False, "error": "목록에 없는 계측기입니다",
                        "code": "unknown_meter"}

            # 자료유형은 **화면이 보낸 값을 쓰지 않는다** — 이 단말이 무엇을 받는
            # 창구인지는 설정 파일이 정한다(mrv_parse_basis 머리말). 화면이 고를 수
            # 있게 하면 한 번의 오터치가 실측·계산값을 뒤바꾸고 흔적을 남기지 않는다.
            result = mrv_submit_power(
                mrv_base, mrv_auth["key"], meter_id, payload.get("value"), kind,
                mrv_lasts, mrv_store, mrv_basis,
            )
            pending = mrv_store.pending() if mrv_store is not None else 0
            result["pending"] = pending
            result["blocked"] = mrv_rejected.count_confirmed()
            # 지침을 한 번 넣었으면 다음 입력은 첫 지침이 아니다. 목록을 다시
            # 받기 전에도 화면이 맞는 말을 하도록 여기서 고쳐 준다.
            if kind == "cumulative_kwh" and (result.get("ok") or result.get("queued")):
                for m in mrv_meters_holder["items"]:
                    if m["id"] == meter_id:
                        m["has_prev"] = True
                if state is not None:
                    state.update(mrv_meters=list(mrv_meters_holder["items"]))
            if state is not None:
                label = next((m["label"] for m in mrv_meters_holder["items"]
                              if m["id"] == meter_id), meter_id)
                if result.get("ok"):
                    line = f"{label} 전송 완료 ({time.strftime('%H:%M')})"
                elif result.get("queued"):
                    line = f"{label} 보관 — 회선 복구 시 전송 ({time.strftime('%H:%M')})"
                else:
                    line = f"{label} 전송 실패 — {result.get('error') or ''}"
                state.update(mrv_last=line, mrv_pending=pending,
                             mrv_clock_ok=mrv_clock_ok(),
                             mrv_today=mrv_lasts.today(),
                             mrv_recent=mrv_recent_rows(
                                 mrv_meters_holder["items"], mrv_lasts))
            log.info("전력 수기 입력: %s %s %s → %s", meter_id, payload.get("value"),
                     kind, "전송" if result.get("ok") else
                     ("보관" if result.get("queued") else "거부"))
            return result

        def ui_set_lang(lang: str) -> bool:
            """화면 언어를 바꾼다. 화면은 이미 즉시 반영하므로, 여기선 파일에
            남겨 재부팅 후에도 유지되게 한다. 파일 저장이 실패해도 이번 세션은
            반영된 상태이므로 True 를 돌려준다(웹페이지 언어와 같은 4종만 허용)."""
            if lang not in ("ko", "en", "vi", "id"):
                return False
            lang_holder["lang"] = lang
            saved = save_language(args.config, lang)
            log.info("화면 언어를 바꿨습니다: %s (파일 저장 %s)", lang, saved)
            return True

        def ui_mode() -> dict:
            return {"mode": mode_holder["mode"],
                    "ec_mode": ec_holder["mode"], "ec_unit": ec_holder["unit"]}

        # ── 무선 센서 ([설정] → [무선 센서]) ─────────────────────────────────
        wl = None
        if wireless_mod is not None:
            wl = wireless_mod.Wireless(
                cfg.get("wireless", "devices", fallback=str(wireless_mod.DEFAULT_DEVICES)),
                _wl_dir if not (_wl_dir := cfg.get("environment", "dir", fallback="") or FIELD_DATA_DIR)
                .startswith("/home/") else FIELD_DATA_DIR,     # ProtectHome — 위 수집기 폴더와 같은 규칙
                cfg.get("wireless", "mqtt_host", fallback="127.0.0.1"),
                cfg.getint("wireless", "mqtt_port", fallback=1883),
                cfg.get("wireless", "base_topic", fallback="zigbee2mqtt"),
            )

        def ui_wireless() -> dict:
            if wl is None:
                return {"ok": False, "error": "무선 센서 모듈이 없습니다"}
            snap = wl.snapshot()
            snap.update(ok=True, env_on=env_on, power_on=power_on)
            return snap

        def _wl_name_ok(name) -> bool:
            return isinstance(name, str) and 0 < len(name) <= 64 and not any(c in name for c in "/#+")

        def ui_wireless_action(action: str, body: dict) -> dict:
            if wl is None:
                return {"ok": False, "error": "무선 센서 모듈이 없습니다"}
            if action == "permit":
                return wl.permit(120 if body.get("on", True) else 0)
            # 투야 블루투스 — 화면에서 투야 IoT 열쇠를 넣어 센서를 가져오고 등록한다.
            if action == "ble_fetch":
                aid, sec = body.get("access_id", ""), body.get("access_secret", "")
                if not isinstance(aid, str) or not isinstance(sec, str):
                    return {"ok": False, "error": "요청이 올바르지 않습니다"}
                r = wl.ble_fetch(aid, sec, bool(body.get("remember", True)))
                log.info("화면에서 투야 블루투스 기기를 가져왔습니다: %s", {k: v for k, v in r.items() if k != "error"} or r)
                return r
            if action == "ble_add":
                dev, zone = body.get("id"), body.get("zone")
                if not isinstance(dev, str) or not isinstance(zone, str):
                    return {"ok": False, "error": "요청이 올바르지 않습니다"}
                r = wl.ble_add(dev, zone)
                log.info("화면에서 블루투스 센서를 등록했습니다: %s → %s", dev, r)
                return r
            if action == "ble_remove":
                sid = body.get("sensor_id")
                if not isinstance(sid, str):
                    return {"ok": False, "error": "요청이 올바르지 않습니다"}
                r = wl.ble_remove(sid)
                log.info("화면에서 블루투스 센서를 뺐습니다: %s → %s", sid, r)
                return r
            if action == "ble_forget":
                return wl.ble_forget()
            if action == "register" and body.get("rf"):
                model, ident, kind, zone = body.get("model"), body.get("id", ""), body.get("kind"), body.get("zone")
                if not all(isinstance(v, str) for v in (model, ident, kind, zone)):
                    return {"ok": False, "error": "요청이 올바르지 않습니다"}
                r = wl.register_rf(model, ident, kind, zone, str(body.get("note") or ""))
                log.info("화면에서 433MHz 센서를 등록했습니다: %s/%s → %s", model, ident, r)
                return r
            if action == "remove" and body.get("rf"):
                key = body.get("key")
                if not isinstance(key, str) or not 0 < len(key) <= 60:
                    return {"ok": False, "error": "요청이 올바르지 않습니다"}
                r = wl.remove_rf(key)
                log.info("화면에서 433MHz 센서를 뺐습니다: %s → %s", key, r)
                return r
            if action == "register" and body.get("eco"):
                key, kind, zone = body.get("key"), body.get("kind", ""), body.get("zone")
                passkey = body.get("passkey", "")
                if not all(isinstance(v, str) for v in (key, kind, zone, passkey)) or not 0 < len(key) <= 20:
                    return {"ok": False, "error": "요청이 올바르지 않습니다"}
                r = wl.register_eco(key, kind, zone, passkey, str(body.get("note") or ""))
                log.info("화면에서 에코윗 센서를 등록했습니다: %s → %s", key, r)
                return r
            if action == "remove" and body.get("eco"):
                key = body.get("key")
                if not isinstance(key, str) or not 0 < len(key) <= 20:
                    return {"ok": False, "error": "요청이 올바르지 않습니다"}
                r = wl.remove_eco(key)
                log.info("화면에서 에코윗 센서를 뺐습니다: %s → %s", key, r)
                return r
            if action == "register":
                name, kind, zone = body.get("name"), body.get("kind"), body.get("zone")
                if not _wl_name_ok(name) or not isinstance(kind, str) or not isinstance(zone, str):
                    return {"ok": False, "error": "요청이 올바르지 않습니다"}
                r = wl.register(name, kind, zone, str(body.get("note") or ""))
                log.info("화면에서 무선 센서를 등록했습니다: %s → %s", name, r)
                return r
            if action == "remove":
                name = body.get("name")
                if not _wl_name_ok(name):
                    return {"ok": False, "error": "요청이 올바르지 않습니다"}
                r = wl.remove(name)
                log.info("화면에서 무선 센서를 뺐습니다: %s → %s", name, r)
                return r
            if action == "enable":
                # 환경·기상(그리고 차단기가 있으면 전력) 표시를 켠다. 설정은 시작할 때만 읽으므로
                # 저장한 뒤 프로그램을 다시 시작한다(약 15초).
                ok = save_section_value(args.config, "environment", "enabled", "true")
                if body.get("power"):
                    ok = save_section_value(args.config, "power", "enabled", "true") and ok
                if not ok:
                    return {"ok": False, "error": "설정 파일에 쓰지 못했습니다"}
                return ui_restart()
            return {"ok": False, "error": "모르는 요청입니다"}

        def ui_set_power_type(sensor_id: str, kind: str) -> dict:
            """화면에서 고른 회로 종류를 적용하고 [power_circuits] 에 남긴다."""
            sid = (sensor_id or "").strip().upper()
            if field_env_mod is None or not field_env_mod.CIRCUIT_ID_RE.match(sid):
                return {"ok": False, "error": "회로 이름이 올바르지 않습니다"}
            if kind not in field_env_mod.POWER_TYPES:
                return {"ok": False, "error": "모르는 종류입니다"}
            power_types[sid] = kind          # 파일 저장이 실패해도 지금 화면은 따른다
            saved = field_env_mod.save_power_type(args.config, sid, kind)
            log.info("화면에서 전력 회로 종류를 바꿨습니다: %s → %s (파일 저장 %s)", sid, kind, saved)
            return {"ok": True, "saved": saved, "id": sid, "type": kind}

        def ui_power_control(body: dict) -> dict:
            """[켜기]/[끄기]·시간 지정·예약 규칙. 응답에 새 제어 상태를 실어 화면이 바로 그린다."""
            if pctl is None:
                return {"ok": False, "error": "전력 제어가 꺼져 있습니다([power] enabled·control)"}
            sid, action = body.get("id"), body.get("action")
            if not isinstance(sid, str) or not field_env_mod or not field_env_mod.CIRCUIT_ID_RE.match(sid):
                return {"ok": False, "error": "회로 이름이 올바르지 않습니다"}
            if action == "set":
                mins = body.get("minutes")
                if mins is not None and (not isinstance(mins, int) or isinstance(mins, bool)):
                    return {"ok": False, "error": "시간이 올바르지 않습니다"}
                r = pctl.manual(sid, bool(body.get("on")), mins)
            elif action == "rule":
                r = pctl.set_rule(sid, body.get("rule"))
            elif action == "auto":
                r = pctl.clear_override(sid)
            else:
                return {"ok": False, "error": "모르는 요청입니다"}
            r["control"] = pctl.snapshot()
            return r

        def ui_set_mode(mode: str) -> dict:
            """장비 모드를 바꾼다. 화면은 다음 갱신(/api/state)에서 즉시 따라온다.

            스마트팜으로 바꿀 때 EC 센서가 염도를 재고 있으면 전도도(mS/cm)로
            돌린다 — 양액에서 염도 환산값은 뜻이 없다. 사람이 [센서 설정] 에서
            다시 바꿀 수 있으므로 강제가 아니라 기본값 교정이다. 양식장으로
            돌아갈 때는 손대지 않는다(민물·기수에서 전도도로 쓰는 양식장도 있다).
            """
            _modes = modes_mod.MODES if modes_mod is not None else ("shrimp", "agriculture")
            if mode not in _modes:
                return {"ok": False, "error": "모드는 " + " · ".join(_modes) + " 가운데 하나입니다"}
            mode_holder["mode"] = mode
            ec_changed = False
            if mode == "agriculture" and ec_holder["mode"] == "salinity":
                ec_holder["mode"] = "conductivity"
                ec_holder["unit"] = "ms"
                ec_changed = True
            # 파일 저장이 실패해도 지금 화면에서는 동작해야 하므로 먼저 적용한다.
            if state is not None:
                state.update(mode=mode, ec_unit=ec_holder["unit"])
            saved = save_mode(args.config, mode)
            if saved and ec_changed:
                save_ec_mode(args.config, ec_holder["mode"], ec_holder["unit"])
            log.info("화면에서 장비 모드를 바꿨습니다: %s (EC %s/%s, 파일 저장 %s)",
                     mode, ec_holder["mode"], ec_holder["unit"], saved)
            return {"ok": True, "saved": saved, "mode": mode,
                    "ec_mode": ec_holder["mode"], "ec_unit": ec_holder["unit"]}

        # 에디션에 따라 화면만 고른다. 두 serve 는 같은 시그니처·같은 엔드포인트다
        # (webui_amp 는 webui.serve 에 페이지만 갈아 끼우고, 안 쓰는 콜백은 넘기지 않는다).
        ui_mod, ui_extra = webui, {}
        if brand["edition"] == "amp" and webui_amp is not None:
            ui_mod, ui_extra = webui_amp, {"brand": brand}
        ui_mod.serve(
            state,
            cfg.getint("webui", "port", fallback=8080),
            on_pair_start=start_pairing,
            on_pair_cancel=cancel_pairing,
            on_unlink=unlink_account,
            history=hist,
            on_scan=ui_scan,
            on_test=ui_test,
            on_save_sensors=ui_save_sensors,
            on_set_id=ui_set_id,
            on_auto=ui_auto,
            get_sensors=ui_sensors,
            get_wifi=ui_wifi_status,
            on_wifi_scan=ui_wifi_scan,
            on_wifi_connect=ui_wifi_connect,
            language=lang_holder["lang"],
            get_lang=lambda: lang_holder["lang"],
            on_set_lang=ui_set_lang,
            on_restart=ui_restart,
            on_reboot=ui_reboot,
            get_calibration=ui_calibration,
            on_save_calibration=ui_save_calibration,
            get_nutrient=ui_nutrient,
            on_save_nutrient=ui_save_nutrient,
            on_mrv_pair_start=ui_mrv_pair_start,
            on_mrv_pair_cancel=ui_mrv_pair_cancel,
            on_mrv_unlink=ui_mrv_unlink,
            get_mrv_meters=ui_mrv_meters,
            on_mrv_visible=ui_mrv_visible,
            on_mrv_power=ui_mrv_power,
            on_mrv_discard=ui_mrv_discard,
            mode=mode_holder["mode"],
            get_mode=ui_mode,
            on_set_mode=ui_set_mode,
            on_set_power_type=ui_set_power_type,
            on_power_control=ui_power_control,
            get_wireless=ui_wireless,
            on_wireless=ui_wireless_action,
            **ui_extra,
        )
        state.update(serial=serial_no, linked=bool(auth["key"]), status="센서 확인 중",
                     status_code="checking",
                     # 고객센터 번호 — 기본판 [연결 정보]·[기기 정보] 창이 적는다(비면 숨김).
                     # AMP판 화면은 같은 값을 serve(brand=…) 로 받는다.
                     support_phone=brand.get("support_phone", ""),
                     version=VERSION, ec_unit=ec_holder["unit"],
                     mrv_linked=bool(mrv_auth["key"]),
                     mrv_site_id=mrv_auth["site"] or None,
                     mrv_pending=mrv_store.pending() if mrv_store is not None else 0,
                     mrv_clock_ok=mrv_clock_ok(),
                     mrv_today=mrv_lasts.today(),
                     # 이 단말이 넣는 값의 자료유형. 화면이 입력·확인·결과에 적는다.
                     mrv_basis=mrv_basis,
                     # MRV 안내에 적을 주소. 수질 페어링만 채우는 pair_url 을 쓰면
                     # [server] endpoint 가 다른 호스트인 장비에서 틀린 주소를
                     # 안내한다 — MRV 창구의 호스트를 그대로 적는다.
                     mrv_pair_url=_host_of(mrv_base),
                     **_mrv_blocked_state(),
                     **_mrv_visible_state(),
                     mode=mode_holder["mode"],
                     # [센서 설정]에서 켜 둔 것의 목록. MRV 모드 화면은 이 목록에 수질 센서가
                     # 있는지로 수질 칸을 보일지 정한다. 판정 기준은 **설정에 켜 둔 센서가
                     # 있는가** 다 — 지금 값이 읽히는가가 아니다. 값으로 정하면 센서가
                     # 고장난 순간 칸이 사라져, 고장이 화면에서 사라지는 것으로 보인다.
                     sensors_on=sensors_on_list())

        # 이미 연결된 장비라면 계측기 목록을 미리 받아 둔다. 시작을 네트워크에
        # 매달 수 없으므로 뒤에서 받는다 — 목록이 늦게 와도 측정은 이미 돈다.
        if mrv_auth["key"]:
            threading.Thread(
                target=lambda: _mrv_push_meters(
                    mrv_fetch_meters(mrv_base, mrv_auth["key"])),
                daemon=True,
            ).start()

    # 이미 연결된 기기라면 어느 계정·수조에 붙어 있는지 확인해 화면에 남긴다.
    if auth["key"] and state is not None:
        info = fetch_device_info(endpoint, auth["key"])
        if info and not info.get("error"):
            state.update(
                linked=True,
                account=info.get("account"),
                tank=info.get("tank_name"),
                farm=info.get("farm_name"),
            )

    if not auth["key"]:
        log.info("기기 키가 없습니다 — 측정은 계속하고, 화면의 '기기 연결' 버튼으로 연결하세요.")

    # 인터넷이 끊긴 동안의 값을 모아 두는 저장소.
    # 회선이 돌아오면 끊겼던 시점부터 순서대로 다시 올린다.
    store = None
    if buffer_mod is not None and cfg.getboolean("buffer", "enabled", fallback=True):
        store = buffer_mod.Buffer(
            cfg.get("buffer", "path", fallback="/var/lib/shrimp365/queue.db")
            if cfg.has_section("buffer") else "/var/lib/shrimp365/queue.db",
            cfg.getint("buffer", "max_rows", fallback=buffer_mod.DEFAULT_MAX_ROWS)
            if cfg.has_section("buffer") else buffer_mod.DEFAULT_MAX_ROWS,
        )
        if not store.available:
            store = None

    flush_batch = cfg.getint("buffer", "flush_batch", fallback=40) if cfg.has_section("buffer") else 40

    # 전력 보관분 재전송 — 수질 flush 와 **독립**인 별 루프다.
    #
    # 수질 flush 는 측정 주기마다 측정 루프 안에서 돈다. 전력을 그 안에 얹으면
    # 측정 주기(기본 60초)에 묶이고, 더 나쁘게는 수질 전송이 실패해 멈춘 날
    # 전력도 함께 멈춘다. 사람이 적은 지침이 기계값 때문에 발이 묶여서는 안 된다.
    def mrv_flush_loop() -> None:
        while not stop:
            for _ in range(MRV_FLUSH_INTERVAL_S):
                if stop:
                    return
                time.sleep(1)
            if mrv_store is None or not mrv_auth["key"] or not mrv_store.pending():
                continue
            before = mrv_rejected.count_confirmed()
            sent = mrv_flush(mrv_store, mrv_base, mrv_auth["key"],
                             MRV_FLUSH_BATCH, _stopped_global, mrv_lasts,
                             mrv_rejected, mrv_basis)
            blocked = mrv_rejected.count_confirmed()
            if state is not None and (sent or blocked != before):
                # "전송 완료" 는 **서버가 받은 건수**만 적는다. 거부로 멈췄으면
                # 그 사실과 사유를 함께 올려 화면이 치울 수 있게 한다.
                line = (f"보관분 {sent}건 전송 완료 ({time.strftime('%H:%M')})" if sent
                        else f"보관분 전송 중단 — {mrv_rejected.reason() or '서버가 받지 않았습니다'}")
                state.update(mrv_pending=mrv_store.pending(), mrv_last=line,
                             mrv_today=mrv_lasts.today(), **_mrv_blocked_state())
            if sent:
                log.info("보관해 둔 전력 입력 %d건을 전송했습니다.", sent)

    threading.Thread(target=mrv_flush_loop, daemon=True).start()

    client = ModbusClient(port, baudrate)
    client_holder["client"] = client
    last_values: dict[str, float] = {}
    status_line = ""
    # 화면용 상태 코드와 숫자. 문장은 화면이 화면 언어로 만든다(webui.State 참고).
    status_code: str | None = None
    status_args: dict = {}

    # 추세 판정 결과를 들고 있는다. 매 측정마다 나흘치를 다시 훑지 않기 위함이고,
    # 그 사이에도 권고는 이 결과를 재료로 계속 나간다.
    analysis: dict = {"at": 0.0, "rows": [], "anomalies": []}
    advices: list[dict] = []

    if pctl is not None:
        pctl.start()
        # 웹에서 켜고 끄기·예약 — 서버 명령함을 15초마다 묻는다(power_remote.py). [power] remote = false 로 끈다.
        if (power_remote_mod is not None and not args.dry_run
                and cfg.getboolean("power", "remote", fallback=True)):
            def _remote_req(url: str, key: str, payload: dict) -> tuple[int, dict]:
                try:
                    status, data = http_request("POST", url, json.dumps(payload).encode(), {
                        "Content-Type": "application/json", "X-Device-Key": key}, 8.0)
                except NetError:
                    return 0, {}
                return status, _json_or_empty(data)

            power_remote_mod.RemotePower(
                pctl, lambda: _api_base(endpoint) + "/api/sensors/power", lambda: auth["key"], _remote_req,
            ).start()
    while not stop:
        started = time.monotonic()

        with serial_lock:
            # 수질 센서를 모두 끈 장비는 RS-485 선을 열지 않는다(변환기가 아예 없을 수 있다).
            values, errors = (read_all(client, dict(enabled), ec_to_ppm, ec_holder["mode"])
                              if enabled else ({}, {}))
            raw_holder.clear()
            raw_holder.update(values)          # 보정 전 값을 화면이 볼 수 있게 남긴다
            values = apply_calibration(values, cal_holder)
        if pctl is not None:
            pctl.set_interval(interval_holder["seconds"])  # 화면에서 측정 간격을 바꿀 수 있다
            pctl.observe_do(values.get("do_level"))     # 산소량 연동·산소 부족 강제 켜기 (보정한 값)

        # 환경·기상 — 켜 둔 장비만. 수질 센서가 죽어도 화면에는 띄우고, 읽기가
        # 실패해도 수질 측정·전송은 그대로 간다.
        env = None
        if field_env is not None and env_on:
            try:
                env = field_env.read()
            except Exception as exc:  # noqa: BLE001
                log.warning("환경·기상 값 읽기 실패: %s", exc)
                env = {}
            # 센서별 그래프용 이력 — 수질 센서가 죽어도 남긴다(5분에 한 번, history.ENV_EVERY_S).
            if hist is not None and env:
                hist.record_env(env)
        # [무선 센서] 에 등록한 것 — 아직 아무것도 안 보낸 차단기·밸브도 '수신 대기' 로 화면에 둔다.
        registered: dict = {}
        if field_env is not None and _wl_devices is not None:
            try:
                registered = wireless_mod.read_registered(_wl_devices)
            except Exception as exc:  # noqa: BLE001 — 등록 목록을 못 읽어도 값은 띄운다
                log.debug("무선 센서 등록 목록을 읽지 못했습니다: %s", exc)

        def _registered(prefix: str) -> list[str]:
            return [c.get("sensor_id") or n for n, c in registered.items() if str(c.get("kind", "")).startswith(prefix)]

        # 관수 밸브 — 밸브로 등록했거나 수집 파일에 밸브 값이 있을 때만(없으면 None, 화면·전송 모두 건너뛴다).
        irrigation = None
        if field_env is not None:
            try:
                irrigation = field_env_mod.read_irrigation(field_env, expected=_registered("valve")) or None
            except Exception as exc:  # noqa: BLE001
                log.warning("관수 밸브 읽기 실패: %s", exc)

        # 전력 회로 — 켜 둔 장비만. 값이 없으면 빈 목록(화면이 점검 안내를 띄운다).
        power = None
        if field_env is not None and power_on:
            try:
                circuits = field_env.read_power(dict(power_types), expected=_registered("breaker"))  # 화면 스레드가 고치는 중일 수 있어 복사본
            except Exception as exc:  # noqa: BLE001
                log.warning("전력 회로 읽기 실패: %s", exc)
                circuits = []
            power = {"circuits": circuits, **field_env_mod.power_summary(circuits)}
            if pctl is not None:
                pctl.observe(circuits)
                power["control"] = pctl.snapshot()

        # 수질 센서가 하나도 안 읽혀도 환경·기상·전력 값이 있으면 그것은 보낸다 — 꽂지 않은 pH 센서
        # 하나 때문에 기상값까지 서버에 안 가면 안 된다. 못 읽은 사유(err_*)는 함께 실려 간다.
        side = bool((env and env_upload and field_env_mod.payload_values(env))
                    or (power and power_upload and power["circuits"])
                    or (irrigation and field_env_mod.payload_irrigation(irrigation)))
        if not values and enabled and not side:
            log.error("읽은 값이 없습니다. 배선·전원·슬레이브 ID를 확인하세요. %s", errors)
            status_line = "SENSOR ERROR"
            status_code, status_args = "sensor_error", {}
            nutrient = None          # 값이 없으면 양액 안내도 띄우지 않는다
            advices = []             # 못 잰 값으로 설비를 돌리라고 할 수는 없다
        else:
            if values:
                stored = {k: v for k, v in values.items() if k in STORED_FIELDS}
                extra = {k: v for k, v in values.items() if k not in STORED_FIELDS}
                log.info("측정 %s%s", stored, f" (참고 {extra})" if extra else "")

                last_values = values
                if hist is not None:
                    hist.record(values)

                # 양액 보충량 — 켜져 있고 전도도가 있을 때만. 화면이 이 값을 띄운다.
                # MRV 단말에서는 띄우지 않는다 — 그 화면 앞에 선 사람은 계량기를 읽으러
                # 온 사람이다(modes.shows_nutrient).
                nutrient = (nutrient_plan(values.get("conductivity"),
                                          values.get("temperature"), nut_holder)
                            if modes_mod is None or modes_mod.shows_nutrient(mode_holder["mode"])
                            else None)

                # 이상징후와 설비 운전 권고 — 통신과 무관하게 장비 안에서 끝낸다.
                #
                # 둘의 주기를 나눈 이유: 용존산소가 기준을 깬 순간의 안내가 몇 분
                # 늦으면 안내가 아니다. 반대로 "나흘째 하락" 은 1분마다 다시 셀 일이
                # 아니다. 그래서 권고는 매 측정, 추세는 ANALYSIS_INTERVAL_S 마다 본다.
                # 설비 운전 권고 — MRV 단말에서는 끈다. 수질을 보고 설비를 돌릴 사람이
                # 그 화면 앞에 없다(modes.shows_advice). 스마트팜에서 비우는 판단은
                # advice.py 안에 있다 — 여기서 또 끄지 않는다.
                if advice_mod is not None and (modes_mod is None
                                               or modes_mod.shows_advice(mode_holder["mode"])):
                    now_s = time.time()
                    if (anomaly_mod is not None and hist is not None
                            and now_s - analysis["at"] >= ANALYSIS_INTERVAL_S):
                        try:
                            analysis["rows"] = hist.recent(ANALYSIS_WINDOW_H)
                            analysis["anomalies"] = anomaly_mod.detect(analysis["rows"])
                        except Exception as exc:  # noqa: BLE001 — 판정이 수집을 막으면 안 된다
                            log.warning("이상탐지 실패: %s", exc)
                            analysis["anomalies"] = []
                        analysis["at"] = now_s
                    try:
                        # 스마트팜 모드면 양액 관리를 켜지 않았어도 농업 판정이다 — 화면의
                        # 색(webui bandOf)도 같은 조건이다. 새우 설비 권고를 띄우지 않는다.
                        advices = advice_mod.recommend(
                            values, analysis["anomalies"], analysis["rows"],
                            nutrient is not None or mode_holder["mode"] == "agriculture")
                    except Exception as exc:  # noqa: BLE001
                        log.warning("운전 권고 실패: %s", exc)
                        advices = []
                    if advices:
                        log.info("운전 권고 %s", [a["code"] for a in advices])
                else:
                    advices = []
            else:
                # 수질 센서를 하나도 켜지 않은 장비(환경·기상만 쓰는 노지, 기계실 MRV 단말) —
                # 잴 것이 없을 뿐 오류가 아니다. 실행 중에 모두 끈 경우 이전 수질 값·이상징후가
                # 화면(LCD)과 전송에 남지 않게 비운다.
                nutrient = None
                advices = []
                last_values = {}
                analysis["anomalies"] = []

            if args.dry_run:
                print(json.dumps(values, ensure_ascii=False, indent=2))
                status_line = "dry-run " + time.strftime("%H:%M")
                status_code, status_args = "dry_run", {"at": time.strftime("%H:%M")}
            else:
                recorded_at = time.strftime("%Y-%m-%dT%H:%M:%S%z") or None
                # sensors_on 을 맨 앞에 — 서버는 마지막 수신값을 앞에서부터 48칸만 남긴다.
                payload = {"sensors_on": ",".join(sensors_on_list()),
                           **values, "serial": serial_no, "firmware": f"pi-{VERSION}"}
                # 못 읽은 센서의 사유를 함께 보낸다. 값만 빼고 보내면 웹은
                # "왜 없는지" 를 알 길이 없어, 현장에 가 봐야만 원인을 안다.
                # 서버는 이 값을 기기 카드의 마지막 수신값에 그대로 남긴다.
                for _k, _why in errors.items():
                    payload[f"err_{_k}"] = str(_why)[:60]
                # 양액 요약(nut_*) — 계산이 있을 때만. 웹 양액 상태 카드가 쓴다.
                payload.update(nutrient_payload(nutrient, nut_holder))
                # 환경·기상 값 — 칸 이름이 곧 서버 칸 이름이다(air_temp, humidity, ...).
                # 수질 값과 같은 줄로 올려 웹 그래프가 한 시간축을 쓴다.
                if env and env_upload:
                    payload.update(field_env_mod.payload_values(env))
                    # 센서가 여러 대인 칸은 한 대 한 대의 값도 — 웹 카드에서 칸을 누르면 펼쳐 본다.
                    if time.time() - env_each_sent["at"] >= 300:
                        each = field_env_mod.payload_each(env)
                        if each:
                            payload["env_each"] = each
                            env_each_sent["at"] = time.time()
                # 전력 회로 — 5분마다. 차단기가 과열 중이면 매번(휴대폰 알림이 늦으면 안 된다).
                if power and power_upload and power["circuits"]:
                    due = time.time() - power_sent["at"] >= power_every_s
                    # 수질도 환경 값도 없는 장비(전력만)는 매번 — 아니면 그 사이 전송이 비어
                    # 마지막 수신 시각이 5분을 넘겨 웹 관제에서 오프라인으로 깜빡인다.
                    alone = not values and not (env and env_upload and field_env_mod.payload_values(env))
                    if due or power["level"] or alone:
                        circuits_out = field_env_mod.payload_power(power["circuits"])
                        if circuits_out:
                            payload["power"] = circuits_out
                            power_sent["at"] = time.time()

                # 관수 밸브 — 5분마다, 또는 열림·닫힘이 바뀌었을 때 바로.
                if irrigation:
                    irr_out = field_env_mod.payload_irrigation(irrigation)
                    states = {v["id"]: v["state"] for v in irr_out}
                    if irr_out and (time.time() - irr_sent["at"] >= power_every_s or states != irr_sent["states"]):
                        payload["irrigation"] = irr_out
                        irr_sent.update(at=time.time(), states=states)

                # 추세 이상징후를 함께 올린다. 장비 화면에만 뜨면 새벽에 아무도
                # 못 보므로, 서버가 이것으로 알림을 만들어 휴대폰까지 보낸다.
                # 임계값을 깨기 전에 잡는 것이 이 판정의 존재 이유인데, 그 결과가
                # 관리자에게 닿지 않으면 반쪽이다.
                if anomaly_mod is not None and analysis["anomalies"]:
                    payload["ai_anomaly"] = anomaly_mod.payload_field(analysis["anomalies"])

                # 수질 센서 없이 쓰는 장비인데 환경·전력 값도 아직 없으면 보낼 것이 없다
                # (서버가 빈 줄을 거절하고, 보관함에 빈 줄이 쌓인다).
                nothing = (not values and "power" not in payload and "irrigation" not in payload
                           and not (env and env_upload and field_env_mod.payload_values(env)))
                if nothing:
                    status_line = "waiting " + time.strftime("%H:%M")
                    status_code, status_args = "waiting", {"at": time.strftime("%H:%M")}
                elif not auth["key"]:
                    # 연결되지 않은 장비도 계측기로는 그대로 쓸 수 있어야 한다.
                    # 값은 모아 두었다가 연결되는 순간 한꺼번에 올린다.
                    if store is not None:
                        store.append(payload, recorded_at)
                    status_line, status_args = _with_pending("미연결 — 측정만", store)
                    status_code = "unlinked"
                else:
                    ok, detail = post(endpoint, auth["key"], payload)
                    if ok:
                        log.info("전송 완료")
                        net_fail["count"] = 0
                        status_line = "sent " + time.strftime("%H:%M")
                        status_code, status_args = "sent", {"at": time.strftime("%H:%M")}
                        # 회선이 살아 있는 지금이 밀린 것을 비울 기회다.
                        sent = flush_buffer(store, endpoint, auth["key"], flush_batch, _stopped_global)
                        if sent:
                            log.info("보관해 둔 %d건을 마저 전송했습니다.", sent)
                            status_line = f"sent +{sent} " + time.strftime("%H:%M")
                            status_args = {"at": time.strftime("%H:%M"), "sent": sent}
                    else:
                        # 네트워크가 끊겨도 프로세스는 살아 있어야 한다.
                        # 값은 버리지 않고 저장해 두었다가 다음에 올린다.
                        log.error("전송 실패 — %s", detail)
                        if store is not None and not rejected_for_good(detail):
                            store.append(payload, recorded_at)
                        status_line, status_args = _with_pending("SEND FAIL", store)
                        status_code = "send_fail"

                        # 무인 복구 — 연달아 실패하면 무선이 끊긴 채 안 돌아온
                        # 것일 수 있다. 사람이 현장에 가지 않아도 되게 직접 깨운다.
                        # 회선 문제일 때만 시도한다(HTTP 응답이 온 경우는 서버 쪽
                        # 문제라 무선을 흔들어 봐야 소용없다).
                        net_fail["count"] += 1
                        if (wifi_mod is not None
                                and detail.startswith("연결 실패")
                                and net_fail["count"] >= 3
                                and net_fail["count"] % 3 == 0):
                            log.warning("전송이 %d회 연속 실패 — Wi‑Fi 재연결을 시도합니다.",
                                        net_fail["count"])
                            try:
                                wifi_mod.kick()
                            except Exception as exc:  # noqa: BLE001 — 복구 시도가 수집을 막으면 안 된다
                                log.warning("Wi‑Fi 재연결 시도 실패: %s", exc)

        if state is not None:
            # 화면의 "AI 모드" 표시가 기대는 근거. 켜졌다고 쓰려면 실제로 돌고 있어야
            # 하므로, 모듈 셋이 다 있고 이력까지 읽히는 경우에만 켜진 것으로 본다.
            ai_state = {
                "enabled": (advice_mod is not None and anomaly_mod is not None
                            and hist is not None),
                "window_h": ANALYSIS_WINDOW_H,
                "interval_s": ANALYSIS_INTERVAL_S,
                "samples": len(analysis["rows"]),
                "at": (time.strftime("%H:%M", time.localtime(analysis["at"]))
                       if analysis["at"] else None),
            }
            state.update(
                values=last_values,
                sensors_on=sensors_on_list(),
                env=env,
                power=power,
                irrigation=irrigation,
                nutrient=nutrient,
                advice=advices,
                anomalies=analysis["anomalies"],
                ai=ai_state,
                status=status_line,
                status_code=status_code,
                status_args=status_args,
                errors=errors,
                linked=bool(auth["key"]),
                pending=store.pending() if store is not None else 0,
                # 무인 장비라 며칠씩 아무도 안 볼 수 있다. 시각만 있으면
                # 화면의 값이 오늘 것인지 지난주 것인지 구분되지 않는다.
                updated_at=time.strftime("%Y-%m-%d %H:%M:%S"),
                # 전력은 독립 경로다. 미전송 건수와 시계 상태를 따로 알린다 —
                # 수질이 잘 올라가는 중에도 전력만 밀려 있을 수 있다.
                mrv_linked=bool(mrv_auth["key"]),
                mrv_pending=mrv_store.pending() if mrv_store is not None else 0,
                mrv_clock_ok=mrv_clock_ok(),
                mrv_today=mrv_lasts.today(),
                mrv_recent=mrv_recent_rows(mrv_meters_holder["items"], mrv_lasts),
                mode=mode_holder["mode"],
            )

        if screen is not None:
            _render(screen, last_values, lcd_columns, lcd_rows, status_line, 0)

        if args.once:
            break

        # 측정은 interval 마다지만 화면은 그동안에도 페이지를 넘겨야 한다.
        elapsed = time.monotonic() - started
        remaining = int(max(0.0, interval_holder["seconds"] - elapsed))
        for tick in range(remaining):
            if stop:
                break
            if screen is not None and page_seconds > 0 and tick % page_seconds == 0:
                _render(screen, last_values, lcd_columns, lcd_rows, status_line, tick // page_seconds)
            if state is not None and tick % 5 == 0:
                state.update(linked=bool(auth["key"]))
            time.sleep(1)

    client.close()
    if store is not None:
        store.close()
    if mrv_store is not None:
        mrv_store.close()
    if hist is not None:
        hist.close()
    if screen is not None:
        screen.close()
    log.info("종료")
    return 0


if __name__ == "__main__":
    sys.exit(main())
