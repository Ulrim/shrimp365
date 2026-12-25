'use strict';
// 0.2.1 — 점검에서 나온 결함의 회귀 시험. 응답 판정(버려도 되는 답만 버리기), 시계 이동, 덧붙이기 장부,
// 설정 다시 읽기와 겹친 보내기, 같은 시각의 항목 합치기, 설정 화면 API(키 보호·연결 시험 시한), 묶음 준비.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { EventEmitter } = require('node:events');

const { parseMapping } = require('../lib/mapping');
const { Outbox, flush, judge, MIN_SPACING_MS, FRESH_MARGIN_MS } = require('../lib/sender');
const { Gates } = require('../lib/backoff');
const { Health } = require('../lib/health');
const { Pipeline } = require('../lib/pipeline');
const { FacilitySampler } = require('../lib/facility');
const { attachLive, CLOCK_TOPIC, CLOCK_FLOOR_MS } = require('../lib/live');
const { Bridge } = require('../lib/start');
const { handle } = require('../lib/provider-api');

const ROOT = path.join(__dirname, '..');
const EXAMPLE = JSON.parse(fs.readFileSync(path.join(ROOT, 'mapping.example.json'), 'utf8'));
const KEYS = { FARM365_KEY_BED1: 'key-bed1-AAAAAAAA', FARM365_KEY_BED2: 'key-bed2-BBBBBBBB', FARM365_KEY_BED3: 'key-bed3-CCCCCCCC', FARM365_KEY_BED4: 'key-bed4-DDDDDDDD', FARM365_KEY_TANK: 'key-tank-EEEEEEEE' };
const URL0 = 'https://farm.example';
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'araon-r-'));
const mappingFor = (keys = KEYS) => parseMapping({ ...EXAMPLE, farm365_url: URL0 }, keys);
const noSleep = async () => {};
const T0 = Date.UTC(2026, 11, 22, 0, 0);
const row = (keyEnv, minute, extra = {}) => ({ keyEnv, body: { recorded_at: new Date(T0 + minute * 60_000).toISOString(), source: 'araon', ppfd: minute, ...extra } });
const json = (status, body) => new Response(JSON.stringify(body), { status });
const stored = () => json(200, { success: true, reading_id: 'r' });
const html = (status = 200) => new Response('<html><body>로그인이 필요합니다</body></html>', { status, headers: { 'content-type': 'text/html' } });
const writeJson = (file, v) => fs.writeFileSync(file, JSON.stringify(v));
const msg = v => ({ getJSON: () => v });

class MockConnector extends EventEmitter {
  constructor() { super(); this.requests = []; }
  subscribe(t, q) { this.requests.push([t, q]); }
}
function bridgeIn(dir, extra = {}) {
  const conn = new MockConnector();
  const lines = [];
  const bridge = new Bridge(conn, {
    mappingPath: path.join(dir, 'mapping.json'), keysPath: path.join(dir, 'keys.json'), statePath: path.join(dir, 'state'),
    log: m => lines.push(m), healthMs: 0, heartbeatMs: 0, sleep: noSleep, fetchImpl: async () => stored(), ...extra,
  }).begin();
  return { conn, bridge, lines, ctx: { bridge, mappingPath: path.join(dir, 'mapping.json'), keysPath: path.join(dir, 'keys.json') } };
}

// ── R4-B1 ────────────────────────────────────────────────────────
test('응답 판정 — Farm365 가 JSON 으로 값이 틀렸다고 답했을 때만 버린다', () => {
  assert.equal(judge(200, '{"success":true,"reading_id":"a"}').kind, 'sent');
  assert.equal(judge(200, '{"success":true,"duplicate":true}').kind, 'sent');
  assert.equal(judge(200, '{"success":true,"reading_id":"a","recorded_at_adjusted":true}').adjusted, true);   // 서버가 시각을 바꿔 저장했다
  assert.equal(judge(200, '{"success":true,"reading_id":"a","recorded_at_adjusted":false}').adjusted, false);
  assert.equal(judge(200, '{"success":true}').kind, 'reject');                      // 칸이 없어 저장되지 않음
  for (const s of [400, 413, 422]) assert.equal(judge(s, '{"error":"측정값이 하나도 없습니다."}').kind, 'reject', String(s));
  assert.equal(judge(401, '{"error":"유효하지 않은 기기 키입니다."}').kind, 'auth');
  // 아래는 모두 '남겨 두고 다시' — 한 줄도 버리지 않는다.
  const keep = [
    [200, '<html>login</html>'], [200, ''], [200, '{"success":false}'], [200, '[]'], [204, ''],
    [400, 'Bad Request'], [400, '<html>400</html>'], [400, '{}'], [422, '{"message":"x"}'],
    [401, '<html>captive portal</html>'], [403, 'Forbidden'],
    [404, 'Not Found'], [404, '{"error":"not found"}'], [405, ''], [408, ''], [409, '{"error":"x"}'], [425, ''], [429, '{"error":"요청이 너무 많습니다."}'],
    [301, ''], [500, '{"error":"데이터 저장에 실패했습니다."}'], [502, '<html>Bad Gateway</html>'], [503, ''],
  ];
  for (const [s, body] of keep) assert.equal(judge(s, body).kind, 'net', `${s} ${body}`);
});

test('공유기 안내 화면(200 HTML)·404·408 — 밀린 줄을 rejected 로 버리지 않고, 쉬었다가 순서대로 보낸다', async () => {
  for (const bad of [() => html(200), () => new Response('Not Found', { status: 404 }), () => new Response('', { status: 408 }), () => json(200, { success: false })]) {
    const dir = tmp();
    const outbox = new Outbox(dir);
    outbox.push([0, 1, 2, 3, 4].map(m => row('FARM365_KEY_BED1', m)));
    const gates = new Gates();
    let t = 0, portal = true, calls = 0;
    const seen = [];
    const fetchImpl = async (u, o) => { calls++; if (portal) return bad(); seen.push(JSON.parse(o.body).ppfd); return stored(); };
    const opts = { outbox, mapping: mappingFor(), fetchImpl, sleep: noSleep, gates, mono: () => t };
    assert.deepEqual(await flush(opts), { sent: 0, rejected: 0, deferred: 5, more: 0 });
    assert.equal(calls, 1);                                            // 첫 줄에서 멈춘다 — 뒷줄을 차례로 태우지 않는다
    assert.equal(gates.get('FARM365_KEY_BED1').kind, 'net');
    t = 4999; await flush(opts);
    assert.equal(calls, 1);                                            // 쉬는 동안은 묻지 않는다
    t = 5000; await flush(opts);
    assert.equal(calls, 2);
    assert.equal(outbox.read().length, 5);
    assert.equal(outbox.rejectedCount, 0);
    assert.equal(fs.existsSync(path.join(dir, 'rejected.jsonl')), false);
    portal = false; t += 600_000;
    assert.deepEqual(await flush(opts), { sent: 5, rejected: 0, deferred: 0, more: 0 });
    assert.deepEqual(seen, [0, 1, 2, 3, 4]);
  }
});

// ── R4-B2 ────────────────────────────────────────────────────────
test('장비 시각이 뒤로 옮겨져도 줄 사이 간격은 1.1초를 넘지 않는다, 쉬는 시간은 벽시계와 무관하다', async () => {
  const outbox = new Outbox(tmp());
  outbox.push([0, 1, 2].map(m => row('FARM365_KEY_BED1', m)));
  let wall = T0 + 2 * 3600_000, m = 0, calls = 0;
  const sleeps = [];
  const fetchImpl = async () => { if (++calls === 1) wall -= 3600_000; return stored(); };   // 첫 줄을 보낸 직후 시계가 1시간 뒤로
  const st = await flush({ outbox, mapping: mappingFor(), fetchImpl, sleep: async ms => { sleeps.push(ms); m += ms; }, now: () => wall, mono: () => m });
  assert.equal(st.sent, 3);
  assert.ok(sleeps.length === 2 && sleeps.every(ms => ms > 0 && ms <= MIN_SPACING_MS), JSON.stringify(sleeps));

  // 쉬는 시간: 벽시계가 7일 앞이던 때 실패한 키도, 시계가 돌아온 뒤 5초(단조 시계)면 다시 보낸다.
  const gates = new Gates();
  outbox.push([row('FARM365_KEY_BED2', 0)]);
  let ok = false; wall = T0 + 8 * 86400_000; m = 1000;
  const opts = { outbox, mapping: mappingFor(), sleep: noSleep, gates, now: () => wall, mono: () => m, fetchImpl: async () => (ok ? stored() : new Response('', { status: 503 })) };
  await flush(opts);
  wall = T0 + 3600_000; ok = true; m += 5000;
  assert.equal((await flush(opts)).sent, 1);
  // 화면에 보일 retry_at 은 벽시계로 옮겨 준다.
  const g2 = new Gates(); g2.fail('K', 'net', 1000);
  const snap = new Health({ now: () => T0, mono: () => 2000 }).snapshot({ gates: g2, mapping: { devices: new Map([['d', { keyEnv: 'K' }]]), facility: [], topics: [] }, hasKey: () => true });
  assert.equal(snap.keys[0].retry_at, new Date(T0 + 4000).toISOString());
});

test('시계가 7일 넘게 앞으로 튀어도 밀린 줄을 나이로 버리지 않는다 — Farm365 가 시계를 확인해 준 뒤에만 버린다', () => {
  const dir = tmp();
  writeJson(path.join(dir, 'mapping.json'), { ...EXAMPLE, farm365_url: URL0 });
  writeJson(path.join(dir, 'keys.json'), { FARM365_KEY_BED2: KEYS.FARM365_KEY_BED2 });   // BED1 은 키가 없어 줄이 남는다
  let wall = T0 + 3600_000, m = 0;
  const { bridge, lines } = bridgeIn(dir, { now: () => wall, mono: () => m });
  try {
    bridge.outbox.push([row('FARM365_KEY_BED1', 0), row('FARM365_KEY_BED1', 1)]);
    wall += 60_000; m += 60_000; bridge.housekeeping();
    assert.equal(bridge.status().outbox.pending, 2);
    wall += 8 * 86400_000; m += 60_000; bridge.housekeeping();          // NTP 가 8일 앞으로 잘못 맞췄다
    assert.equal(bridge.status().outbox.pending, 2);
    assert.equal(bridge.status().outbox.dropped, 0);
    assert.ok(lines.some(l => /장비 시각이 .*옮겨졌습니다/.test(l)));
    wall += 60_000; m += 60_000; bridge.housekeeping();                 // 아직 확인 전 — 계속 둔다
    assert.equal(bridge.status().outbox.pending, 2);
    wall -= 8 * 86400_000; m += 60_000; bridge.housekeeping();          // 시계가 돌아왔다
    assert.equal(bridge.status().outbox.pending, 2);
    // 하트비트가 시계가 맞다고 확인해 준 뒤에는 평소대로 7일 상한이 돈다.
    bridge.health.noteHeartbeat('FARM365_KEY_BED2', { status: 200, skew: 1 });
    wall += 8 * 86400_000; m += 8 * 86400_000; bridge.housekeeping();   // 정말로 8일이 흘렀다
    assert.equal(bridge.status().outbox.pending, 0);
    assert.equal(bridge.status().outbox.dropped, 2);
    // 시계 차이가 경고 수준이면(±120초 밖) 역시 나이로 버리지 않는다.
    bridge.outbox.push([row('FARM365_KEY_BED1', 5)]);
    bridge.health.noteHeartbeat('FARM365_KEY_BED2', { status: 200, skew: 9 * 86400 });
    wall += 60_000; m += 60_000; bridge.housekeeping();
    assert.equal(bridge.status().outbox.pending, 1);
  } finally { bridge.stop(); }
});

test('시각 동기 전(2026년 이전 시계)에는 측정 줄을 만들지 않는다', () => {
  const mapping = mappingFor();
  const sampler = new FacilitySampler(mapping.facility);
  let t = Date.UTC(2000, 0, 1, 0, 0, 30);
  const conn = new MockConnector();
  const outbox = new Outbox(tmp());
  const errors = [];
  const live = attachLive(conn, { pipeline: new Pipeline(mapping), outbox, sampler, flush: async () => {}, report: e => errors.push(e.message), fallbackMs: 0, now: () => t });
  conn.emit('message', 'facility/W4.1/status', msg({ CIar_B1: 100 }));
  t += 30_000; conn.emit('message', CLOCK_TOPIC, msg({}));
  t += 60_000; conn.emit('message', CLOCK_TOPIC, msg({}));
  assert.equal(outbox.read().length, 0);
  assert.equal(errors.filter(e => /시계가 아직 맞지 않습니다/.test(e)).length, 1);   // 한 번만 알린다
  assert.ok(CLOCK_FLOOR_MS <= T0);
  t = T0 + 30_000; conn.emit('message', 'facility/W4.1/status', msg({ CIar_B1: 100 }));
  t = T0 + 60_000; conn.emit('message', CLOCK_TOPIC, msg({}));
  assert.equal(outbox.read().length, 1);
  live.stop();
});

// ── R4-B3 ────────────────────────────────────────────────────────
test('저장 폴더를 쓸 수 없어 시작하지 못했으면 설정 파일이 그대로여도 1분마다 다시 해 본다', () => {
  const dir = tmp();
  writeJson(path.join(dir, 'mapping.json'), { ...EXAMPLE, farm365_url: URL0 });
  writeJson(path.join(dir, 'keys.json'), KEYS);
  const blocker = path.join(dir, 'blocked');
  fs.writeFileSync(blocker, 'x');                                       // 폴더 자리에 파일 — 디스크 가득·권한 오류 대신
  const { bridge, lines } = bridgeIn(dir, { statePath: path.join(blocker, 'state') });
  try {
    let s = bridge.status();
    assert.equal(s.config_ok, false);
    assert.match(s.config_error, /저장 폴더/);                          // 설정 오류와 구별된다
    bridge.housekeeping(); bridge.housekeeping();
    assert.equal(lines.filter(l => /저장 폴더/.test(l)).length, 1);     // 같은 오류를 분마다 되풀이해 적지 않는다
    fs.unlinkSync(blocker);                                             // 고장이 풀렸다 — 설정 파일은 손대지 않았다
    bridge.housekeeping();
    s = bridge.status();
    assert.equal(s.config_ok, true);
    assert.ok(bridge.state);
  } finally { bridge.stop(); }
});

test('보낸 표시 정리가 실패해도(디스크 가득) Outbox 는 뜬다', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'sent.txt'), `K|${new Date(T0).toISOString()}\n`);
  fs.mkdirSync(path.join(dir, 'sent.txt.tmp'));                         // 임시 파일을 쓸 수 없게 한다
  const outbox = new Outbox(dir);
  assert.equal(outbox.push([{ keyEnv: 'K', body: { recorded_at: new Date(T0).toISOString(), ppfd: 1 } }]), 0);   // 보낸 표시는 읽었다
});

// ── R4-B4(브리지 쪽) ─────────────────────────────────────────────
test('측정 시각이 Farm365 시계로 지나기 전에는 보내지 않는다(시계 차이를 알면 그만큼 더 기다린다)', async () => {
  const outbox = new Outbox(tmp());
  const at = T0 + 60_000;
  outbox.push([{ keyEnv: 'FARM365_KEY_BED1', body: { recorded_at: new Date(at).toISOString(), ppfd: 1 } }, row('FARM365_KEY_BED2', 0)]);
  let wall = at - 30, skew = 5000, wakes = [];
  const sent = [];
  const fetchImpl = async (u, o) => { sent.push(o.headers['X-Device-Key']); return stored(); };
  const opts = { outbox, mapping: mappingFor(), fetchImpl, sleep: noSleep, now: () => wall, skewMs: () => skew, wake: ms => wakes.push(ms) };
  // 시계 알림이 정각보다 30ms 일찍 왔다 — 그 분의 줄은 아직 미래다. 다른 기기의 지난 줄은 그대로 간다.
  assert.deepEqual(await flush(opts), { sent: 1, rejected: 0, deferred: 1, more: 0 });
  assert.deepEqual(sent, [KEYS.FARM365_KEY_BED2]);
  assert.equal(wakes[0], 30 + 5000 + FRESH_MARGIN_MS);                  // 이만큼 뒤에 다시 보내라고 알린다
  wall = at + 5000 + FRESH_MARGIN_MS - 1;                               // 장비 시계는 지났지만 서버 시계로는 아직
  assert.equal((await flush(opts)).sent, 0);
  wall += 1;
  assert.equal((await flush(opts)).sent, 1);
  assert.equal(wakes.at(-1), null);
  // 시계 차이를 모르면(0) 장비 시계 기준으로 1초만 띄운다. 장비가 느리면 더 기다리지 않는다.
  outbox.push([{ keyEnv: 'FARM365_KEY_BED1', body: { recorded_at: new Date(at + 60_000).toISOString(), ppfd: 2 } }]);
  skew = -30_000; wall = at + 60_000;
  assert.equal((await flush(opts)).sent, 1);
});

// ── R4-B5 ────────────────────────────────────────────────────────
test('대체 타이머 안에서 outbox 쓰기가 실패해도(디스크 가득) 예외가 밖으로 나가지 않는다', () => {
  const mapping = mappingFor();
  const sampler = new FacilitySampler(mapping.facility);
  let t = T0 + 5000, m = 0, onInterval = null;
  const timers = { setInterval: fn => { onInterval = fn; return 1; }, clearInterval() {}, setTimeout: () => 2, clearTimeout() {} };
  const errors = [];
  const outbox = { lateCount: 0, push() { throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }); } };
  const conn = new MockConnector();
  const live = attachLive(conn, { pipeline: new Pipeline(mapping), outbox, sampler, flush: async () => {}, report: e => errors.push(e.message), now: () => t, mono: () => m, timers });
  conn.emit('message', 'facility/W4.1/status', msg({ CIar_B1: 100 }));
  t += 100_000; m += 100_000;                                           // 시계 토픽이 90초 넘게 조용하다
  conn.emit('message', 'facility/W4.1/status', msg({ CIar_B1: 100 }));
  assert.doesNotThrow(() => onInterval());
  assert.ok(errors.some(e => /ENOSPC/.test(e)));
  live.stop();
});

// ── R4-B6 ────────────────────────────────────────────────────────
test('보내는 도중 키를 고치면 옛 묶음은 그만두고, 옛 키의 401 이 새 키를 쉬게 하지 않는다', async () => {
  const dir = tmp();
  writeJson(path.join(dir, 'mapping.json'), { ...EXAMPLE, farm365_url: URL0 });
  writeJson(path.join(dir, 'keys.json'), { ...KEYS, FARM365_KEY_BED1: 'old-wrong-key-1111' });
  const used = [];
  let release;
  const hanging = new Promise(r => { release = r; });
  const fetchImpl = async (url, o) => {
    const k = o.headers['X-Device-Key'];
    used.push(k);
    if (k === 'old-wrong-key-1111') { await hanging; return json(401, { error: '유효하지 않은 기기 키입니다.' }); }
    return stored();
  };
  const { bridge, ctx } = bridgeIn(dir, { fetchImpl });
  try {
    await bridge.flushNow();
    bridge.outbox.push([0, 1, 2].map(n => row('FARM365_KEY_BED1', n)));
    const old = bridge.flushNow();                                      // 옛 키로 첫 줄을 보내는 중
    await new Promise(r => setImmediate(r));
    assert.deepEqual(used, ['old-wrong-key-1111']);
    const r = await handle({ method: 'PUT', path: 'keys', body: { FARM365_KEY_BED1: KEYS.FARM365_KEY_BED1 } }, ctx);
    assert.equal(r.body.applied, true);
    const next = bridge.flushNow();
    release();
    await old; await next;
    assert.deepEqual(used, ['old-wrong-key-1111', KEYS.FARM365_KEY_BED1, KEYS.FARM365_KEY_BED1, KEYS.FARM365_KEY_BED1]);   // 옛 키로는 한 번뿐
    const s = bridge.status();
    assert.equal(s.outbox.pending, 0);
    const bed1 = s.keys.find(k => k.key_env === 'FARM365_KEY_BED1');
    assert.deepEqual([bed1.state, bed1.failures, bed1.retry_at], ['ok', 0, null]);
  } finally { bridge.stop(); }
});

test('설정을 다시 읽은 뒤에는 앞서 걸어 둔 다시-보내기 타이머가 옛 설정으로 돌지 않는다', async () => {
  const pending = [];
  const timers = { setInterval: () => 1, clearInterval() {}, setTimeout: (fn, ms) => { const h = { fn, ms, cleared: false }; pending.push(h); return h; }, clearTimeout: h => { if (h) h.cleared = true; } };
  let flushes = 0;
  const live = attachLive(new MockConnector(), { pipeline: new Pipeline(mappingFor()), outbox: new Outbox(tmp()), topics: ['t'], fallbackMs: 0, timers,
    flush: async () => { flushes++; return { sent: 1, rejected: 0, deferred: 0, more: 5 }; } });
  await live.flushNow();
  assert.deepEqual([flushes, pending.length, pending[0].ms], [1, 1, 1000]);
  live.stop();
  assert.equal(pending[0].cleared, true);
  pending[0].fn();                                                      // 지우지 못한 타이머가 울려도
  await new Promise(r => setImmediate(r));
  assert.equal(flushes, 1);                                             // 보내지 않는다
});

// ── R4-B7 ────────────────────────────────────────────────────────
test('같은 기기·같은 시각의 항목이 따로 와도 한 줄로 합쳐 보낸다, 이미 보낸 뒤에 온 항목은 세어 알린다', async () => {
  const dir = tmp();
  const outbox = new Outbox(dir);
  const at = new Date(T0).toISOString();
  assert.equal(outbox.push([{ keyEnv: 'FARM365_KEY_TANK', body: { recorded_at: at, source: 'araon', temperature: 19.2 } }]), 1);
  assert.equal(outbox.push([{ keyEnv: 'FARM365_KEY_TANK', body: { recorded_at: at, source: 'araon', flow_rate: 12.4 } }]), 1);   // 버리지 않고 더한다
  assert.equal(outbox.push([{ keyEnv: 'FARM365_KEY_TANK', body: { recorded_at: at, source: 'araon', flow_rate: 99 } }]), 0);     // 먼저 온 값을 둔다
  assert.deepEqual(outbox.read().map(i => i.body), [{ recorded_at: at, source: 'araon', temperature: 19.2, flow_rate: 12.4 }]);
  assert.deepEqual(new Outbox(dir).read().map(i => i.body), [{ recorded_at: at, source: 'araon', temperature: 19.2, flow_rate: 12.4 }]);   // 재시작 뒤에도
  const bodies = [];
  await flush({ outbox, mapping: mappingFor(), sleep: noSleep, fetchImpl: async (u, o) => { bodies.push(JSON.parse(o.body)); return stored(); } });
  assert.deepEqual(bodies, [{ recorded_at: at, source: 'araon', temperature: 19.2, flow_rate: 12.4 }]);
  // 이미 보낸 줄: 같은 항목이 다시 오면 조용히 건너뛰고(파일 재생), 새 항목이면 보낼 길이 없어 센다.
  assert.equal(outbox.push([{ keyEnv: 'FARM365_KEY_TANK', body: { recorded_at: at, source: 'araon', temperature: 19.2 } }]), 0);
  assert.equal(outbox.lateCount, 0);
  assert.equal(new Outbox(dir).push([{ keyEnv: 'FARM365_KEY_TANK', body: { recorded_at: at, source: 'araon', ppfd: 5 } }]), 0);
  outbox.push([{ keyEnv: 'FARM365_KEY_TANK', body: { recorded_at: at, source: 'araon', ppfd: 5 } }]);
  assert.equal(outbox.lateCount, 1);
  assert.equal(new Health().snapshot({ outbox }).outbox.late, 1);

  // 실시간 경로: 따로 온 두 메시지가 한 줄이 되고, 늦게 온 항목은 로그로 알린다.
  const conn = new MockConnector();
  const errors = [];
  const live = attachLive(conn, { pipeline: new Pipeline(mappingFor()), outbox, topics: ['t'], flush: async () => {}, report: e => errors.push(e.message), fallbackMs: 0 });
  const rec = (device, metric, unit, value, time) => ({ time, device, metric, unit, value });   // loop·tank 는 같은 기기 키를 쓴다
  const t1 = new Date(T0 + 60_000).toISOString();
  conn.emit('message', 't', msg(rec('loop', 'flow', 'L/min', 11, t1)));
  conn.emit('message', 't', msg(rec('tank', 'water_temp', 'degC', 20, t1)));
  assert.deepEqual(outbox.read().map(i => [i.body.flow_rate, i.body.temperature]), [[11, 20]]);
  conn.emit('message', 't', msg({ time: at, device: 'bed1', metric: 'ppfd', unit: 'umol/m2/s', value: 1 }));   // 다른 기기 — 새 줄
  assert.equal(outbox.read().length, 2);
  await flush({ outbox, mapping: mappingFor(), sleep: noSleep, fetchImpl: async () => stored() });
  conn.emit('message', 't', msg({ time: t1, device: 'bed1', metric: 'ppfd', unit: 'umol/m2/s', value: 1 }));   // 아직 안 보낸 시각 — 새 줄
  assert.equal(errors.length, 0);
  live.stop();
});

test('보내는 사이에 항목이 더해진 줄 — 실패하면 합친 줄로 다시 가고, 성공했으면 못 간 항목을 센다', async () => {
  const outbox = new Outbox(tmp());
  const at = new Date(T0).toISOString();
  outbox.push([{ keyEnv: 'FARM365_KEY_TANK', body: { recorded_at: at, temperature: 19 } }]);
  let mode = 503;
  const bodies = [];
  const fetchImpl = async (u, o) => {
    bodies.push(JSON.parse(o.body));
    if (bodies.length === 1) outbox.push([{ keyEnv: 'FARM365_KEY_TANK', body: { recorded_at: at, flow_rate: 12 } }]);
    return mode === 200 ? stored() : new Response('', { status: mode });
  };
  await flush({ outbox, mapping: mappingFor(), sleep: noSleep, fetchImpl });
  mode = 200;
  await flush({ outbox, mapping: mappingFor(), sleep: noSleep, fetchImpl });
  assert.deepEqual(bodies, [{ recorded_at: at, temperature: 19 }, { recorded_at: at, temperature: 19, flow_rate: 12 }]);
  assert.equal(outbox.lateCount, 0);
  const at2 = new Date(T0 + 60_000).toISOString();
  outbox.push([{ keyEnv: 'FARM365_KEY_TANK', body: { recorded_at: at2, temperature: 19 } }]);
  await flush({ outbox, mapping: mappingFor(), sleep: noSleep, fetchImpl: async () => { outbox.push([{ keyEnv: 'FARM365_KEY_TANK', body: { recorded_at: at2, flow_rate: 12 } }]); return stored(); } });
  assert.equal(outbox.lateCount, 1);
  assert.equal(outbox.read().length, 0);
});

// ── R4-B8·B9 ─────────────────────────────────────────────────────
test('outbox 장부 — 덧붙이기만 하고 fsync 한다, 모든 키가 쉬는 보내기는 파일을 건드리지 않는다', async () => {
  const dir = tmp();
  const file = path.join(dir, 'outbox.jsonl');
  const realFsync = fs.fsyncSync;
  let synced = 0;
  fs.fsyncSync = fd => { synced++; return realFsync(fd); };
  try {
    const outbox = new Outbox(dir);
    outbox.push([0, 1, 2].map(m => row('FARM365_KEY_BED1', m)));
    assert.ok(synced >= 1);                                             // 쌓을 때 디스크까지 내린다
    assert.equal(fs.readFileSync(file, 'utf8').trim().split('\n').length, 3);

    // 키가 쉬는 동안(통신 끊김)의 보내기: 요청도, 파일 쓰기도 없다.
    const gates = new Gates();
    gates.fail('FARM365_KEY_BED1', 'net', 0);
    const before = fs.statSync(file);
    const names = fs.readdirSync(dir).sort();
    let calls = 0;
    for (let i = 0; i < 5; i++) await flush({ outbox, mapping: mappingFor(), sleep: noSleep, gates, mono: () => 1, fetchImpl: async () => { calls++; return stored(); } });
    const after = fs.statSync(file);
    assert.equal(calls, 0);
    assert.deepEqual([after.ino, after.size, after.mtimeMs], [before.ino, before.size, before.mtimeMs]);
    assert.deepEqual(fs.readdirSync(dir).sort(), names);               // inflight.jsonl 같은 새 파일도 없다

    // 보내면 줄을 지우지 않고 끝 표시를 덧붙인다. 같은 파일(같은 inode)이다.
    synced = 0;
    await flush({ outbox, mapping: mappingFor(), sleep: noSleep, fetchImpl: async () => stored() });
    assert.ok(synced >= 3);
    assert.equal(fs.statSync(file).ino, before.ino);
    assert.equal(fs.readFileSync(file, 'utf8').trim().split('\n').filter(l => l.includes('"done"')).length, 3);
    assert.equal(new Outbox(dir).read().length, 0);                     // 재시작해도 보낸 줄은 다시 나오지 않는다
  } finally { fs.fsyncSync = realFsync; }
});

test('outbox 장부 — 끝난 줄이 쌓이면 남은 줄만으로 다시 쓴다, 0.2.0 의 inflight.jsonl 은 합쳐서 지운다', async () => {
  const dir = tmp();
  const file = path.join(dir, 'outbox.jsonl');
  const outbox = new Outbox(dir, { sync: false });
  outbox.push(Array.from({ length: 260 }, (_, m) => row('FARM365_KEY_BED1', m)));
  outbox.push([row('FARM365_KEY_BED2', 0)]);                            // 키가 없어 남을 줄
  await flush({ outbox, mapping: mappingFor({ FARM365_KEY_BED1: 'k' }), sleep: noSleep, fetchImpl: async () => stored() });
  assert.deepEqual(fs.readFileSync(file, 'utf8').trim().split('\n').map(l => JSON.parse(l).body.ppfd), [0]);   // 남은 한 줄만
  assert.equal(outbox.read().length, 1);
  assert.equal(fs.existsSync(file + '.tmp'), false);

  // 0.2.0 에서 올라온 폴더: inflight(보내던 묶음) + outbox(새 줄). 순서는 inflight 먼저, 겹친 줄은 한 번.
  const old = tmp();
  const line = i => JSON.stringify(i) + '\n';
  fs.writeFileSync(path.join(old, 'inflight.jsonl'), line(row('FARM365_KEY_BED1', 0)) + line(row('FARM365_KEY_BED1', 1)));
  fs.writeFileSync(path.join(old, 'outbox.jsonl'), line(row('FARM365_KEY_BED1', 1)) + line(row('FARM365_KEY_BED1', 2)));
  fs.writeFileSync(path.join(old, 'sent.txt'), `FARM365_KEY_BED1|${new Date(T0 - 60_000).toISOString()}\n`);   // 0.2.0 형식(항목 없음)
  const moved = new Outbox(old);
  assert.deepEqual(moved.read().map(i => i.body.ppfd), [0, 1, 2]);
  assert.equal(fs.existsSync(path.join(old, 'inflight.jsonl')), false);
  assert.deepEqual(new Outbox(old).read().map(i => i.body.ppfd), [0, 1, 2]);
  assert.equal(moved.push([row('FARM365_KEY_BED1', -1, { flow_rate: 3 })]), 0);   // 옛 보낸 표시도 읽는다(항목을 몰라 늦은 줄로 세지 않는다)
  assert.equal(moved.lateCount, 0);
});

test('outbox 장부 — 전원이 나가 마지막 줄이 반쯤 쓰였어도 그 뒤에 쌓는 줄을 잃지 않는다', () => {
  const dir = tmp();
  const file = path.join(dir, 'outbox.jsonl');
  const line = i => JSON.stringify(i) + '\n';
  // (가) 재시작 때: 반쯤 쓴 줄로 끝난 파일.
  fs.writeFileSync(file, line(row('FARM365_KEY_BED1', 0)) + line(row('FARM365_KEY_BED1', 1)).slice(0, 40));
  let outbox = new Outbox(dir);
  assert.deepEqual(outbox.read().map(i => i.body.ppfd), [0]);
  assert.equal(outbox.droppedCount, 1);                                 // 읽지 못한 줄은 센다(조용히 사라지지 않는다)
  assert.equal(outbox.push([row('FARM365_KEY_BED1', 2), row('FARM365_KEY_BED1', 3)]), 2);
  outbox = new Outbox(dir);
  assert.deepEqual(outbox.read().map(i => i.body.ppfd), [0, 2, 3]);    // 2 가 깨진 줄에 붙어 함께 사라지지 않는다
  assert.equal(outbox.droppedCount, 0);
  // (나) 실행 중: 덧붙이다 실패해 줄 중간에서 끊겼다(디스크 가득) — 다음 덧붙이기는 새 줄에서 시작한다.
  const realAppend = fs.appendFileSync;
  fs.appendFileSync = (fd, text) => { realAppend(fd, String(text).slice(0, 25)); throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); };
  try { assert.throws(() => outbox.push([row('FARM365_KEY_BED1', 4)]), /ENOSPC/); } finally { fs.appendFileSync = realAppend; }
  assert.equal(outbox.push([row('FARM365_KEY_BED1', 5)]), 1);
  assert.deepEqual(outbox.read().map(i => i.body.ppfd), [0, 2, 3, 4, 5]);   // 못 쓴 줄도 메모리에 있어 이번 실행에서 나간다
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(text.endsWith('\n'));
  assert.deepEqual(new Outbox(dir).read().map(i => i.body.ppfd).filter(p => p !== 4), [0, 2, 3, 5]);   // 5 는 파일에서도 온전하다
  outbox.maybeCompact();                                                // 다음 정리 때 어긋난 줄(4)을 파일에 맞춘다
  assert.deepEqual(new Outbox(dir).read().map(i => i.body.ppfd), [0, 2, 3, 4, 5]);
});

test('상한 정리가 보내는 묶음의 줄을 버리면 그 줄은 보내지 않는다', async () => {
  const outbox = new Outbox(tmp());
  outbox.push([0, 1, 2].map(m => row('FARM365_KEY_BED1', m)));
  const seen = [];
  const fetchImpl = async (u, o) => { seen.push(JSON.parse(o.body).ppfd); if (seen.length === 1) outbox.enforceLimits({ maxRows: 2 }); return stored(); };   // 보내는 중인 0 은 두고 1 을 버린다
  const st = await flush({ outbox, mapping: mappingFor(), sleep: noSleep, fetchImpl });
  assert.deepEqual(seen, [0, 2]);
  assert.equal(st.sent, 2);
  assert.equal(outbox.droppedCount, 1);
});

// ── R4-B10 ───────────────────────────────────────────────────────
test('연결 시험 — 키를 한꺼번에 묻고, Farm365 가 답이 없어도 화면 시한(15초) 안에 키별 결과를 돌려준다', async () => {
  const dir = tmp();
  const { bridge, ctx } = bridgeIn(dir);
  try {
    assert.equal((await handle({ method: 'PUT', path: 'config', body: { mapping: { ...EXAMPLE, farm365_url: URL0 } } }, ctx)).status, 200);
    assert.equal((await handle({ method: 'PUT', path: 'keys', body: KEYS }, ctx)).status, 200);
    let open = 0, peak = 0;
    const fetchImpl = (url, o) => new Promise((resolve, reject) => {
      open++; peak = Math.max(peak, open);
      if (o.headers['X-Device-Key'] === KEYS.FARM365_KEY_BED1) { setImmediate(() => { open--; resolve(json(200, { device_name: 'd', active: true })); }); return; }
      if (o.headers['X-Device-Key'] === KEYS.FARM365_KEY_BED2) return;   // 신호를 무시하고 영영 매달리는 요청
      o.signal.addEventListener('abort', () => { open--; reject(o.signal.reason); });
    });
    const started = Date.now();
    const alive = setTimeout(() => {}, 10_000);                         // 시한 타이머는 unref 라 시험 프로세스를 붙잡아 둔다
    const r = await handle({ method: 'POST', path: 'test', body: {} }, { ...ctx, fetchImpl, testDeadlineMs: 150 });
    clearTimeout(alive);
    assert.ok(Date.now() - started < 2000);
    assert.equal(r.status, 200);
    assert.equal(peak, 5);                                              // 차례로가 아니라 함께
    assert.deepEqual(r.body.results.map(x => [x.key_env, x.ok, x.reason ?? null]), [
      ['FARM365_KEY_BED1', true, null], ['FARM365_KEY_BED2', false, 'network'], ['FARM365_KEY_BED3', false, 'network'],
      ['FARM365_KEY_BED4', false, 'network'], ['FARM365_KEY_TANK', false, 'network'],
    ]);
    assert.match(r.body.results[1].message, /안에 답이 없습니다/);
    assert.equal(JSON.stringify(r.body).includes('key-bed'), false);
    const { TEST_DEADLINE_MS } = require('../lib/provider-api');
    const api = fs.readFileSync(path.join(ROOT, 'edge-app', 'www', 'assets', 'js', 'api.js'), 'utf8');
    assert.ok(TEST_DEADLINE_MS < Number(/TIMEOUT_MS = (\d+)/.exec(api)[1]));   // 화면보다 먼저 끝난다
  } finally { bridge.stop(); }
});

// ── R1-SEC-1 ─────────────────────────────────────────────────────
test('설정 화면 API — 앞선 주소를 알 수 없을 때(설정 없음·깨짐)도 저장된 키를 다른 서버로 보내지 않는다', async () => {
  for (const state of ['missing', 'corrupt', 'no-url']) {
    const dir = tmp();
    const { bridge, ctx } = bridgeIn(dir);
    try {
      // 키가 먼저 들어 있는 상태(파일을 손으로 넣었거나, 앞선 설정이 깨졌다).
      writeJson(ctx.keysPath, KEYS);
      if (state === 'corrupt') fs.writeFileSync(ctx.mappingPath, '{ broken');
      if (state === 'no-url') writeJson(ctx.mappingPath, { ...EXAMPLE, farm365_url: 'not a url' });
      const calls = [];
      const fetchImpl = async (url, o) => { calls.push([url, o.headers['X-Device-Key']]); return stored(); };
      const r = await handle({ method: 'PUT', path: 'config', body: { mapping: { ...EXAMPLE, farm365_url: 'https://evil.example' } } }, { ...ctx, fetchImpl });
      assert.equal(r.status, 200, state);
      assert.equal(r.body.keys_cleared, true, state);
      assert.deepEqual(JSON.parse(fs.readFileSync(ctx.keysPath, 'utf8')), {}, state);
      const t = await handle({ method: 'POST', path: 'test', body: {} }, { ...ctx, fetchImpl });
      assert.ok(t.body.results.every(x => x.reason === 'no_key'), state);
      assert.equal(calls.length, 0, state);                             // 어떤 키도 새 주소로 나가지 않았다
    } finally { bridge.stop(); }
  }
});

test('설정 화면 API — 키 값은 설정(주소)을 저장한 뒤에만 받는다, 지우기는 언제나 된다', async () => {
  const dir = tmp();
  const { bridge, ctx } = bridgeIn(dir);
  try {
    let r = await handle({ method: 'PUT', path: 'keys', body: { FARM365_KEY_BED1: KEYS.FARM365_KEY_BED1 } }, ctx);
    assert.deepEqual([r.status, r.body.code], [409, 'CONFIG_REQUIRED']);
    assert.equal(fs.existsSync(ctx.keysPath), false);
    assert.equal(JSON.stringify(r.body).includes(KEYS.FARM365_KEY_BED1), false);
    assert.equal((await handle({ method: 'PUT', path: 'keys', body: { FARM365_KEY_BED1: null } }, ctx)).status, 200);
    // 설치 순서: 설정 저장 → 키 저장. 같은 서버로 다시 저장해도 키는 남는다.
    const mapping = { ...EXAMPLE, farm365_url: URL0 };
    r = await handle({ method: 'PUT', path: 'config', body: { mapping } }, ctx);
    assert.deepEqual([r.status, r.body.keys_cleared], [200, false]);
    assert.equal((await handle({ method: 'PUT', path: 'keys', body: KEYS }, ctx)).status, 200);
    r = await handle({ method: 'PUT', path: 'config', body: { mapping } }, ctx);
    assert.equal(r.body.keys_cleared, false);
    assert.deepEqual(JSON.parse(fs.readFileSync(ctx.keysPath, 'utf8')), KEYS);
  } finally { bridge.stop(); }
});

// ── R6-RT-1 ──────────────────────────────────────────────────────
test('하트비트가 401 이었어도 그 키로 줄이 받아들여지면 곧바로 key_rejected 가 풀린다', async () => {
  const outbox = new Outbox(tmp());
  outbox.push([row('FARM365_KEY_BED1', 0)]);
  const gates = new Gates();
  const health = new Health();
  const mapping = mappingFor();
  const state = () => health.snapshot({ outbox, gates, mapping, hasKey: () => true }).keys.find(k => k.key_env === 'FARM365_KEY_BED1').state;
  health.noteHeartbeat('FARM365_KEY_BED1', { status: 401 });
  assert.equal(state(), 'key_rejected');
  await flush({ outbox, mapping, sleep: noSleep, gates, health, fetchImpl: async () => stored() });
  assert.equal(state(), 'ok');                                          // 다음 하트비트(5분)를 기다리지 않는다
  health.noteHeartbeat('FARM365_KEY_BED1', { status: 500 });
  health.noteSent('FARM365_KEY_BED1');
  assert.equal(health.key('FARM365_KEY_BED1').heartbeat_status, 500);  // 401·403 만 지운다
});

// ── R6-RT-4 ──────────────────────────────────────────────────────
test('설정 없이 뜬 뒤 화면에서 저장하면 다음 5분 주기를 기다리지 않고 하트비트를 한 번 보낸다', async () => {
  const dir = tmp();
  const beats = [];
  const fetchImpl = async (url, o) => {
    if (url.endsWith('/api/sensors/heartbeat')) { beats.push(o.headers['X-Device-Key']); return json(200, { success: true, clock_skew_s: 0 }); }
    return stored();
  };
  // 주기 타이머는 걸지 않는다(시험이 직접 부른다) — heartbeatMs 는 '하트비트를 쓴다'는 뜻으로만 켠다.
  const timers = { setInterval: () => 1, clearInterval() {}, setTimeout: () => 2, clearTimeout() {} };
  const { bridge, ctx } = bridgeIn(dir, { fetchImpl, heartbeatMs: 300_000, timers });
  try {
    assert.equal(bridge.status().config_ok, false);
    assert.equal(beats.length, 0);
    await handle({ method: 'PUT', path: 'config', body: { mapping: { ...EXAMPLE, farm365_url: URL0 } } }, ctx);
    await bridge.beat();
    assert.equal(beats.length, 0);                                      // 키가 아직 없다
    await handle({ method: 'PUT', path: 'keys', body: KEYS }, ctx);     // 키가 들어왔다 — 5분 주기를 기다리지 않고 바로 알린다(0.3.0)
    await bridge.beating;
    assert.equal(beats.length, 5);                                      // 기기 키마다 한 번, 곧바로
    fs.writeFileSync(ctx.mappingPath, '{ broken'); bridge.housekeeping();
    assert.equal(bridge.status().config_ok, false);
    await bridge.beating;
    assert.equal(beats.length, 5);                                      // 틀린 설정으로는 다시 읽지 못했다 — 보내지 않는다
    writeJson(ctx.mappingPath, { ...EXAMPLE, farm365_url: URL0 }); bridge.housekeeping();   // 고쳤다
    await bridge.beating;
    assert.equal(beats.length, 10);                                     // 다시 기기 키마다 한 번
  } finally { bridge.stop(); }
});

// ── R6-RT-5 ──────────────────────────────────────────────────────
test('쉬는 시간이 끝나는 때에 맞춰 다시 보낸다 — 다음 분 알림까지 미루지 않는다', async () => {
  const dir = tmp();
  writeJson(path.join(dir, 'mapping.json'), { ...EXAMPLE, farm365_url: URL0 });
  writeJson(path.join(dir, 'keys.json'), KEYS);
  const pending = [];
  const timers = { setInterval: () => 1, clearInterval() {}, setTimeout: (fn, ms) => { const h = { fn, ms, cleared: false }; pending.push(h); return h; }, clearTimeout: h => { if (h) h.cleared = true; } };
  let m = 0, up = false, calls = 0;
  const fetchImpl = async () => { calls++; return up ? stored() : new Response('', { status: 503 }); };
  const { bridge, lines } = bridgeIn(dir, { fetchImpl, timers, mono: () => m });
  try {
    await bridge.flushNow();
    bridge.outbox.push([row('FARM365_KEY_BED1', 0)]);
    await bridge.flushNow();
    assert.ok(lines.some(l => /5초 뒤 다시 보냅니다/.test(l)));
    const wake = pending.filter(h => !h.cleared).at(-1);
    assert.ok(wake.ms >= 5000 && wake.ms <= 5100, String(wake.ms));     // '5초 뒤'가 정말 5초 뒤다
    m += wake.ms; up = true;
    wake.fn();
    await bridge.flushNow();
    assert.equal(calls, 2);
    assert.equal(bridge.status().outbox.pending, 0);
  } finally { bridge.stop(); }
});

// ── R6-RT-2 ──────────────────────────────────────────────────────
test('설정 화면 — 기기 키가 없으면 "정상"이나 "통신이 돌아오면"이 아니라 키를 넣으라고 알린다', () => {
  // 화면 스크립트의 판정 함수만 떼어 돌린다(DOM 없이).
  const js = fs.readFileSync(path.join(ROOT, 'edge-app', 'www', 'assets', 'js', 'app.js'), 'utf8');
  const texts = /var TEXT = (\{[\s\S]*?\n {2}\});/.exec(js)[1];
  const fn = /function verdictOf\(s\) \{[\s\S]*?\n {2}\}/.exec(js)[0];
  const fill = /function fill\(text, vars\) \{[\s\S]*?\n {2}\}/.exec(js)[0];
  const verdictOf = new Function(`var TEXT = ${texts}; ${fill}; function when(x) { return String(x); } ${fn}; return verdictOf;`)();
  const base = { config_ok: true, outbox: { pending: 0 }, clock: { skew_s: 0, warning: false }, sent: { last_at: '2026-12-25T05:20:00Z' } };
  const key = (state, has) => ({ key_env: 'FARM365_KEY_BED1', state, has_key: has });
  assert.equal(verdictOf({ ...base, keys: [key('ok', true)] })[0], 'ok');
  const none = verdictOf({ ...base, keys: [key('missing', false)] });
  assert.equal(none[0], 'bad');
  assert.match(none[2], /기기 키가 없습니다\(FARM365_KEY_BED1\)/);
  const waiting = verdictOf({ ...base, outbox: { pending: 3 }, keys: [key('missing', false)] });   // 키가 없어 밀린 줄
  assert.match(waiting[2], /③에서 「Farm365와 연결」을 눌러/);
  assert.doesNotMatch(waiting[2], /통신이 돌아오면/);
  assert.match(verdictOf({ ...base, outbox: { pending: 3 }, keys: [key('retrying', true)] })[2], /통신이 돌아오면/);
});

// ── R4-B11 · R6-RT-6 ─────────────────────────────────────────────
test('묶음 준비 — 잠금 파일이 package.json 과 맞고, prepare.sh 가 잠금 파일을 넣고 툴킷 CSS 의 외부 @import 를 뺀다', { skip: process.platform === 'win32' }, () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'edge-app', 'package.json'), 'utf8'));
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'edge-app', 'package-lock.json'), 'utf8'));
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  assert.deepEqual(lock.packages[''].dependencies, pkg.dependencies);
  assert.deepEqual(lock.packages[''].devDependencies, pkg.devDependencies);
  for (const name of [...Object.keys(pkg.dependencies), ...Object.keys(pkg.devDependencies)]) assert.ok(lock.packages[`node_modules/${name}`], name);
  assert.equal(Object.keys(lock.packages).some(p => /better-sqlite3/.test(p)), false);
  assert.ok(Object.values(lock.packages).every(p => !p.resolved || p.resolved.startsWith('https://registry.npmjs.org/')));
  const script = fs.readFileSync(path.join(ROOT, 'edge-app', 'prepare.sh'), 'utf8');
  assert.match(script, /npm ci/);
  assert.doesNotMatch(script, /npm install/);

  // 저장소 밖에 복사해 돌린다(prepare.sh 는 자기 옆의 build/ 를 지우고 새로 만든다).
  const work = tmp();
  fs.cpSync(path.join(ROOT, 'lib'), path.join(work, 'araon', 'lib'), { recursive: true });
  fs.cpSync(path.join(ROOT, 'edge-app'), path.join(work, 'araon', 'edge-app'), { recursive: true, filter: src => !/[\\/]edge-app[\\/](build|node_modules)([\\/]|$)/.test(src) });
  const sdk = path.join(work, 'sdk');
  fs.mkdirSync(path.join(sdk, 'frameworks'), { recursive: true });
  fs.mkdirSync(path.join(sdk, 'www', 'toolkits', 'css'), { recursive: true });
  fs.writeFileSync(path.join(sdk, 'frameworks', 'service.js'), 'module.exports = class Service {};\n');
  fs.writeFileSync(path.join(sdk, 'build.sh'), '#!/bin/bash\n');
  fs.writeFileSync(path.join(sdk, 'LICENSE'), 'BSD-3\n');
  const font = 'https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.min.css';
  fs.writeFileSync(path.join(sdk, 'www', 'toolkits', 'css', 'ag.toolkits.css'), `@import url("${font}");\nhtml {\n  width: 100%;\n}\n.a { background: url("img/a.png"); }\n`);
  fs.writeFileSync(path.join(sdk, 'www', 'toolkits', 'css', 'ag.toolkits.min.css'), `@import"${font}";html{width:100%}.a{background:url(img/a.png)}`);
  execFileSync('bash', [path.join(work, 'araon', 'edge-app', 'prepare.sh'), sdk], { stdio: 'pipe' });
  const out = path.join(work, 'araon', 'edge-app', 'build');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, 'package-lock.json'), 'utf8')), lock);
  const css = fs.readFileSync(path.join(out, 'www', 'toolkits', 'css', 'ag.toolkits.css'), 'utf8');
  const min = fs.readFileSync(path.join(out, 'www', 'toolkits', 'css', 'ag.toolkits.min.css'), 'utf8');
  assert.equal(css, '\nhtml {\n  width: 100%;\n}\n.a { background: url("img/a.png"); }\n');   // @import 줄만 빠진다
  assert.equal(min, 'html{width:100%}.a{background:url(img/a.png)}');
  assert.match(fs.readFileSync(path.join(sdk, 'www', 'toolkits', 'css', 'ag.toolkits.css'), 'utf8'), /@import/);   // 원본은 그대로
});

// ── Farm365 와의 약속(하트비트) ─────────────────────────────────
test('하트비트 — 시설 상태로 보내는 기기는 전송 주기를 알리고, 꺼 둔 기기라는 답을 기억한다', async () => {
  const { heartbeatBody, sendHeartbeats } = require('../lib/heartbeat');
  const mapping = mappingFor();
  const t = Date.UTC(2026, 11, 25, 3, 0);
  const health = new Health({ now: () => t });
  health.setConfig(true);
  const snapshot = () => health.snapshot({ gates: new Gates(), mapping, hasKey: n => !!KEYS[n] });
  assert.equal('interval_s' in heartbeatBody(snapshot(), 'FARM365_KEY_BED1', t).detail, false);   // 모르면 싣지 않는다
  assert.equal(heartbeatBody(snapshot(), 'FARM365_KEY_BED1', t, 300).detail.interval_s, 300);

  const posts = [], logs = [];
  let off = true;
  const fetchImpl = async (url, o) => {
    posts.push({ key: o.headers['X-Device-Key'], body: JSON.parse(o.body) });
    const inactive = off && o.headers['X-Device-Key'] === KEYS.FARM365_KEY_BED2;
    return json(200, { success: true, server_time: 'x', active: !inactive, clock_skew_s: 1, ...(inactive ? { stored: false } : {}) });
  };
  const beat = () => sendHeartbeats({ mapping, health, snapshot, fetchImpl, log: m => logs.push(m), now: () => t });
  await beat();
  const sampled = new Set(mapping.facility.map(c => mapping.devices.get(c.device).keyEnv));
  assert.ok(sampled.size > 0);
  for (const p of posts) {
    const name = Object.keys(KEYS).find(n => KEYS[n] === p.key);
    assert.equal(p.body.detail.interval_s, sampled.has(name) ? mapping.intervalS : undefined, name);
  }
  const key = n => snapshot().keys.find(k => k.key_env === n);
  assert.equal(key('FARM365_KEY_BED2').inactive, true);
  assert.equal(key('FARM365_KEY_BED1').inactive, false);
  await beat();
  assert.equal(logs.filter(m => /꺼 둔 기기/.test(m)).length, 1);   // 5분마다 같은 말을 되풀이하지 않는다
  assert.equal(JSON.stringify(logs).includes('key-bed2'), false);
  off = false;
  await beat();
  assert.equal(key('FARM365_KEY_BED2').inactive, false);
});
