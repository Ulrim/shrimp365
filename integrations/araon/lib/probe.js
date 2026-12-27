'use strict';
// 연결 시험 한 번 — 저장된 키로 Farm365 에 물어 어느 농장·베드에 붙는지 본다(GET /api/sensors/data). 측정값은 보내지 않는다.
// 설정 화면의 ⑤ 연결 시험과, 코드로 연결한 직후의 확인이 함께 쓴다.
const { maskSecrets } = require('./logger');
const { ENDPOINT } = require('./sender');

const clip = v => (typeof v === 'string' ? v.slice(0, 80) : null);

/**
 * @param {{fetchImpl:Function, url:string, keyEnv:string, key:string|undefined, signal?:AbortSignal, secrets?:string[]}} o
 * @returns {Promise<object>} {key_env, ok, …} — 기기 키 값은 들어가지 않는다. 던지지 않는다(시한은 signal.aborted 로 알린다).
 */
async function probeDevice({ fetchImpl, url, keyEnv, key, signal, secrets = [] }) {
  if (!key) return { key_env: keyEnv, ok: false, reason: 'no_key', message: '기기 키가 없습니다.' };
  try {
    const res = await fetchImpl(url + ENDPOINT, {
      method: 'GET', headers: { 'X-Device-Key': key }, redirect: 'manual', ...(signal ? { signal } : {}),
    });
    let json = null;
    try { json = JSON.parse((await res.text()).slice(0, 4000)); } catch { /* JSON 이 아닌 답 */ }
    if (res.ok && json && typeof json === 'object') {
      // 아는 칸만 옮긴다 — 서버가 무엇을 더 보내든 화면으로 넘기지 않는다.
      return { key_env: keyEnv, ok: true, status: res.status, device_name: clip(json.device_name), active: json.active !== false,
        tank_name: clip(json.tank_name), farm_name: clip(json.farm_name), account: clip(json.account) };
    }
    const [reason, message] =
      res.status === 401 || res.status === 403 ? ['key_rejected', 'Farm365 가 이 기기 키를 받지 않습니다. 키를 다시 확인하세요.']
        : res.status === 429 ? ['rate_limited', '요청이 너무 잦습니다. 1분 뒤 다시 해 보세요.']
          : res.status >= 300 && res.status < 400 ? ['redirect', '주소가 다른 곳으로 넘어갑니다. 최종 주소를 적으세요.']
            : res.status >= 500 ? ['server_error', 'Farm365 서버 오류입니다. 잠시 뒤 다시 해 보세요.']
              : ['unexpected', 'Farm365 가 예상과 다른 답을 했습니다. 주소를 확인하세요.'];
    return { key_env: keyEnv, ok: false, status: res.status, reason, message };
  } catch (e) {
    if (signal && signal.aborted) return { key_env: keyEnv, ok: false, reason: 'network', late: true, message: 'Farm365 에 닿지 못했습니다: 시한 안에 답이 없습니다.' };
    return { key_env: keyEnv, ok: false, reason: 'network', message: `Farm365 에 닿지 못했습니다: ${maskSecrets(e && e.message ? e.message : '통신 오류', [key, ...secrets]).slice(0, 200)}` };
  }
}

module.exports = { probeDevice, clip };
