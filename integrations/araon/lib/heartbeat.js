'use strict';
// 하트비트 — 5분마다 기기 키별로 브리지 상태를 Farm365 에 알린다(POST /api/sensors/heartbeat).
// 측정값 전송과 따로 돈다. 실패해도 전송을 막지 않고, 예외를 밖으로 던지지 않는다.
const { CLOCK_SKEW_WARN_S } = require('./health');

const HEARTBEAT_ENDPOINT = '/api/sensors/heartbeat';
const HEARTBEAT_MS = 5 * 60_000;

/**
 * 상태 스냅숏 → 그 기기 키의 하트비트 본문. 키 값은 들어가지 않는다.
 * intervalS = 이 기기로 측정값을 보내는 주기(초). Farm365 가 24시간 수신율의 분모로 쓴다. 모르면 싣지 않는다.
 */
function heartbeatBody(snap, keyEnv, nowMs = Date.now(), intervalS = null) {
  const k = snap.keys.find(x => x.key_env === keyEnv) || {};
  const body = {
    agent: snap.agent, version: snap.version,
    device_time: new Date(nowMs).toISOString(), started_at: snap.started_at,
    outbox: { pending: k.pending || 0, oldest_at: k.oldest_at || null },
    rejected: { count: snap.rejected.count },
    config_ok: snap.config_ok,
    detail: {
      facility: snap.source.facilities.join(',').slice(0, 80), codes: snap.source.codes,
      stale: snap.source.stale, missing: snap.source.missing, messages: snap.source.messages,
      dropped: snap.outbox.dropped,
    },
  };
  if (Number.isInteger(intervalS) && intervalS > 0) body.detail.interval_s = intervalS;
  if (k.last_sent_at) body.sent = { last_at: k.last_sent_at };
  // 이 기기의 오류, 없으면 기기와 무관한 오류(설정 등)만 싣는다 — 남의 기기 오류를 싣지 않는다.
  const err = k.last_error || (snap.last_error && !snap.last_error.key_env ? snap.last_error : null);
  if (err) body.last_error = { at: err.at, message: String(err.message).slice(0, 300) };
  return body;
}

/**
 * @param {{mapping:object, health:object, snapshot:()=>object, fetchImpl?:Function, log?:Function, now?:()=>number,
 *          onActive?:((keyEnv:string)=>void)|null}} o
 *   onActive = Farm365 가 active:true 로 답한 키마다 부른다(꺼 뒀던 기기를 다시 켰을 때 바로 이어 보내려고).
 * @returns {Promise<{ok:number, failed:number}>}
 */
async function sendHeartbeats({ mapping, health, snapshot, fetchImpl = fetch, log = () => {}, now = () => Date.now(), onActive = null }) {
  const result = { ok: 0, failed: 0 };
  let snap;
  try { snap = snapshot(); } catch { return result; }
  const names = [...new Set([...mapping.devices.values()].map(d => d.keyEnv))].filter(n => mapping.keyOf(n));
  // 주기를 아는 것은 시설 상태를 분 시계로 뽑는 기기뿐이다(live.topics 로 오는 기록은 보내는 쪽이 주기를 정한다).
  const sampled = new Set((mapping.facility || []).map(c => (mapping.devices.get(c.device) || {}).keyEnv));
  await Promise.all(names.map(async keyEnv => {
    try {
      const res = await fetchImpl(mapping.url + HEARTBEAT_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Device-Key': mapping.keyOf(keyEnv) },
        body: JSON.stringify(heartbeatBody(snap, keyEnv, now(), sampled.has(keyEnv) ? mapping.intervalS : null)),
        redirect: 'manual',
        signal: AbortSignal.timeout(10_000),
      });
      let json = null;
      try { json = JSON.parse((await res.text()).slice(0, 2000)); } catch { /* 본문 없음 */ }
      const skew = res.ok && json && Number.isFinite(json.clock_skew_s) ? json.clock_skew_s : null;
      const first = health.key(keyEnv).heartbeat_status !== res.status;
      if (health.noteHeartbeat(keyEnv, { status: res.status, skew })) {
        log(`장비 시계가 Farm365 와 ${Math.round(skew)}초 어긋납니다(허용 ±${CLOCK_SKEW_WARN_S}초). 엣지 서버의 시각 동기를 확인하세요.`);
      }
      if (res.ok) {
        // Farm365 에서 꺼 둔 기기다 — 서버는 이 하트비트를 저장하지 않았고, 측정값은 401 로 돌려보낸다.
        const off = !!json && json.active === false;
        if (off && !health.key(keyEnv).inactive) log(`Farm365 에서 꺼 둔 기기입니다(${keyEnv}). Farm365 의 기기 목록에서 다시 켜야 값이 저장됩니다. 줄은 버리지 않고 남겨 둡니다.`);
        health.key(keyEnv).inactive = off;
        if (onActive && json && json.active === true) { try { onActive(keyEnv); } catch { /* 알림 실패는 무시 */ } }
        result.ok++; return;
      }
      result.failed++;
      if (first) log(`하트비트 ${res.status}(${keyEnv}) — 상태 보고만 실패했습니다. 측정값 전송은 계속합니다.`);
    } catch (e) {
      result.failed++;
      if (health.key(keyEnv).heartbeat_status !== 0) log(`하트비트 통신 오류(${keyEnv}): ${e && e.message} — 측정값 전송은 계속합니다.`);
      try { health.noteHeartbeat(keyEnv, { status: 0 }); } catch { /* 상태 기록 실패는 무시 */ }
    }
  }));
  return result;
}

module.exports = { sendHeartbeats, heartbeatBody, HEARTBEAT_ENDPOINT, HEARTBEAT_MS };
