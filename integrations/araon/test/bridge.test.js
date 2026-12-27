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
const { FacilitySampler } = require('../lib/facility');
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
    assert.deepEqual(st, { sent: 0, rejected: 1, deferred: 2, more: 0 });   // bed1 첫 줄 실패 → 둘째 줄은 순서 지키려 보류
    assert.equal(hits.filter(h => h.key === 'k1').length, 1);
    assert.equal(outbox.read().length, 2);
    assert.match(fs.readFileSync(path.join(dir, 'rejected.jsonl'), 'utf8'), /"status":400/);
    down = false;
    st = await flush({ outbox, mapping, sleep: noSleep });
    assert.deepEqual(st, { sent: 2, rejected: 0, deferred: 0, more: 0 });
    assert.equal(outbox.read().length, 0);
    assert.ok(hits.every(h => h.path === '/api/sensors/data'));
  } finally { s.close(); }
});

test('보내기 — 키가 비었거나 통신이 안 되면 잃지 않고 남긴다', async () => {
  const mapping = parseMapping({ ...EXAMPLE, farm365_url: 'http://127.0.0.1:9' }, { FARM365_KEY_BED1: 'k1' });
  const outbox = new Outbox(tmp());
  outbox.push([{ keyEnv: 'FARM365_KEY_BED1', body: { ppfd: 1 } }, { keyEnv: 'FARM365_KEY_BED2', body: { ppfd: 2 } }]);
  const st = await flush({ outbox, mapping, sleep: noSleep });
  assert.deepEqual(st, { sent: 0, rejected: 0, deferred: 2, more: 0 });
  assert.equal(outbox.read().length, 2);
});

class MockConnector extends EventEmitter {
  constructor() { super(); this.requests = []; }
  subscribe(t, q) { this.requests.push([t, q]); }
}
const msg = v => ({ getJSON: () => v });

test('실시간 — 연결마다 구독, 측정 메시지는 outbox 로, 1분 시계에 보내기, 모르는 모양은 버린다', async () => {
  const conn = new MockConnector();
  const outbox = new Outbox(tmp());
  const errors = [];
  let flushed = 0;
  const live = attachLive(conn, {
    pipeline: new Pipeline(mappingFor()), outbox, topics: ['test/sensors'],
    flush: async () => { flushed++; }, report: e => errors.push(e), fallbackMs: 0,
  });
  await live.flushNow();
  assert.equal(flushed, 1);   // 시작하자마자 한 번
  conn.emit('connect');
  assert.deepEqual(conn.requests, [['test/sensors', 0], [CLOCK_TOPIC, 0]]);
  conn.emit('message', 'test/sensors', msg({ records: [
    { time: '2026-12-22T09:00:00+09:00', device: 'bed1', metric: 'ppfd', unit: 'umol/m2/s', value: 72 },
    { time: '2026-12-22T09:00:00+09:00', device: 'tank', metric: 'water_temp', unit: 'degC', value: 19.2 },
  ] }));
  conn.emit('message', 'test/sensors', msg({ temperature: 19 }));           // 모르는 모양
  conn.emit('message', 'other/topic', msg([{ time: 'x' }]));                 // 다른 토픽 — 무시
  conn.emit('message', 'test/sensors', { getJSON() { throw new Error('broken'); } });
  assert.equal(outbox.read().length, 2);
  assert.equal(live.state.unknown, 1);
  assert.equal(errors.length, 2);
  conn.emit('message', CLOCK_TOPIC, msg({}));
  await live.flushNow();
  assert.equal(flushed, 2);
  conn.emit('connect');                                                        // 재연결
  assert.equal(conn.requests.length, 4);
});

test('시설 상태 — 설정한 시설만 구독, 3초 값은 분마다 한 건, 오래되거나 null 이면 보내지 않는다', async () => {
  const mapping = mappingFor();
  assert.equal(mapping.facility.length, 6);
  const sampler = new FacilitySampler(mapping.facility, { maxAgeMs: 30_000 });
  let t = Date.parse('2026-12-22T00:00:05Z');
  const conn = new MockConnector();
  const outbox = new Outbox(tmp());
  const live = attachLive(conn, {
    pipeline: new Pipeline(mapping), outbox, sampler, intervalS: 60,
    flush: async () => {}, report: () => {}, fallbackMs: 0, now: () => t,
  });
  conn.emit('connect');
  assert.deepEqual(conn.requests, [['facility/W4.1/status', 0], [CLOCK_TOPIC, 0]]);
  // 3초마다 오는 상태 — 마지막 값이 쓰인다. 설정에 없는 코드(CIDT)와 다른 시설은 버린다.
  for (const v of [410, 420, 430]) {
    conn.emit('message', 'facility/W4.1/status', msg({ CIar_B1: v, CIar_B2: '388.5', FNfl: 12.4, FNte: null, CIDT: 21.3 }));
    t += 3000;
  }
  conn.emit('message', 'facility/W9.9/status', msg({ CIar_B1: 999 }));
  conn.emit('message', CLOCK_TOPIC, msg({}));
  conn.emit('message', CLOCK_TOPIC, msg({}));   // 같은 분에 두 번 와도 한 번만
  await live.flushNow();
  assert.equal(live.state.samples, 3);          // bed1, bed2, loop — 수온(null)과 값 없는 bed3·bed4 는 없음
  const flat = JSON.stringify(outbox.read());
  assert.match(flat, /"ppfd":430/);
  assert.match(flat, /"ppfd":388\.5/);
  assert.match(flat, /"flow_rate":12\.4/);
  assert.doesNotMatch(flat, /999/);
  assert.match(flat, /2026-12-22T00:00:00/);    // 구간 시작 시각
  // 40초 뒤 다음 분 — 새 메시지가 없으면 옛 값은 너무 오래되어 보내지 않는다.
  t = Date.parse('2026-12-22T00:01:00Z') + 40_000;
  live.tick();
  assert.equal(live.state.samples, 3);
  assert.ok(sampler.state.stale >= 3);
});

test('시설 설정 검사 — 없는 장치, 같은 칸 두 번, 이상한 시설 ID·코드는 거절', () => {
  const base = { ...EXAMPLE, farm365_url: 'http://127.0.0.1:1' };
  const withFacility = f => ({ ...base, live: { facility: f } });
  const ok = { facility: 'W4.1', code: 'CIDT_Q1', device: 'bed1', metric: 'ppfd' };
  assert.equal(parseMapping(withFacility([ok]), KEYS).facility.length, 1);
  assert.throws(() => parseMapping(withFacility([{ ...ok, device: 'nope' }]), KEYS), MappingError);
  assert.throws(() => parseMapping(withFacility([ok, { ...ok, code: 'CIRH' }]), KEYS), MappingError);
  assert.throws(() => parseMapping(withFacility([{ ...ok, facility: '../x' }]), KEYS), MappingError);
  assert.throws(() => parseMapping(withFacility([{ ...ok, code: 'cidt' }]), KEYS), MappingError);
  assert.equal(parseMapping(withFacility([{ ...ok, code: 'CIar_B1' }]), KEYS).facility[0].code, 'CIar_B1');   // 임시 항목 코드
  assert.throws(() => parseMapping(withFacility({}), KEYS), MappingError);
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
    assert.deepEqual(sent.result, { sent: 15, rejected: 0, deferred: 0, more: 0 });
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
  assert.deepEqual(st, { sent: 1, rejected: 0, deferred: 0, more: 0 });
  assert.deepEqual(outbox.read().map(i => i.body.ppfd), [2]);
});

test('2xx 라도 저장 번호가 없으면(칸 없음) 보낸 것으로 치지 않는다', async () => {
  const dir = tmp();
  const outbox = new Outbox(dir);
  outbox.push([{ keyEnv: 'FARM365_KEY_BED1', body: { recorded_at: '2026-12-22T00:00:00.000Z', ppfd: 72 } }]);
  const fetchImpl = async () => new Response('{"success":true}', { status: 200 });
  const st = await flush({ outbox, mapping: mappingFor(), fetchImpl, sleep: noSleep });
  assert.deepEqual(st, { sent: 0, rejected: 1, deferred: 0, more: 0 });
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
  assert.deepEqual(st, { sent: 2, rejected: 0, deferred: 0, more: 0 });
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

test('시설 상태 — 단위 배율, 불리언·이상한 문자열 거절, 시계가 조금 일찍 와도 그 분으로', async () => {
  const base = { ...EXAMPLE, farm365_url: 'http://127.0.0.1:1' };
  const mapping = parseMapping({ ...base, live: { facility: [{ facility: 'W4.1', code: 'FNfl', device: 'loop', metric: 'flow', scale: 1 / 60 }] } }, KEYS);
  const sampler = new FacilitySampler(mapping.facility);
  let t = Date.parse('2026-12-22T00:00:58.900Z');
  const conn = new MockConnector();
  const outbox = new Outbox(tmp());
  const live = attachLive(conn, { pipeline: new Pipeline(mapping), outbox, sampler, intervalS: 60, flush: async () => {}, report: () => {}, fallbackMs: 0, now: () => t });
  conn.emit('message', 'facility/W4.1/status', msg({ FNfl: true }));
  conn.emit('message', 'facility/W4.1/status', msg({ FNfl: '0x10' }));
  t += 1000;   // 00:00:59.9 — 정각보다 0.1초 일찍 온 시계
  conn.emit('message', CLOCK_TOPIC, msg({}));
  assert.equal(live.state.samples, 0);
  conn.emit('message', 'facility/W4.1/status', msg({ FNfl: 720 }));   // L/h
  t = Date.parse('2026-12-22T00:02:00.050Z');
  conn.emit('message', 'facility/W4.1/status', msg({ FNfl: 720 }));
  conn.emit('message', CLOCK_TOPIC, msg({}));
  await live.flushNow();
  const flat = JSON.stringify(outbox.read());
  assert.match(flat, /"flow_rate":12/);
  assert.match(flat, /2026-12-22T00:02:00/);
  assert.throws(() => parseMapping({ ...base, interval_s: 30, live: { facility: [{ facility: 'W4.1', code: 'FNfl', device: 'loop', metric: 'flow' }] } }, KEYS), MappingError);
  assert.throws(() => parseMapping({ ...base, live: { facility: [{ facility: 'W4.1', code: 'FNfl', device: 'loop', metric: 'flow', scale: 0 }] } }, KEYS), MappingError);
});
