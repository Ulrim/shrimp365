'use strict';
// 로그 — 기기 키를 가린 뒤 내보내고, 최근 줄만 메모리에 둔다(진단 묶음용).
// 아라온실은 서비스의 console 출력을 파일로 남기지 않을 수 있어, A/S 때 볼 수 있는 기록은 이것뿐이다.
const MASK = '●●●●';
const NAMED = /(x-device-key|authorization|api[_-]?key|apikey|token|secret|password)(["']?\s*[:=]\s*["']?)([^\s"',;}]+)/gi;
const BEARER = /\b(Bearer)\s+[A-Za-z0-9._~+/=-]{8,}/g;

/** 아는 비밀 값만 가린다 — JSON 문자열에 써도 모양이 깨지지 않는다. */
function maskKnown(text, secrets = []) {
  let s = String(text);
  const list = [...new Set(secrets)].filter(v => typeof v === 'string' && v.length >= 4).sort((a, b) => b.length - a.length);
  for (const v of list) s = s.split(v).join(MASK);
  return s;
}
/** 아는 비밀 값 + 비밀처럼 생긴 모양(헤더·토큰)까지 가린다. 로그·오류 문구용. */
function maskSecrets(text, secrets = []) {
  return maskKnown(text, secrets).replace(BEARER, `$1 ${MASK}`).replace(NAMED, (_, k, sep) => `${k}${sep}${MASK}`);
}

/**
 * @param {{sink?:(line:string)=>void, secrets?:()=>string[], keep?:number, now?:()=>number}} [o]
 */
function createLogger({ sink = m => console.error(m), secrets = () => [], keep = 200, now = () => Date.now() } = {}) {
  const lines = [];
  const mask = text => maskSecrets(text, secrets());
  function log(msg) {
    const text = mask(msg && msg.message ? msg.message : String(msg)).replace(/\s+/g, ' ').slice(0, 500);
    const line = `${new Date(now()).toISOString()} ${text}`;
    lines.push(line);
    if (lines.length > keep) lines.splice(0, lines.length - keep);
    try { sink(line); } catch { /* 로그를 못 써도 전송은 계속한다 */ }
    return text;
  }
  return { log, mask, lines: () => lines.slice() };
}

module.exports = { createLogger, maskSecrets, maskKnown, MASK };
