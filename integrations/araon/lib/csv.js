'use strict';
// 컬리버 시험 형식 CSV(time,device,metric,unit,value) 읽기. 따옴표 안 쉼표까지 처리하는 작은 파서.
const HEADER = ['time', 'device', 'metric', 'unit', 'value'];

function parseLine(line) {
  const out = [];
  let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

/** @returns {{row:number, cells:string[]}[]}  row 는 파일의 줄 번호(머리줄 = 1) */
function readCsv(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const head = parseLine(lines[0] || '').map(s => s.trim());
  if (head.join(',') !== HEADER.join(',')) throw new Error('첫 줄은 ' + HEADER.join(',') + ' 여야 합니다.');
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    if (lines[i] === '') continue;
    rows.push({ row: i + 1, cells: parseLine(lines[i]) });
  }
  return rows;
}

function cellsToRecord(cells) {
  if (cells.length !== 5) return null;
  const [time, device, metric, unit, value] = cells;
  return { time, device, metric, unit, value };
}

module.exports = { readCsv, cellsToRecord, HEADER };
