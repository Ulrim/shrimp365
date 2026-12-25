'use strict';
// 0.3.0 — 둘째 점검에서 나온 결함의 회귀 시험: 설정·키 저장 뒤 하트비트, 시계가 앞서 있을 때 쌓인 줄,
// 틀린 시각으로 켜졌을 때의 나이 상한, 상한 정리의 장부 다시 쓰기, 꺼 둔 기기의 안내, 매핑 줄 이름표.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const { parseMapping } = require('../lib/mapping');
const { Outbox, flush, AHEAD_HOLD_MAX_MS, SERVER_AHEAD_TOLERANCE_MS } = require('../lib/sender');
const { Gates } = require('../lib/backoff');
const { Health } = require('../lib/health');
const { Bridge } = require('../lib/start');
const { handle } = require('../lib/provider-api');

const ROOT = path.join(__dirname, '..');
const EXAMPLE = JSON.parse(fs.readFileSync(path.join(ROOT, 'mapping.example.json'), 'utf8'));
const KEYS = { FARM365_KEY_BED1: 'key-bed1-AAAAAAAA', FARM365_KEY_BED2: 'key-bed2-BBBBBBBB', FARM365_KEY_BED3: 'key-bed3-CCCCCCCC', FARM365_KEY_BED4: 'key-bed4-DDDDDDDD', FARM365_KEY_TANK: 'key-tank-EEEEEEEE' };
const URL0 = 'https://farm.example';
const BED1 = 'FARM365_KEY_BED1';
const T0 = Date.UTC(2026, 11, 25, 6, 0, 0);
const MIN = 60_000, HOUR = 3600_000, DAY = 86400_000;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'araon-r2-'));
const mappingFor = (keys = KEYS) => parseMapping({ ...EXAMPLE, farm365_url: URL0 }, keys);
const noSleep = async () => {};
const rowAt = (keyEnv, ms, extra = {}) => ({ keyEnv, body: { recorded_at: new Date(ms).toISOString(), source: 'araon', ppfd: 1, ...extra } });
const json = (status, body) => new Response(JSON.stringify(body), { status });
const writeJson = (file, v) => fs.writeFileSync(file, JSON.stringify(v));
const noTimers = { setInterval: () => 1, clearInterval() {}, setTimeout: () => 2, clearTimeout() {} };

class MockConnector extends EventEmitter {
  subscribe() {}
}
/** 벽시계·단조 시계를 손으로 움직이는 브리지. 주기 타이머는 걸지 않는다(시험이 직접 부른다). */
function rig({ wall = T0, fetchImpl, before, heartbeatMs = 300_000 } = {}) {
  const dir = tmp();
  const clock = { wall, mono: 1000 };
  const lines = [];
  writeJson(path.join(dir, 'mapping.json'), { ...EXAMPLE, farm365_url: URL0 });
  writeJson(path.join(dir, 'keys.json'), KEYS);
  if (before) before(dir);
  const bridge = new Bridge(new MockConnector(), {
    mappingPath: path.join(dir, 'mapping.json'), keysPath: path.join(dir, 'keys.json'), statePath: path.join(dir, 'state'),
    log: m => lines.push(m), fetchImpl, sleep: noSleep, timers: noTimers, heartbeatMs,
    now: () => clock.wall, mono: () => clock.mono,
  });
  const adv = ms => { clock.wall += ms; clock.mono += ms; };
  return { dir, bridge, clock, lines, adv, ctx: { bridge, mappingPath: path.join(dir, 'mapping.json'), keysPath: path.join(dir, 'keys.json') } };
}
/** Farm365 모의: 서버 시계(serverNow)보다 5분 넘게 앞선 줄은 받은 시각으로 바꿔 저장한다. 같은 기기·같은 시각은 중복이다. */
function farm({ serverNow, up = () => true, skew = () => 0 }) {
  const got = [], beats = [], stored = new Set();
  const fetchImpl = async (url, o) => {
    if (!up()) throw new Error('down');
    if (url.endsWith('/api/sensors/heartbeat')) { beats.push(o.headers['X-Device-Key']); return json(200, { success: true, active: true, clock_skew_s: skew() }); }
    const body = JSON.parse(o.body);
    const adjusted = Date.parse(body.recorded_at) > serverNow() + SERVER_AHEAD_TOLERANCE_MS;
    const storedAt = adjusted ? new Date(serverNow()).toISOString() : body.recorded_at;
    const id = `${o.headers['X-Device-Key']}|${storedAt}`;
    if (stored.has(id)) { got.push({ key: o.headers['X-Device-Key'], at: body.recorded_at, adjusted, duplicate: true }); return json(200, { success: true, duplicate: true, recorded_at_adjusted: adjusted }); }
    stored.add(id);
    got.push({ key: o.headers['X-Device-Key'], at: body.recorded_at, storedAt, adjusted, duplicate: false });
    return json(200, { success: true, reading_id: `r${got.length}`, recorded_at_adjusted: adjusted });
  };
  return { fetchImpl, got, beats };
}

// ── R6-RT-4 ──────────────────────────────────────────────────────
test('R6-RT-4 — 깨진 설정으로 뜬 뒤 화면에서 설정을, 이어서 키를 저장하면 키를 저장한 바로 그때 하트비트가 나간다', async () => {
  const f = farm({ serverNow: () => T0 });
  const r = rig({ fetchImpl: f.fetchImpl, before: dir => fs.writeFileSync(path.join(dir, 'mapping.json'), '{ broken') });
  r.bridge.begin();
  try {
    assert.equal(r.bridge.status().config_ok, false);
    let res = await handle({ method: 'PUT', path: 'config', body: { mapping: { ...EXAMPLE, farm365_url: URL0 } } }, r.ctx);
    assert.deepEqual([res.body.applied, res.body.keys_cleared], [true, true]);   // 앞선 주소를 몰라 키를 지웠다
    await r.bridge.beating;
    assert.equal(f.beats.length, 0);                                             // 키가 없어 보낼 곳이 없다
    res = await handle({ method: 'PUT', path: 'keys', body: KEYS }, r.ctx);
    assert.equal(res.body.applied, true);
    await r.bridge.beating;
    assert.deepEqual([...f.beats].sort(), Object.values(KEYS).sort());           // 5분 주기를 기다리지 않는다
  } finally { r.bridge.stop(); }
});

test('R6-RT-4 — 하트비트를 보내는 중에 키가 바뀌면 끝난 뒤 새 키로 한 번 더 보낸다', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const beats = [];
  const fetchImpl = async (url, o) => {
    if (!url.endsWith('/api/sensors/heartbeat')) return json(200, { success: true, reading_id: 'r' });
    beats.push(o.headers['X-Device-Key']);
    if (beats.length <= 5) await gate;                                            // 첫 묶음은 매달려 있다
    return json(200, { success: true, active: true, clock_skew_s: 0 });
  };
  const r = rig({ fetchImpl });
  r.bridge.begin();
  try {
    const first = r.bridge.beat();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(beats.length, 5);
    await handle({ method: 'PUT', path: 'keys', body: { FARM365_KEY_BED1: 'key-bed1-NEWNEWNEW' } }, r.ctx);
    assert.equal(beats.includes('key-bed1-NEWNEWNEW'), false);
    release();
    await first;
    assert.equal(beats.filter(k => k === 'key-bed1-NEWNEWNEW').length, 1);
    assert.equal(r.bridge.beating, null);
  } finally { r.bridge.stop(); }
});

// ── 시계가 앞서 있을 때 쌓인 줄 ───────────────────────────────────
test('시계가 1시간 앞서 있을 때 쌓인 줄 — 시계가 고쳐진 뒤 그 키를 막지 않는다: 줄을 잃지 않고 새 줄도 바로 간다', async () => {
  const dir = tmp();
  const outbox = new Outbox(dir);
  // 끊긴 동안 1시간 앞선 시계로 30줄, 시계가 고쳐진 뒤 맞는 시각으로 5줄.
  for (let i = 30; i >= 1; i--) outbox.push([rowAt(BED1, T0 + HOUR - i * MIN)]);
  for (let i = 5; i >= 1; i--) outbox.push([rowAt(BED1, T0 - i * MIN)]);
  const f = farm({ serverNow: () => T0 });
  const gates = new Gates();
  const health = new Health({ now: () => T0, mono: () => 0 });
  const lines = [];
  // 보내기 전: 상태가 '앞선 줄'을 수와 가장 이른 시각으로 알린다.
  let snap = health.snapshot({ outbox, gates, mapping: mappingFor(), hasKey: () => true });
  assert.deepEqual(snap.outbox.ahead, { count: 30, oldest_at: new Date(T0 + HOUR - 30 * MIN).toISOString() });
  assert.equal(snap.keys.find(k => k.key_env === BED1).ahead, 30);
  let wake = 'unset';
  const st = await flush({ outbox, mapping: mappingFor(), fetchImpl: f.fetchImpl, sleep: noSleep, gates, health, now: () => T0, mono: () => 0, log: m => lines.push(m), wake: ms => { wake = ms; } });
  assert.deepEqual(st, { sent: 35, rejected: 0, deferred: 0, more: 0 });
  assert.equal(outbox.read().length, 0);
  assert.equal(f.got.filter(g => g.adjusted).length, 30);                        // Farm365 가 받은 시각으로 저장했다
  assert.deepEqual(f.got.slice(0, 5).map(g => g.adjusted), [false, false, false, false, false]);   // 0.3.1 — 새 줄이 먼저 간다
  assert.equal(wake, null);                                                      // 기다릴 것이 없다
  assert.equal(lines.filter(l => /앞선 줄이 있습니다/.test(l)).length, 1);       // 까닭을 한 번 남긴다
  assert.match(health.lastError.message, /받은 시각으로 저장됩니다/);
  assert.equal(outbox.sent.size, 5);                                             // 시각이 바뀌어 저장된 줄은 보낸 표시에 남기지 않는다
  snap = health.snapshot({ outbox, gates, mapping: mappingFor(), hasKey: () => true });
  assert.deepEqual(snap.outbox.ahead, { count: 0, oldest_at: null });
  assert.equal(fs.existsSync(path.join(dir, 'rejected.jsonl')), false);
});

test('시계를 아직 확인받지 못했을 때 — 조금 앞선 줄(10분 이내)은 그 시각이 될 때까지만 남겨 두었다가 측정 시각 그대로 보낸다. 더 앞선 줄은 기다리지 않는다', async () => {
  const dir = tmp();
  const outbox = new Outbox(dir);
  outbox.push([rowAt(BED1, T0 + 7 * MIN), rowAt(BED1, T0 + 8 * MIN), rowAt('FARM365_KEY_BED2', T0 - MIN)]);
  let t = T0;
  const f = farm({ serverNow: () => t });
  const gates = new Gates();
  const health = new Health({ now: () => t, mono: () => t - T0 });
  const opts = { outbox, mapping: mappingFor(), fetchImpl: f.fetchImpl, sleep: noSleep, gates, health, now: () => t, mono: () => t - T0 };
  let wake = null;
  let st = await flush({ ...opts, wake: ms => { wake = ms; } });
  assert.deepEqual(st, { sent: 1, rejected: 0, deferred: 2, more: 0 });           // 다른 기기는 그대로 간다
  assert.ok(wake > 0 && wake <= 7 * MIN + 1000 && wake <= AHEAD_HOLD_MAX_MS, String(wake));   // 그때 다시 깨운다
  const snap = health.snapshot({ outbox, gates, mapping: mappingFor(), hasKey: () => true });
  assert.deepEqual(snap.outbox.ahead, { count: 2, oldest_at: new Date(T0 + 7 * MIN).toISOString() });   // 5분 넘게 앞선 줄로 보인다
  assert.equal(snap.keys.find(k => k.key_env === BED1).state, 'ok');
  t += wake;
  st = await flush(opts);
  assert.equal(st.sent, 1);
  t += MIN;
  st = await flush(opts);
  assert.equal(st.sent, 1);
  assert.deepEqual(f.got.map(g => g.adjusted), [false, false, false]);            // 시각을 바꿔 저장한 줄이 없다
  assert.equal(outbox.read().length, 0);
  // 10분을 1초라도 넘게 앞선 줄은 기다리지 않는다.
  outbox.push([rowAt(BED1, t + AHEAD_HOLD_MAX_MS + 2000)]);
  st = await flush(opts);
  assert.deepEqual([st.sent, st.deferred], [1, 0]);
});

test('브리지 — 끊긴 동안 1시간 앞선 시계로 쌓이고, 통신이 돌아오며 시계가 고쳐져도 20분 뒤에 밀린 줄이 없다', async () => {
  let up = false;
  const r = rig({ wall: T0 + HOUR });
  const f = farm({ serverNow: () => r.clock.wall, up: () => up, skew: () => 0 });
  r.bridge.fetchImpl = f.fetchImpl;
  r.bridge.begin();
  try {
    await r.bridge.flushNow();                                                     // 시작할 때의 보내기가 끝난 뒤에 쌓는다
    for (let i = 30; i >= 1; i--) r.bridge.outbox.push([rowAt(BED1, r.clock.wall - i * MIN)]);
    r.adv(MIN); r.bridge.housekeeping();
    up = true; r.clock.wall -= HOUR;                                               // 통신이 돌아오고 NTP 가 시계를 고쳤다
    r.adv(MIN); r.bridge.housekeeping(); await r.bridge.beating;
    for (let m = 0; m < 20; m++) {
      r.bridge.outbox.push([rowAt(BED1, Math.floor(r.clock.wall / MIN) * MIN)]);
      r.bridge.gates.reset();
      await r.bridge.flushNow();
      r.adv(MIN); r.bridge.housekeeping(); await r.bridge.beating;
    }
    r.bridge.gates.reset();
    await r.bridge.flushNow();                                                     // 마지막 분의 줄(측정 시각 +1초 뒤에 나간다)
    const s = r.bridge.status();
    assert.equal(s.outbox.pending, 0);
    assert.equal(s.outbox.dropped, 0);
    assert.equal(f.got.length, 50);                                                // 30줄 + 새 20줄, 하나도 잃지 않았다
    assert.equal(f.got.filter(g => g.duplicate).length, 0);                        // 겹쳐서 버려진 줄도 없다
    // 0.3.1 — 시계가 확인된 뒤에는 앞선 줄을 보내는 때의 Farm365 시각으로 바꿔 보낸다(Farm365 가 바꿀 일이 없다).
    assert.equal(f.got.filter(g => g.adjusted).length, 0);
    assert.equal(f.got.filter(g => Date.parse(g.storedAt) > r.clock.wall).length, 0);   // 미래 시각으로 저장된 줄이 없다
  } finally { r.bridge.stop(); }
});

// ── 틀린 시각으로 켜졌을 때 ──────────────────────────────────────
test('장비가 8일 앞선 시각으로 켜지고 Farm365 에 닿지 못해도, 시계가 확인되기 전에는 밀린 줄을 나이로 버리지 않는다', async () => {
  const seed = dir => { const o = new Outbox(path.join(dir, 'state'), { sync: false }); for (let i = 0; i < 50; i++) o.push([rowAt(BED1, T0 - i * MIN)]); };
  let up = false, skew = 8 * 86400;
  const r = rig({ wall: T0 + 8 * DAY, before: seed });
  const f = farm({ serverNow: () => T0, up: () => up, skew: () => skew });
  r.bridge.fetchImpl = f.fetchImpl;
  r.bridge.begin();
  try {
    await r.bridge.flushTail;
    r.adv(15_000); await r.bridge.beat();                                          // 첫 하트비트 — 실패(시계 차이를 모른다)
    for (let i = 0; i < 3; i++) { r.adv(MIN); r.bridge.housekeeping(); }
    assert.equal(r.bridge.status().outbox.pending, 50);
    assert.equal(r.bridge.status().outbox.dropped, 0);
    assert.equal(r.lines.some(l => /버렸습니다/.test(l)), false);
    up = true;                                                                     // 닿았다 — 시계가 8일 앞선 것을 안다. 여전히 버리지 않고 보낸다
    await r.bridge.beat();
    r.adv(MIN); r.bridge.housekeeping();
    assert.equal(r.bridge.status().outbox.dropped, 0);
    r.bridge.gates.reset();
    await r.bridge.flushNow();
    assert.equal(f.got.length, 50);
  } finally { r.bridge.stop(); }

  // 시계가 맞다고 확인된 뒤에는 7일 상한이 그대로 돈다.
  const old = dir => { const o = new Outbox(path.join(dir, 'state'), { sync: false }); o.push([rowAt(BED1, T0 - 8 * DAY), rowAt('FARM365_KEY_NOPE', T0 - 9 * DAY), rowAt('FARM365_KEY_NOPE', T0 - MIN)]); };
  const r2 = rig({ wall: T0, before: old });
  const f2 = farm({ serverNow: () => T0, up: () => true, skew: () => 0 });
  r2.bridge.fetchImpl = async (url, o) => (url.endsWith('/heartbeat') ? f2.fetchImpl(url, o) : new Response('', { status: 503 }));
  r2.bridge.begin();
  try {
    await r2.bridge.flushTail;
    r2.adv(MIN); r2.bridge.housekeeping();
    assert.equal(r2.bridge.status().outbox.dropped, 0);                            // 아직 확인 전
    await r2.bridge.beat();
    r2.adv(MIN); r2.bridge.housekeeping();
    assert.equal(r2.bridge.status().outbox.dropped, 2);                            // 확인 뒤 — 7일 넘은 줄만
    assert.equal(r2.bridge.status().outbox.pending, 1);
  } finally { r2.bridge.stop(); }
});

// ── 상한 정리의 쓰기 양 ──────────────────────────────────────────
test('상한 정리 — 분마다 몇 줄씩 버릴 때 장부 전체를 다시 쓰지 않는다(끝 표시만 덧붙인다). 다시 읽어도 버린 줄은 없다', () => {
  const dir = tmp();
  const outbox = new Outbox(dir, { sync: false });
  const rows = [];
  for (let i = 0; i < 5000; i++) rows.push(rowAt(`FARM365_KEY_BED${1 + (i % 5)}`, T0 + Math.floor(i / 5) * MIN));   // 키 5개 × 1000분
  outbox.push(rows);
  const file = path.join(dir, 'outbox.jsonl');
  const size0 = fs.statSync(file).size;
  let compacts = 0;
  const compact = outbox.compact.bind(outbox);
  outbox.compact = () => { compacts++; return compact(); };
  // 가장 오래된 줄이 막 7일을 넘는 때부터 10분 동안, 분마다 정리한다.
  const start = T0 + 7 * DAY;
  let dropped = 0, grown = 0;
  for (let m = 1; m <= 10; m++) {
    const before = fs.statSync(file).size;
    dropped += outbox.enforceLimits({ nowMs: start + m * MIN });
    grown += Math.max(0, fs.statSync(file).size - before);
    outbox.maybeCompact();
  }
  assert.equal(dropped, 50);                                                       // 분마다 키별 한 줄
  assert.equal(compacts, 0);                                                       // 전체 다시 쓰기 없음
  assert.ok(grown < size0 / 50, `덧붙인 양 ${grown}B / 장부 ${size0}B`);
  assert.equal(outbox.ioError, null);
  const again = new Outbox(dir, { sync: false });                                  // 전원이 나갔다 켜져도 버린 줄은 돌아오지 않는다
  assert.equal(again.read().length, 4950);
  assert.equal(again.read()[0].body.recorded_at, new Date(T0 + 10 * MIN).toISOString());

  // 줄 수 상한에 걸려 있을 때도 같다.
  compacts = 0;
  outbox.push([rowAt(BED1, T0 + 2000 * MIN), rowAt(BED1, T0 + 2001 * MIN)]);
  assert.equal(outbox.enforceLimits({ nowMs: T0, maxRows: 4950 }), 2);
  assert.equal(compacts, 0);
  // 한꺼번에 많이 버릴 때(남은 줄보다 끝난 줄이 많다)는 다시 쓴다 — 장부가 끝없이 커지지 않는다.
  assert.equal(outbox.enforceLimits({ nowMs: T0, maxRows: 100 }), 4850);
  assert.equal(compacts, 1);
  assert.equal(fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).length, 100);
  assert.equal(new Outbox(dir, { sync: false }).read().length, 100);
});

// ── 꺼 둔 기기 ───────────────────────────────────────────────────
function pageVerdict() {
  const js = fs.readFileSync(path.join(ROOT, 'edge-app', 'www', 'assets', 'js', 'app.js'), 'utf8');
  const texts = /var TEXT = (\{[\s\S]*?\n {2}\});/.exec(js)[1];
  const fn = /function verdictOf\(s\) \{[\s\S]*?\n {2}\}/.exec(js)[0];
  const fill = /function fill\(text, vars\) \{[\s\S]*?\n {2}\}/.exec(js)[0];
  return new Function(`var TEXT = ${texts}; ${fill}; function when(x) { return String(x); } ${fn}; return { verdictOf: verdictOf, TEXT: TEXT };`)();
}

test('꺼 둔 기기(401 "비활성화된 기기입니다") — 판정과 키 줄이 같은 말을 한다: 키를 다시 넣으라고 하지 않는다', async () => {
  const dir = tmp();
  const outbox = new Outbox(dir);
  outbox.push([rowAt(BED1, T0 - MIN), rowAt('FARM365_KEY_BED2', T0 - MIN)]);
  const gates = new Gates();
  const health = new Health({ now: () => T0, mono: () => 0 });
  const lines = [];
  const fetchImpl = async (url, o) => (o.headers['X-Device-Key'] === KEYS.FARM365_KEY_BED1
    ? json(401, { error: '비활성화된 기기입니다.' }) : json(401, { error: '유효하지 않은 기기 키입니다.' }));
  await flush({ outbox, mapping: mappingFor(), fetchImpl, sleep: noSleep, gates, health, now: () => T0, mono: () => 0, log: m => lines.push(m) });
  assert.equal(outbox.read().length, 2);                                           // 줄은 버리지 않는다
  const snap = health.snapshot({ outbox, gates, mapping: mappingFor(), hasKey: () => true });
  const bed1 = snap.keys.find(k => k.key_env === BED1), bed2 = snap.keys.find(k => k.key_env === 'FARM365_KEY_BED2');
  assert.deepEqual([bed1.state, bed1.inactive], ['inactive', true]);
  assert.deepEqual([bed2.state, bed2.inactive], ['key_rejected', false]);
  assert.match(bed1.last_error.message, /꺼 둔 기기/);
  assert.doesNotMatch(bed1.last_error.message, /키가 거절/);
  assert.ok(lines.some(l => /꺼 둔 기기/.test(l) && l.includes(BED1)));

  const { verdictOf, TEXT } = pageVerdict();
  const base = { config_ok: true, outbox: { pending: 1 }, clock: { skew_s: 0, warning: false }, sent: { last_at: null } };
  const off = verdictOf({ ...base, keys: [bed1] });
  assert.equal(off[0], 'bad');
  assert.match(off[2], /Farm365 에서 꺼 둔 기기입니다\(FARM365_KEY_BED1\)/);
  assert.match(off[2], /키는 바꾸지 않아도/);
  assert.doesNotMatch(off[2], /키가 맞지 않습니다/);
  assert.match(TEXT.keyInactive, /Farm365 에서 꺼 둔 기기/);                        // 키 줄도 같은 말
  assert.match(verdictOf({ ...base, keys: [bed2] })[2], /기기 키가 맞지 않습니다\(FARM365_KEY_BED2\)/);
  // 하트비트만 '꺼 둠'이라고 한 경우(0.2.1 의 상태 모양)도 같다.
  assert.match(verdictOf({ ...base, keys: [{ key_env: BED1, has_key: true, state: 'key_rejected', inactive: true }] })[2], /꺼 둔 기기/);
  // 시계가 앞서 있을 때 쌓인 줄은 '통신이 돌아오면'이라고 하지 않는다.
  const ahead = verdictOf({ ...base, outbox: { pending: 30, ahead: { count: 30, oldest_at: 'x' } }, keys: [{ key_env: BED1, has_key: true, state: 'ok' }] });
  assert.match(ahead[2], /시계가 앞서 있을 때 기록된 값이 30줄/);
  assert.doesNotMatch(ahead[2], /통신이 돌아오면/);

  // 다시 켜면(줄이 받아들여지면) 표시가 풀린다.
  gates.reset();
  await flush({ outbox, mapping: mappingFor(), fetchImpl: async () => json(200, { success: true, reading_id: 'r' }), sleep: noSleep, gates, health, now: () => T0, mono: () => 0 });
  assert.equal(health.snapshot({ outbox, gates, mapping: mappingFor(), hasKey: () => true }).keys.find(k => k.key_env === BED1).state, 'ok');
});

// ── 매핑 줄의 이름표 ─────────────────────────────────────────────
test('설정 화면 — 매핑 줄 select 의 이름표가 글이다(같은 이름의 함수로 덮이지 않는다)', () => {
  const js = fs.readFileSync(path.join(ROOT, 'edge-app', 'www', 'assets', 'js', 'app.js'), 'utf8');
  const body = /function select\(prop, label, options\) \{([\s\S]*?)\n {6}\}/.exec(js)[1];
  assert.doesNotMatch(body, /\b(var|let|const|function)\s+label\b/);
  assert.doesNotMatch(body, /\blabel\s*=[^=]/);
  // 떼어 내 돌려 본다: field() 로 넘어가는 이름표가 넘긴 글 그대로다.
  const seen = [];
  const fake = () => ({ appendChild() {}, addEventListener() {}, options: [], selectedIndex: 0, value: '', title: '' });
  const select = new Function('el', 'field', 'row', 'n', 'setDirty', `function select(prop, label, options) {${body}\n}; return select;`)(
    fake, (n, labelText) => { seen.push(labelText); return []; }, { id: 1, key_env: '' }, 1, () => {});
  select('key_env', '기기(키 이름)', [['A', 'A']]);
  assert.deepEqual(seen, ['기기(키 이름)']);
});
