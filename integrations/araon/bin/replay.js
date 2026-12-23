#!/usr/bin/env node
'use strict';
// 아라온실(또는 기존 제어기)에서 내보낸 측정 CSV 를 검사하고 Farm365 로 올린다.
// 기본은 "보지 않고 보내지 않음"(dry-run) — 무엇이 어떻게 올라갈지만 보여 준다. --send 를 붙여야 보낸다.
//
//   node bin/replay.js --mapping mapping.json --input sensors.csv            # 검사만
//   node bin/replay.js --mapping mapping.json --input sensors.csv --send     # 보내기
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { loadMapping } = require('../lib/mapping');
const { readCsv, cellsToRecord } = require('../lib/csv');
const { Pipeline } = require('../lib/pipeline');
const { Outbox, flush } = require('../lib/sender');

async function main(argv = process.argv.slice(2), env = process.env, out = console) {
  const { values } = parseArgs({ args: argv, options: {
    mapping: { type: 'string' }, input: { type: 'string' }, send: { type: 'boolean', default: false },
    state: { type: 'string', default: 'araon-state' }, report: { type: 'string' },
  } });
  if (!values.mapping || !values.input) throw new Error('--mapping 과 --input 이 필요합니다.');
  const mapping = loadMapping(values.mapping, env);
  const pipe = new Pipeline(mapping);
  const stored = [];
  for (const { row, cells } of readCsv(fs.readFileSync(values.input, 'utf8'))) {
    const rec = cellsToRecord(cells);
    const ok = rec ? pipe.accept(rec, row) : (pipe.totals.input++, pipe.totals.invalid++, pipe.issues.push({ reason: 'invalid', source: row, detail: 'columns' }), null);
    if (ok) stored.push(ok);
  }
  pipe.gapsOf(stored);
  const payloads = pipe.build(stored);
  const report = { mode: values.send ? 'send' : 'dry-run', source: path.basename(values.input), interval_s: mapping.intervalS,
    totals: pipe.totals, farm365_rows: payloads.length, missing_keys: mapping.missingKeys, issues: pipe.issues };

  if (values.send) {
    if (mapping.missingKeys.length) throw new Error(`기기 키 환경변수가 비었습니다: ${mapping.missingKeys.join(', ')}`);
    const outbox = new Outbox(values.state);
    // 이미 보낸 줄(sent.txt)과 아직 밀려 있는 줄은 다시 넣지 않는다 — 같은 파일을 두 번 돌려도 두 번 저장되지 않는다.
    report.queued = outbox.push(payloads);
    report.skipped_already_sent_or_queued = payloads.length - report.queued;
    report.result = await flush({ outbox, mapping, log: m => out.error(m) });
  } else {
    report.preview = payloads.slice(0, 5).map(p => ({ device_key_env: p.keyEnv, body: p.body }));
  }
  if (values.report) fs.writeFileSync(values.report, JSON.stringify(report, null, 2));
  out.log(JSON.stringify(report, null, 2));
  return report;
}

if (require.main === module) {
  main().catch(e => { console.error(e.message); process.exit(2); });
}
module.exports = { main };
