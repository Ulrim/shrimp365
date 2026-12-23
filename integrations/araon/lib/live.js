'use strict';
// 실시간 연동 — 아라온실 엣지 앱(AG.Application) 위에서 측정 토픽을 구독해 Farm365 로 올린다.
//
// 공개 엣지 앱 문서에서 확인한 순서(create → connector 'connect' → subscribe(topic, 0) →
// connector 'message' → message.getJSON())만 따른다. 센서 토픽 이름과 메시지 모양은 아직
// 공식 규격을 확보하지 못해 설정(mapping.live.topics)으로 받고, 메시지는 컬리버 기록 형식
// {time, device, metric, unit, value}(한 건·배열·{records:[…]})만 읽는다. 다른 모양은 버리고 남긴다.
// 제어 명령은 보내지 않는다(읽기 전용).

const CLOCK_TOPIC = 'service/ag.system.clock/alarm/public/minute';

function recordsOf(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === 'object') {
    if (Array.isArray(payload.records)) return payload.records;
    if ('time' in payload && 'metric' in payload) return [payload];
  }
  return null;
}

/**
 * @param {object} app  초기화 전의 AG.Application(또는 같은 모양의 객체)
 * @param {{pipeline:object, outbox:object, flush:Function, topics:string[], report?:Function}} o
 */
function attachLive(app, { pipeline, outbox, flush, topics, report = e => console.error(e), fallbackMs = 90_000, timers = globalThis }) {
  if (!app || typeof app.on !== 'function') throw new TypeError('AG application required');
  if (!Array.isArray(topics) || topics.length === 0) throw new TypeError('구독할 측정 토픽이 없습니다(mapping.live.topics).');
  const dataTopics = new Set(topics);
  let flushing = null;
  const state = { received: 0, unknown: 0, flushes: 0 };

  function kick() {
    if (flushing) return flushing;
    flushing = Promise.resolve()
      .then(() => flush())
      .then(() => { state.flushes++; })
      .catch(report)
      .finally(() => { flushing = null; });
    return flushing;
  }

  // 시계 토픽이 실제 실행 환경에서 다르게 불리면 보내기가 멈춘다 — 시계가 90초 넘게 안 오면 스스로 보낸다.
  let lastClock = Date.now();
  const timer = fallbackMs > 0 ? timers.setInterval(() => { if (Date.now() - lastClock > fallbackMs) kick(); }, fallbackMs) : null;
  if (timer && typeof timer.unref === 'function') timer.unref();

  app.on('create', function () {
    const instance = this;
    kick();   // 시작하자마자 앞서 밀린 줄부터 보낸다
    instance.connector.on('connect', () => {
      // 재연결마다 다시 구독한다 — 처리기는 create 에서 한 번만 붙어 중복되지 않는다.
      for (const t of dataTopics) instance.subscribe(t, 0);
      instance.subscribe(CLOCK_TOPIC, 0);
    });
    instance.connector.on('message', (incoming, message) => {
      if (incoming === CLOCK_TOPIC) { lastClock = Date.now(); kick(); return; }   // 1분마다 밀린 줄 보내기
      if (!dataTopics.has(incoming)) return;
      let payload;
      try { payload = message.getJSON(); } catch (e) { report(e); return; }
      const list = recordsOf(payload);
      if (!list) { state.unknown++; report(new Error(`알 수 없는 메시지 모양(${incoming}) — 공식 규격 확인 필요`)); return; }
      const stored = [];
      for (const raw of list.slice(0, 500)) {
        state.received++;
        const rec = pipeline.accept(raw, null);
        if (rec) stored.push(rec);
      }
      if (stored.length) outbox.push(pipeline.build(stored));
    });
  });
  return { state, flushNow: kick, stop: () => timer && timers.clearInterval(timer), CLOCK_TOPIC };
}

module.exports = { attachLive, recordsOf, CLOCK_TOPIC };
