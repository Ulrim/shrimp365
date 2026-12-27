'use strict';
// 엣지 앱 설정 화면이 부르는 서비스 API — 아라온실 프레임워크와 무관한 순수 처리기(시험 대상).
// edge-app/services/bridge.js 가 provider 에 얇게 잇는다.
//
// 이 API 는 앱 키를 아는 호출자면 부를 수 있다(로그인 사용자 검사가 없다). 그래서
//  · 기기 키를 돌려주는 경로가 없다(쓰기 전용). 응답은 마지막에 한 번 더 훑어 키 값을 가린다.
//  · 코드로 연결(pair/*)도 같다: 화면에는 6자리 코드와 남은 시간만 가고, 연결 비밀과 받은 키는 서비스 안에만 있다(lib/pairing.js).
//  · Farm365 주소의 호스트를 바꾸면 저장된 키를 지운다 — 주소만 바꿔 키를 남의 서버로 보내게 하지 못하게.
//    앞선 주소를 알 수 없을 때(설정 파일이 없거나 깨짐)도 '바뀐 것'으로 보고 지운다. 그래서 키는 설정을
//    저장한 뒤에만 받는다 — 먼저 넣은 키가 첫 저장 때 지워지는 일이 없게.
const { parseMapping, mappingToRaw, MappingError, ENV_NAME } = require('./mapping');
const { METRICS } = require('./normalize');
const { readKeys, writeKeys, readMappingRaw, writeMappingRaw } = require('./config-store');
const { maskKnown } = require('./logger');
const { VERSION, AGENT } = require('./version');
const { probeDevice } = require('./probe');
const { PairingError, KEY_VALUE } = require('./pairing');

const ROUTES = Object.freeze([
  ['GET', 'status', '연결 상태 조회'],
  ['GET', 'config', '설정 조회(기기 키 값 없음)'],
  ['PUT', 'config', '설정 저장'],
  ['PUT', 'keys', '기기 키 저장(쓰기 전용)'],
  ['POST', 'test', 'Farm365 연결 시험'],
  ['POST', 'pair/start', 'Farm365 와 코드로 연결 시작(코드와 남은 시간만 돌려준다)'],
  ['GET', 'pair/status', '코드로 연결 진행 상태'],
  ['POST', 'pair/cancel', '코드로 연결 취소·안내 닫기'],
  ['GET', 'diagnostics', 'A/S 진단 묶음'],
]);
const LIMITS = Object.freeze({ bodyBytes: 200_000, devices: 200, facility: 500, topics: 20, keys: 64, testKeys: 20 });
// 연결 시험 전체에 주는 시간. 설정 화면은 15초, 아라온실 provider 는 30초에 포기한다 — 그보다 먼저 키별 결과를 돌려준다.
const TEST_DEADLINE_MS = 8_000;
// 기기 키 값의 규칙(KEY_VALUE)은 lib/pairing.js 와 함께 쓴다: 공백·따옴표·역슬래시 없는 보이는 ASCII 8~200자.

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
    // 앞선 주소를 모르면(파일 없음·깨짐·주소 칸이 이상함) null 이고, 새 주소와 같을 수 없다 — 키를 지운다.
    const prevOrigin = before ? originOf(before.farm365_url) : null;
    let keysCleared = false;
    if (prevOrigin !== originOf(clean.farm365_url)) {
      // 기다리던 코드 연결도 버린다 — 옛 서버가 내줄 키를 새 서버용으로 저장하지 않는다.
      if (ctx.bridge.pairings) ctx.bridge.pairings.cancelAll('Farm365 주소가 바뀌어 연결을 그만두었습니다. 다시 연결해 주세요.');
      if (Object.keys(keysOf(ctx)).length) {
        writeKeys(ctx.keysPath, {});
        keysCleared = true;
      }
    }
    writeMappingRaw(ctx.mappingPath, clean);
    const applied = ctx.bridge.reload('settings');
    return { status: 200, body: { ok: true, applied, keys_cleared: keysCleared, config: configView(ctx), status: ctx.bridge.status() } };
  },

  'PUT keys': (body, ctx) => {
    const b = objectBody(body);
    const entries = Object.entries(b);
    if (entries.length === 0) throw bad('INVALID_KEYS', '저장할 키가 없습니다.');
    // 키 값은 어느 서버로 갈지 정해진 뒤에만 받는다(지우기는 언제나 된다).
    const target = readMappingRaw(ctx.mappingPath).raw;
    if (!(target && originOf(target.farm365_url)) && entries.some(([, v]) => v !== null && v !== '')) {
      throw new ApiError(409, 'CONFIG_REQUIRED', '먼저 Farm365 주소와 시설코드 매핑을 저장해 주세요(②·④). 그다음에 기기 키를 넣습니다.');
    }
    let keys;
    try { keys = readKeys(ctx.keysPath); }
    catch { keys = {}; }   // 깨진 keys.json 은 새로 쓴다
    for (const [name, value] of entries) {
      if (!ENV_NAME.test(name)) throw bad('INVALID_KEYS', '키 이름은 대문자·숫자·밑줄입니다(예: FARM365_KEY_BED1).');
      if (value === null || value === '') { delete keys[name]; continue; }
      // 오류 문구에 값을 싣지 않는다.
      if (typeof value !== 'string' || !KEY_VALUE.test(value.trim())) throw bad('INVALID_KEYS', `${name}: 키 값은 공백·따옴표 없는 8~200자입니다.`);
      keys[name] = value.trim();
      // 키를 손으로 넣었다 — 같은 이름으로 기다리던 코드 연결은 그만둔다(나중에 승인돼 이 키를 덮지 않게).
      if (ctx.bridge.pairings) ctx.bridge.pairings.cancel(name);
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
    // 키마다 차례로 10초씩 기다리면 Farm365 에 닿지 않을 때(시험 단추를 누르는 바로 그때) 화면이 먼저 포기한다 —
    // 한꺼번에 묻고, 전체에 한 번의 시한을 둔다.
    const limitMs = ctx.testDeadlineMs > 0 ? ctx.testDeadlineMs : TEST_DEADLINE_MS;
    const deadline = AbortSignal.timeout(limitMs);
    const late = keyEnv => ({ key_env: keyEnv, ok: false, reason: 'network', message: `Farm365 에 닿지 못했습니다: ${Math.round(limitMs / 1000)}초 안에 답이 없습니다. 인터넷 연결과 주소를 확인하세요.` });
    // 시한이 지나면 매달린 요청을 기다리지 않고 그 키만 '답 없음'으로 돌려준다.
    const expired = new Promise(resolve => deadline.addEventListener('abort', () => resolve(null), { once: true }));
    const probe = async keyEnv => {
      const r = await probeDevice({ fetchImpl: ctx.fetchImpl, url: mapping.url, keyEnv, key: keys[keyEnv], signal: deadline, secrets: Object.values(keys) });
      return r.late ? late(keyEnv) : r;
    };
    const results = await Promise.all(names.map(keyEnv => Promise.race([probe(keyEnv), expired.then(() => late(keyEnv))])));
    return { status: 200, body: { url: mapping.url, tested_at: new Date(ctx.now()).toISOString(), results } };
  },

  'POST pair/start': async (body, ctx) => {
    const b = objectBody(body);
    // 돌려주는 것은 코드와 남은 시간뿐이다 — 연결 비밀은 서비스 메모리 밖으로 나가지 않는다.
    return { status: 200, body: { ok: true, pairing: await ctx.bridge.pairings.start(b.key_env, { replace: b.replace === true }) } };
  },

  'GET pair/status': (_b, ctx) => ({ status: 200, body: { pairings: ctx.bridge.pairings.view() } }),

  'POST pair/cancel': (body, ctx) => {
    const b = objectBody(body);
    if (typeof b.key_env !== 'string' || !ENV_NAME.test(b.key_env)) throw bad('INVALID_KEYS', '키 이름은 대문자·숫자·밑줄입니다(예: FARM365_KEY_BED1).');
    return { status: 200, body: { ok: true, cancelled: ctx.bridge.pairings.cancel(b.key_env), pairings: ctx.bridge.pairings.view() } };
  },

  'GET diagnostics': (_b, ctx) => ({
    status: 200,
    body: {
      kind: 'farm365-araon-diagnostics', agent: AGENT, version: VERSION,
      generated_at: new Date(ctx.now()).toISOString(),
      runtime: { node: process.version, platform: process.platform, arch: process.arch, uptime_s: Math.round(process.uptime()) },
      status: ctx.bridge.status(),
      config: configView(ctx),
      // 코드로 연결의 진행 상태만(코드·연결 비밀 없음).
      pairings: ctx.bridge.pairings ? ctx.bridge.pairings.view({ withCode: false }) : [],
      rejected_recent: ctx.bridge.rejectedSummary(),
      logs: ctx.bridge.logs(),
    },
  }),
};

/**
 * @param {{method:string, path:string, body?:unknown, query?:object}} req
 * @param {{bridge:object|null, mappingPath:string, keysPath:string, fetchImpl?:Function, now?:()=>number, testDeadlineMs?:number}} context
 * @returns {Promise<{status:number, body:object}>}
 */
async function handle(req, context) {
  const ctx = { fetchImpl: fetch, now: () => Date.now(), ...context };
  const method = String(req && req.method || '').toUpperCase();
  const route = String(req && req.path || '').replace(/^\/+|\/+$/g, '');
  let out;
  if (!ROUTES.some(([, p]) => p === route)) out = { status: 404, body: { code: 'NOT_FOUND', message: '없는 경로입니다.' } };
  else if (!handlers[`${method} ${route}`]) out = { status: 405, body: { code: 'METHOD_NOT_ALLOWED', message: '지원하지 않는 메서드입니다.' } };
  else if (!ctx.bridge || (route.startsWith('pair/') && !ctx.bridge.pairings)) out = { status: 503, body: { code: 'BRIDGE_NOT_READY', message: '브리지가 아직 시작되지 않았습니다.' } };
  else {
    try { out = await handlers[`${method} ${route}`](req.body, ctx); }
    catch (e) {
      if (e instanceof ApiError || e instanceof PairingError) out = { status: e.status, body: { code: e.code, message: e.message } };
      else {
        if (typeof ctx.bridge.log === 'function') ctx.bridge.log(`설정 API 오류(${method} ${route}): ${e && e.message}`);
        out = { status: 500, body: { code: 'UNEXPECTED_ERROR', message: '처리 중 오류가 났습니다. 진단 묶음의 로그를 확인하세요.' } };
      }
    }
  }
  // 마지막 방어선: 어떤 경로든 응답에 기기 키 값이 섞였으면 가린다.
  try {
    const hidden = [...Object.values(keysOf(ctx)), ...(ctx.bridge && ctx.bridge.pairings ? ctx.bridge.pairings.secrets() : [])];
    return { status: out.status, body: JSON.parse(maskKnown(JSON.stringify(out.body), hidden)) };
  } catch {
    return { status: 500, body: { code: 'UNEXPECTED_ERROR', message: '응답을 만들지 못했습니다.' } };
  }
}

module.exports = { handle, ROUTES, LIMITS, ApiError, TEST_DEADLINE_MS };
