'use strict';
// Farm365 로 보내기. 통신이 끊겨도 기록을 잃지 않게 보낼 줄을 파일(outbox)에 먼저 쓰고, 보낸 뒤에 지운다.
//
// 파일 세 개(state 폴더):
//  · outbox.jsonl   — 새로 쌓이는 줄. 보내는 도중에 들어온 줄도 여기로 간다.
//  · inflight.jsonl — 지금 보내는 묶음. 보내기를 시작할 때 outbox 를 이 이름으로 옮기고, 한 줄 보낼
//                     때마다 남은 줄로 다시 쓴다. 중간에 꺼지면 다음 보내기가 이어받는다.
//  · sent.txt       — 보낸 줄의 표시(기기 키 이름|시각). 같은 줄을 다시 넣으면 건너뛴다.
//  · rejected.jsonl — Farm365 가 거절했거나 저장하지 않은 줄. 다시 보내도 같은 답이 온다.
//
// 5xx·429·통신 오류는 다음에 다시 보낸다. 그 기기의 뒷줄은 순서를 지키려 함께 미룬다.
const fs = require('node:fs');
const path = require('node:path');

const ENDPOINT = '/api/sensors/data';
// Farm365 는 기기 키마다 1분에 60번까지 받는다 — 조금 넉넉히 띄운다.
const MIN_SPACING_MS = 1100;
// 보낸 표시는 이만큼만 기억한다(파일이 끝없이 커지지 않게).
const SENT_KEEP_MS = 40 * 86400_000;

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
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
    this.file = path.join(dir, 'outbox.jsonl');
    this.inflightFile = path.join(dir, 'inflight.jsonl');
    this.sentFile = path.join(dir, 'sent.txt');
    this.rejectedFile = path.join(dir, 'rejected.jsonl');
    this.sent = new Map();
    if (fs.existsSync(this.sentFile)) {
      const floor = Date.now() - SENT_KEEP_MS;
      for (const line of fs.readFileSync(this.sentFile, 'utf8').split('\n')) {
        const at = Date.parse(line.slice(line.lastIndexOf('|') + 1));
        if (line && Number.isFinite(at) && at >= floor) this.sent.set(line, at);
      }
      fs.writeFileSync(this.sentFile, [...this.sent.keys()].map(k => k + '\n').join(''));
    }
  }

  /** 줄을 쌓는다. 이미 보냈거나 이미 쌓여 있는 줄은 건너뛴다. @returns 새로 쌓은 줄 수 */
  push(items) {
    const queued = new Set([...readJsonl(this.inflightFile), ...readJsonl(this.file)].map(idOf));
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
  /** 아직 보내지 않은 모든 줄(보내는 중인 묶음 먼저) */
  read() { return [...readJsonl(this.inflightFile), ...readJsonl(this.file)]; }
  markSent(item) {
    const id = idOf(item);
    this.sent.set(id, Date.parse(item.body.recorded_at) || Date.now());
    fs.appendFileSync(this.sentFile, id + '\n');
  }
  reject(item, status, detail) {
    fs.appendFileSync(this.rejectedFile, JSON.stringify({ ...item, status, detail, at: new Date().toISOString() }) + '\n');
  }
  /** 보낼 묶음을 떼어 낸다 — 앞서 끊긴 묶음 + 지금까지 쌓인 줄. 새 줄은 비워진 outbox 로 간다. */
  takeBatch() {
    const batch = this.read();
    writeJsonl(this.inflightFile, batch);
    if (fs.existsSync(this.file)) fs.unlinkSync(this.file);
    return batch;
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
 * @param {{outbox:Outbox, mapping:object, fetchImpl?:Function, sleep?:Function, log?:Function}} o
 */
async function flush({ outbox, mapping, fetchImpl = fetch, sleep = ms => new Promise(r => setTimeout(r, ms)), log = () => {} }) {
  const batch = outbox.takeBatch();
  const keep = [];
  const blocked = new Set();
  const lastSent = new Map();
  const stats = { sent: 0, rejected: 0, deferred: 0 };
  for (let n = 0; n < batch.length; n++) {
    const item = batch[n];
    const key = mapping.keyOf(item.keyEnv);
    if (!key || blocked.has(item.keyEnv)) { keep.push(item); stats.deferred++; blocked.add(item.keyEnv); continue; }
    const wait = (lastSent.get(item.keyEnv) || 0) + MIN_SPACING_MS - Date.now();
    if (wait > 0) await sleep(wait);
    let res, text = '';
    try {
      res = await fetchImpl(mapping.url + ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Device-Key': key },
        body: JSON.stringify(item.body),
        signal: AbortSignal.timeout(15_000),
      });
      text = (await res.text()).slice(0, 300);
    } catch (e) {
      log(`통신 오류(${item.keyEnv}): ${e.message} — 다음에 다시 보냅니다.`);
      keep.push(item); stats.deferred++; blocked.add(item.keyEnv); continue;
    }
    lastSent.set(item.keyEnv, Date.now());
    if (res.status === 429 || res.status >= 500) {
      log(`Farm365 ${res.status}(${item.keyEnv}) — 다음에 다시 보냅니다.`);
      keep.push(item); stats.deferred++; blocked.add(item.keyEnv);
    } else if (res.ok && storedId(text)) {
      outbox.markSent(item); stats.sent++;
    } else {
      // 2xx 인데 저장 번호가 없으면 Farm365 가 칸을 몰라 아무것도 남기지 않은 것이다(예: ppfd.sql 전).
      const why = res.ok ? '저장되지 않음 — Farm365 에 마이그레이션(ppfd.sql 등)이 필요한지 확인' : text;
      log(`Farm365 ${res.status}(${item.keyEnv}) 거절 — rejected.jsonl 에 남깁니다: ${why}`);
      outbox.reject(item, res.status, why); stats.rejected++;
    }
    // 진행을 남긴다 — 중간에 꺼져도 보낸 줄을 다시 보내지 않게.
    outbox.saveInflight([...keep, ...batch.slice(n + 1)]);
  }
  outbox.closeBatch(keep);
  return stats;
}

function storedId(text) {
  try { const j = JSON.parse(text); return j && j.success === true && j.reading_id ? j.reading_id : null; }
  catch { return null; }
}

module.exports = { Outbox, flush, ENDPOINT };
