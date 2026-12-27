'use strict';
// 0.3.2 — 넷째 점검의 회귀 시험: 앞서 있던 장비 시계가 고쳐진 뒤, 아직 쌓여 있는 옛 줄과 같은 기기·같은 시각으로
// 새로 잰 줄이 옛 줄에 합쳐져 사라지지 않는지. 옛 줄은 시각이 고쳐진 것을 알아챈 그때 따로 표시되어야 한다(보낼 때가 아니라).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const { parseMapping } = require('../lib/mapping');
const { Outbox, flush, sampledKeys } = require('../lib/sender');
const { Bridge } = require('../lib/start');
const { CLOCK_TOPIC } = require('../lib/live');
const { VERSION } = require('../lib/version');
const { Pairings, REPLACE_TTL_MS, PENDING_FILE } = require('../lib/pairing');

const ROOT = path.join(__dirname, '..');
const EXAMPLE = JSON.parse(fs.readFileSync(path.join(ROOT, 'mapping.example.json'), 'utf8'));
const KEYS = { FARM365_KEY_BED1: 'key-bed1-AAAAAAAA', FARM365_KEY_BED2: 'key-bed2-BBBBBBBB', FARM365_KEY_BED3: 'key-bed3-CCCCCCCC', FARM365_KEY_BED4: 'key-bed4-DDDDDDDD', FARM365_KEY_TANK: 'key-tank-EEEEEEEE' };
const URL0 = 'https://farm.example';
const BED1 = 'FARM365_KEY_BED1';
const T0 = Date.UTC(2026, 11, 25, 6, 0, 0);
const MIN = 60_000;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'araon-r4-'));
const mappingFor = () => parseMapping({ ...EXAMPLE, farm365_url: URL0 }, KEYS);
const json = (status, body) => new Response(JSON.stringify(body), { status });
const writeJson = (file, v) => fs.writeFileSync(file, JSON.stringify(v));
const msg = v => ({ getJSON: () => v });
const iso = ms => new Date(ms).toISOString();
const noTimers = { setInterval: () => 1, clearInterval() {}, setTimeout: () => 2, clearTimeout() {} };
const row = (at, ppfd) => ({ keyEnv: BED1, body: { recorded_at: iso(at), source: 'araon', ppfd } });

class MockConnector extends EventEmitter {
  subscribe() {}
}

/** Farm365 모의 — 같은 기기·같은 시각은 저장하지 않고 duplicate 로 답한다(서버 규칙 그대로). */
function farm365() {
  const stored = [];
  const fetchImpl = async (url, o) => {
    const b = JSON.parse(o.body);
    if (stored.some(s => s.at === b.recorded_at)) return json(200, { success: true, reading_id: 'x', duplicate: true, recorded_at_adjusted: false });
    stored.push({ at: b.recorded_at, v: b.ppfd });
    return json(200, { success: true, reading_id: `r${stored.length}`, recorded_at_adjusted: false });
  };
  return { stored, fetchImpl };
}

// ── 한 줄짜리 재현(검증자의 collide.js) ──────────────────────────
test('앞선 시계로 쌓인 줄과 같은 시각의 새 줄 — 시각이 고쳐진 것을 알아챈 뒤에는 합쳐지지 않고 제 줄로 간다', async () => {
  const M = T0 + 125 * MIN;
  const mapping = mappingFor();
  const outbox = new Outbox(tmp(), { sync: false });
  // 장비 시계가 60분 앞서 있을 때(실제 07:05) 08:05 로 찍혀 쌓인 줄. Farm365 에는 아직 닿지 못했다.
  outbox.push([row(M, 111)]);
  // 시계가 고쳐졌다(실제 07:10) — 그때 알아채 따로 표시한다.
  assert.equal(outbox.markAhead({ keys: sampledKeys(mapping), afterMs: M - 55 * MIN }), 1);
  assert.equal(outbox.markAhead({ keys: sampledKeys(mapping), afterMs: M - 55 * MIN }), 0);      // 두 번 표시하지 않는다
  // 실제 08:05 — 지금 잰 줄.
  assert.equal(outbox.push([row(M, 999)]), 1);                           // 0.3.1 은 0(옛 줄에 합쳐져 사라졌다)
  assert.deepEqual(outbox.read().map(r => r.body.ppfd), [111, 999]);
  const f = farm365();
  const st = await flush({ outbox, mapping, fetchImpl: f.fetchImpl, now: () => M + 5000, mono: () => 5000, skewMs: () => 0, sleep: async () => {} });
  assert.equal(st.sent, 2);
  assert.equal(f.stored.find(s => s.v === 999).at, iso(M));              // 새 줄은 잰 시각 그대로
  assert.notEqual(f.stored.find(s => s.v === 111).at, iso(M));           // 옛 줄은 받은 시각으로(버리지 않는다)
  assert.equal(f.stored.find(s => s.v === 111).at, iso(M + 5000));
  assert.equal(outbox.read().length, 0);
  assert.equal(outbox.lateCount, 0);
  // 보낸 표시는 새 줄 것만 남는다 — 같은 새 줄을 다시 넣으면 건너뛴다.
  assert.equal(outbox.push([row(M, 999)]), 0);
  assert.deepEqual(fs.readFileSync(outbox.sentFile, 'utf8').trim().split('\n'), [`${BED1}|${iso(M)}\tppfd`]);
});

test('표시된 옛 줄이 먼저 나가 버렸어도 — 보낸 표시가 같은 시각의 새 줄을 막지 않는다', async () => {
  const M = T0 + 125 * MIN;
  const mapping = mappingFor();
  const outbox = new Outbox(tmp(), { sync: false });
  outbox.push([row(M, 111)]);
  outbox.markAhead({ keys: sampledKeys(mapping), afterMs: M - 55 * MIN });
  const f = farm365();
  // 실제 08:04:30 — 옛 줄이 먼저 나간다(그 시각이 아직 안 됐다. 시계는 확인됐다).
  await flush({ outbox, mapping, fetchImpl: f.fetchImpl, now: () => M - 30_000, mono: () => 1, skewMs: () => 0, sleep: async () => {} });
  assert.deepEqual(f.stored.map(s => s.v), [111]);
  assert.equal(fs.existsSync(outbox.sentFile), false);                   // 보낸 표시를 쓰지 않았다
  assert.equal(outbox.push([row(M, 999)]), 1);
  await flush({ outbox, mapping, fetchImpl: f.fetchImpl, now: () => M + 1000, mono: () => 60_000, skewMs: () => 0, sleep: async () => {} });
  assert.deepEqual(f.stored.map(s => [s.at, s.v]), [[iso(M - 30_000), 111], [iso(M), 999]]);
});

test('알아채기 전에 그 시각 그대로 보낸 옛 줄이 있어도(5분 안쪽으로 앞선 시계) — 그 시각의 새 줄을 버리지 않고 1ms 옮겨 보낸다', async () => {
  const M = T0 + 10 * MIN;
  const mapping = mappingFor();
  const dir = tmp();
  let outbox = new Outbox(dir, { sync: false });
  const f = farm365();
  // 장비 시계가 3분 앞서 있다(실제 M−3분). Farm365 는 5분 안쪽으로 앞선 시각을 그대로 받는다 — 보낸 표시가 남는다.
  outbox.push([row(M, 111)]);
  await flush({ outbox, mapping, fetchImpl: f.fetchImpl, now: () => M + 100, mono: () => 1, skewMs: () => null, sleep: async () => {} });
  assert.deepEqual(f.stored, [{ at: iso(M), v: 111 }]);
  // 시계가 고쳐졌다(실제 M−2분).
  assert.equal(outbox.markAhead({ keys: sampledKeys(mapping), afterMs: M - 2 * MIN }), 0);   // 쌓인 줄은 없다
  outbox = new Outbox(dir, { sync: false });                             // 재시작해도 기억한다
  // 실제 M — 지금 잰 줄. 0.3.1 은 '이미 보냈다'고 건너뛰었다.
  assert.equal(outbox.push([row(M, 999)]), 1);
  await flush({ outbox, mapping, fetchImpl: f.fetchImpl, now: () => M + 100, mono: () => 5000, skewMs: () => 0, sleep: async () => {} });
  assert.deepEqual(f.stored, [{ at: iso(M), v: 111 }, { at: iso(M + 1), v: 999 }]);
  assert.equal(outbox.push([row(M, 999)]), 0);                           // 같은 새 줄을 두 번 보내지 않는다
  assert.equal(outbox.read().length, 0);
  // 다른 기기의 같은 시각, 이 기기의 지난 시각은 건드리지 않는다.
  assert.equal(outbox.push([{ keyEnv: 'FARM365_KEY_BED2', body: { recorded_at: iso(M), ppfd: 5 } }]), 1);
});

test('표시는 장부에 남는다 — 재시작·장부 다시 쓰기 뒤에도 옛 줄과 새 줄이 따로 있고, 표시 직후 전원이 나가도 줄을 잃지 않는다', () => {
  const M = T0 + 125 * MIN;
  const mapping = mappingFor();
  const dir = tmp();
  let outbox = new Outbox(dir, { sync: false });
  outbox.push([row(M, 111), row(M + MIN, 112), row(M - 90 * MIN, 7)]);
  assert.equal(outbox.markAhead({ keys: sampledKeys(mapping), afterMs: M - 55 * MIN }), 2);
  // 표시만 하고 꺼졌다 — 옛 줄은 한 번씩만 올라온다.
  outbox = new Outbox(dir, { sync: false });
  assert.deepEqual(outbox.read().map(r => [r.body.ppfd, !!r.stale]).sort(), [[111, true], [112, true], [7, false]].sort());
  assert.equal(outbox.push([row(M, 999)]), 1);
  assert.equal(outbox.markAhead({ keys: sampledKeys(mapping), afterMs: M - 55 * MIN }), 1);   // 시각이 또 뒤로 갔다 — 방금 줄도 옛 줄이다
  assert.equal(outbox.push([row(M, 1000)]), 1);
  const want = [[7, false], [111, true], [112, true], [999, true], [1000, false]];
  const seen = o => o.read().map(r => [r.body.ppfd, !!r.stale]).sort((a, b) => a[0] - b[0]);
  assert.deepEqual(seen(outbox), want);
  outbox = new Outbox(dir, { sync: false });
  assert.deepEqual(seen(outbox), want);
  outbox.compact();
  outbox = new Outbox(dir, { sync: false });
  assert.deepEqual(seen(outbox), want);
  // 끝난 표시된 줄은 다시 올라오지 않는다.
  outbox.remove(outbox.read().find(r => r.body.ppfd === 111));
  outbox = new Outbox(dir, { sync: false });
  assert.deepEqual(seen(outbox), want.filter(w => w[0] !== 111));
  assert.equal(new Set(outbox.read().map(r => r.stale).filter(Boolean)).size, 2);   // 번호가 겹치지 않는다
});

// ── 실제 Bridge 로 돌린 아홉 경우(검증자의 sim.js) ────────────────
/**
 * 끊긴 동안 장비 시계가 aheadMin 분 틀려 있다(음수면 느림). 분마다 한 줄이 그때의 장비 시계로 찍혀 쌓인다.
 * correctAt: null = 통신이 돌아올 때 시계가 고쳐진다, 숫자 = 끊긴 지 그만큼(분) 뒤에 고쳐진다, 'never' = 그대로.
 * 1분 정리·5분 하트비트·보내기는 실제 Bridge 의 것이고, 쉬는 시간(backoff)도 그대로다(resetGates 면 돌아오자마자 다시 보낸다).
 * Farm365 모의는 서버 규칙 그대로다: 5분 넘게 앞선 시각은 받은 시각으로 바꾸고, 같은 기기·같은 시각은 저장하지 않는다.
 */
async function simulate({ aheadMin, outageMin, onlineMin = 30, correctAt = null, resetGates = false, upOffsetS = 20 }) {
  const dir = tmp();
  const conn = new MockConnector();
  let real = T0, nextFlush = 0, pushHook = null;
  const clock = { wall: T0 + aheadMin * MIN, mono: 1000 };
  const adv = ms => {
    while (ms > 0) {
      const step = Math.min(ms, MIN - (clock.wall % MIN));
      clock.wall += step; clock.mono += step; real += step; ms -= step;
      if (clock.wall % MIN === 0 && pushHook) pushHook();
    }
  };
  const logs = [], stored = [], vals = new Map();
  let up = false, seq = 0;
  writeJson(path.join(dir, 'mapping.json'), { ...EXAMPLE, farm365_url: URL0 });
  writeJson(path.join(dir, 'keys.json'), KEYS);
  const fetchImpl = async (url, o) => {
    if (!up) throw new Error('down');
    const b = JSON.parse(o.body);
    if (url.includes('heartbeat')) return json(200, { success: true, active: true, clock_skew_s: Math.round((Date.parse(b.device_time) - real) / 1000) });
    if (o.headers['X-Device-Key'] !== KEYS[BED1]) return json(200, { success: true, reading_id: 'other' });
    let at = new Date(b.recorded_at).toISOString(), adj = false;
    if (Date.parse(at) > real + 5 * MIN) { at = iso(real + 7); adj = true; }
    if (stored.some(x => x.at === at)) return json(200, { success: true, reading_id: 'x', duplicate: true, recorded_at: at, recorded_at_adjusted: adj });
    stored.push({ v: b.ppfd, sent: b.recorded_at, at, adj, when: real });
    return json(200, { success: true, reading_id: 'x', recorded_at: at, recorded_at_adjusted: adj });
  };
  const b = new Bridge(conn, {
    mappingPath: path.join(dir, 'mapping.json'), keysPath: path.join(dir, 'keys.json'), statePath: path.join(dir, 'state'),
    log: m => logs.push(m), fetchImpl, sleep: async ms => { adv(ms); }, timers: noTimers, now: () => clock.wall, mono: () => clock.mono,
  });
  b.begin(); await b.flushTail;
  let lastPushMin = null, corrected = false;
  const push = () => {
    const t = Math.floor(clock.wall / MIN) * MIN;
    if (t === lastPushMin) return null;
    lastPushMin = t;
    const v = ++seq;
    vals.set(v, { stamp: iso(t), real });
    b.outbox.push([row(t, v)]);
    return v;
  };
  const correct = () => { if (!corrected) { corrected = true; clock.wall = real; lastPushMin = null; } };
  pushHook = () => { if (push() !== null) nextFlush = 0; };
  let backlogMax = null;
  const endAll = T0 + (outageMin + onlineMin) * MIN, upAt = T0 + outageMin * MIN + upOffsetS * 1000;
  let nextStep = real;
  try {
    while (real < endAll) {
      if (real < nextStep) adv(nextStep - real);
      nextStep = real - (real % 1000) + 1000;
      if (!up && real >= upAt) { up = true; backlogMax = seq; if (correctAt === null) correct(); if (resetGates) b.gates.reset(); }
      if (!corrected && correctAt !== null && correctAt !== 'never' && real >= T0 + correctAt * MIN + upOffsetS * 1000) correct();
      if (Math.floor(real / 1000) % 60 === 30) {
        b.housekeeping(); await b.beating;
        if (Math.floor(real / MIN) % 5 === 0) { b.beat(); await b.beating; }
        await b.flushTail;
      }
      if (b.outbox.rows.size > 0 && b.gates.ready(BED1, clock.mono) && real >= nextFlush) {
        const before = stored.length;
        await b.flushNow();
        nextFlush = stored.length > before ? real + 1000 : real + 30_000;
      }
    }
    const queued = new Set([...b.outbox.rows.values()].map(r => r.body.ppfd));
    const got = new Map(stored.map(x => [x.v, x]));
    const lost = [...vals.keys()].filter(v => !got.has(v) && !queued.has(v));
    const fresh = [...vals].filter(([v]) => v > backlogMax);
    return {
      pushed: seq, stored: stored.length, pending: b.outbox.rows.size, lost,
      freshLost: fresh.filter(([v]) => !got.has(v) && !queued.has(v)).map(([v]) => v),
      // 통신이 돌아온 뒤(시계도 맞다) 잰 줄이 잰 시각 그대로 저장됐는가.
      freshMoved: fresh.filter(([v, m]) => got.has(v) && got.get(v).at !== m.stamp).map(([v]) => v),
      duplicateStamps: stored.length - new Set(stored.map(x => x.at)).size,
      restamped: stored.filter(x => x.sent !== vals.get(x.v).stamp).length,
      adjusted: stored.filter(x => x.adj).length,
      dropped: b.outbox.droppedCount, rejected: b.outbox.rejectedCount, late: b.outbox.lateCount, split: b.outbox.staleCount,
      splitLogged: logs.some(m => /앞선 시계로 기록된 줄 \d+개를 따로 표시/.test(m)),
    };
  } finally { b.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
}

const NINE = [
  ['A +60분/120분 끊김, 돌아올 때 고쳐짐', { aheadMin: 60, outageMin: 120 }, true],
  ['B +20분/30분 끊김, 돌아올 때 고쳐짐', { aheadMin: 20, outageMin: 30 }, true],
  ['C +9시간/10시간 끊김, 돌아올 때 고쳐짐', { aheadMin: 540, outageMin: 600, onlineMin: 40 }, true],
  ['D −1시간/60분 끊김, 돌아올 때 고쳐짐', { aheadMin: -60, outageMin: 60 }, false],
  ['E −1시간/60분 끊김, 고쳐지지 않음', { aheadMin: -60, outageMin: 60, correctAt: 'never' }, false],
  ['F +60분/120분 끊김, 고쳐지지 않음', { aheadMin: 60, outageMin: 120, correctAt: 'never' }, false],
  ['G +60분/120분 끊김, 돌아오기 20분 전에 고쳐짐', { aheadMin: 60, outageMin: 120, correctAt: 100 }, true],
  ['H +60분/120분 끊김, 돌아올 때 고쳐지고 바로 다시 보냄', { aheadMin: 60, outageMin: 120, resetGates: true }, true],
  ['I +3분/30분 끊김, 돌아올 때 고쳐짐', { aheadMin: 3, outageMin: 30 }, true],
];
for (const [name, o, splits] of NINE) {
  test(`시계가 틀린 채 끊겼다 돌아온 경우 ${name} — 보통의 다시 보내기 간격으로도 새 줄을 하나도 잃지 않는다`, async () => {
    const r = await simulate(o);
    if (process.env.R4_SHOW) console.error(`R4 ${name} ${JSON.stringify(r)}`);
    assert.deepEqual(r.freshLost, []);                                   // 0.3.1: A·B·C·I 2줄, G 22줄, H 1줄
    assert.deepEqual(r.lost, []);                                        // 밀린 옛 줄도 버리지 않는다
    assert.equal(r.duplicateStamps, 0);
    assert.equal(r.pending, 0);
    assert.equal(r.stored, r.pushed);
    assert.deepEqual([r.dropped, r.rejected, r.late], [0, 0, 0]);
    if (o.correctAt !== 'never') assert.deepEqual(r.freshMoved, []);     // 새 줄의 측정 시각은 바꾸지 않는다
    assert.equal(r.split > 0, splits);
    assert.equal(r.splitLogged, splits);                                 // 따로 표시했으면 로그에 남는다
    if (splits) assert.equal(r.restamped, r.split);                      // 표시된 줄만, 모두 시각을 바꿔 보냈다
  });
}

// ── 분 시계로 줄을 뽑는 길(lib/live.js) ──────────────────────────
test('분 시계로 뽑는 줄 — 3분 앞서 있던 시계가 고쳐진 뒤 같은 분을 다시 지나도, 그 분마다 새로 잰 값이 잰 시각으로 간다', async () => {
  const dir = tmp();
  writeJson(path.join(dir, 'mapping.json'), { ...EXAMPLE, farm365_url: URL0 });
  writeJson(path.join(dir, 'keys.json'), KEYS);
  let real = T0 - 2 * MIN + 20, off = 3 * MIN, up = false;
  const data = [];
  const conn = new MockConnector();
  const bridge = new Bridge(conn, {
    mappingPath: path.join(dir, 'mapping.json'), keysPath: path.join(dir, 'keys.json'), statePath: path.join(dir, 'state'),
    log: () => {}, healthMs: 0, heartbeatMs: 0, sleep: async () => {}, timers: noTimers, now: () => real + off, mono: () => real - T0 + 10 * MIN,
    fetchImpl: async (url, o) => {
      if (!up) throw new Error('down');
      const b = JSON.parse(o.body);
      if (o.headers['X-Device-Key'] === KEYS[BED1]) data.push([b.recorded_at, b.ppfd]);
      return json(200, { success: true, reading_id: 'r' });
    },
  }).begin();
  const minute = async (ppfd) => {
    conn.emit('message', 'facility/W4.1/status', msg({ CIar_B1: ppfd }));
    conn.emit('message', CLOCK_TOPIC, msg({}));
    await bridge.flushTail;
  };
  try {
    conn.emit('connect');
    // 장비 시계가 3분 앞선 채로 세 번(실제 T0−2분, −1분, T0) — 줄은 T0+1분, +2분, +3분으로 찍힌다. Farm365 에는 닿지 않는다.
    for (const v of [71, 72, 73]) { await minute(v); real += MIN; }
    assert.deepEqual(bridge.outbox.read().filter(r => r.keyEnv === BED1).map(r => r.body.recorded_at), [1, 2, 3].map(k => iso(T0 + k * MIN)));
    // 시계가 고쳐지고 통신도 돌아왔다. 실제 T0+1분, +2분, +3분에 같은 시각의 줄을 새로 잰다.
    off = 0; up = true;
    bridge.gates.reset();
    for (const v of [81, 82, 83]) { await minute(v); bridge.gates.reset(); await bridge.flushNow(); real += MIN; }
    await bridge.flushNow();
    const at = new Map(data.map(([t, v]) => [v, t]));
    assert.deepEqual([81, 82, 83].map(v => at.get(v)), [1, 2, 3].map(k => iso(T0 + k * MIN)));   // 0.3.1: 81·82·83 이 사라지고 71·72·73 이 이 시각으로 갔다
    assert.deepEqual([71, 72, 73].filter(v => !at.has(v)), []);                                   // 옛 줄도 버리지 않는다
    assert.equal(new Set(data.map(d => d[0])).size, 6);                                           // 같은 시각이 두 번 나가지 않았다
    for (const v of [71, 72, 73]) assert.equal(Date.parse(at.get(v)) % MIN !== 0, true);          // 옛 줄은 분 정각을 피한 받은 시각
    assert.equal(bridge.outbox.read().filter(r => r.keyEnv === BED1).length, 0);
  } finally { bridge.stop(); }
});

// ── 「다시 연결」 코드가 떠 있는 시간, 멈출 때 기다리던 코드 ──────
/** 모의 Farm365(코드 발급·상태·취소)와 Pairings. exitOnStop — 아라온실처럼 stop() 바로 뒤에 프로세스가 끝나 요청이 나가지 못한다. */
function pairRig({ keys = null } = {}) {
  const dir = tmp();
  const clock = { wall: T0, mono: 5000 };
  const lines = [], calls = [], codes = new Map();
  const rig = { dir, clock, lines, calls, codes, exited: false, n: 0 };
  rig.fetchImpl = async (url, o = {}) => {
    if (rig.exited) return new Promise(() => {});                        // 프로세스가 끝났다 — 요청은 어디에도 닿지 않는다
    const u = new URL(url);
    calls.push({ method: o.method, path: u.pathname });
    if (o.method === 'POST') {
      const code = String(100000 + ++rig.n * 111), secret = `${'5ec2e7'.repeat(10)}${String(rig.n).padStart(4, '0')}`;
      codes.set(secret, code);
      return new Response(JSON.stringify({ code, pairing_secret: secret, expires_at: iso(clock.wall + 15 * MIN) }), { status: 200, headers: { date: new Date(clock.wall).toUTCString() } });
    }
    if (o.method === 'DELETE') { codes.delete(JSON.parse(o.body).pairing_secret); return json(200, { status: 'cancelled' }); }
    return json(200, { status: 'pending' });
  };
  rig.mappingPath = path.join(dir, 'mapping.json'); rig.keysPath = path.join(dir, 'keys.json'); rig.statePath = path.join(dir, 'state');
  fs.mkdirSync(rig.statePath, { recursive: true });
  writeJson(rig.mappingPath, { ...EXAMPLE, farm365_url: URL0 });
  if (keys) writeJson(rig.keysPath, keys);
  rig.make = () => new Pairings({
    mappingPath: rig.mappingPath, keysPath: rig.keysPath, statePath: rig.statePath, fetchImpl: rig.fetchImpl,
    timers: { setTimeout: () => ({}), clearTimeout() {} }, now: () => clock.wall, mono: () => clock.mono, log: m => lines.push(m),
  });
  rig.adv = ms => { clock.wall += ms; clock.mono += ms; };
  rig.pendingFile = path.join(rig.statePath, PENDING_FILE);
  return rig;
}
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(r => setImmediate(r)); };

test('코드로 연결 — 이미 키가 있는 기기의 「다시 연결」 코드는 5분 만에 이쪽에서 닫고 Farm365 에 알린다. 처음 연결하는 코드는 15분 그대로다', async () => {
  const r = pairRig({ keys: { [BED1]: 'old-key-bed1-AAAAAAAA' } });
  const p = r.make();
  assert.equal(REPLACE_TTL_MS, 5 * MIN);
  const first = await p.start('FARM365_KEY_BED2');
  const again = await p.start(BED1, { replace: true });
  assert.equal(first.expires_in_s, 900);
  assert.equal(first.expires_at, iso(T0 + 15 * MIN));
  assert.equal(again.replacing, true);
  assert.equal(again.expires_in_s, 300);                                 // 0.3.1: 900
  assert.equal(again.expires_at, iso(T0 + 5 * MIN));                     // 화면의 남은 시간과 같은 때
  r.adv(5 * MIN + 1000);
  await p.poll(p.sessions.get(BED1));
  await p.poll(p.sessions.get('FARM365_KEY_BED2'));
  await settle();
  assert.equal(p.sessions.get(BED1).state, 'expired');
  assert.equal(p.sessions.get('FARM365_KEY_BED2').state, 'pending');
  assert.deepEqual(r.calls.filter(c => c.method === 'DELETE').length, 1);
  assert.deepEqual([...r.codes.values()], [first.code]);                 // 「다시 연결」 코드는 Farm365 에서도 죽었다
  p.stop();
});

test('코드로 연결 — 멈출 때 기다리던 코드는 Farm365 에 알리지 못한 것으로 보고, 다음에 켜질 때 로그로 알린다(막지 않는다). 비밀·코드는 파일에 없다', async () => {
  const r = pairRig({ keys: { [BED1]: 'old-key-bed1-AAAAAAAA' } });
  let p = r.make();
  assert.deepEqual(p.leftover(), []);                                    // 처음 켜질 때는 알릴 것이 없다
  const again = await p.start(BED1, { replace: true });
  const first = await p.start('FARM365_KEY_BED2');
  const secrets = [...r.codes.keys()];
  // 아라온실은 stop() 바로 뒤에 process.exit 를 부른다 — 취소 요청은 프로세스를 떠나지 못한다.
  r.exited = true;
  p.stop();
  await settle();
  assert.equal(r.codes.size, 2);                                         // Farm365 에는 두 코드가 살아 있다
  const file = fs.readFileSync(r.pendingFile, 'utf8');
  for (const hidden of [...secrets, again.code, first.code]) assert.equal(file.includes(hidden), false);
  // 2분 뒤 다시 켜졌다.
  r.exited = false; r.adv(2 * MIN); r.lines.length = 0;
  p = r.make();
  assert.deepEqual(p.leftover().sort(), [BED1, 'FARM365_KEY_BED2'].sort());
  const line = r.lines.find(l => l.includes(BED1));
  assert.match(line, /「다시 연결」 코드가 승인을 기다리고 있었습니다/);
  assert.match(line, /앞으로 13분쯤/);                                   // Farm365 의 15분에서 남은 시간
  assert.match(line, /key rejected/);
  assert.match(r.lines.find(l => l.includes('FARM365_KEY_BED2')), /새 코드를 받아 주세요/);
  assert.equal(fs.existsSync(r.pendingFile), false);
  assert.deepEqual(p.leftover(), []);                                    // 한 번만 알린다
  assert.equal((await p.start('FARM365_KEY_BED2')).state, 'pending');    // 아무것도 막지 않는다
  // 화면에서 취소해 끝난 연결은 기록에 남지 않는다.
  p.cancel('FARM365_KEY_BED2');
  assert.equal(fs.existsSync(r.pendingFile), false);
  // 코드가 이미 죽었을 만큼 지난 뒤에 켜지면 알리지 않는다.
  await p.start(BED1, { replace: true });
  r.exited = true; p.stop(); r.exited = false;
  r.adv(16 * MIN); r.lines.length = 0;
  assert.deepEqual(r.make().leftover(), []);
  assert.deepEqual(r.lines, []);
});

test('버전은 0.3.2 — 한 곳(lib/version.js)에서 정하고 묶음 설정·문서가 따라간다', () => {
  assert.equal(VERSION, '0.3.2');
  for (const f of ['edge-app/package.json', 'edge-app/package-lock.json', 'edge-app/manifest.json']) {
    assert.equal(JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8')).version, '0.3.2', f);
  }
  assert.match(fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8'), /버전 0\.3\.2/);
});
