'use strict';
// Farm365 로 보내기. 통신이 끊겨도 기록을 잃지 않게 보낼 줄을 파일(outbox)에 먼저 쓰고, 보낸 뒤에 지운다.
//
// 파일(state 폴더) — 한 폴더는 한 프로세스만 쓴다(줄 목록을 메모리에 들고 있다):
//  · outbox.jsonl   — 덧붙이기만 하는 장부. 줄을 쌓을 때 {keyEnv, body} 한 줄, 줄이 끝났을 때(보냄·거절)
//                     {"done": "<기기 키 이름|시각>"} 한 줄을 붙이고 fsync 한다. 시작할 때 한 번 읽어 메모리에 올리고,
//                     끝난 줄이 쌓이면 남은 줄만으로 다시 쓴다(임시 파일 → fsync → 이름 바꾸기).
//                     전원이 나가 마지막 줄이 반쯤 쓰였으면 그 줄만 버리고, 다음 줄은 새 줄에서 시작한다.
//  · sent.txt       — 보낸 줄의 표시(기기 키 이름|시각, 탭 뒤에 보낸 항목). 같은 줄을 다시 넣으면 건너뛴다.
//  · rejected.jsonl — Farm365 가 값이 틀렸다고 답했거나 저장하지 않은 줄. 다시 보내도 같은 답이 온다. 5MB 에서 .1 로 한 번 돌린다.
//  · inflight.jsonl — 0.2.0 까지 쓰던 파일. 남아 있으면 시작할 때 읽어 outbox 로 합치고 지운다.
//
// 응답별 처리:
//  · 성공(중복 응답 포함)             → 보낸 것으로 표시
//  · 401·403 + Farm365 의 JSON 답     → 버리지 않고 남긴다. 그 키만 쉰다(최대 30분 간격). 키를 고치면 이어 보낸다.
//                                        답이 '비활성화된 기기'면 키 거절이 아니라 '꺼 둔 기기'로 알린다.
//  · 400·413·422 + JSON {error}       → rejected.jsonl (Farm365 가 이 줄의 값을 받지 않는다고 답했다)
//  · 2xx JSON success 인데 저장 번호 없음 → rejected.jsonl (Farm365 에 칸이 없다 — 마이그레이션 필요)
//  · 그 밖의 모든 답                   → 남겨 두고 그 키만 쉰다(5초→최대 10분). 5xx·429·404·408·주소 넘김, 그리고
//                                        JSON 이 아닌 2xx(공유기·통신사 안내 화면)가 여기다. 뒷줄은 순서를 지키려 함께 미룬다.
const fs = require('node:fs');
const path = require('node:path');
const { Gates, monotonic } = require('./backoff');

const ENDPOINT = '/api/sensors/data';
// Farm365 는 기기 키마다 1분에 60번까지 받는다 — 조금 넉넉히 띄운다.
const MIN_SPACING_MS = 1100;
// 보낸 표시는 이만큼만 기억한다(파일이 끝없이 커지지 않게).
const SENT_KEEP_MS = 40 * 86400_000;
// 오래 끊겼을 때 장비 저장소가 차지 않게 하는 상한.
const LIMITS = Object.freeze({ maxAgeMs: 7 * 86400_000, maxRows: 200_000, rejectedMaxBytes: 5 * 1024 * 1024 });
// Farm365 는 자기 시계보다 5분 넘게 앞선 recorded_at 을 받은 시각으로 바꿔 저장한다(같은 줄을 다시 보내면 중복 검사를
// 빗나간다 — 응답의 recorded_at_adjusted:true). 5분 안쪽은 그대로 받는다.
const SERVER_AHEAD_TOLERANCE_MS = 5 * 60_000;
// 시각 때문에 줄을 세워 두지 않는다(0.3.1). 0.3.0 까지는 앞선 줄을 그 시각이 될 때까지 기다렸는데, 밀린 줄은 한 줄마다
// 1분씩 더 앞서 있어서 시계가 앞서 있던 만큼(9시간일 수도 있다) 그 기기의 새 줄까지 막혔다.
//
// '시계가 앞서 있을 때 기록된 줄' = 측정 시각이 지금의 장비 시계와 Farm365 시계 둘 다보다 앞선 줄(시설 상태를 분 시계로
// 뽑는 기기의 줄만 — 그 줄의 시각은 이 장비 시계로 찍는다). 장비 시계가 뒤로 고쳐진 뒤에만 생긴다. 그대로 두면 그
// 시각이 됐을 때 새로 잰 줄과 같은 기기·같은 시각이 되어 둘 중 하나를 잃는다. 그래서
//  · 곧(AHEAD_HOLD_MAX_MS 안에) 그 시각이 될 줄부터 맨 먼저, 새 줄·지난 줄을 그다음에, 더 앞선 줄을 마지막에 보낸다.
//    어느 것도 다른 줄을 막지 않는다.
//  · Farm365 가 시계를 확인해 준 뒤에는(하트비트) 측정 시각을 보내는 때의 Farm365 시각으로 바꿔 보낸다 — Farm365 가
//    5분 넘게 앞선 줄에 하는 일과 같다. 5분 안쪽으로 앞선 줄도 새 줄과 겹치지 않게 하려는 것이다.
//  · 시계를 아직 확인받지 못했으면: AHEAD_HOLD_MAX_MS 안쪽으로 앞선 줄만 확인될 때까지(길어도 그 시각이 될 때까지)
//    남겨 두고 하트비트를 재촉한다. 더 앞선 줄은 그대로 보낸다(Farm365 가 받은 시각으로 바꿔 저장한다).
//  · 시각이 바뀌어 저장된 줄은 '보낸 표시'에 남기지 않는다 — 남기면 그 시각의 새 줄을 '이미 보냈다'고 건너뛴다.
const AHEAD_HOLD_MAX_MS = 10 * 60_000;
// 분 시계 알림이 정각보다 조금 일찍 오면 그 분의 줄이 이만큼까지 앞설 수 있다 — 이 안쪽은 '앞선 줄'로 보지 않는다.
const AHEAD_SLACK_MS = 2_000;
// 끝난 줄이 이만큼 쌓이고 남은 줄보다 많으면 장부를 다시 쓴다.
const COMPACT_MIN_DEAD = 200;

// 꺼 둔 기기에 Farm365 가 주는 401 문구(app/api/sensors/data: "비활성화된 기기입니다.").
const INACTIVE_REPLY = /비활성화/;

// 보낸 표시의 값으로 쓴다 — '이 시각은 앞선 시계로 기록된 줄이 Farm365 에 이미 차지했다'. 항목 이름과 겹치지 않는다.
const AHEAD_SENT = '*ahead';
// 장비 시각이 이만큼 넘게 뒤로 옮겨지면 '앞서 있던 시계가 고쳐졌다'로 본다(벽시계와 단조 시계의 차이로 잰다).
const CLOCK_BACK_MS = 2_000;

const plainId = item => `${item.keyEnv}|${item.body && item.body.recorded_at}`;
// stale 표시가 붙은 줄(앞선 시계로 기록된 줄)은 번호가 붙은 제 이름을 쓴다 — 같은 기기·같은 시각의 새 줄과 합쳐지지 않는다.
const idOf = item => (item.stale ? `${plainId(item)}|stale${item.stale}` : plainId(item));
/** 시설 상태를 분 시계로 뽑는 기기의 키 이름 — 그 줄의 측정 시각은 이 장비 시계로 찍는다. */
const sampledKeys = mapping => new Set((mapping.facility || []).map(c => ((mapping.devices && mapping.devices.get(c.device)) || {}).keyEnv));
/** 분 시계 알림이 일찍 와서 생기는 앞섬의 허용 폭(ms). */
const aheadSlackMs = mapping => AHEAD_SLACK_MS + Math.max(0, (Number(mapping.intervalS) || 60) - 60) * 500;
const META = new Set(['recorded_at', 'source']);
/** 줄에 든 측정 항목 이름. */
const fieldsOf = body => Object.keys(body || {}).filter(k => !META.has(k)).sort();

function syncDir(dir) {
  try { const fd = fs.openSync(dir, 'r'); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); } }
  catch { /* 폴더 fsync 를 못 하는 파일 시스템 */ }
}

class Outbox {
  /** @param {string} dir  @param {{rejectedMaxBytes?:number, sync?:boolean}} [o]  sync:false 는 시험용(fsync 생략) */
  constructor(dir, { rejectedMaxBytes = LIMITS.rejectedMaxBytes, sync = true } = {}) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
    this.file = path.join(dir, 'outbox.jsonl');
    this.inflightFile = path.join(dir, 'inflight.jsonl');
    this.sentFile = path.join(dir, 'sent.txt');
    this.rejectedFile = path.join(dir, 'rejected.jsonl');
    this.rejectedMaxBytes = rejectedMaxBytes;
    this.sync = sync;
    // 이 실행에서 센 건수(누계는 health 가 이어 붙인다).
    this.rejectedCount = 0;
    this.droppedCount = 0;
    /** 이미 보낸 시각의 줄에 새 항목이 뒤늦게 와서 보내지 못한 건수(Farm365 는 같은 기기·시각의 둘째 줄을 받지 않는다). */
    this.lateCount = 0;
    /** 앞선 시계로 기록된 줄로 따로 표시한 건수(이 실행). */
    this.staleCount = 0;
    this.staleSeq = 0;         // stale 표시에 붙이는 번호(장부 안에서 겹치지 않게)
    this.sentMaxMs = -Infinity;   // 보낸 표시 가운데 가장 늦은 시각 — 앞선 줄을 찾을 때 표시 전체를 매번 훑지 않으려고
    /** 파일에 쓰다 난 마지막 오류(보내기가 로그로 옮기고 비운다). */
    this.ioError = null;
    /** @type {Map<string, string|null>} 보낸 표시 → 보낸 항목('ppfd,flow_rate'). 옛 파일의 줄은 null(모름). */
    this.sent = new Map();
    /** @type {Map<string, {keyEnv:string, body:object}>} 아직 보내지 않은 줄(넣은 순서) */
    this.rows = new Map();
    this.lines = 0;        // 장부 파일의 줄 수(끝난 줄 포함)
    this.torn = false;     // 장부가 줄 중간에서 끝났는가
    this.dirty = false;    // 메모리와 장부가 어긋났다 — 다음 정리 때 다시 쓴다
    this.sending = null;   // 지금 Farm365 로 나가 있는 줄 — 상한 정리가 건드리지 않는다
    if (fs.existsSync(this.sentFile)) {
      for (const line of fs.readFileSync(this.sentFile, 'utf8').split('\n')) {
        const tab = line.indexOf('\t');
        const id = tab < 0 ? line : line.slice(0, tab);
        const at = id ? Date.parse(id.slice(id.lastIndexOf('|') + 1)) : NaN;
        if (Number.isFinite(at)) this.sent.set(id, tab < 0 ? null : line.slice(tab + 1));
      }
      for (const [id, f] of this.sent) if (f !== AHEAD_SENT) this.sentMaxMs = Math.max(this.sentMaxMs, Date.parse(id.slice(id.lastIndexOf('|') + 1)));
      // 시작할 때의 정리는 실패해도(디스크 가득) 서비스가 떠야 한다 — 하루 한 번 다시 한다.
      try { this.pruneSent(); } catch { /* 다음 정리 때 */ }
    }
    this.load();
  }

  /** 장부를 읽어 메모리에 올린다. 읽지 못한 줄은 버리고 센다. */
  load() {
    let legacy = false, unreadable = 0;
    const take = (file) => {
      if (!fs.existsSync(file)) return;
      const text = fs.readFileSync(file, 'utf8');
      if (file === this.file) this.torn = text.length > 0 && !text.endsWith('\n');
      for (const line of text.split('\n')) {
        if (!line.trim()) continue;
        if (file === this.file) this.lines++;
        let o = null;
        try { o = JSON.parse(line); } catch { /* 반쯤 쓰다 끊긴 줄 */ }
        if (o && typeof o.done === 'string') { this.rows.delete(o.done); continue; }
        if (!o || typeof o.keyEnv !== 'string' || !o.body || typeof o.body !== 'object') { unreadable++; continue; }
        if (Number.isInteger(o.stale) && o.stale > 0) {
          // 따로 표시된 줄 — 표시하기 전의 줄(같은 줄이다)은 지우고 제 이름으로 올린다.
          this.staleSeq = Math.max(this.staleSeq, o.stale);
          this.rows.delete(plainId(o));
          this.rows.set(idOf(o), o);
          continue;
        }
        delete o.stale;
        const id = idOf(o);
        const prior = this.rows.get(id);
        // 같은 줄이 다시 나오면 뒤의 것이 항목을 더한 판이다(자리는 처음 그대로).
        if (prior) prior.body = { ...prior.body, ...o.body };
        else this.rows.set(id, o);
      }
    };
    if (fs.existsSync(this.inflightFile)) { legacy = true; take(this.inflightFile); }
    take(this.file);
    this.droppedCount += unreadable;
    this.unreadableCount = unreadable;
    // 끝난 줄·깨진 줄·옛 묶음 파일이 있으면 한 번 정리해 둔다. 못 해도(디스크 가득) 메모리의 줄로 계속 돈다.
    if (legacy || this.torn || this.lines !== this.rows.size) { try { this.compact(); } catch { this.dirty = true; } }
  }

  /** 장부 끝에 덧붙이고 fsync. 앞선 쓰기가 줄 중간에서 끊겼으면 새 줄부터 시작한다. */
  append(lines) {
    const fd = fs.openSync(this.file, 'a');
    try {
      const head = this.torn ? '\n' : '';
      this.torn = true;   // 아래에서 실패하면 반쯤 쓴 줄이 남았을 수 있다
      fs.appendFileSync(fd, head + lines.map(l => JSON.stringify(l) + '\n').join(''));
      if (this.sync) fs.fsyncSync(fd);
      this.torn = false;
      this.lines += lines.length;
    } finally { fs.closeSync(fd); }
  }

  /** 남은 줄만으로 장부를 다시 쓴다(임시 파일 → fsync → 이름 바꾸기 → 폴더 fsync). */
  compact() {
    const tmp = this.file + '.tmp';
    const fd = fs.openSync(tmp, 'w');
    try {
      let chunk = [];
      const out = () => { if (chunk.length) { fs.appendFileSync(fd, chunk.join('')); chunk = []; } };
      for (const item of this.rows.values()) { chunk.push(JSON.stringify(item) + '\n'); if (chunk.length >= 5000) out(); }
      out();
      if (this.sync) fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, this.file);
    if (this.sync) syncDir(this.dir);
    // 옛 묶음 파일의 줄은 방금 쓴 장부에 들어 있다 — 그 뒤에 지운다.
    try { fs.unlinkSync(this.inflightFile); } catch { /* 없다 */ }
    this.lines = this.rows.size;
    this.torn = false;
    this.dirty = false;
  }
  /** 끝난 줄이 충분히 쌓였을 때만 다시 쓴다(매번 쓰면 플래시를 닳게 한다). @returns {boolean} 다시 썼는지 */
  maybeCompact() {
    const dead = this.lines - this.rows.size;
    if (!this.dirty && !(dead >= COMPACT_MIN_DEAD && dead >= this.rows.size)) return false;
    this.compact();
    return true;
  }

  /** 오래된 보낸 표시를 잊는다. 시작할 때와, 실행 중에는 하루 한 번 부른다. @returns 잊은 줄 수 */
  pruneSent(nowMs = Date.now()) {
    const floor = nowMs - SENT_KEEP_MS;
    let gone = 0;
    for (const id of this.sent.keys()) {
      if (Date.parse(id.slice(id.lastIndexOf('|') + 1)) < floor) { this.sent.delete(id); gone++; }
    }
    const tmp = this.sentFile + '.tmp';
    fs.writeFileSync(tmp, [...this.sent].map(([id, f]) => (f === null ? id : `${id}\t${f}`) + '\n').join(''));
    fs.renameSync(tmp, this.sentFile);
    return gone;
  }

  /**
   * 줄을 쌓는다. 이미 보낸 줄은 건너뛴다. 아직 쌓여 있는 같은 기기·시각의 줄에 새 항목이 오면 그 줄에 더한다
   * (먼저 온 값은 그대로 둔다). 이미 보낸 줄에 새 항목이 오면 보낼 길이 없어 lateCount 로 센다.
   * @returns 새로 쌓았거나 항목을 더한 줄 수
   */
  push(items) {
    const changed = new Map();
    for (let i of items) {
      let id = plainId(i);
      if (this.sent.get(id) === AHEAD_SENT) {
        // 이 시각은 앞선 시계로 기록된 줄이 Farm365 에 이미 차지했다(같은 기기·같은 시각은 둘째 줄을 받지 않는다).
        // 지금 잰 줄을 버리지 않고 1ms 옮겨 제 줄로 보낸다.
        i = { keyEnv: i.keyEnv, body: { ...i.body, recorded_at: new Date(Date.parse(i.body.recorded_at) + 1).toISOString() } };
        id = plainId(i);
      }
      if (this.sent.has(id)) {
        const done = this.sent.get(id);
        if (done !== null && done !== AHEAD_SENT && fieldsOf(i.body).some(f => !done.split(',').includes(f))) this.lateCount++;
        continue;
      }
      const queued = this.rows.get(id);
      if (!queued) { const item = { keyEnv: i.keyEnv, body: i.body }; this.rows.set(id, item); changed.set(id, item); continue; }
      const extra = fieldsOf(i.body).filter(f => !(f in queued.body));
      if (extra.length === 0) continue;
      // 새 객체로 바꾼다 — 지금 보내는 중인 줄이면 보내기가 '보낸 뒤에 항목이 늘었다'를 알아챈다.
      queued.body = { ...queued.body, ...Object.fromEntries(extra.map(f => [f, i.body[f]])) };
      changed.set(id, queued);
    }
    if (changed.size) {
      try { this.append([...changed.values()]); }
      catch (e) { this.dirty = true; throw e; }   // 줄은 메모리에 있다 — 이번 실행에서는 보내고, 다음 정리 때 파일에 쓴다
    }
    return changed.size;
  }
  /**
   * 앞선 시계로 기록된 줄을 따로 떼어 놓는다 — 장비 시각이 뒤로 고쳐진 것을 알아챈 그때 부른다.
   * 측정 시각이 afterMs 보다 뒤인 줄(keys 의 기기만)에 stale 표시를 붙이고 '기기·시각' 이름에서 뺀다. 그 뒤에 같은
   * 시각으로 쌓이는 새 줄은 그 줄에 합쳐지지 않고 제 줄이 된다. 표시된 줄은 보낼 때 시각을 바꿔 보내고 보낸 표시를 남기지 않는다.
   * 이미 그 시각으로 보낸 줄(보낸 표시가 있다)과 지금 나가 있는 줄은 Farm365 가 그 시각을 차지했다고 적어 둔다 —
   * 그 시각의 새 줄은 push 가 1ms 옮겨 보낸다.
   * @param {{keys:Set<string>, afterMs:number}} o  @returns {number} 표시한 줄 수
   */
  markAhead({ keys, afterMs }) {
    if (!keys || keys.size === 0 || !Number.isFinite(afterMs)) return 0;
    const hit = [];
    for (const item of this.rows.values()) {
      if (item.stale || !keys.has(item.keyEnv)) continue;
      if (Date.parse(item.body && item.body.recorded_at) > afterMs) hit.push(item);
    }
    const taken = [];
    const occupy = id => { if (this.sent.get(id) !== AHEAD_SENT) { this.sent.set(id, AHEAD_SENT); taken.push(id); } };
    for (const item of hit) {
      const was = plainId(item);
      this.rows.delete(was);
      item.stale = ++this.staleSeq;
      this.rows.set(idOf(item), item);
      if (item === this.sending) occupy(was);   // 그 시각 그대로 나가 있다 — 저장될 것으로 보고 자리를 비켜 준다
    }
    if (this.sentMaxMs > afterMs) {
      let max = -Infinity;
      for (const [id, f] of this.sent) {
        if (f === AHEAD_SENT) continue;
        const bar = id.lastIndexOf('|');
        const at = Date.parse(id.slice(bar + 1));
        if (at > afterMs && keys.has(id.slice(0, bar))) occupy(id);
        else if (at > max) max = at;
      }
      this.sentMaxMs = max;
    }
    this.staleCount += hit.length;
    try {
      // 한 줄로 쓴다 — 읽을 때 이 줄이 표시하기 전의 줄을 대신한다(끝 표시를 따로 쓰다 끊겨 줄을 잃지 않게).
      if (hit.length) this.append(hit);
      if (taken.length) fs.appendFileSync(this.sentFile, taken.map(id => `${id}\t${AHEAD_SENT}\n`).join(''));
    } catch (e) { this.dirty = true; this.ioError = e && e.message ? e.message : String(e); }
    return hit.length;
  }
  /** 아직 보내지 않은 모든 줄(쌓인 순서). */
  read() { return [...this.rows.values()]; }
  /** 이 줄이 아직 쌓여 있는가(그 사이 상한 정리로 버려지지 않았는가). */
  has(item) { return this.rows.get(idOf(item)) === item; }
  /**
   * 밀린 줄 수와 가장 오래된 측정 시각 — 전체와 기기 키별.
   * aheadAfterMs 를 주면 측정 시각이 그보다 뒤인 줄(Farm365 시계보다 허용 범위를 넘어 앞선 줄)도 센다.
   */
  stats(aheadAfterMs = Infinity) {
    const byKey = new Map();
    let pending = 0, oldest = null, ahead = 0, aheadOldest = null;
    for (const i of this.rows.values()) {
      const at = i.body && typeof i.body.recorded_at === 'string' ? i.body.recorded_at : null;
      pending++;
      if (at && (oldest === null || at < oldest)) oldest = at;
      let k = byKey.get(i.keyEnv);
      if (!k) byKey.set(i.keyEnv, (k = { pending: 0, oldest_at: null, ahead: 0 }));
      k.pending++;
      if (at && (k.oldest_at === null || at < k.oldest_at)) k.oldest_at = at;
      if (at && Date.parse(at) > aheadAfterMs) {
        ahead++; k.ahead++;
        if (aheadOldest === null || at < aheadOldest) aheadOldest = at;
      }
    }
    return { pending, oldest_at: oldest, ahead, ahead_oldest_at: aheadOldest, byKey };
  }
  /** 줄을 대기열에서 뺀다. 파일 쓰기가 실패해도 던지지 않는다(다음 정리 때 맞춘다). */
  remove(item) {
    const id = idOf(item);
    if (this.rows.get(id) !== item) return false;
    this.rows.delete(id);
    try { this.append([{ done: id }]); }
    catch (e) { this.dirty = true; this.ioError = e && e.message ? e.message : String(e); }
    return true;
  }
  /**
   * 보낸 것으로 표시하고 대기열에서 뺀다.
   * @param {object} item  @param {object} [sentBody] 실제로 보낸 본문 — 보내는 사이 항목이 늘었으면 늘어난 만큼은 가지 못했다.
   * @param {{remember?:boolean, occupied?:boolean}} [o]
   */
  markSent(item, sentBody = item.body, { remember = true, occupied = false } = {}) {
    const id = plainId(item);
    const fields = fieldsOf(sentBody).join(',');
    if (item.body !== sentBody && fieldsOf(item.body).join(',') !== fields) this.lateCount++;
    // remember:false — Farm365 에 다른 시각으로 저장된 줄. 이 시각의 새 줄이 오면 보내야 하므로 표시를 남기지 않는다.
    // stale 표시가 붙은 줄은 어느 쪽이든 보낸 표시를 남기지 않는다. 그 시각 그대로 저장됐으면(occupied) 그 시각의 새 줄이
    // 1ms 옮겨 가도록 '차지됨'만 적는다.
    const mark = item.stale ? (occupied && !this.sent.has(id) ? AHEAD_SENT : null) : (remember ? fields : null);
    if (mark !== null) {
      this.sent.set(id, mark);
      if (mark !== AHEAD_SENT) this.sentMaxMs = Math.max(this.sentMaxMs, Date.parse(item.body && item.body.recorded_at) || -Infinity);
      try { fs.appendFileSync(this.sentFile, `${id}\t${mark}\n`); }
      catch (e) { this.ioError = e && e.message ? e.message : String(e); }
    }
    this.remove(item);
  }
  reject(item, status, detail) {
    // 덧붙이기만 하면 끝없이 커진다 — 상한에서 .1 로 한 번 돌린다(앞선 .1 은 덮어쓴다).
    try {
      if (fs.statSync(this.rejectedFile).size >= this.rejectedMaxBytes) fs.renameSync(this.rejectedFile, this.rejectedFile + '.1');
    } catch { /* 아직 파일이 없다 */ }
    fs.appendFileSync(this.rejectedFile, JSON.stringify({ ...item, status, detail, at: new Date().toISOString() }) + '\n');
    this.rejectedCount++;
    this.remove(item);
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
   * maxAgeMs 를 Infinity 로 주면 나이는 보지 않는다(장비 시계를 믿을 수 없을 때).
   * 지금 보내는 중인 줄은 건드리지 않는다. @returns 버린 줄 수
   */
  enforceLimits({ maxAgeMs = LIMITS.maxAgeMs, maxRows = LIMITS.maxRows, nowMs = Date.now() } = {}) {
    if (this.rows.size === 0) return 0;
    const floor = nowMs - maxAgeMs;
    const timeOf = r => { const t = Date.parse(r.body && r.body.recorded_at); return Number.isFinite(t) ? t : nowMs; };
    const gone = [];
    let keep = [];
    for (const r of this.rows.values()) (r === this.sending || timeOf(r) >= floor ? keep : gone).push(r);
    if (keep.length > maxRows) {
      const cut = keep.map(timeOf).sort((a, b) => a - b)[keep.length - maxRows];
      let over = keep.length - maxRows;
      // 같은 시각이 여럿이면 앞줄부터 필요한 만큼만 버린다.
      const drop = new Set();
      for (const r of keep) if (over > 0 && r !== this.sending && timeOf(r) < cut) { over--; drop.add(r); }
      for (const r of keep) if (over > 0 && r !== this.sending && timeOf(r) === cut && !drop.has(r)) { over--; drop.add(r); }
      keep = keep.filter(r => !drop.has(r));
      gone.push(...drop);
    }
    if (gone.length === 0) return 0;
    for (const r of gone) this.rows.delete(idOf(r));
    this.droppedCount += gone.length;
    // 상한에 걸린 뒤로는 1분마다 몇 줄씩 빠진다. 그때마다 장부 전체를 다시 쓰면(5만 줄이면 5MB) 하루에 몇 GB 를
    // 플래시에 쓴다 — 끝 표시만 한 번에 덧붙이고(fsync 한 번), 다시 쓰기는 끝난 줄이 남은 줄만큼 쌓였을 때만 한다.
    try {
      const dead = this.lines + gone.length - this.rows.size;
      if (this.dirty || (dead >= COMPACT_MIN_DEAD && dead >= this.rows.size)) this.compact();
      else this.append(gone.map(r => ({ done: idOf(r) })));
    } catch (e) { this.dirty = true; this.ioError = e && e.message ? e.message : String(e); }
    return gone.length;
  }
  /**
   * 보낼 묶음을 고른다(파일은 건드리지 않는다). 쉬는 키(hold)의 줄과 키별 상한(perKey)을 넘는 줄은 다음으로 넘긴다.
   * rank 를 주면 0(먼저)·1(보통)·2(나중) 순으로 고른다. 같은 순위 안에서는 쌓인 순서다.
   * @returns {{batch:object[], held:number, more:number}}
   */
  takeBatch({ perKey = Infinity, hold = () => false, rank = null } = {}) {
    const batch = [];
    const taken = new Map(), verdict = new Map();
    let held = 0, more = 0;
    const tiers = [[], [], []];
    for (const i of this.rows.values()) {
      if (!verdict.has(i.keyEnv)) verdict.set(i.keyEnv, !!hold(i.keyEnv));
      if (verdict.get(i.keyEnv)) { held++; continue; }
      tiers[rank ? rank(i) : 1].push(i);
    }
    for (const i of tiers[0].concat(tiers[1], tiers[2])) {
      const n = taken.get(i.keyEnv) || 0;
      if (n >= perKey) { more++; continue; }
      taken.set(i.keyEnv, n + 1);
      batch.push(i);
    }
    return { batch, held, more };
  }
}

/**
 * Farm365 의 답을 가른다. 줄을 버려도 되는 것은 Farm365 가 JSON 으로 그렇게 답했을 때뿐이다 —
 * 공유기·통신사 안내 화면(200 HTML), 404, 408 같은 답으로 밀린 줄을 버리면 되찾을 길이 없다.
 * @returns {{kind:'sent'|'auth'|'reject'|'net', why:string, adjusted?:boolean}}
 */
function judge(status, text) {
  let j = null;
  try { const v = JSON.parse(text); if (v && typeof v === 'object' && !Array.isArray(v)) j = v; } catch { /* JSON 이 아닌 답 */ }
  const said = j && typeof j.error === 'string' ? j.error.slice(0, 200) : '';
  if (status >= 200 && status < 300) {
    // adjusted — Farm365 가 측정 시각을 자기 시계로 바꿔 저장했다(장비 시계가 5분 넘게 앞선다). 그런 줄은 다시 보내면 중복으로 걸리지 않는다.
    if (j && j.success === true && (j.reading_id || j.duplicate === true)) return { kind: 'sent', why: '', adjusted: j.recorded_at_adjusted === true };
    // 저장 번호가 없으면 Farm365 가 칸을 몰라 아무것도 남기지 않은 것이다(예: ppfd.sql 전).
    if (j && j.success === true) return { kind: 'reject', why: '저장되지 않음 — Farm365 에 마이그레이션(ppfd.sql 등)이 필요한지 확인' };
    return { kind: 'net', why: j ? 'Farm365 의 답이 아닙니다' : 'Farm365 가 아닌 곳이 답했습니다(JSON 아님) — 공유기·통신사 안내 화면일 수 있습니다' };
  }
  if ((status === 401 || status === 403) && j) return { kind: 'auth', why: said };
  if ((status === 400 || status === 413 || status === 422) && said) return { kind: 'reject', why: said };
  if (status >= 300 && status < 400) return { kind: 'net', why: '주소가 다른 곳으로 넘어갑니다. farm365_url 에 최종 주소를 적으세요' };
  return { kind: 'net', why: said };
}

/**
 * 밀린 줄을 보낸다. 한 번에 하나만 돈다고 가정한다(live.js 가 겹치지 않게 막는다).
 * gates 를 넘기면 실패한 키의 쉬는 시간이 다음 호출까지 이어진다(넘기지 않으면 이번 호출 안에서만 막는다).
 * @param {{outbox:Outbox, mapping:object, fetchImpl?:Function, sleep?:Function, log?:Function,
 *          gates?:Gates, health?:object|null, now?:()=>number, mono?:()=>number, perKey?:number,
 *          skewMs?:()=>number, aborted?:()=>boolean, wake?:((ms:number|null)=>void)|null}} o
 *   now = 벽시계(기록 시각 비교용), mono = 단조 시계(간격·쉬는 시간용).
 *   skewMs = 장비 시계 − Farm365 시계(하트비트로 잰 값). 아직 모르면 null — 그동안은 측정 시각을 바꿔 보내지 않는다.
 *   needClock = 시계 확인을 기다리며 남겨 둔 줄이 있을 때 한 번 부른다(하트비트를 재촉하려고).
 *   aborted = 설정이 바뀌어 이 묶음을 그만둘 때 true.
 *   wake = 끝날 때 한 번 부른다 — 가장 먼저 다시 보낼 수 있는 때까지 남은 ms(없으면 null).
 * @returns {Promise<{sent:number, rejected:number, deferred:number, more:number}>} more = 키별 상한 때문에 다음으로 넘긴 줄
 */
async function flush({
  outbox, mapping, fetchImpl = fetch, sleep = ms => new Promise(r => setTimeout(r, ms)), log = () => {},
  gates = new Gates(), health = null, now = () => Date.now(), mono = monotonic, perKey = Infinity,
  skewMs = () => null, aborted = () => false, wake = null, needClock = null,
}) {
  let wakeIn = null;
  const due = ms => { if (ms > 0 && (wakeIn === null || ms < wakeIn)) wakeIn = ms; };
  const skewOf = () => { const s = skewMs(); return typeof s === 'number' && Number.isFinite(s) ? s : null; };
  /** Farm365 시계로 본 지금(시계 차이를 모르면 장비 시계). */
  const serverNow = () => now() - (skewOf() || 0);
  // 시설 상태를 분 시계로 뽑는 기기 — 그 줄의 측정 시각은 이 장비 시계로 찍는다.
  const sampled = sampledKeys(mapping);
  const slack = aheadSlackMs(mapping);
  // 장비 시계보다 앞선 줄은 여기서도 따로 떼어 둔다(브리지는 시각이 옮겨진 것을 알아챈 때 이미 했다 — start.js reidentify).
  const split = outbox.markAhead({ keys: sampled, afterMs: now() + slack });
  if (split > 0) log(`측정 시각이 장비 시계보다 앞선 줄 ${split}개를 따로 표시했습니다 — 장비 시계가 앞서 있을 때 기록된 줄입니다. 같은 시각의 새 줄과 합치지 않고, 보낼 때 시각을 바꿔 보냅니다.`);
  /** 시계가 앞서 있을 때 기록된 줄이면 얼마나 앞섰는지(ms), 아니면 0. */
  const aheadBy = item => {
    if (!sampled.has(item.keyEnv)) return 0;
    const at = Date.parse(item.body && item.body.recorded_at);
    const by = Math.min(at - now(), at - serverNow());
    return by > slack ? by : 0;
  };
  const { batch, held, more } = outbox.takeBatch({
    perKey, rank: item => { const by = aheadBy(item); return by === 0 ? 1 : by <= AHEAD_HOLD_MAX_MS ? 0 : 2; },
    hold: keyEnv => {
      if (!mapping.keyOf(keyEnv)) return true;
      if (gates.ready(keyEnv, mono())) return false;
      due(gates.waitMs(keyEnv, mono()));
      return true;
    },
  });
  const lastSent = new Map();
  const blocked = new Set();   // 이번 묶음에서 막힌 키 — 뒷줄은 순서를 지키려 함께 미룬다
  const adjusted = new Set();
  const ahead = new Set();
  let asked = false;
  const restamped = new Map();   // 키 → 마지막으로 바꿔 보낸 시각(같은 시각이 두 번 나가지 않게)
  const stats = { sent: 0, rejected: 0, deferred: held, more };
  const mins = ms => Math.max(1, Math.round(ms / 60_000));
  const fail = (item, kind, status, message) => {
    blocked.add(item.keyEnv); stats.deferred++;
    // 설정이 바뀐 뒤에 돌아온 옛 묶음의 실패다 — 새 키·새 주소의 쉬는 시간을 건드리지 않는다.
    if (aborted()) return;
    const wait = gates.fail(item.keyEnv, kind, mono(), status);
    due(wait);
    const text = `${message} — ${wait < 60_000 ? `${Math.round(wait / 1000)}초` : `${mins(wait)}분`} 뒤 다시 보냅니다.`;
    log(text);
    if (health) health.noteError(text, item.keyEnv);
  };
  for (let n = 0; n < batch.length; n++) {
    const item = batch[n];
    if (aborted()) { stats.deferred += batch.slice(n).filter(i => outbox.has(i)).length; break; }
    if (!outbox.has(item)) continue;   // 기다리는 사이 상한 정리로 버려졌다
    const key = mapping.keyOf(item.keyEnv);
    if (blocked.has(item.keyEnv) || !gates.ready(item.keyEnv, mono())) { stats.deferred++; continue; }
    const early = aheadBy(item);
    // 시계를 아직 확인받지 못했다 — 곧 그 시각이 될 줄은 그대로 보내면 Farm365 가 그 시각으로 저장해 새 줄과 겹친다.
    // 이 줄만 남겨 두고(다른 줄은 막지 않는다) 시계 확인을 재촉한다. 확인이 끝내 안 되면 그 시각이 됐을 때 그대로 나간다.
    if (early > 0 && early <= AHEAD_HOLD_MAX_MS && skewOf() === null) {
      stats.deferred++; due(early - slack + 1);
      if (!asked) { asked = true; if (needClock) { try { needClock(); } catch { /* 재촉 실패는 무시 */ } } }
      continue;
    }
    if (early > 0 && !ahead.has(item.keyEnv)) {
      ahead.add(item.keyEnv);   // 묶음마다 키별로 한 번만 남긴다
      const text = `측정 시각이 Farm365 시계보다 ${mins(early)}분 앞선 줄이 있습니다(${item.keyEnv}) — 장비 시계가 앞서 있을 때 기록된 줄입니다. 기다리지 않고 보내며, 받은 시각으로 저장됩니다. 엣지 서버의 시각 동기를 확인하세요.`;
      log(text);
      if (health) health.noteError(text, item.keyEnv);
    }
    if (lastSent.has(item.keyEnv)) {
      // 단조 시계로 잰다 — 장비 시각이 뒤로 옮겨져도 한 줄에 한 시간씩 서 있지 않는다.
      const wait = Math.min(MIN_SPACING_MS, lastSent.get(item.keyEnv) + MIN_SPACING_MS - mono());
      if (wait > 0) await sleep(wait);
      if (aborted() || !outbox.has(item)) { n--; lastSent.delete(item.keyEnv); continue; }
    }
    let body = item.body;
    // 시계가 앞서 있을 때 기록된 줄 — Farm365 가 시계를 확인해 줬으면 지금의 Farm365 시각으로 바꿔 보낸다.
    // 새 줄의 시각(분 정각)과 겹치지 않게 정각은 피하고, 같은 키에서 같은 시각이 두 번 나가지 않게 한다.
    let moved = false;
    // 따로 표시된 줄은 그 시각이 이미 됐어도(같은 시각의 새 줄이 따로 있다) 그 시각으로 보내지 않는다.
    const arrived = !!item.stale && !(Date.parse(item.body && item.body.recorded_at) > now() + slack);
    if ((early > 0 && skewOf() !== null) || arrived) {
      let at = Math.max(serverNow(), (restamped.get(item.keyEnv) || 0) + 1);
      if (at % 60_000 === 0) at += 1;
      restamped.set(item.keyEnv, at);
      body = { ...item.body, recorded_at: new Date(at).toISOString() };
      moved = true;
    }
    const queued = item.body;
    let res, text = '';
    outbox.sending = item;
    try {
      res = await fetchImpl(mapping.url + ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Device-Key': key },
        body: JSON.stringify(body),
        // 주소가 다른 곳으로 넘어가면 기기 키가 그쪽으로 따라간다 — 따라가지 않는다.
        redirect: 'manual',
        signal: AbortSignal.timeout(15_000),
      });
      text = (await res.text()).slice(0, 4000);
    } catch (e) {
      outbox.sending = null;
      fail(item, 'net', null, `통신 오류(${item.keyEnv}): ${e.message}`);
      continue;
    }
    outbox.sending = null;
    lastSent.set(item.keyEnv, mono());
    const verdict = judge(res.status, text);
    if (verdict.kind === 'sent') {
      // 옛 설정으로 나간 줄이라도 Farm365 가 저장했다고 답했으면 보낸 것이다.
      // 시각이 바뀌어 저장된 줄(이쪽에서 바꿨거나 Farm365 가 바꿨다)은 보낸 표시를 남기지 않는다.
      outbox.markSent(item, moved ? queued : body, { remember: !moved && !verdict.adjusted, occupied: !moved && !verdict.adjusted }); stats.sent++;
      if (!aborted()) gates.ok(item.keyEnv);
      if (health) health.noteSent(item.keyEnv, now());
      if (verdict.adjusted && !adjusted.has(item.keyEnv) && !ahead.has(item.keyEnv)) {
        adjusted.add(item.keyEnv);   // 묶음마다 키별로 한 번만 알린다
        const text = `Farm365 가 측정 시각을 받은 시각으로 바꿔 저장했습니다(${item.keyEnv}) — 측정 시각이 Farm365 시계보다 5분 넘게 앞서 있었습니다(장비 시계가 앞서 있거나, 앞서 있을 때 기록된 줄). 엣지 서버의 시각 동기를 확인하세요.`;
        log(text);
        if (health) health.noteError(text, item.keyEnv);
      }
    } else if (verdict.kind === 'auth') {
      // Farm365 는 꺼 둔 기기에도 401 로 답한다(문구로만 가를 수 있다). 키를 바꿀 일이 아니므로 '키 거절'과 따로 알린다.
      const off = INACTIVE_REPLY.test(verdict.why);
      if (health && !aborted()) health.key(item.keyEnv).inactive = off;
      fail(item, 'auth', res.status, off
        ? `Farm365 ${res.status}(${item.keyEnv}) Farm365 에서 꺼 둔 기기입니다(device inactive). Farm365 의 기기 목록에서 다시 켜 주세요 — 키는 바꾸지 않아도 됩니다. 줄은 버리지 않고 남겨 둡니다`
        : `Farm365 ${res.status}(${item.keyEnv}) 기기 키가 거절되었습니다(key rejected). 줄은 버리지 않고 남겨 둡니다`);
    } else if (verdict.kind === 'net') {
      fail(item, 'net', res.status, `Farm365 ${res.status}(${item.keyEnv})${verdict.why ? ` ${verdict.why}` : ''}. 줄은 남겨 둡니다`);
    } else {
      log(`Farm365 ${res.status}(${item.keyEnv}) 거절 — rejected.jsonl 에 남깁니다: ${verdict.why}`);
      outbox.reject(item, res.status, verdict.why); stats.rejected++;
      if (!aborted()) gates.ok(item.keyEnv);   // 서버는 답했다 — 쉴 이유가 없다
      if (health) health.noteError(`Farm365 ${res.status}(${item.keyEnv}) 거절: ${verdict.why}`, item.keyEnv);
    }
  }
  if (outbox.ioError) { log(`outbox 파일 쓰기 오류: ${outbox.ioError} — 줄은 메모리에 두고 계속 보냅니다.`); outbox.ioError = null; }
  try { outbox.maybeCompact(); } catch (e) { log(`outbox 정리 오류: ${e.message}`); }
  if (wake) wake(wakeIn);
  return stats;
}

module.exports = { Outbox, flush, judge, sampledKeys, aheadSlackMs, ENDPOINT, LIMITS, MIN_SPACING_MS, SERVER_AHEAD_TOLERANCE_MS, AHEAD_HOLD_MAX_MS, AHEAD_SLACK_MS, CLOCK_BACK_MS };
