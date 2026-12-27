'use strict';
// 설정 파일 읽고 쓰기 — 엣지 앱의 storage/mapping.json(비밀 아님)과 storage/keys.json(기기 키, 비밀).
const fs = require('node:fs');
const path = require('node:path');

/** 임시 파일 → 이름 바꾸기. 쓰다 꺼져도 앞선 파일이 온전히 남는다. */
function atomicWrite(file, text, mode = 0o644) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, text, { mode });
  fs.renameSync(tmp, file);
}

// 키가 로그에 새지 않게: 형식 오류는 고정 문구로만 알린다(JSON 오류 메시지에는 원문 일부가 들어간다).
function readKeys(file) {
  if (!file || !fs.existsSync(file)) return {};
  let raw;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); }
  catch { throw new Error('storage/keys.json 형식 오류 — {"FARM365_KEY_BED1": "키"} 모양의 JSON 이어야 합니다.'); }
  const out = {};
  for (const [k, v] of Object.entries(raw && typeof raw === 'object' ? raw : {})) if (typeof v === 'string' && v) out[k] = v;
  return out;
}
function writeKeys(file, keys) {
  atomicWrite(file, JSON.stringify(keys, null, 2) + '\n', 0o600);
  try { fs.chmodSync(file, 0o600); } catch { /* 권한을 못 바꾸는 파일 시스템 */ }
}

/** @returns {{raw:object|null, error:string|null, missing:boolean}} */
function readMappingRaw(file) {
  if (!fs.existsSync(file)) return { raw: null, error: null, missing: true };
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { raw: null, error: '설정 파일이 JSON 객체가 아닙니다.', missing: false };
    return { raw, error: null, missing: false };
  } catch {
    return { raw: null, error: '설정 파일(mapping.json)이 올바른 JSON 이 아닙니다.', missing: false };
  }
}
function writeMappingRaw(file, raw) { atomicWrite(file, JSON.stringify(raw, null, 2) + '\n'); }

/** 파일이 바뀌었는지 보는 표시(수정 시각·크기). 없으면 '-' */
function signature(...files) {
  return files.map(f => {
    if (!f) return '-';
    try { const s = fs.statSync(f); return `${s.mtimeMs}:${s.size}`; } catch { return '-'; }
  }).join('|');
}

module.exports = { atomicWrite, readKeys, writeKeys, readMappingRaw, writeMappingRaw, signature };
