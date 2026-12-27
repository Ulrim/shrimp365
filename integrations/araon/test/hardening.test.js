'use strict';
// 상용화 보강(설계 5·5.1) 시험 — 백오프, 키 거절 보류, 상한, 하트비트, 설정 오류 상태, 설정 화면 API.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const { parseMapping } = require('../lib/mapping');
const { Outbox, flush } = require('../lib/sender');
const { Gates, delayMs, SCHEDULES } = require('../lib/backoff');
const { Health } = require('../lib/health');
const { heartbeatBody, sendHeartbeats } = require('../lib/heartbeat');
const { createLogger, maskSecrets } = require('../lib/logger');
const { Bridge } = require('../lib/start');
const { handle, ROUTES } = require('../lib/provider-api');
const { VERSION } = require('../lib/version');
const { CLOCK_TOPIC } = require('../lib/live');

const ROOT = path.join(__dirname, '..');
const EXAMPLE = JSON.parse(fs.readFileSync(path.join(ROOT, 'mapping.example.json'), 'utf8'));
const KEYS = { FARM365_KEY_BED1: 'key-bed1-AAAAAAAA', FARM365_KEY_BED2: 'key-bed2-BBBBBBBB', FARM365_KEY_BED3: 'key-bed3-CCCCCCCC', FARM365_KEY_BED4: 'key-bed4-DDDDDDDD', FARM365_KEY_TANK: 'key-tank-EEEEEEEE' };
const URL0 = 'https://farm.example';
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'araon-h-'));
const mappingFor = (keys = KEYS) => parseMapping({ ...EXAMPLE, farm365_url: URL0 }, keys);
const noSleep = async () => {};
const row = (keyEnv, minute, extra = {}) => ({ keyEnv, body: { recorded_at: new Date(Date.UTC(2026, 11, 22, 0, minute)).toISOString(), source: 'araon', ppfd: minute, ...extra } });
const json = (status, body) => new Response(JSON.stringify(body), { status });
const stored = () => json(200, { success: true, reading_id: 'r' });

class MockConnector extends EventEmitter {
  constructor() { super(); this.requests = []; }
  subscribe(t, q) { this.requests.push([t, q]); }
}

test('백오프 일정 — 통신 5초→10분, 키 거절 1분→30분, 성공하면 처음부터', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 20].map(n => delayMs(n, SCHEDULES.net) / 1000), [5, 10, 20, 40, 80, 160, 320, 600, 600, 600]);
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map(n => delayMs(n, SCHEDULES.auth) / 60_000), [1, 2, 4, 8, 16, 30, 30]);
  const g = new Gates();
  assert.equal(g.ready('K', 0), true);
  assert.equal(g.fail('K', 'net', 1000), 5000);
  assert.equal(g.ready('K', 5999), false);
  assert.equal(g.ready('K', 6000), true);
  assert.equal(g.fail('K', 'net', 6000), 10_000);
  assert.equal(g.fail('K', 'auth', 7000, 401), 60_000);   // 종류가 바뀌면 그 종류의 처음부터
  assert.equal(g.ready('OTHER', 7000), true);              // 다른 키는 막지 않는다
  g.ok('K');
  assert.equal(g.fail('K', 'net', 8000), 5000);
});

test('401 — 줄을 버리지 않고 그 키만 쉬다가, 키를 고치면 순서대로 이어 보낸다', async () => {
  const dir = tmp();
  const outbox = new Outbox(dir);
  outbox.push([row('FARM365_KEY_BED1', 0), row('FARM365_KEY_BED1', 1), row('FARM365_KEY_BED2', 0)]);
  const gates = new Gates();
  let t = 1_000_000;
  const health = new Health({ mono: () => t });
  let good = false;
  const hits = [];
  const fetchImpl = async (url, o) => {
    hits.push([o.headers['X-Device-Key'], JSON.parse(o.body).ppfd]);
    assert.equal(o.redirect, 'manual');
    if (o.headers['X-Device-Key'] === KEYS.FARM365_KEY_BED1 && !good) return json(401, { error: '유효하지 않은 기기 키입니다.' });
    return stored();
  };
  const opts = { outbox, mapping: mappingFor(), fetchImpl, sleep: noSleep, gates, health, mono: () => t };   // 쉬는 시간은 단조 시계로 잰다
  let st = await flush(opts);
  assert.deepEqual(st, { sent: 1, rejected: 0, deferred: 2, more: 0 });       // BED2 는 그대로 간다
  assert.equal(fs.existsSync(path.join(dir, 'rejected.jsonl')), false);      // 거절로 버리지 않았다
  assert.equal(outbox.read().length, 2);
  const snap = health.snapshot({ outbox, gates, mapping: mappingFor(), hasKey: () => true });
  const bed1 = snap.keys.find(k => k.key_env === 'FARM365_KEY_BED1');
  assert.equal(bed1.state, 'key_rejected');
  assert.equal(bed1.pending, 2);
  assert.match(snap.last_error.message, /key rejected/);
  assert.equal(JSON.stringify(snap).includes(KEYS.FARM365_KEY_BED1), false);

  hits.length = 0;
  t += 30_000;                                 // 아직 쉬는 중 — 요청을 보내지 않는다
  st = await flush(opts);
  assert.deepEqual([st.sent, st.deferred, hits.length], [0, 2, 0]);
  t += 31_000;                                 // 1분 지남 — 다시 물어본다(아직 거절)
  st = await flush(opts);
  assert.equal(hits.length, 1);
  assert.equal(gates.get('FARM365_KEY_BED1').until - t, 120_000);   // 다음은 2분 뒤
  assert.equal(outbox.read().length, 2);

  good = true; gates.reset('FARM365_KEY_BED1');   // 키를 고쳤다
  hits.length = 0;
  st = await flush(opts);
  assert.deepEqual(st, { sent: 2, rejected: 0, deferred: 0, more: 0 });
  assert.deepEqual(hits.map(h => h[1]), [0, 1]);                    // 잃지 않고 순서대로
  assert.equal(outbox.read().length, 0);
  assert.equal(health.snapshot({ outbox, gates, mapping: mappingFor(), hasKey: () => true }).keys.find(k => k.key_env === 'FARM365_KEY_BED1').state, 'ok');
});

test('5xx·통신 오류 — 키별로 쉬는 시간이 늘고 성공하면 지워진다, 주소 넘김(3xx)은 버리지 않는다', async () => {
  const outbox = new Outbox(tmp());
  outbox.push([row('FARM365_KEY_BED1', 0)]);
  const gates = new Gates();
  let t = 0, mode = 503, calls = 0;
  const fetchImpl = async () => {
    calls++;
    if (mode === 'throw') throw new Error('ECONNREFUSED');
    return mode === 200 ? stored() : new Response('', { status: mode, headers: mode === 301 ? { location: 'https://elsewhere.example/' } : {} });
  };
  const opts = { outbox, mapping: mappingFor(), fetchImpl, sleep: noSleep, gates, mono: () => t };
  await flush(opts);
  assert.equal(gates.get('FARM365_KEY_BED1').until, 5000);
  t = 4999; await flush(opts);
  assert.equal(calls, 1);                                  // 쉬는 동안은 보내지 않는다
  t = 5000; mode = 'throw'; await flush(opts);
  assert.equal(calls, 2);
  assert.equal(gates.get('FARM365_KEY_BED1').until, 15_000);   // 10초
  t = 15_000; mode = 301; await flush(opts);
  assert.equal(outbox.read().length, 1);                   // 3xx 로 버리지 않는다
  assert.equal(outbox.rejectedCount, 0);
  t += 20_000; mode = 200;
  assert.deepEqual(await flush(opts), { sent: 1, rejected: 0, deferred: 0, more: 0 });
  assert.equal(gates.get('FARM365_KEY_BED1'), null);
});

test('중복 응답(duplicate:true)은 성공으로 친다', async () => {
  const dir = tmp();
  const outbox = new Outbox(dir);
  outbox.push([row('FARM365_KEY_BED1', 0), row('FARM365_KEY_BED1', 1)]);
  let n = 0;
  const fetchImpl = async () => (++n === 1
    ? json(200, { success: true, reading_id: 'old', duplicate: true, alerts_triggered: 0 })
    : json(200, { success: true, duplicate: true }));
  assert.deepEqual(await flush({ outbox, mapping: mappingFor(), fetchImpl, sleep: noSleep }), { sent: 2, rejected: 0, deferred: 0, more: 0 });
  assert.equal(fs.existsSync(path.join(dir, 'rejected.jsonl')), false);
  assert.equal(outbox.push([row('FARM365_KEY_BED1', 0)]), 0);   // 보낸 것으로 기억한다
});

test('outbox 상한 — 7일 넘은 줄과 줄 수를 넘는 가장 오래된 줄을 버리고 dropped 로 센다', () => {
  const dir = tmp();
  const outbox = new Outbox(dir);
  const nowMs = Date.UTC(2026, 11, 22, 1, 0);
  const old = { keyEnv: 'FARM365_KEY_BED1', body: { recorded_at: new Date(nowMs - 8 * 86400_000).toISOString(), ppfd: 1 } };
  outbox.push([old, ...[0, 1, 2, 3, 4, 5].map(m => row('FARM365_KEY_BED1', m))]);
  assert.equal(outbox.enforceLimits({ nowMs }), 1);                 // 나이
  assert.equal(outbox.read().length, 6);
  assert.equal(outbox.enforceLimits({ nowMs, maxRows: 4 }), 2);     // 줄 수 — 오래된 것부터
  assert.deepEqual(outbox.read().map(i => i.body.ppfd), [2, 3, 4, 5]);
  assert.equal(outbox.droppedCount, 3);
  assert.equal(outbox.enforceLimits({ nowMs, maxRows: 4 }), 0);
  // 누계는 health.json 을 거쳐 재시작 뒤에도 이어진다.
  const file = path.join(dir, 'health.json');
  const h1 = new Health({ file });
  assert.equal(h1.write(h1.snapshot({ outbox })), true);
  const again = new Outbox(dir);
  assert.equal(new Health({ file }).snapshot({ outbox: again }).outbox.dropped, 3);
});

test('키별 묶음 상한 — 밀린 줄이 많아도 한 번에 정한 만큼만 떼고 more 로 알린다', async () => {
  const outbox = new Outbox(tmp());
  outbox.push([0, 1, 2, 3, 4].map(m => row('FARM365_KEY_BED1', m)).concat([row('FARM365_KEY_BED2', 0)]));
  const seen = [];
  const fetchImpl = async (u, o) => { seen.push(JSON.parse(o.body).ppfd); return stored(); };
  const st = await flush({ outbox, mapping: mappingFor(), fetchImpl, sleep: noSleep, perKey: 2 });
  assert.deepEqual(st, { sent: 3, rejected: 0, deferred: 0, more: 3 });
  assert.deepEqual(outbox.read().map(i => i.body.ppfd), [2, 3, 4]);   // 남은 줄은 순서 그대로
});

test('rejected.jsonl 은 상한에서 .1 로 한 번 돌고, 보낸 표시는 실행 중에도 정리된다', () => {
  const dir = tmp();
  const outbox = new Outbox(dir, { rejectedMaxBytes: 300 });
  for (let m = 0; m < 6; m++) outbox.reject(row('FARM365_KEY_BED1', m), 400, 'bad value');
  const file = path.join(dir, 'rejected.jsonl');
  assert.equal(fs.existsSync(file + '.1'), true);
  assert.ok(fs.statSync(file).size < 600);
  assert.deepEqual(fs.readdirSync(dir).filter(f => f.startsWith('rejected')).sort(), ['rejected.jsonl', 'rejected.jsonl.1']);
  assert.equal(outbox.rejectedCount, 6);
  const sum = outbox.rejectedSummary();
  assert.equal(sum[0].status, 400);
  assert.equal(sum[0].detail, 'bad value');
  assert.equal('body' in sum[0], false);

  const nowMs = Date.UTC(2026, 11, 22);
  outbox.markSent({ keyEnv: 'K', body: { recorded_at: new Date(nowMs - 41 * 86400_000).toISOString() } });
  outbox.markSent({ keyEnv: 'K', body: { recorded_at: new Date(nowMs - 86400_000).toISOString() } });
  assert.equal(outbox.pruneSent(nowMs), 1);
  assert.equal(fs.readFileSync(path.join(dir, 'sent.txt'), 'utf8').trim().split('\n').length, 1);
});

test('하트비트 — 본문 모양(설계 4.2), 키 값 없음, 시계 차이 기록', async () => {
  const outbox = new Outbox(tmp());
  outbox.push([row('FARM365_KEY_BED1', 3), row('FARM365_KEY_BED1', 4), row('FARM365_KEY_BED2', 5)]);
  const mapping = mappingFor();
  let t = Date.UTC(2026, 11, 25, 3, 0);
  const health = new Health({ now: () => t });
  health.setConfig(true);
  health.noteSent('FARM365_KEY_BED1', t - 60_000);
  health.noteError(`통신 오류 X-Device-Key: ${KEYS.FARM365_KEY_BED2}`, 'FARM365_KEY_BED2');
  const snapshot = () => health.snapshot({ outbox, gates: new Gates(), mapping, hasKey: n => !!KEYS[n] });
  const body = heartbeatBody(snapshot(), 'FARM365_KEY_BED1', t);
  assert.deepEqual(Object.keys(body).sort(), ['agent', 'config_ok', 'detail', 'device_time', 'outbox', 'rejected', 'sent', 'started_at', 'version']);
  assert.equal(body.agent, 'araon-bridge');
  assert.equal(body.version, VERSION);
  assert.equal(body.device_time, '2026-12-25T03:00:00.000Z');
  assert.deepEqual(body.outbox, { pending: 2, oldest_at: '2026-12-22T00:03:00.000Z' });   // 이 기기의 줄만
  assert.deepEqual(body.rejected, { count: 0 });
  assert.equal(body.config_ok, true);
  assert.deepEqual([body.detail.facility, body.detail.codes], ['W4.1', 6]);
  assert.equal('last_error' in body, false);            // 다른 기기의 오류는 싣지 않는다

  const posts = [];
  const fetchImpl = async (url, o) => {
    posts.push({ url, key: o.headers['X-Device-Key'], body: JSON.parse(o.body) });
    if (o.headers['X-Device-Key'] === KEYS.FARM365_KEY_BED3) throw new Error('network down');
    if (o.headers['X-Device-Key'] === KEYS.FARM365_KEY_BED4) return json(500, {});
    return json(200, { success: true, server_time: 'x', active: true, clock_skew_s: o.headers['X-Device-Key'] === KEYS.FARM365_KEY_TANK ? 300 : 2 });
  };
  const logs = [];
  const res = await sendHeartbeats({ mapping, health, snapshot, fetchImpl, log: m => logs.push(m), now: () => t });
  assert.deepEqual(res, { ok: 3, failed: 2 });                           // 실패해도 던지지 않는다
  assert.equal(posts.length, 5);
  assert.ok(posts.every(p => p.url === URL0 + '/api/sensors/heartbeat'));
  const bed2 = posts.find(p => p.key === KEYS.FARM365_KEY_BED2).body;
  assert.match(bed2.last_error.message, /통신 오류/);
  assert.equal(JSON.stringify(posts.map(p => p.body)).includes('key-bed'), false);   // 본문에 키 값 없음
  assert.equal(snapshot().clock.warning, true);
  assert.ok(logs.some(m => /시계/.test(m) && /300초/.test(m)));
  assert.equal(snapshot().keys.find(k => k.key_env === 'FARM365_KEY_BED1').clock_skew_s, 2);
});

function bridgeIn(dir, extra = {}) {
  const conn = new MockConnector();
  const lines = [];
  const bridge = new Bridge(conn, {
    mappingPath: path.join(dir, 'mapping.json'), keysPath: path.join(dir, 'keys.json'), statePath: path.join(dir, 'state'),
    log: m => lines.push(m), healthMs: 0, heartbeatMs: 0, sleep: noSleep, fetchImpl: async () => stored(), ...extra,
  }).begin();
  return { conn, bridge, lines, ctx: { bridge, mappingPath: path.join(dir, 'mapping.json'), keysPath: path.join(dir, 'keys.json') } };
}
const writeJson = (file, v) => fs.writeFileSync(file, JSON.stringify(v));

test('설정 오류 — 죽지 않고 config_ok:false 로 떠 있다가, 파일을 고치면 재시작 없이 다시 읽는다', async () => {
  const dir = tmp();
  const { conn, bridge, lines } = bridgeIn(dir);
  try {
    let s = bridge.status();
    assert.equal(s.config_ok, false);
    assert.match(s.config_error, /아직 설정이 없습니다/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'state', 'health.json'), 'utf8')).config_ok, false);
    conn.emit('connect');
    conn.emit('message', CLOCK_TOPIC, { getJSON: () => ({}) });      // 설정 없이 메시지가 와도 죽지 않는다
    assert.deepEqual(conn.requests, []);

    writeJson(path.join(dir, 'mapping.json'), { ...EXAMPLE, farm365_url: 'http://insecure.example' });
    bridge.housekeeping();
    assert.match(bridge.status().config_error, /https/);

    writeJson(path.join(dir, 'mapping.json'), { ...EXAMPLE, farm365_url: URL0 });
    writeJson(path.join(dir, 'keys.json'), KEYS);
    bridge.housekeeping();                                          // 1분 주기 작업이 바뀐 파일을 알아챈다
    s = bridge.status();
    assert.equal(s.config_ok, true);
    assert.equal(s.config_error, null);
    assert.equal(s.connected, true);
    assert.deepEqual(conn.requests.map(r => r[0]), ['facility/W4.1/status', CLOCK_TOPIC]);   // 이미 붙어 있으니 바로 구독
    assert.equal(s.keys.length, 5);
    assert.ok(s.keys.every(k => k.has_key && k.state === 'ok'));

    // 돌던 중에 설정 파일이 깨지면 앞선 설정으로 계속 보내고 오류만 알린다.
    fs.writeFileSync(path.join(dir, 'mapping.json'), '{ broken');
    bridge.housekeeping();
    s = bridge.status();
    assert.equal(s.config_ok, false);
    assert.equal(s.farm365_url, URL0);
    assert.ok(bridge.state);
    assert.ok(lines.some(l => /앞선 설정으로 계속/.test(l)));
    assert.equal(lines.join('\n').includes('key-bed'), false);
  } finally { bridge.stop(); }
});

test('브리지 — 하트비트가 응답 없이 매달려도 측정값은 나간다, 메시지 처리 오류로 죽지 않는다', async () => {
  const dir = tmp();
  writeJson(path.join(dir, 'mapping.json'), { ...EXAMPLE, farm365_url: URL0 });
  writeJson(path.join(dir, 'keys.json'), KEYS);
  const data = [];
  const fetchImpl = async (url, o) => {
    if (url.endsWith('/api/sensors/heartbeat')) return new Promise(() => {});   // 끝나지 않는 하트비트
    data.push(JSON.parse(o.body));
    return stored();
  };
  let t = Date.UTC(2026, 11, 22, 0, 0, 30);
  const { conn, bridge } = bridgeIn(dir, { fetchImpl, now: () => t });
  try {
    conn.emit('connect');
    bridge.beat();                                                    // 기다리지 않는다
    conn.emit('message', 'facility/W4.1/status', { getJSON: () => ({ CIar_B1: 72, FNte: 19.2 }) });
    conn.emit('message', 'facility/W4.1/status', { getJSON() { throw new Error('broken payload'); } });
    t = Date.UTC(2026, 11, 22, 0, 1, 0);
    conn.emit('message', CLOCK_TOPIC, { getJSON: () => ({}) });
    await bridge.flushNow();
    assert.equal(data.length, 2);                                     // 0.3.1 — 시각 때문에 세워 두지 않는다(그 분의 줄은 그 분에 간다)
    t += 1000;
    await bridge.flushNow();
    assert.deepEqual(data.map(d => d.ppfd ?? d.temperature).sort(), [19.2, 72]);
    const s = bridge.status();
    assert.equal(s.sent.count, 2);
    assert.equal(s.outbox.pending, 0);
    assert.equal(s.source.messages, 1);
    assert.equal(JSON.stringify(s).includes('key-'), false);
  } finally { bridge.stop(); }
});

const walk = (v, fn) => { fn(v); if (v && typeof v === 'object') for (const x of Object.values(v)) walk(x, fn); };

test('설정 화면 API — 키는 쓰기 전용: 어떤 경로도(진단 포함) 키 값을 돌려주지 않는다', async () => {
  const dir = tmp();
  const { bridge, ctx } = bridgeIn(dir);
  try {
    let r = await handle({ method: 'PUT', path: 'config', body: { mapping: { ...EXAMPLE, farm365_url: URL0, secret_note: 'x' } } }, ctx);
    assert.equal(r.status, 200);
    assert.equal(r.body.applied, true);
    const savedMapping = JSON.parse(fs.readFileSync(ctx.mappingPath, 'utf8'));
    assert.equal('secret_note' in savedMapping, false);                // 아는 칸만 저장
    assert.equal('_note' in savedMapping.live, false);

    r = await handle({ method: 'PUT', path: 'keys', body: KEYS }, ctx);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.keys.map(k => [k.key_env, k.has_key, k.used]), Object.keys(KEYS).sort().map(k => [k, true, true]));
    assert.deepEqual(JSON.parse(fs.readFileSync(ctx.keysPath, 'utf8')), KEYS);
    if (process.platform !== 'win32') assert.equal(fs.statSync(ctx.keysPath).mode & 0o077, 0);   // 남이 못 읽게
    assert.equal(bridge.status().keys.every(k => k.has_key), true);     // 재시작 없이 반영

    // 로그와 오류에 키가 섞여 들어가도 가려진다.
    bridge.log(`시험: X-Device-Key: ${KEYS.FARM365_KEY_BED1} 로 보냄, 그리고 ${KEYS.FARM365_KEY_TANK}`);
    bridge.health.noteError(`오류 ${KEYS.FARM365_KEY_BED2}`, 'FARM365_KEY_BED2');
    bridge.outbox.reject(row('FARM365_KEY_BED3', 1), 400, `bad ${KEYS.FARM365_KEY_BED3}`);

    const fetchImpl = async (url, o) => json(200, { device_name: '센서', active: true, tank_name: '베드 1', farm_name: '시험 농장', account: 'ab***@example.com', echo: o.headers['X-Device-Key'] });
    const all = [];
    // 코드로 연결(pair/*)은 Farm365 의 답이 따로 필요하다 — test/pairing.test.js 가 같은 검사(비밀이 어느 응답에도 없다)를 한다.
    for (const [method, route] of ROUTES.filter(([, r]) => !r.startsWith('pair/'))) {
      const body = method === 'PUT' && route === 'config' ? { mapping: savedMapping } : method === 'PUT' ? { FARM365_KEY_BED1: KEYS.FARM365_KEY_BED1 } : {};
      const res = await handle({ method, path: route, body }, { ...ctx, fetchImpl });
      assert.equal(res.status, 200, `${method} ${route}`);
      all.push(res.body);
    }
    const text = JSON.stringify(all);
    for (const v of Object.values(KEYS)) assert.equal(text.includes(v), false, '응답에 키 값이 있다');
    walk(all, v => { if (v && typeof v === 'object') for (const k of Object.keys(v)) assert.ok(!/^(api_key|last_payload|value|secret)$/.test(k)); });
    const diag = all[all.length - 1];
    assert.equal(diag.version, VERSION);
    assert.ok(diag.logs.length > 0 && diag.logs.length <= 200);
    assert.ok(diag.logs.some(l => l.includes('●●●●')));
    assert.equal(diag.rejected_recent[0].status, 400);
    assert.equal(diag.config.keys.length, 5);
    assert.deepEqual((await handle({ method: 'GET', path: 'keys' }, ctx)).status, 405);   // 읽는 경로가 없다
    assert.equal((await handle({ method: 'GET', path: 'nope' }, ctx)).status, 404);
    assert.equal((await handle({ method: 'GET', path: 'status' }, { ...ctx, bridge: null })).status, 503);
  } finally { bridge.stop(); }
});

test('설정 화면 API — 틀린 설정·키는 거절하고 앞선 것을 덮지 않는다, 주소의 서버가 바뀌면 키를 지운다', async () => {
  const dir = tmp();
  const { bridge, ctx } = bridgeIn(dir);
  try {
    const good = { ...EXAMPLE, farm365_url: URL0 };
    assert.equal((await handle({ method: 'PUT', path: 'config', body: { mapping: good } }, ctx)).status, 200);
    const before = fs.readFileSync(ctx.mappingPath, 'utf8');
    const bads = [
      { ...good, farm365_url: 'http://plain.example' },
      { ...good, farm365_url: 'https://user:pw@farm.example' },
      { ...good, devices: {} },
      { ...good, devices: { ...good.devices, dup: { key_env: 'FARM365_KEY_BED1', metrics: ['ppfd'] } } },
      { ...good, live: { facility: [{ facility: 'W4.1', code: 'bad code', device: 'bed1', metric: 'ppfd' }] } },
      { ...good, live: { facility: [{ facility: 'W4.1', code: 'CIar', device: 'ghost', metric: 'ppfd' }] } },
      { ...good, live: { facility: [], topics: [] } },                 // 읽을 것이 없다
      'not an object', null,
    ];
    for (const mapping of bads) {
      const r = await handle({ method: 'PUT', path: 'config', body: { mapping } }, ctx);
      assert.equal(r.status, 400, JSON.stringify(mapping).slice(0, 80));
      assert.equal(r.body.code, 'INVALID_CONFIG');
      assert.ok(r.body.message.length > 0);
    }
    assert.equal(fs.readFileSync(ctx.mappingPath, 'utf8'), before);    // 앞선 설정 그대로
    assert.equal(bridge.status().config_ok, true);
    assert.equal((await handle({ method: 'PUT', path: 'config', body: 'x' }, ctx)).status, 400);

    // 키 검사 — 값은 오류 문구에 싣지 않는다.
    assert.equal((await handle({ method: 'PUT', path: 'keys', body: KEYS }, ctx)).status, 200);
    for (const body of [{ lower_case: 'abcdefgh1234' }, { FARM365_KEY_BED1: 'short' }, { FARM365_KEY_BED1: 'has space inside' }, { FARM365_KEY_BED1: 12345678 }, {}]) {
      const r = await handle({ method: 'PUT', path: 'keys', body }, ctx);
      assert.equal(r.status, 400);
      assert.equal(JSON.stringify(r.body).includes('has space'), false);
    }
    assert.deepEqual(JSON.parse(fs.readFileSync(ctx.keysPath, 'utf8')), KEYS);
    // 빈 값은 그 키만 지운다.
    assert.equal((await handle({ method: 'PUT', path: 'keys', body: { FARM365_KEY_BED4: '' } }, ctx)).status, 200);
    assert.equal('FARM365_KEY_BED4' in JSON.parse(fs.readFileSync(ctx.keysPath, 'utf8')), false);
    assert.equal(bridge.status().keys.find(k => k.key_env === 'FARM365_KEY_BED4').state, 'missing');

    // 같은 서버 안에서 바꾸는 것은 키를 건드리지 않는다. 서버가 바뀌면 지운다(주소만 바꿔 키를 빼 가지 못하게).
    let r = await handle({ method: 'PUT', path: 'config', body: { mapping: { ...good, farm365_url: URL0 + '/' } } }, ctx);
    assert.equal(r.body.keys_cleared, false);
    r = await handle({ method: 'PUT', path: 'config', body: { mapping: { ...good, farm365_url: 'https://attacker.example' } } }, ctx);
    assert.equal(r.status, 200);
    assert.equal(r.body.keys_cleared, true);
    assert.deepEqual(JSON.parse(fs.readFileSync(ctx.keysPath, 'utf8')), {});
    assert.ok(r.body.status.keys.every(k => k.has_key === false && k.state === 'missing'));
  } finally { bridge.stop(); }
});

test('설정 화면 API — 연결 시험: 키별로 Farm365 에 물어 농장·베드를 돌려준다(아는 칸만)', async () => {
  const dir = tmp();
  const { bridge, ctx } = bridgeIn(dir);
  try {
    assert.equal((await handle({ method: 'POST', path: 'test', body: {} }, ctx)).status, 409);   // 설정 전
    const mapping = { farm365_url: URL0, devices: { a: { key_env: 'KEY_A', metrics: ['ppfd'] }, b: { key_env: 'KEY_B', metrics: ['ppfd'] }, c: { key_env: 'KEY_C', metrics: ['ppfd'] }, d: { key_env: 'KEY_D', metrics: ['ppfd'] } },
      live: { facility: [{ facility: 'W1', code: 'CIar', device: 'a', metric: 'ppfd' }] } };
    await handle({ method: 'PUT', path: 'config', body: { mapping } }, ctx);
    await handle({ method: 'PUT', path: 'keys', body: { KEY_A: 'good-key-aaaa', KEY_B: 'wrong-key-bbbb', KEY_C: 'offline-key-cc' } }, ctx);
    const calls = [];
    const fetchImpl = async (url, o) => {
      calls.push([url, o.method, o.redirect]);
      const k = o.headers['X-Device-Key'];
      if (k === 'good-key-aaaa') return json(200, { device_name: 'D'.repeat(200), active: true, tank_name: '베드 1', farm_name: '시험 농장', account: 'ab***@example.com', api_key: k, extra: '<b>x</b>' });
      if (k === 'wrong-key-bbbb') return json(401, { error: '유효하지 않은 기기 키입니다.' });
      throw new Error(`connect ECONNREFUSED while sending ${k}`);
    };
    const r = await handle({ method: 'POST', path: 'test', body: {} }, { ...ctx, fetchImpl });
    assert.equal(r.status, 200);
    assert.equal(r.body.url, URL0);
    assert.deepEqual(calls[0], [URL0 + '/api/sensors/data', 'GET', 'manual']);
    const [a, b, c, d] = r.body.results;
    assert.deepEqual(Object.keys(a).sort(), ['account', 'active', 'device_name', 'farm_name', 'key_env', 'ok', 'status', 'tank_name']);
    assert.deepEqual([a.ok, a.farm_name, a.tank_name, a.account, a.device_name.length], [true, '시험 농장', '베드 1', 'ab***@example.com', 80]);
    assert.deepEqual([b.ok, b.reason, b.status], [false, 'key_rejected', 401]);
    assert.deepEqual([c.ok, c.reason], [false, 'network']);
    assert.equal(c.message.includes('offline-key'), false);
    assert.deepEqual([d.ok, d.reason], [false, 'no_key']);
    assert.equal(calls.length, 3);                                     // 키 없는 기기는 묻지 않는다
    const one = await handle({ method: 'POST', path: 'test', body: { key_env: 'KEY_A' } }, { ...ctx, fetchImpl });
    assert.equal(one.body.results.length, 1);
  } finally { bridge.stop(); }
});

test('로그 — 키를 가리고 최근 200줄만 둔다', () => {
  const out = [];
  const logger = createLogger({ sink: l => out.push(l), secrets: () => ['super-secret-key'], now: () => 0 });
  for (let i = 0; i < 250; i++) logger.log(`줄 ${i} super-secret-key`);
  assert.equal(logger.lines().length, 200);
  assert.match(logger.lines()[199], /^1970-01-01T00:00:00.000Z 줄 249 ●●●●$/);
  assert.equal(out.join('').includes('super-secret-key'), false);
  assert.equal(maskSecrets('X-Device-Key: abcd1234 / Authorization: Bearer zzzzzzzzzz / "api_key":"qwer"').match(/abcd1234|zzzzzzzzzz|qwer/), null);
});

test('버전 — lib/version.js, manifest.json, package.json 이 같다. manifest 는 설정 화면 API 를 선언한다', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'edge-app', 'manifest.json'), 'utf8'));
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'edge-app', 'package.json'), 'utf8'));
  assert.equal(VERSION, '0.3.2');
  assert.equal(manifest.version, VERSION);
  assert.equal(pkg.version, VERSION);
  assert.ok(manifest.permissions.includes('ag.webapp.service.ACCESS'));
  assert.equal(manifest.permissions.includes('ag.webapp.storage.ACCESS'), false);   // 화면이 keys.json 을 읽지 못하게
  const declared = [];
  for (const [route, methods] of Object.entries(manifest.service.bridge.api)) {
    for (const [method, spec] of Object.entries(methods)) {
      assert.deepEqual(spec.callers, [manifest.name]);
      declared.push(`${method} ${route}`);
    }
  }
  assert.deepEqual(declared.sort(), ROUTES.map(([m, r]) => `${m} ${r}`).sort());
  assert.ok(fs.existsSync(path.join(ROOT, 'edge-app', 'www', manifest.main)));
  assert.ok(fs.existsSync(path.join(ROOT, 'edge-app', 'www', manifest.icon)));
  // 화면 스크립트는 서버에서 온 글을 innerHTML 로 넣지 않는다.
  const js = fs.readFileSync(path.join(ROOT, 'edge-app', 'www', 'assets', 'js', 'app.js'), 'utf8');
  assert.equal(/\.innerHTML\s*=|insertAdjacentHTML|document\.write/.test(js), false);
});
