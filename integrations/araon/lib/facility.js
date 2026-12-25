'use strict';
// 아라온실 시설 상태 메시지 → 컬리버 기록 형식.
//
// 아라온실 2.2.0 시설 관리 서비스(ag.system.facility)는 3초마다 시설별로
//   토픽 facility/{시설ID}/status, 내용 {"<시설코드>": 값, ...}
// 을 발행한다(공개 대상 코드만, 숫자 코드는 숫자·값이 없으면 null). 구독에는 앱 manifest 의
// ag.webapp.facility.STATUS 권한이 필요하다. 근거: AGEdgeServer 2.2.0
// workspace/ag.system.facility/services/manager-facility.js notifyStatus·getValueById,
// modules/services/broker.js onAuthorizeSubscribe.
//
// 3초마다 오는 값을 그대로 다 올리면 같은 분에 값이 20개씩 겹친다. 코드별 마지막 값만 들고 있다가
// 분 시계가 올 때 그 분 시각으로 한 건씩 만든다. 너무 오래된 값(기본 30초)은 쓰지 않는다 —
// 장치가 끊겼는데 마지막 값을 계속 보내면 멀쩡해 보이기 때문이다.

const FACILITY_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
// 항목코드 또는 항목코드_위치코드 (예: CIDT, CIDT_Q1). 개발 가이드라인 6.2.1 의 '임시 항목 코드'는
// 중·소분류에 영소문자를 쓰므로(예: ECrhhd) 소문자도 받는다. 대분류(앞 두 글자)는 대문자다.
const CODE = /^[A-Z]{2}[A-Za-z0-9]*(_[A-Za-z0-9]+)?$/;
const STATUS_TOPIC = /^facility\/([^/]+)\/status$/;

class FacilityConfigError extends Error {}

/**
 * @param {unknown} list  mapping.live.facility — [{facility, code, device, metric}]
 * @param {(device:string, metric:string)=>boolean} known  설정의 devices 에 있는 장치·항목인지
 */
function parseFacilityCodes(list, known) {
  if (list === undefined) return [];
  if (!Array.isArray(list)) throw new FacilityConfigError('live.facility 는 배열입니다.');
  const seen = new Set();
  const slots = new Set();
  return list.map((c, i) => {
    const at = `live.facility[${i}]`;
    if (!c || typeof c !== 'object') throw new FacilityConfigError(`${at}: 객체가 아닙니다.`);
    const facility = String(c.facility ?? '');
    const code = String(c.code ?? '');
    const device = String(c.device ?? '');
    const metric = String(c.metric ?? '');
    // 시설코드 단위가 Farm365 단위와 다를 때 곱할 값(예: 유량 L/h → L/min 은 1/60).
    const scale = c.scale === undefined ? 1 : c.scale;
    if (typeof scale !== 'number' || !Number.isFinite(scale) || scale <= 0) throw new FacilityConfigError(`${at}: scale 은 0 보다 큰 숫자입니다.`);
    if (!FACILITY_ID.test(facility)) throw new FacilityConfigError(`${at}: facility(시설 ID)가 올바르지 않습니다: ${facility}`);
    if (!CODE.test(code)) throw new FacilityConfigError(`${at}: code(시설코드)가 올바르지 않습니다: ${code}`);
    if (!known(device, metric)) throw new FacilityConfigError(`${at}: ${device}/${metric} 이 devices 설정에 없습니다.`);
    const key = `${facility}/${code}`;
    if (seen.has(key)) throw new FacilityConfigError(`${at}: ${key} 가 두 번 나옵니다.`);
    seen.add(key);
    const slot = `${device}/${metric}`;
    if (slots.has(slot)) throw new FacilityConfigError(`${at}: ${slot} 를 두 시설코드가 함께 채웁니다.`);
    slots.add(slot);
    return { facility, code, device, metric, scale };
  });
}

class FacilitySampler {
  /**
   * @param {{facility:string, code:string, device:string, metric:string}[]} codes
   * @param {{maxAgeMs?:number}} [o]
   */
  constructor(codes, { maxAgeMs = 30_000 } = {}) {
    this.codes = codes;
    this.maxAgeMs = maxAgeMs;
    this.byFacility = new Map();   // 시설 ID → [{code, device, metric}]
    for (const c of codes) {
      if (!this.byFacility.has(c.facility)) this.byFacility.set(c.facility, []);
      this.byFacility.get(c.facility).push(c);
    }
    this.latest = new Map();       // "시설/코드" → {value, at}
    this.state = { messages: 0, ignored: 0, stale: 0, missing: 0 };
  }

  /**
   * 설정을 다시 읽었을 때 — 앞선 뽑기가 들고 있던 마지막 값을 이어받는다. 시설·코드·장치·항목·배율이 그대로인 코드만
   * (하나라도 바뀌었으면 그 값은 새 설정의 값이 아니다). 값이 오래됐는지는 뽑을 때 그대로 본다.
   * @param {FacilitySampler} prev
   */
  adopt(prev) {
    const same = new Set(prev.codes.map(c => JSON.stringify([c.facility, c.code, c.device, c.metric, c.scale])));
    for (const c of this.codes) {
      const k = `${c.facility}/${c.code}`;
      if (same.has(JSON.stringify([c.facility, c.code, c.device, c.metric, c.scale])) && prev.latest.has(k) && !this.latest.has(k)) {
        this.latest.set(k, prev.latest.get(k));
      }
    }
  }

  /** 구독할 토픽 — 설정에 나온 시설만(와일드카드로 남의 시설까지 받지 않는다). */
  topics() {
    return [...this.byFacility.keys()].map(f => `facility/${f}/status`);
  }

  /** 상태 메시지 한 건. 설정에 없는 시설·코드는 버린다. @returns {boolean} 이 시설의 메시지였는지 */
  onStatus(topic, payload, nowMs = Date.now()) {
    const m = STATUS_TOPIC.exec(topic);
    const wanted = m && this.byFacility.get(m[1]);
    if (!wanted) return false;
    this.state.messages++;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) { this.state.ignored++; return true; }
    for (const c of wanted) {
      if (!Object.prototype.hasOwnProperty.call(payload, c.code)) continue;
      const v = payload[c.code];
      // 값이 없으면(null) 마지막 값을 지운다 — 끊긴 센서의 옛 값이 남지 않게.
      if (v === null || v === undefined || v === '') { this.latest.delete(`${c.facility}/${c.code}`); continue; }
      // 숫자와 숫자 문자열만 — Number(true) 가 1 이 되는 것처럼 엉뚱한 값을 받지 않게.
      const num = typeof v === 'number' ? v : (typeof v === 'string' && /^\s*[+-]?(\d+(\.\d*)?|\.\d+)\s*$/.test(v) ? Number(v) : NaN);
      if (!Number.isFinite(num)) continue;
      this.latest.set(`${c.facility}/${c.code}`, { value: num * c.scale, at: nowMs });
    }
    return true;
  }

  /**
   * 분 시계가 왔을 때 — 그 구간 시작 시각으로 기록을 만든다.
   * @returns {{time:string, device:string, metric:string, unit:string, value:number}[]}
   */
  sample(nowMs, intervalS, units, slotMs = Math.floor(nowMs / (intervalS * 1000)) * intervalS * 1000) {
    const time = new Date(slotMs).toISOString();
    const out = [];
    for (const c of this.codes) {
      const v = this.latest.get(`${c.facility}/${c.code}`);
      if (!v) { this.state.missing++; continue; }
      if (nowMs - v.at > this.maxAgeMs) { this.state.stale++; continue; }
      out.push({ time, device: c.device, metric: c.metric, unit: units[c.metric], value: v.value });
    }
    return out;
  }
}

module.exports = { FacilitySampler, parseFacilityCodes, FacilityConfigError, STATUS_TOPIC };
