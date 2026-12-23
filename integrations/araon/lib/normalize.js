'use strict';
// 아라온실 쪽 측정 한 건을 정규화한다 — 컬리버 오월리 808 오프라인 시험(analyze.py)의 규칙과 같다.
// 아라온실 원본·전용 라이브러리는 쓰지 않는다. 항목·단위 표는 컬리버 검토용 자체 형식이며
// 아라온실 공식 메시지 규격이 아니다(공식 규격은 아직 확보하지 못했다).

/** 항목 → 단위와 Farm365 수신 칸(app/api/sensors/data). range 는 Farm365 가 받는 범위와 같다. */
const METRICS = Object.freeze({
  ppfd: { unit: 'umol/m2/s', field: 'ppfd', range: [0, 3000] },        // lib/env-params.ts ppfd
  flow: { unit: 'L/min', field: 'flow_rate', range: [0, 1000] },        // 순환 유량
  water_temp: { unit: 'degC', field: 'temperature', range: [-5, 60] },  // 양액 수온
});

const DEVICE_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
// 시차가 반드시 붙은 ISO 8601. 시차 없는 시각은 어느 나라 시각인지 몰라 받지 않는다.
const ISO_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})$/;

class RecordError extends Error {
  constructor(reason) { super(reason); this.reason = reason; }
}

const FUTURE_SLACK_MS = 5 * 60_000;
let now = () => Date.now();
/** 시험에서 시계를 바꿀 때만 쓴다. */
function setClock(fn) { now = fn || (() => Date.now()); }

function sameWallClock(stamp, timeMs) {
  const m = stamp.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?.*?(Z|([+-])(\d{2}):?(\d{2}))$/);
  if (!m) return false;
  const offMin = m[7] === 'Z' ? 0 : (m[8] === '-' ? -1 : 1) * (Number(m[9]) * 60 + Number(m[10]));
  const local = new Date(timeMs + offMin * 60_000);
  return local.getUTCFullYear() === Number(m[1]) && local.getUTCMonth() + 1 === Number(m[2]) &&
    local.getUTCDate() === Number(m[3]) && local.getUTCHours() === Number(m[4]) &&
    local.getUTCMinutes() === Number(m[5]) && local.getUTCSeconds() === Number(m[6] || 0);
}

function str(v) { return typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : ''; }

/**
 * @param {{time:string, device:string, metric:string, unit:string, value:string|number}} rec
 * @returns {{timeMs:number, time:string, device:string, metric:string, unit:string, value:number}}
 */
function normalize(rec) {
  if (!rec || typeof rec !== 'object') throw new RecordError('columns');
  const stamp = str(rec.time), device = str(rec.device), metric = str(rec.metric), unit = str(rec.unit);
  const raw = rec.value;
  if (!DEVICE_RE.test(device)) throw new RecordError('device');
  if (!Object.prototype.hasOwnProperty.call(METRICS, metric) || METRICS[metric].unit !== unit) {
    throw new RecordError('unit_or_metric');
  }
  if (!ISO_WITH_ZONE.test(stamp)) throw new RecordError('time');
  const timeMs = Date.parse(stamp);
  if (!Number.isFinite(timeMs)) throw new RecordError('time');
  // 2월 30일·24시처럼 형식만 맞고 없는 시각은 Date 가 다음 날로 넘겨 버린다 — 적힌 그대로인지 되짚는다.
  if (!sameWallClock(stamp, timeMs)) throw new RecordError('time');
  // Farm365 는 미래 시각을 받은 시각으로 바꿔 저장한다. 장비 시계·시차가 틀린 것이니 먼저 거른다.
  if (timeMs > now() + FUTURE_SLACK_MS) throw new RecordError('future_time');
  // 문자열 숫자만 허용 — 빈 문자열·'0x10'·'1e'처럼 Number() 가 관대하게 받는 것을 막는다.
  const text = typeof raw === 'number' ? String(raw) : str(raw);
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(text)) throw new RecordError('value');
  const value = Number(text);
  if (!Number.isFinite(value) || (metric === 'ppfd' && value < 0)) throw new RecordError('value');
  return { timeMs, time: new Date(timeMs).toISOString(), device, metric, unit, value };
}

module.exports = { METRICS, normalize, RecordError, setClock };
