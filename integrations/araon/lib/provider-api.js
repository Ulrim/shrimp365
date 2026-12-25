'use strict';
// 엣지 앱 설정 화면이 부르는 서비스 API — 아라온실 프레임워크와 무관한 순수 처리기(시험 대상).
// edge-app/services/bridge.js 가 provider 에 얇게 잇는다.
//
// 이 API 는 앱 키를 아는 호출자면 부를 수 있다(로그인 사용자 검사가 없다). 그래서
//  · 기기 키를 돌려주는 경로가 없다(쓰기 전용). 응답은 마지막에 한 번 더 훑어 키 값을 가린다.
//  · Farm365 주소의 호스트를 바꾸면 저장된 키를 지운다 — 주소만 바꿔 키를 남의 서버로 보내게 하지 못하게.
const { parseMapping, mappingToRaw, MappingError, ENV_NAME } = require('./mapping');
const { METRICS } = require('./normalize');
const { readKeys, writeKeys, readMappingRaw, writeMappingRaw } = require('./config-store');
const { maskKnown, maskSecrets } = require('./logger');
const { VERSION, AGENT } = require('./version');
const { ENDPOINT } = require('./sender');

const ROUTES = Object.freeze([
  ['GET', 'status', '연결 상태 조회'],
  ['GET', 'config', '설정 조회(기기 키 값 없음)'],
  ['PUT', 'config', '설정 저장'],
  ['PUT', 'keys', '기기 키 저장(쓰기 전용)'],
  ['POST', 'test', 'Farm365 연결 시험'],
  ['GET', 'diagnostics', 'A/S 진단 묶음'],
]);
const LIMITS = Object.freeze({ bodyBytes: 200_000, devices: 200, facility: 500, topics: 20, keys: 64, testKeys: 20 });
// 기기 키 값: 공백·따옴표·역슬래시 없는 보이는 ASCII 8~200자.
const KEY_VALUE = /^[\x21\x23-\x5B\x5D-\x7E]{8,200}$/;

class ApiError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const bad = (code, message) => new ApiError(400, code, message);

function objectBody(body) {
  let b = body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = null; } }
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw bad('INVALID_BODY', '요청 본문이 JSON 객체가 아닙니다.');
  if (JSON.stringify(b).length > LIMITS.bodyBytes) throw bad('BODY_TOO_LARGE', '요청이 너무 큽니다.');
  return b;
}
function keysOf(ctx) {
  try { return readKeys(ctx.keysPath); } catch { return {}; }
}
function originOf(url) { try { return new URL(String(url)).origin; } catch { return null; } }

function configView(ctx) {
  const stored = readMappingRaw(ctx.mappingPath);
  let keys = {}, keysError = null;
  try { keys = readKeys(ctx.keysPath); } catch (e) { keysError = e.message; }
  let mapping = null, error = stored.error;
  if (stored.raw) {
    try { mapping = mappingToRaw(parseMapping(stored.raw, keys)); }
    catch (e) { error = e instanceof MappingError ? e.message : '설정을 읽지 못했습니다.'; }
  }
  const used = new Set(mapping ? Object.values(mapping.devices).map(d => d.key_env) : []);
  const names = [...new Set([...used, ...Object.keys(keys)])].sort();
  return {
    mapping, mapping_missing: stored.missing, mapping_error: error, keys_error: keysError,
    // 키 값은 싣지 않는다 — 들어 있는지만.
    keys: names.map(n => ({ key_env: n, has_key: !!keys[n], used: used.has(n) })),
    metrics: Object.entries(METRICS).map(([id, m]) => ({ id, unit: m.unit, field: m.field, range: m.range })),
  };
}

const handlers = {
  'GET status': (_b, ctx) => ({ status: 200, body: ctx.bridge.status() }),

  'GET config': (_b, ctx) => ({ status: 200, body: configView(ctx) }),

  'PUT config': (body, ctx) => {
    const b = objectBody(body);
    const raw = b.mapping;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw bad('INVALID_CONFIG', 'mapping 이 없습니다.');
    const live = raw.live && typeof raw.live === 'object' ? raw.live : {};
    if (Object.keys(raw.devices && typeof raw.devices === 'object' ? raw.devices : {}).length > LIMITS.devices) throw bad('INVALID_CONFIG', `장치는 ${LIMITS.devices}개까지입니다.`);
    if (Array.isArray(live.facility) && live.facility.length > LIMITS.facility) throw bad('INVALID_CONFIG', `시설코드는 ${LIMITS.facility}개까지입니다.`);
    if (Array.isArray(live.topics) && (live.topics.length > LIMITS.topics || live.topics.some(t => String(t).length > 200))) throw bad('INVALID_CONFIG', `토픽은 ${LIMITS.topics}개, 200자까지입니다.`);
    if (String(raw.farm365_url || '').length > 300) throw bad('INVALID_CONFIG', 'farm365_url 이 너무 깁니다.');
    let clean;
    // 검사를 통과한 뒤에만 쓴다 — 틀린 설정이 앞선 설정을 덮지 않는다.
    try { clean = mappingToRaw(parseMapping(raw, keysOf(ctx))); }
    catch (e) { throw bad('INVALID_CONFIG', e instanceof MappingError ? e.message : '설정 형식이 올바르지 않습니다.'); }
    // 읽을 것이 없는 설정은 브리지가 시작하지 못한다 — 저장하기 전에 막는다.
    if (clean.live.facility.length === 0 && clean.live.topics.length === 0) throw bad('INVALID_CONFIG', '시설코드 매핑이 한 줄 이상 있어야 합니다.');
    const before = readMappingRaw(ctx.mappingPath).raw;
    const prevOrigin = before ? originOf(before.farm365_url) : null;
    let keysCleared = false;
    if (prevOrigin && prevOrigin !== originOf(clean.farm365_url) && Object.keys(keysOf(ctx)).length) {
      writeKeys(ctx.keysPath, {});
      keysCleared = true;
    }
    writeMappingRaw(ctx.mappingPath, clean);
    const applied = ctx.bridge.reload('settings');
    return { status: 200, body: { ok: true, applied, keys_cleared: keysCleared, config: configView(ctx), status: ctx.bridge.status() } };
  },

  'PUT keys': (body, ctx) => {
    const b = objectBody(body);
    const entries = Object.entries(b);
    if (entries.length === 0) throw bad('INVALID_KEYS', '저장할 키가 없습니다.');
    let keys;
    try { keys = readKeys(ctx.keysPath); }
    catch { keys = {}; }   // 깨진 keys.json 은 새로 쓴다
    for (const [name, value] of entries) {
      if (!ENV_NAME.test(name)) throw bad('INVALID_KEYS', '키 이름은 대문자·숫자·밑줄입니다(예: FARM365_KEY_BED1).');
      if (value === null || value === '') { delete keys[name]; continue; }
      // 오류 문구에 값을 싣지 않는다.
      if (typeof value !== 'string' || !KEY_VALUE.test(value.trim())) throw bad('INVALID_KEYS', `${name}: 키 값은 공백·따옴표 없는 8~200자입니다.`);
      keys[name] = value.trim();
    }
    if (Object.keys(keys).length > LIMITS.keys) throw bad('INVALID_KEYS', `키는 ${LIMITS.keys}개까지입니다.`);
    writeKeys(ctx.keysPath, keys);
    const applied = ctx.bridge.reload('keys');
    return { status: 200, body: { ok: true, applied, keys: configView(ctx).keys } };
  },

  'POST test': async (body, ctx) => {
    const only = body && typeof body === 'object' && typeof body.key_env === 'string' ? body.key_env : null;
    const keys = keysOf(ctx);
    const stored = readMappingRaw(ctx.mappingPath);
    let mapping;
    try { mapping = parseMapping(stored.raw, keys); }
    catch (e) { throw new ApiError(409, 'CONFIG_INVALID', `먼저 설정을 저장하세요: ${e instanceof MappingError ? e.message : '설정 오류'}`); }
    const names = [...new Set([...mapping.devices.values()].map(d => d.keyEnv))].filter(n => !only || n === only).sort().slice(0, LIMITS.testKeys);
    const clip = v => (typeof v === 'string' ? v.slice(0, 80) : null);
    const results = [];
    for (const keyEnv of names) {
      const key = keys[keyEnv];
      if (!key) { results.push({ key_env: keyEnv, ok: false, reason: 'no_key', message: '기기 키가 없습니다.' }); continue; }
      try {
        const res = await ctx.fetchImpl(mapping.url + ENDPOINT, {
          method: 'GET', headers: { 'X-Device-Key': key }, redirect: 'manual', signal: AbortSignal.timeout(10_000),
        });
        let json = null;
        try { json = JSON.parse((await res.text()).slice(0, 4000)); } catch { /* JSON 이 아닌 답 */ }
        if (res.ok && json && typeof json === 'object') {
          // 아는 칸만 옮긴다 — 서버가 무엇을 더 보내든 화면으로 넘기지 않는다.
          results.push({ key_env: keyEnv, ok: true, status: res.status, device_name: clip(json.device_name), active: json.active !== false,
            tank_name: clip(json.tank_name), farm_name: clip(json.farm_name), account: clip(json.account) });
        } else {
          const [reason, message] =
            res.status === 401 || res.status === 403 ? ['key_rejected', 'Farm365 가 이 기기 키를 받지 않습니다. 키를 다시 확인하세요.']
              : res.status === 429 ? ['rate_limited', '요청이 너무 잦습니다. 1분 뒤 다시 해 보세요.']
                : res.status >= 300 && res.status < 400 ? ['redirect', '주소가 다른 곳으로 넘어갑니다. 최종 주소를 적으세요.']
                  : res.status >= 500 ? ['server_error', 'Farm365 서버 오류입니다. 잠시 뒤 다시 해 보세요.']
                    : ['unexpected', 'Farm365 가 예상과 다른 답을 했습니다. 주소를 확인하세요.'];
          results.push({ key_env: keyEnv, ok: false, status: res.status, reason, message });
        }
      } catch (e) {
        results.push({ key_env: keyEnv, ok: false, reason: 'network', message: `Farm365 에 닿지 못했습니다: ${maskSecrets(e && e.message ? e.message : '통신 오류', Object.values(keys)).slice(0, 200)}` });
      }
    }
    return { status: 200, body: { url: mapping.url, tested_at: new Date(ctx.now()).toISOString(), results } };
  },

  'GET diagnostics': (_b, ctx) => ({
    status: 200,
    body: {
      kind: 'farm365-araon-diagnostics', agent: AGENT, version: VERSION,
      generated_at: new Date(ctx.now()).toISOString(),
      runtime: { node: process.version, platform: process.platform, arch: process.arch, uptime_s: Math.round(process.uptime()) },
      status: ctx.bridge.status(),
      config: configView(ctx),
      rejected_recent: ctx.bridge.rejectedSummary(),
      logs: ctx.bridge.logs(),
    },
  }),
};

/**
 * @param {{method:string, path:string, body?:unknown, query?:object}} req
 * @param {{bridge:object|null, mappingPath:string, keysPath:string, fetchImpl?:Function, now?:()=>number}} context
 * @returns {Promise<{status:number, body:object}>}
 */
async function handle(req, context) {
  const ctx = { fetchImpl: fetch, now: () => Date.now(), ...context };
  const method = String(req && req.method || '').toUpperCase();
  const route = String(req && req.path || '').replace(/^\/+|\/+$/g, '');
  let out;
  if (!ROUTES.some(([, p]) => p === route)) out = { status: 404, body: { code: 'NOT_FOUND', message: '없는 경로입니다.' } };
  else if (!handlers[`${method} ${route}`]) out = { status: 405, body: { code: 'METHOD_NOT_ALLOWED', message: '지원하지 않는 메서드입니다.' } };
  else if (!ctx.bridge) out = { status: 503, body: { code: 'BRIDGE_NOT_READY', message: '브리지가 아직 시작되지 않았습니다.' } };
  else {
    try { out = await handlers[`${method} ${route}`](req.body, ctx); }
    catch (e) {
      if (e instanceof ApiError) out = { status: e.status, body: { code: e.code, message: e.message } };
      else {
        if (typeof ctx.bridge.log === 'function') ctx.bridge.log(`설정 API 오류(${method} ${route}): ${e && e.message}`);
        out = { status: 500, body: { code: 'UNEXPECTED_ERROR', message: '처리 중 오류가 났습니다. 진단 묶음의 로그를 확인하세요.' } };
      }
    }
  }
  // 마지막 방어선: 어떤 경로든 응답에 기기 키 값이 섞였으면 가린다.
  try {
    return { status: out.status, body: JSON.parse(maskKnown(JSON.stringify(out.body), Object.values(keysOf(ctx)))) };
  } catch {
    return { status: 500, body: { code: 'UNEXPECTED_ERROR', message: '응답을 만들지 못했습니다.' } };
  }
}

module.exports = { handle, ROUTES, LIMITS, ApiError };
