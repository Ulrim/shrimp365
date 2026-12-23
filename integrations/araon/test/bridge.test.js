'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { EventEmitter } = require('node:events');

const { normalize } = require('../lib/normalize');
const { parseMapping, MappingError } = require('../lib/mapping');
const { readCsv, cellsToRecord } = require('../lib/csv');
const { Pipeline } = require('../lib/pipeline');
const { Outbox, flush } = require('../lib/sender');
const { attachLive, CLOCK_TOPIC } = require('../lib/live');
const { main: replay } = require('../bin/replay');

const SAMPLE = path.join(__dirname, 'fixtures', 'culiver-sample.csv');
const EXAMPLE = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'mapping.example.json'), 'utf8'));
const KEYS = { FARM365_KEY_BED1: 'k1', FARM365_KEY_BED2: 'k2', FARM365_KEY_BED3: 'k3', FARM365_KEY_BED4: 'k4', FARM365_KEY_TANK: 'kt' };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'araon-'));
const mappingFor = (url = 'http://127.0.0.1:1') => parseMapping({ ...EXAMPLE, farm365_url: url }, KEYS);

function runSample(mapping = mappingFor()) {
  const pipe = new Pipeline(mapping);
  const stored = [];
  for (const { row, cells } of readCsv(fs.readFileSync(SAMPLE, 'utf8'))) {
    const r = pipe.accept(cellsToRecord(cells), row);
    if (r) stored.push(r);
  }
  pipe.gapsOf(stored);
  return { pipe, stored, payloads: pipe.build(stored) };
}

test('컬리버 시험 표본 20건 — analyze.py 와 같은 건수', () => {
  const { pipe } = runSample();
  const t = pipe.totals;
  assert.deepEqual([t.input, t.stored, t.duplicate, t.conflict, t.invalid, t.gaps, t.zero_flow], [20, 17, 1, 1, 1, 1, 1]);
  const conflict = pipe.issues.find(i => i.reason === 'conflict');
  assert.equal(conflict.source, 20);
  assert.equal(conflict.detail, 'first=0, later=9');          // 먼저 받은 값을 남긴다
  assert.match(pipe.issues.find(i => i.reason === 'gap').detail, /gap=120s/);
  assert.equal(pipe.issues.find(i => i.reason === 'invalid').source, 21);
});

test('Farm365 줄 — 같은 기기·시각은 한 줄, 칸 이름은 Farm365 수신 칸', () => {
  const { payloads, pipe } = runSample();
  assert.equal(pipe.totals.unmapped + pipe.totals.out_of_range, 0);
  assert.equal(payloads.length, 15);   // 3개 시각 × 5대(베드 4 + 양액 탱크)
  const tank0900 = payloads.find(p => p.keyEnv === 'FARM365_KEY_TANK' && p.body.recorded_at === '2026-12-22T00:00:00.000Z');
  assert.deepEqual(tank0900.body, { recorded_at: '2026-12-22T00:00:00.000Z', source: 'araon', flow_rate: 12, temperature: 19.2 });
  const bed4 = payloads.find(p => p.keyEnv === 'FARM365_KEY_BED4' && p.body.recorded_at === '2026-12-22T00:02:00.000Z');
  assert.equal(bed4.body.ppfd, 230);
});

test('정규화 — 잘못된 입력은 거절, 시차가 달라도 같은 순간이면 중복', () => {
  const ok = { time: '2026-12-22T09:00:00+09:00', device: 'tank', metric: 'water_temp', unit: 'degC', value: '19.4' };
  for (const bad of [{ value: 'nan' }, { value: 'inf' }, { value: '' }, { value: '0x10' }, { unit: 'L/min' },
    { time: '2026-12-22T09:00:00' }, { device: '' }, { device: '-a' }, { metric: 'ppfd', unit: 'umol/m2/s', value: '-1' }]) {
    assert.throws(() => normalize({ ...ok, ...bad }), undefined, JSON.stringify(bad));
  }
  const pipe = new Pipeline(mappingFor());
  pipe.accept(ok); pipe.accept({ ...ok, time: '2026-12-22T00:00:00Z' });
  assert.equal(pipe.totals.duplicate, 1);
});

test('범위 밖 값과 매핑에 없는 장치는 보내지 않고 이유를 남긴다', () => {
  const pipe = new Pipeline(mappingFor());
  const recs = [
    { time: '2026-12-22T00:00:00Z', device: 'bed1', metric: 'ppfd', unit: 'umol/m2/s', value: 5000 },
    { time: '2026-12-22T00:00:00Z', device: 'bed9', metric: 'ppfd', unit: 'umol/m2/s', value: 10 },
    { time: '2026-12-22T00:00:00Z', device: 'bed2', metric: 'flow', unit: 'L/min', value: 3 },
  ].map(r => pipe.accept(r));
  assert.deepEqual(recs, [null, null, null]);   // 중복 검사 전에 걸러진다
  assert.deepEqual(pipe.issues.map(i => i.reason), ['out_of_range', 'unmapped_device', 'unmapped_metric']);
});

test('설정 검사 — 같은 칸을 두 장치가 채우거나, https 가 아니거나, 키 이름이 이상하면 거절', () => {
  const base = { farm365_url: 'https://x.example', devices: { a: { key_env: 'K', metrics: ['ppfd'] } } };
  assert.ok(parseMapping(base, { K: 'v' }));
  assert.throws(() => parseMapping({ ...base, devices: { a: { key_env: 'K', metrics: ['ppfd'] }, b: { key_env: 'K', metrics: ['ppfd'] } } }, {}), MappingError);
  assert.throws(() => parseMapping({ ...base, farm365_url: 'http://x.example' }, {}), MappingError);
  assert.throws(() => parseMapping({ ...base, devices: { a: { key_env: 'lower' } } }, {}), MappingError);
  assert.deepEqual(parseMapping(base, {}).missingKeys, ['K']);
});

function server(handler) {
  return new Promise(resolve => {
    const hits = [];
    const s = http.createServer((req, res) => {
      let body = '';
      req.on('data', c => { body += c; });
      req.on('end', () => {
        const hit = { path: req.url, key: req.headers['x-device-key'], body: JSON.parse(body) };
        hits.push(hit);
        const [status, text] = handler(hit, hits.length);
        res.writeHead(status, { 'content-type': 'application/json' }).end(text);
      });
    });
    s.listen(0, '127.0.0.1', () => resolve({ s, hits, url: `http://127.0.0.1:${s.address().port}` }));
  });
}
const noSleep = async () => {};
let readingNo = 0;
const OK = () => [200, JSON.stringify({ success: true, reading_id: `r${++readingNo}` })];

test('보내기 — 5xx 는 남겨 두었다가 다음에, 4xx 는 rejected 로, 성공은 지운다', async () => {
  let down = true;
  const { s, hits, url } = await server(hit => {
    if (hit.key === 'k2') return [400, '{"error":"bad"}'];
    return down ? [503, '{}'] : OK(hit);
  });
  try {
    const mapping = mappingFor(url);
    const dir = tmp();
    const outbox = new Outbox(dir);
    outbox.push([
      { keyEnv: 'FARM365_KEY_BED1', body: { recorded_at: '2026-12-22T00:00:00.000Z', ppfd: 72 } },
      { keyEnv: 'FARM365_KEY_BED1', body: { recorded_at: '2026-12-22T00:01:00.000Z', ppfd: 75 } },
      { keyEnv: 'FARM365_KEY_BED2', body: { recorded_at: '2026-12-22T00:00:00.000Z', ppfd: 104 } },
    ]);
    let st = await flush({ outbox, mapping, sleep: noSleep });
    assert.deepEqual(st, { sent: 0, rejected: 1, deferred: 2 });   // bed1 첫 줄 실패 → 둘째 줄은 순서 지키려 보류
    assert.equal(hits.filter(h => h.key === 'k1').length, 1);
    assert.equal(outbox.read().length, 2);
    assert.match(fs.readFileSync(path.join(dir, 'rejected.jsonl'), 'utf8'), /"status":400/);
    down = false;
    st = await flush({ outbox, mapping, sleep: noSleep });
    assert.deepEqual(st, { sent: 2, rejected: 0, deferred: 0 });
    assert.equal(outbox.read().length, 0);
    assert.ok(hits.every(h => h.path === '/api/sensors/data'));
  } finally { s.close(); }
});

test('보내기 — 키가 비었거나 통신이 안 되면 잃지 않고 남긴다', async () => {
  const mapping = parseMapping({ ...EXAMPLE, farm365_url: 'http://127.0.0.1:9' }, { FARM365_KEY_BED1: 'k1' });
  const outbox = new Outbox(tmp());
  outbox.push([{ keyEnv: 'FARM365_KEY_BED1', body: { ppfd: 1 } }, { keyEnv: 'FARM365_KEY_BED2', body: { ppfd: 2 } }]);
  const st = await flush({ outbox, mapping, sleep: noSleep });
  assert.deepEqual(st, { sent: 0, rejected: 0, deferred: 2 });
  assert.equal(outbox.read().length, 2);
});

class MockApp extends EventEmitter {
  constructor() { super(); this.connector = new EventEmitter(); this.requests = []; }
  subscribe(t, q) { this.requests.push([t, q]); }
}

test('실시간 — 연결마다 구독, 측정 메시지는 outbox 로, 1분 시계에 보내기, 모르는 모양은 버린다', async () => {
  const app = new MockApp();
  const outbox = new Outbox(tmp());
  const errors = [];
  let flushed = 0;
  const live = attachLive(app, {
    pipeline: new Pipeline(mappingFor()), outbox, topics: ['test/sensors'],
    flush: async () => { flushed++; }, report: e => errors.push(e), fallbackMs: 0,
  });
  app.emit('create');
  await live.flushNow();
  assert.equal(flushed, 1);   // 시작하자마자 한 번
  app.connector.emit('connect');
  assert.deepEqual(app.requests, [['test/sensors', 0], [CLOCK_TOPIC, 0]]);
  const msg = v => ({ getJSON: () => v });
  app.connector.emit('message', 'test/sensors', msg({ records: [
    { time: '2026-12-22T09:00:00+09:00', device: 'bed1', metric: 'ppfd', unit: 'umol/m2/s', value: 72 },
    { time: '2026-12-22T09:00:00+09:00', device: 'tank', metric: 'water_temp', unit: 'degC', value: 19.2 },
  ] }));
  app.connector.emit('message', 'test/sensors', msg({ temperature: 19 }));           // 모르는 모양
  app.connector.emit('message', 'other/topic', msg([{ time: 'x' }]));                 // 다른 토픽 — 무시
  app.connector.emit('message', 'test/sensors', { getJSON() { throw new Error('broken'); } });
  assert.equal(outbox.read().length, 2);
  assert.equal(live.state.unknown, 1);
  assert.equal(errors.length, 2);
  app.connector.emit('message', CLOCK_TOPIC, msg({}));
  await live.flushNow();
  assert.equal(flushed, 2);
  app.connector.emit('connect');                                                        // 재연결
  assert.equal(app.requests.length, 4);
});

test('replay 명령 — 기본은 보내지 않고, --send 는 Farm365 로 보낸다', async () => {
  const { s, hits, url } = await server(OK);
  try {
    const dir = tmp();
    const map = path.join(dir, 'mapping.json');
    fs.writeFileSync(map, JSON.stringify({ ...EXAMPLE, farm365_url: url }));
    const quiet = { log() {}, error() {} };
    const dry = await replay(['--mapping', map, '--input', SAMPLE, '--state', path.join(dir, 's')], KEYS, quiet);
    assert.equal(dry.mode, 'dry-run');
    assert.equal(hits.length, 0);
    assert.equal(dry.farm365_rows, 15);
    const sent = await replay(['--mapping', map, '--input', SAMPLE, '--send', '--state', path.join(dir, 's')], KEYS, quiet);
    assert.deepEqual(sent.result, { sent: 15, rejected: 0, deferred: 0 });
    assert.equal(hits.length, 15);
    // 같은 파일을 다시 돌려도 다시 보내지 않는다
    const again = await replay(['--mapping', map, '--input', SAMPLE, '--send', '--state', path.join(dir, 's')], KEYS, quiet);
    assert.equal(again.skipped_already_sent_or_queued, 15);
    assert.equal(hits.length, 15);
    assert.ok(hits.some(h => h.key === 'kt' && h.body.flow_rate === 0));
  } finally { s.close(); }
});

test('보내는 도중 들어온 줄은 지워지지 않는다', async () => {
  const outbox = new Outbox(tmp());
  const mapping = mappingFor('http://127.0.0.1:1');
  outbox.push([{ keyEnv: 'FARM365_KEY_BED1', body: { recorded_at: '2026-12-22T00:00:00.000Z', ppfd: 1 } }]);
  const fetchImpl = async () => {
    outbox.push([{ keyEnv: 'FARM365_KEY_BED2', body: { recorded_at: '2026-12-22T00:01:00.000Z', ppfd: 2 } }]);
    return new Response(JSON.stringify({ success: true, reading_id: 'x' }), { status: 200 });
  };
  const st = await flush({ outbox, mapping, fetchImpl, sleep: noSleep });
  assert.deepEqual(st, { sent: 1, rejected: 0, deferred: 0 });
  assert.deepEqual(outbox.read().map(i => i.body.ppfd), [2]);
});

test('2xx 라도 저장 번호가 없으면(칸 없음) 보낸 것으로 치지 않는다', async () => {
  const dir = tmp();
  const outbox = new Outbox(dir);
  outbox.push([{ keyEnv: 'FARM365_KEY_BED1', body: { recorded_at: '2026-12-22T00:00:00.000Z', ppfd: 72 } }]);
  const fetchImpl = async () => new Response('{"success":true}', { status: 200 });
  const st = await flush({ outbox, mapping: mappingFor(), fetchImpl, sleep: noSleep });
  assert.deepEqual(st, { sent: 0, rejected: 1, deferred: 0 });
  assert.match(fs.readFileSync(path.join(dir, 'rejected.jsonl'), 'utf8'), /ppfd\.sql/);
});

test('보내다 꺼지면 다음 보내기가 남은 줄만 이어서 보낸다', async () => {
  const dir = tmp();
  const outbox = new Outbox(dir);
  const rows = [0, 1, 2].map(i => ({ keyEnv: 'FARM365_KEY_BED1', body: { recorded_at: `2026-12-22T00:0${i}:00.000Z`, ppfd: i } }));
  outbox.push(rows);
  let calls = 0;
  const crash = async () => { if (++calls === 2) throw Object.assign(new Error('killed'), { crash: true }); return new Response('{"success":true,"reading_id":"a"}'); };
  // 둘째 줄에서 프로세스가 죽은 것처럼 flush 를 중간에 멈춘다
  await assert.rejects(flush({ outbox, mapping: mappingFor(), sleep: noSleep, fetchImpl: async (...a) => {
    const r = await crash(...a); return r; }, log: () => { throw new Error('stop'); } }));
  const again = new Outbox(dir);   // 재시작
  const seen = [];
  const st = await flush({ outbox: again, mapping: mappingFor(), sleep: noSleep, fetchImpl: async (u, o) => {
    seen.push(JSON.parse(o.body).ppfd); return new Response('{"success":true,"reading_id":"b"}'); } });
  assert.deepEqual(seen, [1, 2]);     // 첫 줄은 이미 보냈다
  assert.deepEqual(st, { sent: 2, rejected: 0, deferred: 0 });
});

test('같은 시각에 범위 밖 값 뒤로 온 정상값은 살린다, 없는 날짜·미래 시각은 거절', () => {
  const pipe = new Pipeline(mappingFor());
  const base = { time: '2026-12-22T09:00:00+09:00', device: 'bed1', metric: 'ppfd', unit: 'umol/m2/s' };
  assert.equal(pipe.accept({ ...base, value: 5000 }), null);
  assert.ok(pipe.accept({ ...base, value: 210 }));
  assert.equal(pipe.totals.conflict, 0);
  for (const time of ['2026-02-30T09:00:00+09:00', '2026-12-22T24:00:00+09:00', new Date(Date.now() + 3600_000).toISOString()]) {
    assert.throws(() => normalize({ ...base, time, value: 1 }), undefined, time);
  }
  assert.ok(normalize({ ...base, time: '2026-12-22T09:00:00.5+0900', value: 1 }));
});
