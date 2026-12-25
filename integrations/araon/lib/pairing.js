'use strict';
// 코드로 연결(페어링) — 설치하는 사람이 긴 기기 키를 손으로 옮기지 않게 한다.
//
//  1. 설정 화면에서 「Farm365와 연결」 → 이 서비스가 Farm365 에 코드를 청한다(POST /api/sensors/pair).
//  2. 화면에는 6자리 코드와 남은 시간만 보낸다. 함께 받은 연결 비밀(pairing_secret)은 이 프로세스의 메모리에만 둔다 —
//     파일·로그·화면·health.json·진단 묶음 어디에도 남기지 않는다(이 값을 가진 쪽이 기기 키를 받아 갈 수 있다).
//  3. 농장주가 Farm365(농장·기기 관리 → 베드 카드 → 코드로 기기 연결)에 코드를 넣으면, 5초마다 묻던 이 서비스가
//     기기 키를 받아 keys.json 에 쓰고(화면에서 넣은 키와 같은 길), 설정을 다시 읽고, 하트비트를 보내고,
//     연결 시험으로 어느 농장·베드에 붙었는지 확인해 화면에 알린다.
//
// 연결 비밀이 가는 곳은 저장된 farm365_url 의 서버뿐이다: https 만, 주소 넘김(3xx)은 따라가지 않는다. 연결 도중에
// 주소의 서버가 바뀌면 그 연결은 버린다(받은 키를 다른 서버용으로 저장하지 않는다).
// 서비스가 다시 시작하면 진행 중이던 연결은 사라진다(비밀을 파일에 두지 않으므로) — 화면에서 새 코드를 받으면 된다.
//
// 버린 코드는 Farm365 에도 알린다(DELETE /api/sensors/pair, 0.3.1) — 취소, 만료, 새 코드로 바뀜, 주소 바뀜.
// 알리지 않으면 화면에서 사라진 코드를 15분 안에 누가 승인할 수 있고, 그러면 Farm365 가 기기 키를 새로 내어 지금 쓰는
// 키가 죽는다. 알리지 못해도(통신 끊김) 연결은 그대로 버린다 — 오류로 보지 않고 로그에만 남긴다. Farm365 가 '이미
// 승인됐다'(409)고 답하면 키가 벌써 바뀐 것이므로 한 번 더 물어 새 키를 받아 저장한다.
// 서비스가 멈출 때는 알리지 못한다고 봐야 한다: 아라온실 프레임워크는 stop() 바로 뒤에 process.exit 를 불러, 막 내보낸
// 요청이 프로세스를 떠나지 못한다(stop 에서 보내 보기는 한다 — 프로세스가 바로 끝나지 않는 실행 방식에서만 닿는다).
// 꺼졌다 켜진 뒤에도 알릴 수 없다(비밀이 메모리에만 있었다). 그래서
//  · 기다리던 연결의 이름과 만료 시각만(비밀·코드 없이) state/pairing-pending.json 에 적어 두고, 다음에 켜질 때
//    아직 살아 있을 코드가 있으면 로그로 알린다(leftover). 아무것도 막지 않는다.
//  · 이미 키가 있는 기기의 「다시 연결」 코드는 이쪽에서 REPLACE_TTL_MS 만에 닫고 Farm365 에 알린다 — 쓰던 키를 죽일 수
//    있는 코드가 떠 있는 시간을 줄인다. 멈춘 뒤 Farm365 에 남은 코드의 수명(15분)은 이쪽에서 줄일 수 없다.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { ENV_NAME } = require('./mapping');
const { readKeys, writeKeys, readMappingRaw, atomicWrite } = require('./config-store');
const { maskSecrets } = require('./logger');
const { monotonic } = require('./backoff');
const { probeDevice, clip } = require('./probe');
const { VERSION, AGENT } = require('./version');

const PAIR_ENDPOINT = '/api/sensors/pair';
// Farm365 는 연결 비밀마다 1분에 120번까지 받는다. 5초에 한 번이면 넉넉하다.
const POLL_MS = 5_000;
const POLL_SLOW_MS = 20_000;          // 429 를 받은 뒤
const REQUEST_TIMEOUT_MS = 8_000;     // 설정 화면은 15초에 포기한다 — 그보다 먼저 답한다
const DEFAULT_TTL_MS = 15 * 60_000;   // Farm365 의 코드 수명
// 이미 키가 있는 기기의 「다시 연결」 코드를 이쪽에서 닫는 시간. 승인되면 쓰던 키가 죽는 코드라 오래 띄워 두지 않는다.
const REPLACE_TTL_MS = 5 * 60_000;
const PENDING_FILE = 'pairing-pending.json';
const KEEP_DONE_MS = 10 * 60_000;     // 끝난 연결(연결됨·만료·실패)을 화면에 보여 줄 시간
const MAX_SESSIONS = 20;
const MAX_KEYS = 64;
// 기기 키 값: 공백·따옴표·역슬래시 없는 보이는 ASCII 8~200자(설정 화면에서 넣는 키와 같은 규칙).
const KEY_VALUE = /^[\x21\x23-\x5B\x5D-\x7E]{8,200}$/;
const CODE = /^[0-9]{6}$/;
const SECRET = /^[A-Za-z0-9_-]{32,256}$/;

/** 설정 화면에 그대로 보여 줄 오류(상태 코드·코드·문구). */
class PairingError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

class Pairings {
  /**
   * @param {{mappingPath:string, keysPath:string|null, statePath:string, fetchImpl?:Function, timers?:object,
   *          now?:()=>number, mono?:()=>number, log?:(m:string)=>void, reload?:(reason:string)=>boolean,
   *          pollMs?:number}} o
   *   reload = 키를 저장한 뒤 설정을 다시 읽게 하는 함수(브리지의 reload — 하트비트도 거기서 나간다).
   */
  constructor({
    mappingPath, keysPath, statePath, fetchImpl = fetch, timers = globalThis, now = () => Date.now(), mono = monotonic,
    log = () => {}, reload = () => false, pollMs = POLL_MS,
  }) {
    Object.assign(this, { mappingPath, keysPath, statePath, fetchImpl, timers, now, mono, log, reload, pollMs });
    /** @type {Map<string, object>} 키 이름 → 연결 한 건 */
    this.sessions = new Map();
    /** @type {Map<string, Promise<object>>} 코드를 청하는 중인 키(단추를 두 번 눌러도 코드는 하나) */
    this.starting = new Map();
    this.transient = new Set();   // 막 받은 기기 키 — keys.json 에 쓰고 다시 읽을 때까지 로그에서 가린다
    this.installId = null;
    this.stopped = false;
  }

  /** 기다리는 연결의 이름·만료 시각을 파일에 적는다(비밀·코드 없음). 멈추는 중에는 건드리지 않는다 — 다음에 켜질 때 읽는다. */
  remember() {
    if (this.stopped || !this.statePath) return;
    const file = path.join(this.statePath, PENDING_FILE);
    const left = {};
    for (const s of this.sessions.values()) if (s.state === 'pending' && s.serverUntil) left[s.keyEnv] = { replacing: s.replacing === true, until: new Date(s.serverUntil).toISOString() };
    try {
      if (Object.keys(left).length) atomicWrite(file, JSON.stringify(left) + '\n');
      else fs.rmSync(file, { force: true });
    } catch { /* 못 써도 연결은 그대로 한다 */ }
  }
  /**
   * 켜질 때 한 번 — 지난 실행이 멈출 때(또는 죽을 때) 기다리던 코드가 Farm365 에 아직 살아 있을 수 있으면 로그로 알린다.
   * 아무것도 막지 않는다. @returns {string[]} 알린 키 이름
   */
  leftover() {
    if (!this.statePath) return [];
    const file = path.join(this.statePath, PENDING_FILE);
    let left = null;
    try { left = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { left = null; }
    try { fs.rmSync(file, { force: true }); } catch { /* 다음에 다시 알릴 뿐이다 */ }
    const told = [];
    if (!left || typeof left !== 'object' || Array.isArray(left)) return told;
    for (const [keyEnv, v] of Object.entries(left).slice(0, MAX_SESSIONS)) {
      const until = Date.parse(v && v.until);
      const mins = Math.ceil((until - this.now()) / 60_000);
      if (!ENV_NAME.test(keyEnv) || !(mins > 0) || mins > 24 * 60) continue;
      this.log(v.replacing === true
        ? `코드로 연결(${keyEnv}): 지난 실행이 멈출 때 「다시 연결」 코드가 승인을 기다리고 있었습니다. 멈추면서 Farm365 에 알리지 못했을 수 있어, 그 코드는 앞으로 ${mins}분쯤 Farm365 에서 승인될 수 있습니다. 그 코드를 입력하지 마세요 — 승인되면 지금 쓰는 기기 키가 거절됩니다(key rejected). 그렇게 됐으면 ③에서 「다시 연결」로 새 코드를 받아 주세요.`
        : `코드로 연결(${keyEnv}): 지난 실행이 멈출 때 연결 코드가 승인을 기다리고 있었습니다. 그 코드는 이제 이 장비에서 쓸 수 없습니다(앞으로 ${mins}분쯤 Farm365 에는 남아 있을 수 있습니다) — 입력하지 말고 ③에서 새 코드를 받아 주세요.`);
      told.push(keyEnv);
    }
    return told;
  }

  /** 로그·응답에서 가릴 값(연결 비밀, 막 받은 기기 키). */
  secrets() {
    const out = [...this.transient];
    for (const s of this.sessions.values()) if (s.secret) out.push(s.secret);
    return out;
  }

  /** 이 장비의 고정 표시(비밀 아님). Farm365 는 같은 serial 로 다시 연결하면 앞선 기기 줄을 이어 쓴다(이력 유지, 키만 새로). */
  serialFor(keyEnv) {
    if (!this.installId) {
      const file = path.join(this.statePath, 'install-id');
      try { const v = fs.readFileSync(file, 'utf8').trim(); if (/^[0-9a-f]{12}$/.test(v)) this.installId = v; } catch { /* 아직 없다 */ }
      if (!this.installId) {
        this.installId = crypto.randomBytes(6).toString('hex');
        try { atomicWrite(file, this.installId + '\n'); } catch { /* 못 쓰면 이번 실행에서만 쓴다 */ }
      }
    }
    const plain = `araon-${this.installId}-${keyEnv.toLowerCase()}`;
    // Farm365 는 64자에서 자른다 — 긴 이름이 잘려 서로 같아지지 않게 줄인다.
    return plain.length <= 64 ? plain : `araon-${this.installId}-${crypto.createHash('sha256').update(keyEnv).digest('hex').slice(0, 32)}`;
  }

  /** 지금 저장된 Farm365 주소. 코드로 연결하려면 https 여야 한다. */
  target() {
    const raw = readMappingRaw(this.mappingPath).raw;
    let u = null;
    try { u = raw ? new URL(String(raw.farm365_url || '').replace(/\/+$/, '')) : null; } catch { u = null; }
    if (!u || (u.protocol !== 'https:' && u.protocol !== 'http:')) {
      throw new PairingError(409, 'CONFIG_REQUIRED', '먼저 Farm365 주소와 시설코드 매핑을 저장해 주세요(②·④). 그다음에 연결합니다.');
    }
    if (u.protocol !== 'https:') throw new PairingError(409, 'HTTPS_REQUIRED', '코드로 연결하려면 Farm365 주소가 https:// 여야 합니다.');
    if (u.username || u.password) throw new PairingError(409, 'CONFIG_REQUIRED', 'Farm365 주소에 계정이나 비밀번호를 넣지 마세요.');
    return { origin: u.origin, url: u.origin + u.pathname.replace(/\/+$/, '') };
  }

  /** 화면에 보낼 모양 — 연결 비밀과 기기 키는 없다. 코드는 기다리는 동안에만 싣는다. */
  viewOf(s, { withCode = true } = {}) {
    const left = s.state === 'pending' ? Math.max(0, Math.floor((s.expiresMono - this.mono()) / 1000)) : 0;
    return {
      key_env: s.keyEnv, state: s.state, paired: s.state === 'paired',
      ...(s.state === 'pending' && withCode ? { code: s.code } : {}),
      ...(s.state === 'pending' ? { expires_in_s: left, expires_at: s.expiresAt, unreachable: s.unreachable === true } : {}),
      replacing: s.replacing === true,
      message: s.message || null,
      ...(s.state === 'paired' ? {
        verified: s.result.verified === true, active: s.result.active !== false,
        farm_name: s.result.farm_name, tank_name: s.result.tank_name, device_name: s.result.device_name, account: s.result.account,
      } : {}),
    };
  }
  view(options) {
    this.prune();
    return [...this.sessions.values()].sort((a, b) => a.keyEnv.localeCompare(b.keyEnv)).map(s => this.viewOf(s, options));
  }
  prune() {
    const t = this.mono();
    for (const [k, s] of this.sessions) if (s.state !== 'pending' && t - s.endedMono > KEEP_DONE_MS) this.sessions.delete(k);
  }

  /**
   * 코드를 청한다. 같은 키로 기다리는 연결이 있으면 그것을 돌려준다(코드를 새로 뽑지 않는다 — Farm365 는 1시간에 10번까지 준다).
   * @param {unknown} keyEnv  @param {{replace?:boolean}} [o] replace = 이미 키가 있어도 바꾸겠다고 화면에서 확인했다
   * @returns {Promise<object>} viewOf
   */
  async start(keyEnv, { replace = false } = {}) {
    if (!this.keysPath) throw new PairingError(409, 'NOT_SUPPORTED', '이 실행 방식에서는 코드로 연결할 수 없습니다(keys.json 을 쓰지 않습니다).');
    if (typeof keyEnv !== 'string' || !ENV_NAME.test(keyEnv)) throw new PairingError(400, 'INVALID_KEYS', '키 이름은 대문자·숫자·밑줄입니다(예: FARM365_KEY_BED1).');
    const target = this.target();
    this.prune();
    const live = this.sessions.get(keyEnv);
    if (live && live.state === 'pending' && live.origin === target.origin && this.mono() < live.expiresMono) return this.viewOf(live);
    let keys = {};
    try { keys = readKeys(this.keysPath); } catch { keys = {}; }
    const hasKey = !!keys[keyEnv];
    if (hasKey && !replace) {
      throw new PairingError(409, 'KEY_EXISTS', '이 이름에는 이미 기기 키가 있습니다. 다시 연결하면 Farm365 에서 승인하는 순간 지금 키가 새 키로 바뀝니다.');
    }
    if (!hasKey && Object.keys(keys).length >= MAX_KEYS) throw new PairingError(400, 'INVALID_KEYS', `키는 ${MAX_KEYS}개까지입니다.`);
    if (this.starting.has(keyEnv)) return this.starting.get(keyEnv);
    if ([...this.sessions.values()].filter(s => s.state === 'pending').length + this.starting.size >= MAX_SESSIONS) {
      throw new PairingError(429, 'TOO_MANY', `한꺼번에 연결할 수 있는 기기는 ${MAX_SESSIONS}개까지입니다. 앞선 연결을 마치거나 취소해 주세요.`);
    }
    const p = this.request(keyEnv, target, hasKey).finally(() => this.starting.delete(keyEnv));
    this.starting.set(keyEnv, p);
    return p;
  }

  async request(keyEnv, target, replacing) {
    const sentMono = this.mono();
    let res, text = '';
    try {
      res = await this.fetchImpl(target.url + PAIR_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ serial: this.serialFor(keyEnv), firmware: `${AGENT} ${VERSION}` }),
        // 주소가 다른 곳으로 넘어가면 연결 비밀이 그쪽으로 따라간다 — 따라가지 않는다.
        redirect: 'manual',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      text = (await res.text()).slice(0, 4000);
    } catch (e) {
      this.log(`코드로 연결(${keyEnv}): Farm365 에 닿지 못했습니다 — ${maskSecrets(e && e.message ? e.message : '통신 오류', this.secrets()).slice(0, 200)}`);
      throw new PairingError(502, 'FARM365_UNREACHABLE', 'Farm365 에 닿지 못했습니다. 인터넷 연결과 ②의 주소를 확인한 뒤 다시 눌러 주세요.');
    }
    let j = null;
    try { const v = JSON.parse(text); if (v && typeof v === 'object' && !Array.isArray(v)) j = v; } catch { /* JSON 이 아닌 답 */ }
    if (!(res.status >= 200 && res.status < 300)) {
      this.log(`코드로 연결(${keyEnv}): Farm365 ${res.status}`);
      if (res.status === 429) throw new PairingError(429, 'RATE_LIMITED', '코드 요청이 너무 잦습니다(1시간에 10번까지). 잠시 뒤 다시 해 주세요.');
      if (res.status >= 300 && res.status < 400) throw new PairingError(502, 'REDIRECT', '주소가 다른 곳으로 넘어갑니다. ②에 최종 주소를 적어 주세요.');
      if (res.status >= 500) throw new PairingError(502, 'FARM365_ERROR', 'Farm365 가 코드를 내주지 못했습니다. 잠시 뒤 다시 해 주세요. 계속되면 A/S 에 알려 주세요.');
      throw new PairingError(502, 'UNEXPECTED', 'Farm365 가 예상과 다른 답을 했습니다. ②의 주소를 확인해 주세요.');
    }
    const code = j && typeof j.code === 'string' ? j.code : '';
    const secret = j && typeof j.pairing_secret === 'string' ? j.pairing_secret : '';
    if (!CODE.test(code) || !SECRET.test(secret)) {
      this.log(`코드로 연결(${keyEnv}): Farm365 의 답이 아닙니다(코드 없음)`);
      throw new PairingError(502, 'UNEXPECTED', 'Farm365 가 아닌 곳이 답했습니다(공유기·통신사 안내 화면일 수 있습니다). 인터넷 연결과 ②의 주소를 확인해 주세요.');
    }
    // 남은 시간은 장비 시계가 아니라 서버가 답한 시각(Date 헤더)으로 잰다 — 장비 시계가 틀려도 코드가 일찍 죽거나 오래 남지 않게.
    const expires = Date.parse(j.expires_at);
    let serverNow = NaN;
    try { serverNow = Date.parse(res.headers && typeof res.headers.get === 'function' ? res.headers.get('date') : ''); } catch { serverNow = NaN; }
    let ttl = Number.isFinite(expires) && Number.isFinite(serverNow) ? expires - serverNow : DEFAULT_TTL_MS;
    if (!(ttl > 0 && ttl <= 24 * 3600_000)) ttl = DEFAULT_TTL_MS;
    // 쓰던 키를 바꾸는 코드는 Farm365 의 수명보다 일찍 이쪽에서 닫는다(닫을 때 Farm365 에도 알린다).
    const cut = replacing ? Math.max(0, ttl - REPLACE_TTL_MS) : 0;
    const session = {
      keyEnv, origin: target.origin, url: target.url, code, secret, state: 'pending',
      expiresAt: Number.isFinite(expires) ? new Date(expires - cut).toISOString() : null,
      // Farm365 에서 이 코드가 죽는 때(이 장비 시계로) — 멈춘 뒤 다음에 켜질 때 알리는 데만 쓴다.
      serverUntil: this.now() + ttl,
      expiresMono: sentMono + ttl - cut, endedMono: null, replacing, unreachable: false, message: null, result: null, timer: null, polling: false,
    };
    const prior = this.sessions.get(keyEnv);
    if (prior) this.drop(prior, 'cancelled');
    this.sessions.set(keyEnv, session);
    this.remember();
    this.log(`코드로 연결(${keyEnv}): 코드를 받았습니다 — Farm365 에서 승인을 기다립니다.`);
    this.schedule(session, this.pollMs);
    return this.viewOf(session);
  }

  schedule(session, ms) {
    if (this.stopped || session.state !== 'pending' || !(ms > 0)) return;
    const h = this.timers.setTimeout(() => { this.poll(session).catch(() => {}); }, ms);
    if (h && typeof h.unref === 'function') h.unref();
    session.timer = h;
  }
  /** 연결을 끝낸다 — 비밀을 지우고 타이머를 끈다. */
  end(session, state, message = null) {
    if (session.timer) { try { this.timers.clearTimeout(session.timer); } catch { /* 이미 끝남 */ } session.timer = null; }
    session.secret = null;
    session.state = state;
    session.message = message;
    session.endedMono = this.mono();
    this.remember();
  }
  /** 기다리던 연결을 버린다 — 코드가 나중에 승인되지 않게 Farm365 에도 알린다(기다리지 않는다, 실패해도 버린다). */
  drop(session, state, message = null) {
    const d = session.state === 'pending' && session.secret
      ? { keyEnv: session.keyEnv, origin: session.origin, url: session.url, secret: session.secret, replacing: session.replacing } : null;
    this.end(session, state, message);
    if (d) session.withdrawn = this.withdraw(d).catch(() => {});
  }

  /** Farm365 에 '이 코드는 버렸다'고 알린다. 던지지 않는다. */
  async withdraw(d) {
    const note = m => this.log(`코드로 연결(${d.keyEnv}): ${maskSecrets(m, [d.secret, ...this.secrets()]).slice(0, 200)}`);
    let res, text = '';
    try {
      // 비밀은 주소가 아니라 본문에 싣는다(오류 문구·중간 장비의 기록에 주소가 남는다).
      res = await this.fetchImpl(d.url + PAIR_ENDPOINT, {
        method: 'DELETE', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ pairing_secret: d.secret }), redirect: 'manual', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      text = (await res.text()).slice(0, 4000);
    } catch (e) {
      note(`버린 코드를 Farm365 에 알리지 못했습니다(${e && e.message ? e.message : '통신 오류'}) — 그 코드는 15분 뒤 스스로 만료됩니다. 그 전에 Farm365 에 입력하지 마세요.`);
      return;
    }
    let j = null;
    try { const v = JSON.parse(text); if (v && typeof v === 'object' && !Array.isArray(v)) j = v; } catch { /* JSON 이 아닌 답 */ }
    const status = j && typeof j.status === 'string' ? j.status : null;
    if ((res.status === 200 && status === 'cancelled') || (res.status === 404 && status === 'not_found')) return;
    if (res.status === 409 && status === 'linked') { await this.tooLate(d, note); return; }
    note(`버린 코드를 Farm365 에 알리지 못했습니다(Farm365 ${res.status}) — 그 코드는 15분 뒤 스스로 만료됩니다. 그 전에 Farm365 에 입력하지 마세요.`);
  }

  /** 버리려던 코드가 이미 승인돼 있었다 — Farm365 는 기기 키를 벌써 새로 냈다. 한 번 물어 그 키를 받아 저장한다. */
  async tooLate(d, note) {
    note('버리려던 코드가 이미 Farm365 에서 승인되어 있었습니다 — 새 기기 키를 받아 저장합니다.');
    let j = null;
    try {
      const res = await this.fetchImpl(`${d.url}${PAIR_ENDPOINT}?secret=${encodeURIComponent(d.secret)}`, {
        method: 'GET', headers: { Accept: 'application/json' }, redirect: 'manual', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      const v = JSON.parse((await res.text()).slice(0, 4000));
      if (res.status === 200 && v && v.status === 'linked') j = v;
    } catch { j = null; }
    if (!j) { note('승인된 코드의 기기 키를 받지 못했습니다 — ③에서 「다시 연결」로 새 코드를 받아 주세요.'); return; }
    const session = {
      keyEnv: d.keyEnv, origin: d.origin, url: d.url, code: null, secret: d.secret, state: 'pending', expiresAt: null,
      expiresMono: this.mono(), endedMono: null, replacing: d.replacing, unreachable: false, message: null, result: null, timer: null, polling: false,
    };
    // 그 사이 같은 이름으로 새 연결을 시작하지 않았으면 화면에도 결과를 보인다.
    const now = this.sessions.get(d.keyEnv);
    if (!this.stopped && (!now || now.state === 'cancelled')) this.sessions.set(d.keyEnv, session);
    await this.linked(session, j);
    if (session.state === 'pending') this.end(session, 'failed', session.message);   // 저장하지 못했다 — 비밀을 들고 있지 않는다
  }

  /** Farm365 에 승인됐는지 한 번 묻는다. 던지지 않는다. */
  async poll(session) {
    if (this.stopped || session.state !== 'pending' || session.polling) return;
    session.polling = true;
    session.timer = null;
    let next = this.pollMs;
    try {
      // 만료 시각이 지났어도 마지막으로 한 번은 묻는다(막판에 승인했을 수 있다).
      const last = this.mono() >= session.expiresMono;
      let res, text = '';
      try {
        res = await this.fetchImpl(`${session.url}${PAIR_ENDPOINT}?secret=${encodeURIComponent(session.secret)}`, {
          method: 'GET', headers: { Accept: 'application/json' }, redirect: 'manual', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        text = (await res.text()).slice(0, 4000);
      } catch {
        if (session.state !== 'pending') return;
        if (!session.unreachable) this.log(`코드로 연결(${session.keyEnv}): Farm365 에 닿지 못하고 있습니다 — 코드는 그대로 두고 계속 확인합니다.`);
        session.unreachable = true;
        if (last) this.expire(session, { tell: true });
        return;
      }
      if (session.state !== 'pending') return;   // 묻는 사이 취소됐다 — 받은 답은 버린다
      let j = null;
      try { const v = JSON.parse(text); if (v && typeof v === 'object' && !Array.isArray(v)) j = v; } catch { /* JSON 이 아닌 답 */ }
      const status = j && typeof j.status === 'string' ? j.status : null;
      if (res.status === 200 && status === 'linked') { await this.linked(session, j); return; }
      if (res.status === 200 && status === 'pending') { session.unreachable = false; if (last) this.expire(session, { tell: true }); return; }
      if ((res.status === 200 && status === 'expired') || (res.status === 404 && status === 'not_found')) { this.expire(session); return; }
      if (res.status === 200 && status === 'revoked') {
        this.end(session, 'failed', '승인한 뒤에 Farm365 에서 그 기기가 지워졌습니다. 새 코드를 받아 다시 연결해 주세요.');
        return;
      }
      // 429·5xx·안내 화면·주소 넘김 — 코드를 버리지 않고 더 천천히 묻는다.
      if (res.status === 429) next = POLL_SLOW_MS;
      else {
        if (!session.unreachable) this.log(`코드로 연결(${session.keyEnv}): Farm365 ${res.status} — 계속 확인합니다.`);
        session.unreachable = true;
      }
      if (last) this.expire(session, { tell: true });
    } finally {
      session.polling = false;
      this.schedule(session, next);
    }
  }
  /** tell — 이쪽 시계로 만료시켰다(Farm365 가 만료라고 답한 것이 아니다). Farm365 에도 알려 막판 승인을 막는다. */
  expire(session, { tell = false } = {}) {
    const text = '코드가 만료되었습니다. 새 코드를 받아 주세요.';
    if (tell) this.drop(session, 'expired', text); else this.end(session, 'expired', text);
    this.log(`코드로 연결(${session.keyEnv}): 승인 없이 코드가 만료되었습니다.`);
  }

  /** 승인됐다 — 받은 키를 저장하고, 설정을 다시 읽고(하트비트가 나간다), 어느 베드에 붙었는지 확인한다. */
  async linked(session, j) {
    const key = typeof j.device_key === 'string' ? j.device_key.trim() : '';
    if (key) this.transient.add(key);
    try {
      if (!KEY_VALUE.test(key)) {
        this.end(session, 'failed', 'Farm365 가 준 기기 키의 모양이 올바르지 않습니다. A/S 에 알려 주세요.');
        this.log(`코드로 연결(${session.keyEnv}): 받은 기기 키의 모양이 올바르지 않습니다.`);
        return;
      }
      // 기다리는 사이 ②의 주소가 다른 서버로 바뀌었으면 이 키는 그 서버의 것이 아니다.
      let target = null;
      try { target = this.target(); } catch { target = null; }
      if (!target || target.origin !== session.origin) {
        this.end(session, 'failed', '기다리는 사이 Farm365 주소가 바뀌어 연결을 그만두었습니다. 다시 연결해 주세요.');
        return;
      }
      let keys;
      try { keys = readKeys(this.keysPath); } catch { keys = {}; }   // 깨진 keys.json 은 새로 쓴다
      keys[session.keyEnv] = key;
      try { writeKeys(this.keysPath, keys); }
      catch (e) {
        // 비밀은 지우지 않는다 — 다음 물음에 같은 키가 다시 온다(Farm365 의 linked 는 한 번으로 끝나지 않는다).
        session.unreachable = false;
        session.message = '기기 키를 받았지만 이 장비에 저장하지 못했습니다(디스크 여유·권한 확인). 계속 다시 해 봅니다.';
        this.log(`코드로 연결(${session.keyEnv}): keys.json 을 쓰지 못했습니다 — ${maskSecrets(e && e.message ? e.message : '쓰기 오류', this.secrets()).slice(0, 200)}`);
        if (this.mono() >= session.expiresMono + KEEP_DONE_MS) this.end(session, 'failed', '기기 키를 받았지만 이 장비에 저장하지 못했습니다. 디스크 여유와 권한을 확인한 뒤 다시 연결해 주세요.');
        return;
      }
      const url = session.url;
      this.end(session, 'paired');   // 여기서 연결 비밀을 버린다
      session.result = { verified: false, active: true, farm_name: null, tank_name: clip(j.tank_name), device_name: clip(j.device_name), account: clip(j.account) };
      if (this.stopped) return;      // 서비스를 멈추는 중에 받은 키 — 저장만 하고, 다음에 켜질 때 읽는다
      let applied = false;
      try { applied = this.reload('pairing') === true; } catch { applied = false; }
      if (!applied) session.message = '기기 키는 저장했지만 설정이 아직 반영되지 않았습니다. ① 연결 상태의 오류를 확인해 주세요.';
      const probe = await probeDevice({ fetchImpl: this.fetchImpl, url, keyEnv: session.keyEnv, key, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS), secrets: this.secrets() });
      if (probe.ok) {
        session.result = {
          verified: true, active: probe.active !== false, farm_name: probe.farm_name,
          tank_name: probe.tank_name || session.result.tank_name, device_name: probe.device_name || session.result.device_name,
          account: probe.account || session.result.account,
        };
      }
      const where = [session.result.farm_name, session.result.tank_name, session.result.device_name].filter(Boolean).join(' · ');
      this.log(`코드로 연결(${session.keyEnv}): 연결되었습니다${where ? ` — ${where}` : ''}${probe.ok ? '' : ' (연결 시험은 아직 통과하지 못했습니다)'}.`);
    } finally {
      this.transient.delete(key);
    }
  }

  /** 기다리는 연결을 취소하거나, 끝난 연결의 안내를 닫는다. @returns {boolean} 지운 것이 있는지 */
  cancel(keyEnv) {
    const s = this.sessions.get(keyEnv);
    if (!s) return false;
    if (s.state === 'pending') { this.drop(s, 'cancelled'); this.log(`코드로 연결(${keyEnv}): 취소했습니다.`); }
    this.sessions.delete(keyEnv);
    return true;
  }
  /** 기다리는 연결을 모두 버린다(Farm365 주소의 서버가 바뀌었을 때). */
  cancelAll(message) {
    for (const s of this.sessions.values()) if (s.state === 'pending') this.drop(s, 'failed', message);
  }
  stop() {
    this.stopped = true;
    for (const s of this.sessions.values()) if (s.state === 'pending') this.drop(s, 'cancelled');
    this.sessions.clear();
  }
}

module.exports = { Pairings, PairingError, PAIR_ENDPOINT, POLL_MS, KEY_VALUE, REPLACE_TTL_MS, PENDING_FILE };
