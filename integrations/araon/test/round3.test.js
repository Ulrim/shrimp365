'use strict';
// 0.3.1 — 셋째 점검에서 나온 결함의 회귀 시험: 시계가 앞서 있을 때 쌓인 줄이 새 줄을 막거나 새 줄과 겹치지 않는지,
// 설정을 다시 읽어도 그 분의 줄이 빠지지 않는지, Farm365 에서 기기를 다시 켜면 바로 이어 보내는지, 버린 연결 코드를
// Farm365 에 알리는지, 화면 문구.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const { parseMapping } = require('../lib/mapping');
const { Outbox, flush, MIN_SPACING_MS } = require('../lib/sender');
const { Gates } = require('../lib/backoff');
const { Bridge, PER_KEY_BATCH } = require('../lib/start');
const { CLOCK_TOPIC } = require('../lib/live');
const { handle } = require('../lib/provider-api');
const { VERSION } = require('../lib/version');

const ROOT = path.join(__dirname, '..');
const EXAMPLE = JSON.parse(fs.readFileSync(path.join(ROOT, 'mapping.example.json'), 'utf8'));
const KEYS = { FARM365_KEY_BED1: 'key-bed1-AAAAAAAA', FARM365_KEY_BED2: 'key-bed2-BBBBBBBB', FARM365_KEY_BED3: 'key-bed3-CCCCCCCC', FARM365_KEY_BED4: 'key-bed4-DDDDDDDD', FARM365_KEY_TANK: 'key-tank-EEEEEEEE' };
const URL0 = 'https://farm.example';
const BED1 = 'FARM365_KEY_BED1';
const T0 = Date.UTC(2026, 11, 25, 6, 0, 0);
const MIN = 60_000;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'araon-r3-'));
const mappingFor = (keys = KEYS) => parseMapping({ ...EXAMPLE, farm365_url: URL0 }, keys);
const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers });
const writeJson = (file, v) => fs.writeFileSync(file, JSON.stringify(v));
const msg = v => ({ getJSON: () => v });
const noTimers = { setInterval: () => 1, clearInterval() {}, setTimeout: () => 2, clearTimeout() {} };
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(r => setImmediate(r)); };

class MockConnector extends EventEmitter {
  subscribe() {}
}

// ── (1) 시계가 틀린 채 끊겼다가 돌아왔을 때 ──────────────────────
/**
 * 끊긴 동안 장비 시계가 aheadMin 분 틀려 있었고(음수면 느림), 통신이 돌아오며(분 중간, T0+20초) 시계가 고쳐진다
 * (corrected:false 면 틀린 채로 둔다). 그 뒤 onlineMin 분 동안 실제 보내기(flush)를 주입한 시계로 돌린다 —
 * 줄 사이 1.1초, 한 묶음 120줄, 묶음이 끝나면 1초 뒤 또는 다음 분에 다시(lib/live.js 와 같은 규칙).
 * Farm365 모의는 서버 규칙 그대로다: 서버 시계보다 5분까지 앞선 시각은 그대로, 더 앞서면 받은 시각으로 바꿔 저장하고
 * recorded_at_adjusted 로 알린다. 같은 기기·같은 시각은 중복(저장하지 않음)이다.
 */
async function outage({ aheadMin, outageMin, corrected = true, onlineMin = 20, known = true }) {
  const C = T0 + 20_000;
  let real = C;
  const deviceOff = corrected ? 0 : aheadMin * MIN;
  const outbox = new Outbox(tmp(), { sync: false });
  const mapping = mappingFor();
  // 끊긴 동안 분마다 한 줄 — 그때의 (틀린) 장비 시계로 찍혔다. 값으로 어느 줄인지 가린다.
  for (let k = outageMin - 1; k >= 0; k--) {
    outbox.push([{ keyEnv: BED1, body: { recorded_at: new Date(T0 - k * MIN + aheadMin * MIN).toISOString(), source: 'araon', ppfd: 1000 + k } }]);
  }
  const store = new Map();       // 저장된 시각 → {v, real}
  let duplicates = 0, adjusted = 0;
  const fetchImpl = async (url, o) => {
    const b = JSON.parse(o.body);
    let at = b.recorded_at, moved = false;
    if (Date.parse(at) > real + 5 * MIN) { at = new Date(real).toISOString(); moved = true; adjusted++; }
    if (store.has(at)) { duplicates++; return json(200, { success: true, duplicate: true, recorded_at_adjusted: moved }); }
    store.set(at, { v: b.ppfd, real });
    return json(200, { success: true, reading_id: `r${store.size}`, recorded_at_adjusted: moved });
  };
  const made = new Map();        // 새 줄의 값 → 잰 때(실제 시각)
  let pushed = false;
  const advance = ms => {
    const until = real + ms;
    for (let tick = (Math.floor(real / MIN) + 1) * MIN; tick <= until; tick += MIN) {
      const v = 5000 + made.size;
      made.set(v, tick);
      if (outbox.push([{ keyEnv: BED1, body: { recorded_at: new Date(tick + deviceOff).toISOString(), source: 'araon', ppfd: v } }]) > 0) pushed = true;
    }
    real = until;
  };
  const gates = new Gates();
  const once = () => {
    pushed = false;
    return flush({
      outbox, mapping, fetchImpl, gates, perKey: PER_KEY_BATCH, sleep: async ms => advance(ms),
      now: () => real + deviceOff, mono: () => real, skewMs: () => (known ? deviceOff : null),
    });
  };
  while (real < C + onlineMin * MIN) {
    const st = await once();
    if ((st.more > 0 || pushed) && st.sent > 0) advance(1000);
    else advance((Math.floor(real / MIN) + 1) * MIN - real);
  }
  await once();                  // 마지막 분에 잰 줄
  const byValue = new Map([...store].map(([at, s]) => [s.v, { at: Date.parse(at), real: s.real }]));
  const backlogLost = [];
  for (let k = 0; k < outageMin; k++) if (!byValue.has(1000 + k)) backlogLost.push(k);
  // 끝나기 3분 전까지 잰 새 줄을 본다(마지막 줄들은 아직 나가는 중일 수 있다).
  const fresh = [...made].filter(([, at]) => at <= real - 3 * MIN).map(([v, at]) => ({ v, made: at, got: byValue.get(v) }));
  const delays = fresh.filter(f => f.got).map(f => f.got.real - f.made);
  return {
    C, end: real, pending: outbox.read().length, duplicates, adjusted, backlogLost,
    freshLost: fresh.filter(f => !f.got).length, freshCount: fresh.length,
    firstFreshAfterMs: fresh.length && fresh[0].got ? fresh[0].got.real - C : Infinity,
    maxFreshDelayMs: Math.max(0, ...delays),
    future: [...store.keys()].filter(at => Date.parse(at) > real).length,
    freshAsMeasured: fresh.every(f => f.got && f.got.at === f.made + deviceOff),
  };
}
const CASES = [
  ['시계 +60분, 120분 끊김', { aheadMin: 60, outageMin: 120 }],
  ['시계 +20분, 30분 끊김', { aheadMin: 20, outageMin: 30 }],
  ['시계 +9시간, 10시간 끊김', { aheadMin: 540, outageMin: 600 }],
  ['시계 −1시간(느림), 60분 끊김', { aheadMin: -60, outageMin: 60 }],
  ['시계 −1시간(느림)인 채로 계속, 60분 끊김', { aheadMin: -60, outageMin: 60, corrected: false }],
];
for (const [name, o] of CASES) {
  test(`끊긴 뒤 돌아왔을 때(${name}) — 밀린 줄·새 줄을 하나도 잃지 않고, 새 줄은 2분 남짓 안에 간다`, async () => {
    const r = await outage(o); if (process.env.R3_SHOW) console.error("R3 " + name + " " + JSON.stringify({first: r.firstFreshAfterMs/1000, max: r.maxFreshDelayMs/1000, fresh: r.freshCount, adjusted: r.adjusted}));
    assert.deepEqual(r.backlogLost, []);                                 // 밀린 줄이 모두 저장됐다
    assert.equal(r.freshLost, 0);                                        // 새 줄도 모두 저장됐다(밀린 줄과 겹쳐 사라지지 않았다)
    assert.equal(r.duplicates, 0);
    assert.equal(r.pending, 0);
    assert.ok(r.freshCount >= 15, String(r.freshCount));
    assert.ok(r.firstFreshAfterMs <= 120_000, `첫 새 줄 ${Math.round(r.firstFreshAfterMs / 1000)}초`);
    assert.ok(r.maxFreshDelayMs <= 120_000, `새 줄이 가장 늦게 간 때 ${Math.round(r.maxFreshDelayMs / 1000)}초`);
    assert.equal(r.freshAsMeasured, true);                               // 새 줄의 측정 시각은 바꾸지 않는다
    if (o.corrected !== false) assert.equal(r.future, 0);                // 미래 시각으로 저장된 줄이 없다
    if (o.aheadMin > 0) assert.equal(r.adjusted, 0);                     // 시계가 확인됐으면 이쪽에서 바꿔 보낸다
  });
}

test('시계를 아직 확인받지 못했을 때 — 곧 그 시각이 될 앞선 줄만 남겨 두고 하트비트를 재촉한다. 새 줄은 막지 않고, 확인되면 바꿔 보낸다', async () => {
  const outbox = new Outbox(tmp(), { sync: false });
  const row = (ms, v) => ({ keyEnv: BED1, body: { recorded_at: new Date(ms).toISOString(), source: 'araon', ppfd: v } });
  outbox.push([row(T0 + 3 * MIN, 1), row(T0 + 4 * MIN, 2), row(T0 + 40 * MIN, 3), row(T0, 4)]);
  const sent = [];
  let t = T0 + 5000, skew = null, asked = 0, wake = 'unset';
  const fetchImpl = async (u, o) => { const b = JSON.parse(o.body); sent.push([b.ppfd, b.recorded_at]); return json(200, { success: true, reading_id: 'r', recorded_at_adjusted: Date.parse(b.recorded_at) > t + 5 * MIN }); };
  const opts = { outbox, mapping: mappingFor(), fetchImpl, sleep: async ms => { t += ms; }, now: () => t, mono: () => t, skewMs: () => skew, needClock: () => { asked++; }, wake: ms => { wake = ms; } };
  let st = await flush(opts);
  assert.deepEqual(sent.map(s => s[0]), [4, 3]);                         // 새 줄이 먼저, 많이 앞선 줄은 그대로 보낸다(Farm365 가 바꾼다)
  assert.deepEqual([st.sent, st.deferred], [2, 2]);
  assert.equal(asked, 1);                                                // 하트비트를 재촉했다(한 번)
  assert.ok(wake > 0 && wake <= 3 * MIN, String(wake));
  assert.equal(outbox.sent.has(`${BED1}|${new Date(T0 + 40 * MIN).toISOString()}`), false);   // 바뀌어 저장된 줄은 보낸 표시가 없다
  skew = 0;                                                              // 하트비트가 답했다 — 장비 시계가 맞다
  st = await flush(opts);
  assert.equal(st.sent, 2);
  const moved = sent.slice(2);
  assert.deepEqual(moved.map(s => s[0]), [1, 2]);
  for (const [, at] of moved) { assert.ok(Date.parse(at) <= t && Date.parse(at) >= T0, at); assert.notEqual(Date.parse(at) % MIN, 0); }
  assert.notEqual(moved[0][1], moved[1][1]);                             // 같은 시각이 두 번 나가지 않는다
  assert.equal(Date.parse(moved[1][1]) - Date.parse(moved[0][1]) >= MIN_SPACING_MS, true);
  // 그 시각의 새 줄이 오면 건너뛰지 않고 보낸다.
  t = T0 + 3 * MIN;
  assert.equal(outbox.push([row(T0 + 3 * MIN, 9)]), 1);
  st = await flush(opts);
  assert.deepEqual(sent.at(-1), [9, new Date(T0 + 3 * MIN).toISOString()]);
});

// ── (2) 설정을 다시 읽어도 그 분의 줄이 빠지지 않는다 ────────────
test('설정을 분 시계 직전에 다시 읽어도 그 분의 줄이 빠지지 않는다 — 그대로인 시설코드의 마지막 값만 이어받는다', async () => {
  const dir = tmp();
  writeJson(path.join(dir, 'mapping.json'), { ...EXAMPLE, farm365_url: URL0 });
  writeJson(path.join(dir, 'keys.json'), KEYS);
  const data = [];
  let t = T0 + 55_000;
  const conn = new MockConnector();
  const bridge = new Bridge(conn, {
    mappingPath: path.join(dir, 'mapping.json'), keysPath: path.join(dir, 'keys.json'), statePath: path.join(dir, 'state'),
    log: () => {}, healthMs: 0, heartbeatMs: 0, sleep: async () => {}, timers: noTimers, now: () => t,
    fetchImpl: async (url, o) => { data.push(JSON.parse(o.body)); return json(200, { success: true, reading_id: 'r' }); },
  }).begin();
  try {
    conn.emit('connect');
    conn.emit('message', 'facility/W4.1/status', msg({ CIar_B1: 72, CIar_B2: 55 }));
    t = T0 + 59_900;
    // 코드 연결 승인·키 저장이 분 시계 0.1초 전에 설정을 다시 읽게 했다. 매핑은 bed2 의 배율만 바뀌었다.
    const next = JSON.parse(JSON.stringify(EXAMPLE));
    next.farm365_url = URL0;
    next.live.facility.find(c => c.code === 'CIar_B2').scale = 2;
    writeJson(path.join(dir, 'mapping.json'), next);
    assert.equal(bridge.reload('pairing'), true);
    t = T0 + MIN + 20;
    conn.emit('message', CLOCK_TOPIC, msg({}));                          // 다음 시설 상태(3초 주기)는 아직 오지 않았다
    await bridge.flushNow();
    assert.deepEqual(data.map(d => [d.recorded_at, d.ppfd]), [[new Date(T0 + MIN).toISOString(), 72]]);   // bed1 의 그 분 줄이 있다
    assert.equal(bridge.status().source.missing >= 1, true);             // 매핑이 바뀐 bed2 는 옛 값(배율 1)을 쓰지 않는다
    // 이어받은 값도 30초가 지나면 쓰지 않는다(끊긴 센서의 옛 값을 보내지 않는 규칙 그대로).
    t = T0 + 2 * MIN + 10;
    conn.emit('message', CLOCK_TOPIC, msg({}));
    await bridge.flushNow();
    assert.equal(data.length, 1);
  } finally { bridge.stop(); }
});

// ── (3) Farm365 에서 기기를 다시 켰을 때 ─────────────────────────
test('꺼 둔 기기를 Farm365 에서 다시 켜면 — 하트비트가 active:true 로 답한 바로 그때 쉬는 시간을 지우고 이어 보낸다', async () => {
  const dir = tmp();
  writeJson(path.join(dir, 'mapping.json'), { ...EXAMPLE, farm365_url: URL0 });
  writeJson(path.join(dir, 'keys.json'), KEYS);
  const clock = { wall: T0, mono: 1000 };
  const adv = ms => { clock.wall += ms; clock.mono += ms; };
  let active = false;
  const data = [];
  const fetchImpl = async (url, o) => {
    const bed1 = o.headers['X-Device-Key'] === KEYS[BED1];
    if (url.endsWith('/api/sensors/heartbeat')) return json(200, { success: true, active: bed1 ? active : true, clock_skew_s: 0 });
    if (bed1 && !active) return json(401, { error: '비활성화된 기기입니다.' });
    data.push(JSON.parse(o.body));
    return json(200, { success: true, reading_id: 'r' });
  };
  const lines = [];
  const bridge = new Bridge(new MockConnector(), {
    mappingPath: path.join(dir, 'mapping.json'), keysPath: path.join(dir, 'keys.json'), statePath: path.join(dir, 'state'),
    log: m => lines.push(m), fetchImpl, sleep: async () => {}, timers: noTimers, heartbeatMs: 300_000, firstBeatMs: 0,
    now: () => clock.wall, mono: () => clock.mono,
  }).begin();
  const bed1 = () => bridge.status().keys.find(k => k.key_env === BED1);
  try {
    await bridge.flushNow();
    // 45분 동안 꺼져 있었다 — 쉬는 시간이 30분까지 늘어난다.
    for (let m = 0; m < 45; m++) {
      bridge.outbox.push([{ keyEnv: BED1, body: { recorded_at: new Date(clock.wall).toISOString(), source: 'araon', ppfd: m } }]);
      await bridge.flushNow();
      if (m % 5 === 0) await bridge.beat();
      adv(MIN);
    }
    assert.equal(bed1().state, 'inactive');
    assert.equal(bed1().pending, 45);
    assert.ok(Date.parse(bed1().retry_at) - clock.wall > 5 * MIN, bed1().retry_at);   // 다음 시도는 한참 뒤다
    active = true;                                                       // 농장주가 Farm365 에서 다시 켰다
    await bridge.beat();                                                 // 다음 5분 하트비트
    assert.deepEqual([bed1().state, bed1().retry_at, bed1().inactive], ['ok', null, false]);   // '키 거절'로 보이지 않는다
    await bridge.flushNow();
    assert.equal(data.length, 45);                                       // 기다리지 않고 바로 이어 보냈다
    assert.equal(bed1().pending, 0);
    assert.ok(lines.some(l => /바로 다시 보냅니다/.test(l) && l.includes(BED1)));
    // 하트비트는 통과해도 측정값이 다시 거절되면 평소대로 쉰다(헛돌지 않는다).
    active = false;
    bridge.outbox.push([{ keyEnv: BED1, body: { recorded_at: new Date(clock.wall).toISOString(), source: 'araon', ppfd: 99 } }]);
    await bridge.flushNow();
    assert.equal(bed1().state, 'inactive');
    assert.ok(bed1().retry_at);
  } finally { bridge.stop(); }
});

// ── (5) 버린 연결 코드를 Farm365 에 알린다 ───────────────────────
/** 모의 Farm365(코드 발급·승인·상태·취소). 취소는 승인 전의 코드만 지운다 — 이미 승인됐으면 409 linked. */
function pairRig({ keys = null } = {}) {
  const dir = tmp();
  const clock = { wall: T0, mono: 5000 };
  const lines = [], calls = [], pairings = new Map();
  let n = 0;
  const farm = {
    calls, pairings, down: false, deleteReply: null,
    approve(code, key = `devkey-${code}-ZZZZZZZZ`) {
      const p = [...pairings.values()].find(x => x.code === code);
      if (!p) throw new Error('코드를 찾을 수 없습니다');
      p.linked = { device_key: key, device_name: '아라온 광량', tank_name: '베드 1', account: 'ab***c@example.com' };
      return key;
    },
  };
  const fetchImpl = async (url, o = {}) => {
    const u = new URL(url);
    calls.push({ method: o.method, path: u.pathname, search: u.search, body: o.body || null, redirect: o.redirect });
    if (farm.down) throw new Error(`connect ECONNREFUSED ${u.host}${u.pathname}${u.search} ${o.body || ''}`);
    if (u.pathname === '/api/sensors/pair' && o.method === 'POST') {
      const code = String(100000 + ++n * 111);
      const secret = `${'5ec2e7'.repeat(10)}${String(n).padStart(4, '0')}`;
      pairings.set(secret, { code, expires: clock.wall + 15 * MIN, linked: null });
      return json(200, { code, pairing_secret: secret, expires_at: new Date(clock.wall + 15 * MIN).toISOString() }, { date: new Date(clock.wall).toUTCString() });
    }
    if (u.pathname === '/api/sensors/pair' && o.method === 'DELETE') {
      if (farm.deleteReply) return farm.deleteReply();
      const secret = u.searchParams.get('secret') || JSON.parse(o.body || '{}').pairing_secret;
      const p = pairings.get(secret);
      if (!p) return json(404, { status: 'not_found' });
      if (p.linked) return json(409, { status: 'linked' });
      pairings.delete(secret);
      return json(200, { status: 'cancelled' });
    }
    if (u.pathname === '/api/sensors/pair' && o.method === 'GET') {
      const p = pairings.get(u.searchParams.get('secret'));
      if (!p) return json(404, { status: 'not_found' });
      if (p.linked) return json(200, { status: 'linked', ...p.linked });
      return json(200, { status: clock.wall > p.expires ? 'expired' : 'pending' });
    }
    if (u.pathname === '/api/sensors/heartbeat') return json(200, { success: true, active: true, clock_skew_s: 0 });
    if (u.pathname === '/api/sensors/data' && o.method === 'GET') return json(200, { device_name: '아라온 광량', tank_name: '베드 1', farm_name: '시험 농장', active: true });
    return json(200, { success: true, reading_id: 'r' });
  };
  const timers = { setInterval: () => 1, clearInterval() {}, setTimeout: () => ({}), clearTimeout() {} };
  const mappingPath = path.join(dir, 'mapping.json'), keysPath = path.join(dir, 'keys.json'), statePath = path.join(dir, 'state');
  writeJson(mappingPath, { ...EXAMPLE, farm365_url: URL0 });
  if (keys) writeJson(keysPath, keys);
  const bridge = new Bridge(new MockConnector(), {
    mappingPath, keysPath, statePath, log: m => lines.push(m), fetchImpl, sleep: async () => {}, timers,
    heartbeatMs: 300_000, firstBeatMs: 0, now: () => clock.wall, mono: () => clock.mono,
  }).begin();
  const ctx = { bridge, mappingPath, keysPath, now: () => clock.wall };
  const replies = [];
  const call = async (method, route, body) => { const r = await handle({ method, path: route, body }, ctx); replies.push(r); return r; };
  const adv = ms => { clock.wall += ms; clock.mono += ms; };
  const deletes = () => calls.filter(c => c.method === 'DELETE');
  /** 연결 비밀·기기 키가 응답, 로그, 상태, 파일(keys.json 제외), 요청 주소 어디에도 없다. */
  const noLeak = secrets => {
    bridge.writeHealth();
    const text = [
      JSON.stringify(replies), lines.join('\n'), bridge.logs().join('\n'), JSON.stringify(bridge.status()),
      fs.readFileSync(mappingPath, 'utf8'), calls.filter(c => c.method === 'DELETE').map(c => c.search).join('\n'),
      ...fs.readdirSync(statePath).map(f => { try { return fs.readFileSync(path.join(statePath, f), 'utf8'); } catch { return ''; } }),
    ].join('\n');
    for (const s of secrets) assert.equal(text.includes(s), false, '비밀이 새어 나갔다');
  };
  return { bridge, farm, clock, lines, calls, call, adv, deletes, noLeak, keysPath, session: name => bridge.pairings.sessions.get(name) };
}

test('코드로 연결 — 취소하면 Farm365 에도 알려 그 코드는 나중에 승인되지 않는다. 비밀은 주소가 아니라 본문으로만 간다', async () => {
  const OLD = 'key-bed1-OLDOLDOLD';
  const r = pairRig({ keys: { [BED1]: OLD } });
  try {
    const p = (await r.call('POST', 'pair/start', { key_env: BED1, replace: true })).body.pairing;
    const secret = r.session(BED1).secret;
    const res = await r.call('POST', 'pair/cancel', { key_env: BED1 });
    assert.deepEqual([res.status, res.body.cancelled], [200, true]);     // 화면은 Farm365 의 답을 기다리지 않는다
    await settle();
    assert.equal(r.deletes().length, 1);
    assert.deepEqual([r.deletes()[0].path, r.deletes()[0].search, r.deletes()[0].redirect], ['/api/sensors/pair', '', 'manual']);
    assert.deepEqual(JSON.parse(r.deletes()[0].body), { pairing_secret: secret });
    assert.throws(() => r.farm.approve(p.code), /찾을 수 없습니다/);     // 버린 코드는 더 승인할 수 없다
    assert.equal(JSON.parse(fs.readFileSync(r.keysPath, 'utf8'))[BED1], OLD);   // 쓰던 키는 그대로다
    assert.equal(r.bridge.status().keys.find(k => k.key_env === BED1).state, 'ok');
    r.noLeak([secret]);
  } finally { r.bridge.stop(); }
});

test('코드로 연결 — 이쪽 시계로 만료시킨 코드와 서비스를 멈출 때 기다리던 코드도 Farm365 에 알린다. Farm365 가 만료라고 답한 코드는 알리지 않는다', async () => {
  const r = pairRig();
  try {
    // ① 마지막 물음에 Farm365 가 '아직 기다리는 중'이라고 답했다(두 시계가 조금 어긋난다) — 이쪽에서 닫고 알린다.
    const a = (await r.call('POST', 'pair/start', { key_env: BED1 })).body.pairing;
    const s1 = r.session(BED1);
    r.clock.mono += 15 * MIN + 1000; r.clock.wall += 14 * MIN;
    await r.bridge.pairings.poll(s1);
    await settle();
    assert.equal(s1.state, 'expired');
    assert.equal(r.deletes().length, 1);
    assert.throws(() => r.farm.approve(a.code), /찾을 수 없습니다/);
    // ② Farm365 가 스스로 만료라고 답하면 더 알릴 것이 없다.
    await r.call('POST', 'pair/start', { key_env: BED1 });
    const s2 = r.session(BED1);
    r.adv(16 * MIN);
    await r.bridge.pairings.poll(s2);
    await settle();
    assert.equal(s2.state, 'expired');
    assert.equal(r.deletes().length, 1);
    // ③ 서비스를 멈춘다 — 기다리던 코드를 알린다(화면에서 코드가 사라진 뒤 승인되지 않게).
    const c = (await r.call('POST', 'pair/start', { key_env: 'FARM365_KEY_BED2' })).body.pairing;
    const secret = r.session('FARM365_KEY_BED2').secret;
    r.bridge.stop();
    await settle();
    assert.equal(r.deletes().length, 2);
    assert.throws(() => r.farm.approve(c.code), /찾을 수 없습니다/);
    r.noLeak([secret]);
  } finally { r.bridge.stop(); }
});

test('코드로 연결 — 취소가 승인보다 늦었으면(409) 새 기기 키를 받아 저장한다. 쓰던 키가 죽은 채로 남지 않는다', async () => {
  const OLD = 'key-bed1-OLDOLDOLD';
  const r = pairRig({ keys: { [BED1]: OLD } });
  try {
    const p = (await r.call('POST', 'pair/start', { key_env: BED1, replace: true })).body.pairing;
    const secret = r.session(BED1).secret;
    const key = r.farm.approve(p.code);                                  // 농장주가 막 승인했다 — Farm365 는 키를 새로 냈다
    await r.call('POST', 'pair/cancel', { key_env: BED1 });              // 그것을 모르고 화면에서 취소했다
    await settle();
    assert.equal(JSON.parse(fs.readFileSync(r.keysPath, 'utf8'))[BED1], key);
    assert.equal(r.bridge.currentKey(BED1), key);                        // 다시 읽어 새 키로 보낸다
    const view = (await r.call('GET', 'pair/status')).body.pairings.find(x => x.key_env === BED1);
    assert.deepEqual([view.state, view.paired, 'code' in view], ['paired', true, false]);
    assert.equal(r.session(BED1).secret, null);
    assert.ok(r.lines.some(l => /이미 Farm365 에서 승인/.test(l)));
    r.noLeak([secret, key]);
  } finally { r.bridge.stop(); }
});

test('코드로 연결 — Farm365 에 알리지 못해도(끊김·오류 답) 취소는 그대로 되고 로그에만 남는다', async () => {
  const r = pairRig();
  try {
    await r.call('POST', 'pair/start', { key_env: BED1 });
    const s1 = r.session(BED1).secret;
    r.farm.down = true;
    const res = await r.call('POST', 'pair/cancel', { key_env: BED1 });
    assert.deepEqual([res.status, res.body.cancelled, res.body.pairings], [200, true, []]);
    await settle();
    r.farm.down = false;
    assert.ok(r.lines.some(l => /알리지 못했습니다/.test(l) && /15분 뒤/.test(l)));
    await r.call('POST', 'pair/start', { key_env: BED1 });
    const s2 = r.session(BED1).secret;
    r.farm.deleteReply = () => json(500, { error: '취소에 실패했습니다.' });
    assert.equal((await r.call('POST', 'pair/cancel', { key_env: BED1 })).status, 200);
    await settle();
    assert.equal(r.lines.filter(l => /알리지 못했습니다/.test(l)).length, 2);
    assert.equal(r.bridge.status().config_ok, true);
    assert.equal(fs.existsSync(r.keysPath), false);
    r.noLeak([s1, s2]);
  } finally { r.bridge.stop(); }
});

// ── (4)·(1) 화면과 문서의 글 ─────────────────────────────────────
test('글 — Farm365 메뉴 이름은 「농장·기기 관리」, ① 의 앞선 줄 안내는 실제 동작과 같다. 버전은 0.3.2', () => {
  const js = fs.readFileSync(path.join(ROOT, 'edge-app/www/assets/js/app.js'), 'utf8');
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  const pairing = fs.readFileSync(path.join(ROOT, 'lib/pairing.js'), 'utf8');
  for (const [name, text] of [['app.js', js], ['README.md', readme], ['lib/pairing.js', pairing]]) {
    assert.equal(/농장·베드\s*(→|」\s*화면)/.test(text), false, `${name} 에 없는 메뉴 이름(농장·베드)이 남아 있다`);
    assert.match(text, /농장·기기 관리/, name);
  }
  const ahead = /verdictAhead: '([^']*)'/.exec(js)[1];
  assert.doesNotMatch(ahead, /10분/);
  assert.match(ahead, /기다리지 않고/);
  assert.match(ahead, /새로 잰 값이 먼저/);
  assert.match(ahead, /받은 시각으로 저장/);
  assert.equal(VERSION, '0.3.2');
  assert.equal(JSON.parse(fs.readFileSync(path.join(ROOT, 'edge-app/package-lock.json'), 'utf8')).version, '0.3.2');
});
