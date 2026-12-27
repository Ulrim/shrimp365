'use strict';
// 0.3.0 — 코드로 연결(페어링). 설정 화면 API(pair/start·pair/status·pair/cancel)를 모의 Farm365 로 돌려 본다.
// 가장 중요한 것: 연결 비밀과 받은 기기 키가 어떤 응답·로그·health.json·진단 묶음에도 나오지 않는다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const { Bridge } = require('../lib/start');
const { handle, ROUTES } = require('../lib/provider-api');
const { VERSION } = require('../lib/version');

const ROOT = path.join(__dirname, '..');
const EXAMPLE = JSON.parse(fs.readFileSync(path.join(ROOT, 'mapping.example.json'), 'utf8'));
const URL0 = 'https://farm.example';
const BED1 = 'FARM365_KEY_BED1', BED2 = 'FARM365_KEY_BED2';
const T0 = Date.UTC(2026, 11, 25, 6, 0, 0);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'araon-pair-'));
const writeJson = (file, v) => fs.writeFileSync(file, JSON.stringify(v));
const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers });

class MockConnector extends EventEmitter {
  subscribe() {}
}

/** 모의 Farm365 — 코드 발급·승인·상태, 연결 시험, 하트비트. 받은 요청을 모두 적어 둔다. */
// 0.3.1 의 '버린 코드 알림'(DELETE /api/sensors/pair)은 이 모의에 없다(계약에 없는 200 으로 답해 '알리지 못함'이 된다) —
// 취소·만료·멈춤 때의 알림과 409(이미 승인됨)는 round3.test.js 의 모의가 계약대로 돌린다.
function farm365(clock) {
  const f = {
    calls: [], pairings: new Map(), devices: new Map(), beats: [], n: 0,
    down: false, startReply: null, pollReply: null,
    approve(code, { key = `devkey-${code}-ZZZZZZZZ`, tank = '베드 1', name = '아라온 광량' } = {}) {
      const p = [...f.pairings.values()].find(x => x.code === code);
      p.linked = { device_key: key, device_name: name, tank_name: tank, account: 'ab***c@example.com' };
      f.devices.set(key, { device_name: name, tank_name: tank, farm_name: '시험 농장', account: 'ab***c@example.com', active: true });
      return key;
    },
  };
  f.fetchImpl = async (url, o = {}) => {
    const u = new URL(url);
    f.calls.push({ method: o.method, origin: u.origin, path: u.pathname, search: u.search, redirect: o.redirect, body: o.body || null, headers: o.headers || {} });
    if (f.down) throw new Error(`connect ECONNREFUSED ${u.host}${u.pathname}${u.search}`);   // 오류 문구에 주소가 섞여도 새지 않아야 한다
    if (u.pathname === '/api/sensors/pair' && o.method === 'POST') {
      if (f.startReply) return f.startReply();
      const code = String(100000 + ++f.n * 111).padStart(6, '0');
      const secret = `${'5ec2e7'.repeat(10)}${String(f.n).padStart(4, '0')}`;
      const body = JSON.parse(o.body);
      f.pairings.set(secret, { code, serial: body.serial, firmware: body.firmware, expires: clock.wall + 15 * 60_000, linked: null });
      return json(200, { code, pairing_secret: secret, expires_at: new Date(clock.wall + 15 * 60_000).toISOString() }, { date: new Date(clock.wall).toUTCString() });
    }
    if (u.pathname === '/api/sensors/pair' && o.method === 'GET') {
      if (f.pollReply) return f.pollReply();
      const p = f.pairings.get(u.searchParams.get('secret'));
      if (!p) return json(404, { status: 'not_found' });
      if (p.linked) return json(200, { status: 'linked', ...p.linked });
      return json(200, { status: clock.wall > p.expires ? 'expired' : 'pending' });
    }
    if (u.pathname === '/api/sensors/heartbeat') { f.beats.push(o.headers['X-Device-Key']); return json(200, { success: true, active: true, clock_skew_s: 0 }); }
    if (u.pathname === '/api/sensors/data' && o.method === 'GET') {
      const d = f.devices.get(o.headers['X-Device-Key']);
      return d ? json(200, d) : json(401, { error: '유효하지 않은 기기 키입니다.' });
    }
    return json(200, { success: true, reading_id: 'r' });
  };
  return f;
}

function rig({ url = URL0, configured = true, keys = null } = {}) {
  const dir = tmp();
  const clock = { wall: T0, mono: 5000 };
  const lines = [], timeouts = [];
  const timers = { setInterval: () => 1, clearInterval() {}, setTimeout: (fn, ms) => { const h = { fn, ms, cleared: false }; timeouts.push(h); return h; }, clearTimeout: h => { if (h) h.cleared = true; } };
  const farm = farm365(clock);
  const mappingPath = path.join(dir, 'mapping.json'), keysPath = path.join(dir, 'keys.json'), statePath = path.join(dir, 'state');
  if (configured) writeJson(mappingPath, { ...EXAMPLE, farm365_url: url });
  if (keys) writeJson(keysPath, keys);
  const bridge = new Bridge(new MockConnector(), {
    mappingPath, keysPath, statePath, log: m => lines.push(m), fetchImpl: farm.fetchImpl, sleep: async () => {}, timers,
    heartbeatMs: 300_000, firstBeatMs: 0, now: () => clock.wall, mono: () => clock.mono,
  }).begin();
  const ctx = { bridge, mappingPath, keysPath, now: () => clock.wall };
  const replies = [];
  const call = async (method, route, body) => { const r = await handle({ method, path: route, body }, ctx); replies.push(r); return r; };
  const adv = ms => { clock.wall += ms; clock.mono += ms; };
  const session = name => bridge.pairings.sessions.get(name);
  const poll = name => bridge.pairings.poll(session(name));
  /** 코드 연결이 걸어 둔 '다시 묻기' 타이머(브리지의 다른 타이머는 빼고). */
  const waits = () => [...bridge.pairings.sessions.values()].map(s => s.timer).filter(h => h && !h.cleared);
  return { dir, bridge, ctx, clock, lines, timeouts, waits, farm, call, replies, adv, session, poll, keysPath, mappingPath, statePath };
}
/** 연결 비밀·기기 키가 응답, 로그, health.json, 상태, 진단 묶음, 설정 파일 어디에도 없다. */
function assertNoLeak(r, secrets) {
  r.bridge.writeHealth();
  const places = {
    responses: JSON.stringify(r.replies),
    logs: r.lines.join('\n') + '\n' + r.bridge.logs().join('\n'),
    health: fs.readFileSync(path.join(r.statePath, 'health.json'), 'utf8'),
    status: JSON.stringify(r.bridge.status()),
    mapping: fs.readFileSync(r.mappingPath, 'utf8'),
    state_dir: fs.readdirSync(r.statePath).map(f => { try { return fs.readFileSync(path.join(r.statePath, f), 'utf8'); } catch { return ''; } }).join('\n'),
  };
  for (const s of secrets) for (const [where, text] of Object.entries(places)) assert.equal(text.includes(s), false, `${where} 에 비밀이 있다`);
}
const walk = (v, fn) => { fn(v); if (v && typeof v === 'object') for (const x of Object.values(v)) walk(x, fn); };

test('코드로 연결 — 코드와 남은 시간만 화면에 가고, 승인되면 키를 저장·반영하고 하트비트를 보낸 뒤 어느 농장·베드인지 알린다', async () => {
  const r = rig();
  try {
    let res = await r.call('POST', 'pair/start', { key_env: BED1 });
    assert.equal(res.status, 200);
    const p = res.body.pairing;
    assert.deepEqual(Object.keys(p).sort(), ['code', 'expires_at', 'expires_in_s', 'key_env', 'message', 'paired', 'replacing', 'state', 'unreachable']);
    assert.match(p.code, /^[0-9]{6}$/);
    assert.deepEqual([p.key_env, p.state, p.paired, p.replacing, p.expires_in_s], [BED1, 'pending', false, false, 900]);
    // Farm365 로 간 요청: 저장된 주소의 서버, POST, 주소 넘김은 따라가지 않는다, 이 자리의 고정 serial 과 버전.
    const post = r.farm.calls.find(c => c.path === '/api/sensors/pair');
    assert.deepEqual([post.method, post.origin, post.redirect], ['POST', URL0, 'manual']);
    const sent = JSON.parse(post.body);
    assert.match(sent.serial, /^araon-[0-9a-f]{12}-farm365_key_bed1$/);
    assert.equal(sent.firmware, `araon-bridge ${VERSION}`);
    assert.equal('X-Device-Key' in post.headers, false);
    const secret = r.session(BED1).secret;
    assert.match(secret, /^[0-9a-f]{64}$/);

    // 단추를 다시 눌러도 코드는 그대로다(Farm365 에 다시 청하지 않는다).
    res = await r.call('POST', 'pair/start', { key_env: BED1 });
    assert.equal(res.body.pairing.code, p.code);
    assert.equal(r.farm.calls.filter(c => c.path === '/api/sensors/pair' && c.method === 'POST').length, 1);

    // 서비스가 5초마다 묻는다 — 아직 승인 전.
    assert.deepEqual(r.waits().map(h => h.ms), [5000]);
    r.adv(5000); await r.poll(BED1);
    res = await r.call('GET', 'pair/status');
    assert.deepEqual(res.body.pairings.map(x => [x.key_env, x.state, x.code, x.expires_in_s]), [[BED1, 'pending', p.code, 895]]);
    assert.equal(fs.existsSync(r.keysPath), false);
    assert.equal(r.farm.beats.length, 0);

    // 농장주가 Farm365 에서 승인했다.
    const deviceKey = r.farm.approve(p.code, { tank: '딸기 베드 1', name: '아라온 1번' });
    r.adv(5000); await r.poll(BED1);
    await r.bridge.beating;
    assert.deepEqual(JSON.parse(fs.readFileSync(r.keysPath, 'utf8')), { [BED1]: deviceKey });   // 화면에서 넣은 키와 같은 자리에
    if (process.platform !== 'win32') assert.equal(fs.statSync(r.keysPath).mode & 0o077, 0);
    assert.equal(r.bridge.status().keys.find(k => k.key_env === BED1).has_key, true);           // 재시작 없이 반영
    assert.deepEqual(r.farm.beats, [deviceKey]);                                                // 곧바로 하트비트
    assert.equal(r.session(BED1).secret, null);                                                 // 연결 비밀은 버렸다
    res = await r.call('GET', 'pair/status');
    assert.deepEqual(res.body.pairings, [{
      key_env: BED1, state: 'paired', paired: true, replacing: false, message: null, verified: true, active: true,
      farm_name: '시험 농장', tank_name: '딸기 베드 1', device_name: '아라온 1번', account: 'ab***c@example.com',
    }]);
    assert.equal((await r.call('GET', 'config')).body.keys.find(k => k.key_env === BED1).has_key, true);
    assert.equal(r.waits().length, 0);                                                          // 더 묻지 않는다

    // 어느 경로의 응답에도 비밀이 없다.
    for (const [method, route] of ROUTES) {
      if (method === 'PUT') continue;
      await r.call(method, route, route === 'pair/start' ? { key_env: BED2 } : route === 'pair/cancel' ? { key_env: 'FARM365_KEY_NOPE' } : {});
    }
    const second = r.session(BED2).secret;
    assert.notEqual(second, secret);
    const diag = r.replies.at(-1).body;
    assert.equal(diag.kind, 'farm365-araon-diagnostics');
    assert.deepEqual(diag.pairings.map(x => [x.key_env, x.state, 'code' in x]), [[BED1, 'paired', false], [BED2, 'pending', false]]);   // 진단 묶음에는 코드도 없다
    walk(r.replies, v => { if (v && typeof v === 'object') for (const k of Object.keys(v)) assert.ok(!/secret|device_key|api_key/i.test(k), k); });
    r.bridge.log(`시험: ${second} 와 ${deviceKey} 가 로그에 섞여도`);
    assertNoLeak(r, [secret, second, deviceKey]);
    assert.ok(r.bridge.logs().some(l => l.includes('●●●●')));

    // 안내를 닫는다.
    res = await r.call('POST', 'pair/cancel', { key_env: BED1 });
    assert.deepEqual([res.body.cancelled, res.body.pairings.map(x => x.key_env)], [true, [BED2]]);
  } finally { r.bridge.stop(); }
});

test('코드로 연결 — 만료: 15분 안에 승인이 없으면 비밀을 버리고, 새 코드를 받을 수 있다', async () => {
  const r = rig();
  try {
    const first = (await r.call('POST', 'pair/start', { key_env: BED1 })).body.pairing;
    const secret = r.session(BED1).secret;
    r.adv(14 * 60_000); await r.poll(BED1);
    assert.equal((await r.call('GET', 'pair/status')).body.pairings[0].expires_in_s, 60);
    r.adv(61_000); await r.poll(BED1);                                    // 지났다 — 마지막으로 한 번 묻고 닫는다
    const res = await r.call('GET', 'pair/status');
    assert.deepEqual([res.body.pairings[0].state, res.body.pairings[0].paired, 'code' in res.body.pairings[0]], ['expired', false, false]);
    assert.match(res.body.pairings[0].message, /만료/);
    assert.equal(r.session(BED1).secret, null);
    assert.equal(r.waits().length, 0);
    assert.equal(fs.existsSync(r.keysPath), false);
    const again = (await r.call('POST', 'pair/start', { key_env: BED1 })).body.pairing;
    assert.deepEqual([again.state, again.code !== first.code], ['pending', true]);
    // 만료 직전에 승인한 경우 — 마지막 물음에서 받는다.
    r.adv(15 * 60_000 + 1000);
    const key = r.farm.approve(again.code);
    await r.poll(BED1);
    assert.equal((await r.call('GET', 'pair/status')).body.pairings[0].state, 'paired');
    assert.equal(JSON.parse(fs.readFileSync(r.keysPath, 'utf8'))[BED1], key);
    // 끝난 안내는 10분 뒤 스스로 사라진다.
    r.adv(10 * 60_000 + 1);
    assert.deepEqual((await r.call('GET', 'pair/status')).body.pairings, []);
    assertNoLeak(r, [secret, key]);
  } finally { r.bridge.stop(); }
});

test('코드로 연결 — 취소: 그 뒤 승인되어도 키를 받지 않는다(묻는 도중에 취소돼도)', async () => {
  const r = rig();
  try {
    const p = (await r.call('POST', 'pair/start', { key_env: BED1 })).body.pairing;
    const s = r.session(BED1);
    const key = r.farm.approve(p.code);
    // 묻는 요청이 나가 있는 사이 취소한다.
    let release;
    const hold = new Promise(resolve => { release = resolve; });
    const real = r.farm.fetchImpl;
    r.bridge.pairings.fetchImpl = async (u, o) => { await hold; return real(u, o); };
    const inflight = r.bridge.pairings.poll(s);
    const res = await r.call('POST', 'pair/cancel', { key_env: BED1 });
    assert.deepEqual([res.status, res.body.cancelled, res.body.pairings], [200, true, []]);
    release(); await inflight;
    assert.equal(fs.existsSync(r.keysPath), false);
    assert.deepEqual([s.state, s.secret, s.timer], ['cancelled', null, null]);
    assert.equal(r.waits().length, 0);
    assert.equal(r.farm.beats.length, 0);
    assert.equal((await r.call('POST', 'pair/cancel', { key_env: BED1 })).body.cancelled, false);
    assert.equal((await r.call('POST', 'pair/cancel', { key_env: 'bad name' })).status, 400);
    assertNoLeak(r, [key]);
  } finally { r.bridge.stop(); }
});

test('코드로 연결 — 이미 키가 있으면 바꿀지 확인을 받는다. 승인 전까지는 앞선 키를 그대로 쓴다', async () => {
  const OLD = 'key-bed1-OLDOLDOLD';
  const r = rig({ keys: { [BED1]: OLD } });
  try {
    let res = await r.call('POST', 'pair/start', { key_env: BED1 });
    assert.deepEqual([res.status, res.body.code], [409, 'KEY_EXISTS']);
    assert.match(res.body.message, /이미 기기 키가 있습니다/);
    assert.equal(r.farm.calls.some(c => c.path === '/api/sensors/pair'), false);       // Farm365 에 묻지도 않았다
    res = await r.call('POST', 'pair/start', { key_env: BED1, replace: true });
    assert.deepEqual([res.status, res.body.pairing.replacing], [200, true]);
    assert.equal(JSON.parse(fs.readFileSync(r.keysPath, 'utf8'))[BED1], OLD);          // 아직 그대로
    const key = r.farm.approve(res.body.pairing.code);
    await r.poll(BED1);
    assert.equal(JSON.parse(fs.readFileSync(r.keysPath, 'utf8'))[BED1], key);
    assert.equal(r.bridge.currentKey(BED1), key);
    assertNoLeak(r, [key, OLD]);
  } finally { r.bridge.stop(); }
});

test('코드로 연결 — Farm365 에 닿지 못하거나 엉뚱한 곳이 답하면 까닭을 알리고, 비밀을 흘리지 않는다', async () => {
  const r = rig();
  try {
    r.farm.down = true;
    let res = await r.call('POST', 'pair/start', { key_env: BED1 });
    assert.deepEqual([res.status, res.body.code], [502, 'FARM365_UNREACHABLE']);
    assert.match(res.body.message, /Farm365 에 닿지 못했습니다/);
    assert.equal(r.session(BED1), undefined);
    r.farm.down = false;

    const cases = [
      [() => new Response('<html>Wi-Fi login</html>', { status: 200 }), 502, 'UNEXPECTED'],                 // 공유기 안내 화면
      [() => json(200, { code: '12345', pairing_secret: 'a'.repeat(64) }), 502, 'UNEXPECTED'],              // 코드가 6자리가 아니다
      [() => json(200, { code: '123456', pairing_secret: 'short' }), 502, 'UNEXPECTED'],
      [() => new Response('', { status: 302, headers: { location: 'https://evil.example/api/sensors/pair' } }), 502, 'REDIRECT'],
      [() => json(429, { error: '코드 요청이 너무 잦습니다.' }), 429, 'RATE_LIMITED'],
      [() => json(503, { error: 'SERVICE_ROLE_KEY_NOT_SET' }), 502, 'FARM365_ERROR'],
      [() => json(404, { error: 'not found' }), 502, 'UNEXPECTED'],
    ];
    for (const [reply, status, code] of cases) {
      r.farm.startReply = reply;
      res = await r.call('POST', 'pair/start', { key_env: BED1 });
      assert.deepEqual([res.status, res.body.code], [status, code]);
      assert.equal(r.session(BED1), undefined);
    }
    assert.equal(r.farm.calls.every(c => c.origin === URL0 && c.redirect === 'manual'), true);   // 넘겨진 주소로 따라가지 않았다
    r.farm.startReply = null;

    // 기다리는 동안 끊기면 코드는 그대로 두고 계속 묻는다. 돌아오면 이어서 받는다.
    const p = (await r.call('POST', 'pair/start', { key_env: BED1 })).body.pairing;
    const secret = r.session(BED1).secret;
    r.farm.down = true;
    r.adv(5000); await r.poll(BED1);
    let view = (await r.call('GET', 'pair/status')).body.pairings[0];
    assert.deepEqual([view.state, view.unreachable, view.code], ['pending', true, p.code]);
    assert.deepEqual(r.waits().map(h => h.ms), [5000]);
    r.farm.down = false;
    r.farm.pollReply = () => json(429, { error: '요청이 너무 많습니다.' });
    r.adv(5000); await r.poll(BED1);
    assert.deepEqual(r.waits().map(h => h.ms), [20_000]);                          // 너무 잦다는 답 — 천천히
    r.farm.pollReply = () => new Response('<html>login</html>', { status: 200 });
    r.adv(20_000); await r.poll(BED1);
    assert.equal(r.session(BED1).state, 'pending');
    r.farm.pollReply = null;
    r.adv(5000); await r.poll(BED1);
    view = (await r.call('GET', 'pair/status')).body.pairings[0];
    assert.deepEqual([view.state, view.unreachable], ['pending', false]);
    // 받은 키의 모양이 이상하면 저장하지 않는다.
    r.farm.pollReply = () => json(200, { status: 'linked', device_key: 'has space "quote"', device_name: 'x' });
    await r.poll(BED1);
    view = (await r.call('GET', 'pair/status')).body.pairings[0];
    assert.equal(view.state, 'failed');
    assert.equal(fs.existsSync(r.keysPath), false);
    // 승인 뒤 기기가 지워졌다(revoked), 서버가 그 연결을 모른다(404).
    r.farm.pollReply = null;
    await r.call('POST', 'pair/start', { key_env: BED1 });
    r.farm.pollReply = () => json(200, { status: 'revoked' });
    await r.poll(BED1);
    assert.equal(r.session(BED1).state, 'failed');
    r.farm.pollReply = null;
    await r.call('POST', 'pair/start', { key_env: BED1 });
    r.farm.pollReply = () => json(404, { status: 'not_found' });
    await r.poll(BED1);
    assert.equal(r.session(BED1).state, 'expired');
    assertNoLeak(r, [secret, 'has space', ...[...r.farm.pairings.keys()]]);
  } finally { r.bridge.stop(); }
});

test('코드로 연결 — 주소: https 만, 저장된 farm365_url 의 서버로만. 기다리는 사이 서버가 바뀌면 받은 키를 저장하지 않는다', async () => {
  // 설정이 없으면 시작하지 않는다.
  const none = rig({ configured: false });
  try {
    const res = await none.call('POST', 'pair/start', { key_env: BED1 });
    assert.deepEqual([res.status, res.body.code], [409, 'CONFIG_REQUIRED']);
    assert.equal(none.farm.calls.length, 0);
    assert.equal((await none.call('POST', 'pair/start', { key_env: 'lower' })).status, 400);
    assert.equal((await none.call('POST', 'pair/start', 'not json')).status, 400);
  } finally { none.bridge.stop(); }
  // http 주소(개발용 localhost)로는 연결 비밀을 보내지 않는다.
  const plain = rig({ url: 'http://localhost:3000' });
  try {
    const res = await plain.call('POST', 'pair/start', { key_env: BED1 });
    assert.deepEqual([res.status, res.body.code], [409, 'HTTPS_REQUIRED']);
    assert.equal(plain.farm.calls.some(c => c.path === '/api/sensors/pair'), false);
  } finally { plain.bridge.stop(); }

  const r = rig();
  try {
    const p = (await r.call('POST', 'pair/start', { key_env: BED1 })).body.pairing;
    const s = r.session(BED1), secret = s.secret;
    const key = r.farm.approve(p.code);
    // ②에서 주소의 서버를 바꿨다 — 기다리던 연결은 버린다.
    let res = await r.call('PUT', 'config', { mapping: { ...EXAMPLE, farm365_url: 'https://other.example' } });
    assert.equal(res.status, 200);
    res = await r.call('GET', 'pair/status');
    assert.deepEqual([res.body.pairings[0].state, s.secret], ['failed', null]);
    assert.match(res.body.pairings[0].message, /주소가 바뀌어/);
    await r.bridge.pairings.poll(s);
    assert.equal(fs.existsSync(r.keysPath) && Object.keys(JSON.parse(fs.readFileSync(r.keysPath, 'utf8'))).length > 0, false);
    assert.equal(r.farm.calls.filter(c => c.path === '/api/sensors/pair').every(c => c.origin === URL0), true);
    // 새 주소로 다시 시작하면 새 서버로 간다.
    await r.call('POST', 'pair/start', { key_env: BED1 });
    assert.equal(r.farm.calls.at(-1).origin, 'https://other.example');
    // 키를 손으로 넣으면(고급) 같은 이름으로 기다리던 코드 연결은 그만둔다.
    res = await r.call('PUT', 'keys', { [BED1]: 'manual-key-12345678' });
    assert.equal(res.status, 200);
    assert.deepEqual((await r.call('GET', 'pair/status')).body.pairings, []);
    assert.equal(JSON.parse(fs.readFileSync(r.keysPath, 'utf8'))[BED1], 'manual-key-12345678');
    assertNoLeak(r, [secret, key, 'manual-key-12345678']);
  } finally { r.bridge.stop(); }
});

test('코드로 연결 — 서비스를 멈추면 기다리던 연결과 비밀이 사라지고, 브리지가 없으면 503', async () => {
  const r = rig();
  await r.call('POST', 'pair/start', { key_env: BED1 });
  const s = r.session(BED1);
  r.bridge.stop();
  assert.deepEqual([s.secret, s.timer, r.bridge.pairings.sessions.size, r.bridge.pairings.secrets().length], [null, null, 0, 0]);
  assert.equal((await handle({ method: 'GET', path: 'pair/status' }, { ...r.ctx, bridge: null })).status, 503);
  assert.equal((await handle({ method: 'GET', path: 'pair/status' }, { ...r.ctx, bridge: { status() {} } })).status, 503);
  assert.equal((await handle({ method: 'GET', path: 'pair/start' }, r.ctx)).status, 405);
});

test('설정 화면 — ③은 코드로 연결이 먼저고 키 직접 넣기는 접어 둔 고급 칸이다. 화면 스크립트는 연결 비밀을 다루지 않는다', () => {
  const js = fs.readFileSync(path.join(ROOT, 'edge-app', 'www', 'assets', 'js', 'app.js'), 'utf8');
  const html = fs.readFileSync(path.join(ROOT, 'edge-app', 'www', 'index.html'), 'utf8');
  assert.match(js, /pairStart: 'Farm365와 연결'/);
  assert.match(js, /'pair\/start'/);
  assert.match(js, /'pair\/status'/);
  assert.match(js, /'pair\/cancel'/);
  assert.match(js, /el\('details', \{ className: 'f365-adv' \}/);
  const code = js.split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n');   // 주석은 빼고 본다
  assert.doesNotMatch(code, /pairing_secret|device_key|localStorage|sessionStorage|console\./);
  assert.equal(/\.innerHTML\s*=|insertAdjacentHTML|document\.write/.test(js), false);
  assert.match(html, /③ 기기 연결/);
});
