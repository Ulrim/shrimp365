'use strict';
// 실시간 연동 — 아라온실 엣지 앱 서비스 안에서 시설 상태를 구독해 Farm365 로 올린다.
//
// 아라온실 2.2.0 Node.js 서비스는 Service 를 상속하고, onStart() 에서
//   this.connector.on('connect', …) → connector.subscribe(topic, qos)
//   this.connector.on('message', (topic, message) => message.getJSON())
// 순서로 MQTT 를 쓴다(공식 예제 workspace/ag.example.nodejs/services/*.js). 여기서는 그
// connector 와 같은 모양의 객체만 받으므로 아라온실 프레임워크 없이도 시험할 수 있다.
//
// 받는 메시지는 두 가지다.
//  1) 시설 상태 facility/{시설ID}/status — 설정 live.facility 의 시설코드만 골라 분마다 한 건씩.
//  2) 컬리버 기록 형식 {time, device, metric, unit, value}(한 건·배열·{records:[…]}) — live.topics.
//     컬리버 장비가 직접 발행할 때만 쓴다.
// 제어 명령은 보내지 않는다(읽기 전용).

const { METRICS } = require('./normalize');

const CLOCK_TOPIC = 'service/ag.system.clock/alarm/public/minute';
const UNITS = Object.fromEntries(Object.entries(METRICS).map(([k, v]) => [k, v.unit]));

function recordsOf(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === 'object') {
    if (Array.isArray(payload.records)) return payload.records;
    if ('time' in payload && 'metric' in payload) return [payload];
  }
  return null;
}

/**
 * @param {import('node:events').EventEmitter & {subscribe:(t:string,q?:number)=>unknown}} connector
 * @param {{pipeline:object, outbox:object, flush:Function, topics?:string[], sampler?:object|null,
 *          intervalS?:number, report?:Function, fallbackMs?:number, now?:()=>number, timers?:object}} o
 */
function attachLive(connector, {
  pipeline, outbox, flush, topics = [], sampler = null, intervalS = 60,
  report = e => console.error(e), fallbackMs = 90_000, now = () => Date.now(), timers = globalThis,
}) {
  if (!connector || typeof connector.on !== 'function' || typeof connector.subscribe !== 'function') {
    throw new TypeError('아라온실 connector 가 필요합니다.');
  }
  const recordTopics = new Set(topics);
  const facilityTopics = sampler ? sampler.topics() : [];
  if (recordTopics.size === 0 && facilityTopics.length === 0) {
    throw new TypeError('구독할 것이 없습니다 — 설정 live.facility 또는 live.topics 를 채우세요.');
  }
  let flushing = null;
  const state = { received: 0, unknown: 0, flushes: 0, samples: 0, lastSampleSlot: null };

  let stopped = false;
  function kick() {
    if (flushing) return flushing;
    flushing = Promise.resolve()
      .then(() => flush())
      .then(stats => {
        state.flushes++;
        // 밀린 줄이 한 묶음보다 많으면 다음 분을 기다리지 않고 이어 보낸다(보낸 것이 있을 때만 — 막힌 키로 헛돌지 않게).
        if (!stopped && stats && stats.more > 0 && stats.sent > 0) {
          const again = timers.setTimeout(kick, 1000);
          if (again && typeof again.unref === 'function') again.unref();
        }
      })
      .catch(report)
      .finally(() => { flushing = null; });
    return flushing;
  }

  function accept(list) {
    const stored = [];
    for (const raw of list.slice(0, 500)) {
      state.received++;
      const rec = pipeline.accept(raw, null);
      if (rec) stored.push(rec);
    }
    if (stored.length) outbox.push(pipeline.build(stored));
  }

  // 분마다 한 번: 시설 상태에서 한 건씩 뽑고 밀린 줄을 보낸다.
  // 시계 알림은 정각 무렵에 오므로 가장 가까운 칸으로(조금 일찍 와도 그 분이 빠지지 않게),
  // 대체 타이머는 지난 칸으로 정한다.
  function tick(fromClock = false) {
    if (sampler) {
      const t = now();
      const ms = intervalS * 1000;
      const slot = fromClock ? Math.round(t / ms) : Math.floor(t / ms);
      if (slot !== state.lastSampleSlot) {   // 시계와 대체 타이머가 같은 분에 겹쳐도 한 번만
        state.lastSampleSlot = slot;
        const recs = sampler.sample(t, intervalS, UNITS, slot * ms);
        state.samples += recs.length;
        if (recs.length) accept(recs);
      }
    }
    return kick();
  }

  // 시계 토픽이 안 오면 보내기가 멈춘다 — 시계가 fallbackMs 넘게 안 오면 10초마다 살펴
  // 칸이 바뀔 때마다 스스로 돈다(칸 검사로 같은 분은 한 번만).
  let lastClock = now();
  const timer = fallbackMs > 0
    ? timers.setInterval(() => { if (now() - lastClock > fallbackMs) tick(false); }, Math.min(10_000, fallbackMs))
    : null;
  if (timer && typeof timer.unref === 'function') timer.unref();

  connector.on('connect', () => {
    // 재연결마다 다시 구독한다 — 처리기는 한 번만 붙어 중복되지 않는다.
    for (const t of facilityTopics) connector.subscribe(t, 0);
    for (const t of recordTopics) connector.subscribe(t, 0);
    connector.subscribe(CLOCK_TOPIC, 0);
  });
  connector.on('message', (incoming, message) => {
    if (incoming === CLOCK_TOPIC) { lastClock = now(); tick(true); return; }
    const isFacility = sampler && facilityTopics.includes(incoming);
    if (!isFacility && !recordTopics.has(incoming)) return;
    let payload;
    try { payload = message.getJSON(); } catch (e) { report(e); return; }
    if (isFacility) { sampler.onStatus(incoming, payload, now()); return; }
    const list = recordsOf(payload);
    if (!list) { state.unknown++; report(new Error(`알 수 없는 메시지 모양(${incoming})`)); return; }
    accept(list);
  });

  kick();   // 시작하자마자 앞서 밀린 줄부터 보낸다
  return { state, flushNow: kick, tick, stop: () => { stopped = true; if (timer) timers.clearInterval(timer); }, CLOCK_TOPIC };
}

module.exports = { attachLive, recordsOf, CLOCK_TOPIC };
