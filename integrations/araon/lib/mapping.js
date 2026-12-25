'use strict';
// 연동 설정 — 아라온실 장치를 Farm365 베드(기기 키)에 잇는다.
//
// 기기 키(X-Device-Key)는 비밀이다. 설정 파일에는 키 값이 아니라 키를 담은 환경변수 이름만 적는다.
const fs = require('node:fs');
const { METRICS } = require('./normalize');
const { parseFacilityCodes, FacilityConfigError } = require('./facility');

const ENV_NAME = /^[A-Z_][A-Z0-9_]{0,63}$/;
const DEVICE_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;

class MappingError extends Error {}

/**
 * @param {object} raw  설정 JSON
 * @param {Record<string,string|undefined>} env
 */
function parseMapping(raw, env = process.env) {
  if (!raw || typeof raw !== 'object') throw new MappingError('설정이 JSON 객체가 아닙니다.');
  const url = String(raw.farm365_url || '').replace(/\/+$/, '');
  let parsed;
  try { parsed = new URL(url); } catch { throw new MappingError('farm365_url 이 올바른 주소가 아닙니다.'); }
  const local = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  if (parsed.protocol !== 'https:' && !(local && parsed.protocol === 'http:')) {
    throw new MappingError('farm365_url 은 https 여야 합니다(기기 키가 평문으로 나가지 않게).');
  }
  // 주소에 계정·비밀번호를 넣으면 설정 파일과 화면에 그대로 남는다.
  if (parsed.username || parsed.password) throw new MappingError('farm365_url 에 계정이나 비밀번호를 넣지 마세요.');
  const intervalS = raw.interval_s === undefined ? 60 : raw.interval_s;
  if (!Number.isInteger(intervalS) || intervalS < 1) throw new MappingError('interval_s 는 1 이상의 정수(초)입니다.');

  const devices = new Map();
  const claimed = new Map(); // "키 환경변수|칸" → 아라온실 장치
  for (const [device, spec] of Object.entries(raw.devices || {})) {
    if (!DEVICE_RE.test(device)) throw new MappingError(`장치 이름이 올바르지 않습니다: ${device}`);
    const keyEnv = spec && spec.key_env;
    if (!ENV_NAME.test(String(keyEnv || ''))) throw new MappingError(`${device}: key_env 는 환경변수 이름(대문자·숫자·밑줄)입니다.`);
    const metrics = spec.metrics === undefined ? Object.keys(METRICS) : spec.metrics;
    if (!Array.isArray(metrics) || metrics.some(m => !Object.prototype.hasOwnProperty.call(METRICS, m))) {
      throw new MappingError(`${device}: metrics 는 ${Object.keys(METRICS).join(', ')} 중에서 고릅니다.`);
    }
    // 두 장치가 같은 베드의 같은 칸을 채우면 같은 시각 값이 서로 덮어쓴다 — 설정 단계에서 막는다.
    for (const m of metrics) {
      const slot = `${keyEnv}|${METRICS[m].field}`;
      if (claimed.has(slot)) {
        throw new MappingError(`${device} 와 ${claimed.get(slot)} 가 같은 Farm365 기기(${keyEnv})의 ${METRICS[m].field} 칸을 함께 채웁니다.`);
      }
      claimed.set(slot, device);
    }
    devices.set(device, { keyEnv, metrics: new Set(metrics) });
  }
  if (devices.size === 0) throw new MappingError('devices 가 비었습니다.');

  const missing = [...new Set([...devices.values()].map(d => d.keyEnv))].filter(k => !env[k]);
  const live = raw.live && typeof raw.live === 'object' ? raw.live : {};
  const topics = Array.isArray(live.topics) ? live.topics.map(String).filter(t => !t.startsWith('(')) : [];
  let facility;
  try {
    facility = parseFacilityCodes(live.facility, (d, m) => devices.has(d) && devices.get(d).metrics.has(m));
  } catch (e) {
    if (e instanceof FacilityConfigError) throw new MappingError(e.message);
    throw e;
  }
  if (facility.length && intervalS % 60 !== 0) throw new MappingError('시설 상태를 쓸 때 interval_s 는 60 의 배수입니다(분 시계로 뽑기 때문).');
  return { url, intervalS, devices, missingKeys: missing, topics, facility, keyOf: (keyEnv) => env[keyEnv] };
}

function loadMapping(path, env = process.env) {
  let raw;
  try { raw = JSON.parse(fs.readFileSync(path, 'utf8')); }
  catch (e) { throw new MappingError(`설정 파일을 읽지 못했습니다: ${e.message}`); }
  return parseMapping(raw, env);
}

/** 검사를 통과한 설정을 저장용 JSON 으로 — 아는 칸만 남긴다(설정 화면이 보낸 군더더기·비밀이 파일에 남지 않게). */
function mappingToRaw(m) {
  return {
    farm365_url: m.url,
    interval_s: m.intervalS,
    devices: Object.fromEntries([...m.devices].map(([d, s]) => [d, { key_env: s.keyEnv, metrics: [...s.metrics] }])),
    live: {
      facility: m.facility.map(c => ({ facility: c.facility, code: c.code, device: c.device, metric: c.metric, ...(c.scale === 1 ? {} : { scale: c.scale }) })),
      topics: [...m.topics],
    },
  };
}

module.exports = { parseMapping, loadMapping, mappingToRaw, MappingError, ENV_NAME };
