'use strict';
// Farm365 로 보내기. 통신이 끊겨도 기록을 잃지 않게 보낼 줄을 파일(outbox)에 먼저 쓰고, 보낸 뒤에 지운다.
//
// 파일(state 폴더):
//  · outbox.jsonl   — 새로 쌓이는 줄. 보내는 도중에 들어온 줄도 여기로 간다.
//  · inflight.jsonl — 지금 보내는 묶음. 보내기를 시작할 때 outbox 에서 떼어 이 이름으로 두고, 한 줄 보낼
//                     때마다 남은 줄로 다시 쓴다. 중간에 꺼지면 다음 보내기가 이어받는다.
//  · sent.txt       — 보낸 줄의 표시(기기 키 이름|시각). 같은 줄을 다시 넣으면 건너뛴다.
//  · rejected.jsonl — Farm365 가 거절했거나 저장하지 않은 줄. 다시 보내도 같은 답이 온다. 5MB 에서 .1 로 한 번 돌린다.
//
// 응답별 처리:
//  · 성공(중복 응답 포함)          → 보낸 것으로 표시
//  · 401·403(기기 키 거절)         → 버리지 않고 남긴다. 그 키만 쉰다(최대 30분 간격). 키를 고치면 이어 보낸다.
//  · 5xx·429·통신 오류·주소 넘김   → 남겨 두고 그 키만 쉰다(5초→최대 10분). 뒷줄은 순서를 지키려 함께 미룬다.
//  · 그 밖의 4xx, 저장 번호 없는 2xx → rejected.jsonl
const fs = require('node:fs');
const path = require('node:path');
const { Gates } = require('./backoff');

const ENDPOINT = '/api/sensors/data';
// Farm365 는 기기 키마다 1분에 60번까지 받는다 — 조금 넉넉히 띄운다.
const MIN_SPACING_MS = 1100;
// 보낸 표시는 이만큼만 기억한다(파일이 끝없이 커지지 않게).
const SENT_KEEP_MS = 40 * 86400_000;
// 오래 끊겼을 때 장비 저장소가 차지 않게 하는 상한.
const LIMITS = Object.freeze({ maxAgeMs: 7 * 86400_000, maxRows: 200_000, rejectedMaxBytes: 5 * 1024 * 1024 });

const idOf = item => `${item.keyEnv}|${item.body && item.body.recorded_at}`;

function readJsonl(file) {
  if (!fs.existsSync(file)) return [];
  const out = [];
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch { /* 반쯤 쓰다 끊긴 줄 — 버린다 */ }
  }
  return out;
}
/** 임시 파일 → 이름 바꾸기. 중간에 꺼져도 둘 중 하나는 온전하다. */
function writeJsonl(file, items) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, items.map(i => JSON.stringify(i)).join('\n') + (items.length ? '\n' : ''));
  fs.renameSync(tmp, file);
}

class Outbox {
  /** @param {string} dir  @param {{rejectedMaxBytes?:number}} [o] */
  constructor(dir, { rejectedMaxBytes = LIMITS.rejectedMaxBytes } = {}) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
    this.file = path.join(dir, 'outbox.jsonl');
    this.inflightFile = path.join(dir, 'inflight.jsonl');
    this.sentFile = path.join(dir, 'sent.txt');
    this.rejectedFile = path.join(dir, 'rejected.jsonl');
    this.rejectedMaxBytes = rejectedMaxBytes;
    // 이 실행에서 센 건수(누계는 health 가 이어 붙인다).
    this.rejectedCount = 0;
    this.droppedCount = 0;
    this.sent = new Map();
    if (fs.existsSync(this.sentFile)) {
      for (const line of fs.readFileSync(this.sentFile, 'utf8').split('\n')) {
        const at = Date.parse(line.slice(line.lastIndexOf('|') + 1));
        if (line && Number.isFinite(at)) this.sent.set(line, at);
      }
      this.pruneSent();
    }
  }

  /** 오래된 보낸 표시를 잊는다. 시작할 때와, 실행 중에는 하루 한 번 부른다. @returns 잊은 줄 수 */
  pruneSent(nowMs = Date.now()) {
    const floor = nowMs - SENT_KEEP_MS;
    let gone = 0;
    for (const [id, at] of this.sent) if (at < floor) { this.sent.delete(id); gone++; }
    const tmp = this.sentFile + '.tmp';
    fs.writeFileSync(tmp, [...this.sent.keys()].map(k => k + '\n').join(''));
    fs.renameSync(tmp, this.sentFile);
    return gone;
  }

  /** 줄을 쌓는다. 이미 보냈거나 이미 쌓여 있는 줄은 건너뛴다. @returns 새로 쌓은 줄 수 */
  push(items) {
    const queued = new Set(this.read().map(idOf));
    const fresh = [];
    for (const i of items) {
      const id = idOf(i);
      if (this.sent.has(id) || queued.has(id)) continue;
      queued.add(id);
      fresh.push(i);
    }
    if (fresh.length) fs.appendFileSync(this.file, fresh.map(i => JSON.stringify(i)).join('\n') + '\n');
    return fresh.length;
  }
  /** 아직 보내지 않은 모든 줄(보내는 중인 묶음 먼저). 묶음을 떼다 꺼져 두 파일에 겹친 줄은 한 번만. */
  read() {
    const seen = new Set();
    const out = [];
    for (const i of [...readJsonl(this.inflightFile), ...readJsonl(this.file)]) {
      const id = idOf(i);
      if (i.body && i.body.recorded_at && seen.has(id)) continue;
      seen.add(id);
      out.push(i);
    }
    return out;
  }
  /** 밀린 줄 수와 가장 오래된 측정 시각 — 전체와 기기 키별. */
  stats() {
    const byKey = new Map();
    let pending = 0, oldest = null;
    for (const i of this.read()) {
      const at = i.body && typeof i.body.recorded_at === 'string' ? i.body.recorded_at : null;
      pending++;
      if (at && (oldest === null || at < oldest)) oldest = at;
      let k = byKey.get(i.keyEnv);
      if (!k) byKey.set(i.keyEnv, (k = { pending: 0, oldest_at: null }));
      k.pending++;
      if (at && (k.oldest_at === null || at < k.oldest_at)) k.oldest_at = at;
    }
    return { pending, oldest_at: oldest, byKey };
  }
  markSent(item) {
    const id = idOf(item);
    this.sent.set(id, Date.parse(item.body.recorded_at) || Date.now());
    fs.appendFileSync(this.sentFile, id + '\n');
  }
  reject(item, status, detail) {
    // 덧붙이기만 하면 끝없이 커진다 — 상한에서 .1 로 한 번 돌린다(앞선 .1 은 덮어쓴다).
    try {
      if (fs.statSync(this.rejectedFile).size >= this.rejectedMaxBytes) fs.renameSync(this.rejectedFile, this.rejectedFile + '.1');
    } catch { /* 아직 파일이 없다 */ }
    fs.appendFileSync(this.rejectedFile, JSON.stringify({ ...item, status, detail, at: new Date().toISOString() }) + '\n');
    this.rejectedCount++;
  }
  /** 최근 거절 사유 집계(진단용). 파일 끝 256KB 만 본다. 측정값·키는 싣지 않는다. */
  rejectedSummary(maxBytes = 256 * 1024) {
    let text = '';
    try {
      const size = fs.statSync(this.rejectedFile).size;
      const fd = fs.openSync(this.rejectedFile, 'r');
      try {
        const len = Math.min(size, maxBytes);
        const buf = Buffer.alloc(len);
        fs.readSync(fd, buf, 0, len, size - len);
        text = buf.toString('utf8');
        if (size > len) text = text.slice(text.indexOf('\n') + 1);   // 잘린 첫 줄은 버린다
      } finally { fs.closeSync(fd); }
    } catch { return []; }
    const groups = new Map();
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      let row;
      try { row = JSON.parse(line); } catch { continue; }
      const detail = String(row.detail ?? '').slice(0, 120);
      const id = `${row.status}|${row.keyEnv}|${detail}`;
      const g = groups.get(id) || { status: row.status, key_env: row.keyEnv, detail, count: 0, last_at: null };
      g.count++;
      if (typeof row.at === 'string' && (g.last_at === null || row.at > g.last_at)) g.last_at = row.at;
      groups.set(id, g);
    }
    return [...groups.values()].sort((a, b) => String(b.last_at).localeCompare(String(a.last_at))).slice(0, 30);
  }
  /**
   * 상한을 넘은 줄을 버린다 — 너무 오래된 줄, 그리고 줄 수가 넘치면 가장 오래된 것부터.
   * 보내는 중인 묶음은 건드리지 않는다. @returns 버린 줄 수
   */
  enforceLimits({ maxAgeMs = LIMITS.maxAgeMs, maxRows = LIMITS.maxRows, nowMs = Date.now() } = {}) {
    const rows = readJsonl(this.file);
    if (rows.length === 0) return 0;
    const floor = nowMs - maxAgeMs;
    const timeOf = r => { const t = Date.parse(r.body && r.body.recorded_at); return Number.isFinite(t) ? t : nowMs; };
    let keep = rows.filter(r => timeOf(r) >= floor);
    if (keep.length > maxRows) {
      const cut = keep.map(timeOf).sort((a, b) => a - b)[keep.length - maxRows];
      let over = keep.length - maxRows;
      // 같은 시각이 여럿이면 앞줄부터 필요한 만큼만 버린다.
      keep = keep.filter(r => { if (over > 0 && timeOf(r) < cut) { over--; return false; } return true; });
      keep = keep.filter(r => { if (over > 0 && timeOf(r) === cut) { over--; return false; } return true; });
    }
    const dropped = rows.length - keep.length;
    if (dropped > 0) { writeJsonl(this.file, keep); this.droppedCount += dropped; }
    return dropped;
  }
  /**
   * 보낼 묶음을 떼어 낸다 — 앞서 끊긴 묶음 + 지금까지 쌓인 줄. 새 줄은 outbox 로 간다.
   * 쉬는 키(hold)의 줄과 키별 상한(perKey)을 넘는 줄은 outbox 에 그대로 둔다 — 밀린 줄이 많아도
   * 한 줄 보낼 때마다 다시 쓰는 inflight 파일이 작게 유지된다.
   * @returns {{batch:object[], held:number, more:number}}
   */
  takeBatch({ perKey = Infinity, hold = () => false } = {}) {
    const batch = [], rest = [];
    const taken = new Map();
    let held = 0, more = 0;
    for (const i of this.read()) {
      if (hold(i.keyEnv)) { rest.push(i); held++; continue; }
      const n = taken.get(i.keyEnv) || 0;
      if (n >= perKey) { rest.push(i); more++; continue; }
      taken.set(i.keyEnv, n + 1);
      batch.push(i);
    }
    writeJsonl(this.inflightFile, batch);
    if (rest.length) writeJsonl(this.file, rest);
    else if (fs.existsSync(this.file)) fs.unlinkSync(this.file);
    return { batch, held, more };
  }
  saveInflight(items) { writeJsonl(this.inflightFile, items); }
  /** 보내지 못한 줄을 outbox 맨 앞으로 돌려놓고 묶음을 닫는다. */
  closeBatch(keep) {
    writeJsonl(this.file, [...keep, ...readJsonl(this.file)]);
    fs.unlinkSync(this.inflightFile);
  }
}

/**
 * 밀린 줄을 보낸다. 한 번에 하나만 돈다고 가정한다(live.js 가 겹치지 않게 막는다).
 * gates 를 넘기면 실패한 키의 쉬는 시간이 다음 호출까지 이어진다(넘기지 않으면 이번 호출 안에서만 막는다).
 * @param {{outbox:Outbox, mapping:object, fetchImpl?:Function, sleep?:Function, log?:Function,
 *          gates?:Gates, health?:object|null, now?:()=>number, perKey?:number}} o
 * @returns {Promise<{sent:number, rejected:number, deferred:number, more:number}>} more = 키별 상한 때문에 다음으로 넘긴 줄
 */
async function flush({
  outbox, mapping, fetchImpl = fetch, sleep = ms => new Promise(r => setTimeout(r, ms)), log = () => {},
  gates = new Gates(), health = null, now = () => Date.now(), perKey = Infinity,
}) {
  const { batch, held, more } = outbox.takeBatch({
    perKey, hold: keyEnv => !mapping.keyOf(keyEnv) || !gates.ready(keyEnv, now()),
  });
  const keep = [];
  const lastSent = new Map();
  const stats = { sent: 0, rejected: 0, deferred: held, more };
  const mins = ms => Math.max(1, Math.round(ms / 60_000));
  const fail = (item, kind, status, message) => {
    const wait = gates.fail(item.keyEnv, kind, now(), status);
    const text = `${message} — ${wait < 60_000 ? `${Math.round(wait / 1000)}초` : `${mins(wait)}분`} 뒤 다시 보냅니다.`;
    log(text);
    if (health) health.noteError(text, item.keyEnv);
    keep.push(item); stats.deferred++;
  };
  for (let n = 0; n < batch.length; n++) {
    const item = batch[n];
    const key = mapping.keyOf(item.keyEnv);
    if (!gates.ready(item.keyEnv, now())) { keep.push(item); stats.deferred++; continue; }
    const wait = (lastSent.get(item.keyEnv) || 0) + MIN_SPACING_MS - Date.now();
    if (wait > 0) await sleep(wait);
    let res, text = '';
    try {
      res = await fetchImpl(mapping.url + ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Device-Key': key },
        body: JSON.stringify(item.body),
        // 주소가 다른 곳으로 넘어가면 기기 키가 그쪽으로 따라간다 — 따라가지 않는다.
        redirect: 'manual',
        signal: AbortSignal.timeout(15_000),
      });
      text = (await res.text()).slice(0, 300);
    } catch (e) {
      fail(item, 'net', null, `통신 오류(${item.keyEnv}): ${e.message}`);
      continue;
    }
    lastSent.set(item.keyEnv, Date.now());
    if (res.status === 401 || res.status === 403) {
      fail(item, 'auth', res.status, `Farm365 ${res.status}(${item.keyEnv}) 기기 키가 거절되었습니다(key rejected). 줄은 버리지 않고 남겨 둡니다`);
    } else if (res.status === 429 || res.status >= 500) {
      fail(item, 'net', res.status, `Farm365 ${res.status}(${item.keyEnv})`);
    } else if (res.status >= 300 && res.status < 400) {
      fail(item, 'net', res.status, `Farm365 ${res.status}(${item.keyEnv}) 주소가 다른 곳으로 넘어갑니다. farm365_url 에 최종 주소를 적으세요`);
    } else if (res.ok && stored(text)) {
      outbox.markSent(item); stats.sent++;
      gates.ok(item.keyEnv);
      if (health) health.noteSent(item.keyEnv, now());
    } else {
      // 2xx 인데 저장 번호가 없으면 Farm365 가 칸을 몰라 아무것도 남기지 않은 것이다(예: ppfd.sql 전).
      const why = res.ok ? '저장되지 않음 — Farm365 에 마이그레이션(ppfd.sql 등)이 필요한지 확인' : text;
      log(`Farm365 ${res.status}(${item.keyEnv}) 거절 — rejected.jsonl 에 남깁니다: ${why}`);
      outbox.reject(item, res.status, why); stats.rejected++;
      gates.ok(item.keyEnv);   // 서버는 답했다 — 쉴 이유가 없다
      if (health) health.noteError(`Farm365 ${res.status}(${item.keyEnv}) 거절: ${why}`, item.keyEnv);
    }
    // 진행을 남긴다 — 중간에 꺼져도 보낸 줄을 다시 보내지 않게.
    outbox.saveInflight([...keep, ...batch.slice(n + 1)]);
  }
  outbox.closeBatch(keep);
  return stats;
}

/** 저장되었는가 — 저장 번호가 있거나, 이미 있는 줄이라는 답(duplicate)이면 성공이다. */
function stored(text) {
  try { const j = JSON.parse(text); return !!(j && j.success === true && (j.reading_id || j.duplicate === true)); }
  catch { return false; }
}

module.exports = { Outbox, flush, ENDPOINT, LIMITS, MIN_SPACING_MS };
