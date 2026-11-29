/* 눌러 보는 데모의 본체 — 모의 반응기 하나가 돌고, 웹 화면과 터치 화면이 같은 상태를 본다.
 * build-demo.py 가 이 파일을 demo/index.html 안에 그대로 넣는다. 앞에서 WEB(정적 웹 화면 생성기),
 * WEB_CSS · HMI_CSS · LOGO_WEB 이 이미 선언되어 있다.
 * 시간은 실제의 10배로 흐른다(1초에 10초). 장비·서버와는 연결되어 있지 않다. */

// ── 레시피(판정 기준)와 상태 ─────────────────────────────────────────────────
const R = { name: 'NCM811-A', ver: 7, ph: 11.0, tol: 0.10, temp: 52.0, ttol: 1.0, rpm: 800, rtol: 10,
  metal: 5.0, naoh: 4.2, nh3: 1.1, alarm: 30, stop: 300, hard: 0.5, maxc: 20, auto: true, autostop: true,
  hist: [['v7', '07-10', 'NaOH 허용오차 2 → 3 %'], ['v6', '06-28', '미복귀 정지 3 → 5분'], ['v5', '06-14', '에이징 교반 800 → 600 rpm']] };
const DT = 10, N = 360;
const S = { clock: 14 * 3600 + 32 * 60, elapsed: 6 * 3600 + 42 * 60, ph: 11.02, temp: 52.3, rpm: 800,
  set: { metal: 5.0, naoh: 4.2, nh3: 1.1 }, act: { metal: 5.0, naoh: 4.2, nh3: 1.1 }, on: { metal: true, naoh: true, nh3: true },
  corr: 0, correcting: false, mode: 'auto', feed: 'run', stopReason: null,
  fault: { ph: false, naoh: false, temp: false, offline: false },
  batch: { no: 'B-0712-02', status: 'running', start: 7 * 3600 + 50 * 60 }, seq: 2,
  out: { ph: null, temp: null, naoh: null }, tot: { metal: 2010, naoh: 1694, nh3: 442 }, outSec: 120,
  hist: [], alarms: [], log: [], buffered: 0, lastRx: 0, calib: 3 };
let seedv = 42; const rnd = () => ((seedv = (seedv * 16807) % 2147483647) / 2147483647) - 0.5;
const hhmm = (s, sec) => { s = ((s % 86400) + 86400) % 86400; const p = (n) => String(Math.floor(n)).padStart(2, '0'); return p(s / 3600) + ':' + p(s % 3600 / 60) + (sec ? ':' + p(s % 60) : '') };
const dur = (s) => { const p = (n) => String(Math.floor(n)).padStart(2, '0'); return p(s / 3600) + ':' + p(s % 3600 / 60) };
const f2 = (v) => v.toFixed(2), f1 = (v) => v.toFixed(1), nf = (v) => Math.round(v).toLocaleString('ko-KR');
for (let i = N; i > 0; i--) { const dip = Math.exp(-Math.pow((i - 300) / 8, 2)); S.hist.push({ c: S.clock - i * DT, ph: 11.0 + 0.02 * Math.sin(i / 9) + 0.02 * rnd() - 0.15 * dip, temp: 52.2 + 0.1 * Math.sin(i / 14) + 0.1 * rnd(), rpm: 800 + 3 * rnd(), metal: 5 + 0.03 * rnd(), naoh: 4.2 + 0.04 * rnd() + 0.65 * Math.exp(-Math.pow((i - 294) / 7, 2)), nh3: 1.1 + 0.02 * rnd() }) }
let aid = 0;
function addAlarm(a) { a.id = ++aid; S.alarms.unshift(a); return a }
addAlarm({ c: 7 * 3600 + 50 * 60, sev: 'i', kind: 'start', msg: '배치 B-0712-02 시작', val: '레시피 NCM811-A v7', act: '—', res: '운전', end: 1, ack: true });
addAlarm({ c: 9 * 3600 + 2 * 60 + 41, sev: 'i', kind: 'feed', msg: '금속염 토출 편차', val: '+1.6 % (허용 ±2 %)', act: '기록만', res: '정상', end: 1, ack: true });
addAlarm({ c: 13 * 3600 + 42 * 60, sev: 'w', kind: 'ph_low', msg: 'pH 하한 이탈', val: '10.86 (하한 10.90)', act: 'NaOH 4.20 → 4.85 mL/min 자동 보정', res: '복귀 · 2분 10초', end: 1, ack: true });
const openAlarm = (kind) => S.alarms.find((a) => a.kind === kind && !a.end);
const logEvent = (t) => { S.log.unshift([S.clock, t]); if (S.log.length > 30) S.log.pop() };
logEvent('데모 시작 — 배치 B-0712-02 운전 중');

// ── 모의 반응기 한 걸음 ──────────────────────────────────────────────────────
function tick() {
  S.clock += DT;
  const running = S.batch.status === 'running', feeding = running && S.feed === 'run';
  if (running) S.elapsed += DT;
  // 실제 투입
  const k = (key) => feeding && S.on[key];
  S.act.metal = k('metal') ? S.set.metal + 0.03 * rnd() : 0;
  S.act.nh3 = k('nh3') ? S.set.nh3 + 0.015 * rnd() : 0;
  const naohCmd = S.set.naoh * (S.mode === 'auto' ? 1 + S.corr : 1);
  S.act.naoh = k('naoh') ? (S.fault.naoh ? 0.4 + 0.02 * rnd() : naohCmd + 0.03 * rnd()) : 0;
  // pH: NaOH 가 필요량보다 적으면 떨어진다
  const need = R.naoh * (S.fault.ph ? 1.15 : 1) * (S.act.metal / R.metal);
  const eq = need > 0.05 ? Math.max(9.4, Math.min(12.6, R.ph + 1.2 * (S.act.naoh / need - 1))) : S.ph - 0.004;
  S.ph += (eq - S.ph) * 0.13 + 0.012 * rnd();
  S.temp += ((R.temp + 0.3 + (S.fault.temp ? 2.3 : 0)) - S.temp) * 0.1 + 0.08 * rnd();
  S.rpm = running ? R.rpm + 4 * rnd() : 0;
  for (const key of ['metal', 'naoh', 'nh3']) S.tot[key] += S.act[key] * DT / 60;

  if (running) {
    const dev = S.ph - R.ph, phOut = Math.abs(dev) > R.tol;
    if (phOut) { S.outSec += DT; if (S.out.ph === null) S.out.ph = S.clock } else S.out.ph = null;
    const held = S.out.ph === null ? 0 : S.clock - S.out.ph;
    const kind = dev < 0 ? 'ph_low' : 'ph_high', other = dev < 0 ? 'ph_high' : 'ph_low';
    if (feeding) {
      if (Math.abs(dev) > R.hard) interlock('pH ' + f2(S.ph) + ' — 즉시 정지 한계(±' + R.hard + ') 초과');
      else if (held >= R.stop) interlock('pH ' + f2(S.ph) + ' — ' + Math.round(R.stop / 60) + '분 동안 미복귀');
      else if (held >= R.alarm && !openAlarm(kind)) {
        const canFix = R.auto && S.mode === 'auto';
        addAlarm({ c: S.out.ph, sev: 'w', kind, msg: dev < 0 ? 'pH 하한 이탈' : 'pH 상한 이탈', val: f2(S.ph) + ' (' + (dev < 0 ? '하한 ' + f2(R.ph - R.tol) : '상한 ' + f2(R.ph + R.tol)) + ')', act: canFix ? 'NaOH 자동 보정 시작' : '알림 · 작업자 확인 필요', res: '진행 중', base: S.set.naoh });
        logEvent('pH ' + f2(S.ph) + ' 이탈 감지 → 알람' + (canFix ? ' → NaOH 자동 보정' : ''));
        if (canFix) S.correcting = true;
        toast((dev < 0 ? 'pH 하한' : 'pH 상한') + ' 이탈 — ' + (canFix ? 'NaOH 자동 보정을 시작합니다' : '자동 보정이 꺼져 있습니다'), 'w');
      }
      // 보정: 벗어난 만큼 조금씩 더하고 한도에서 자른다
      if (S.correcting && R.auto && S.mode === 'auto') {
        S.corr = Math.max(-R.maxc / 100, Math.min(R.maxc / 100, S.corr + 0.3 * (R.ph - S.ph)));
        const a = openAlarm('ph_low') || openAlarm('ph_high');
        if (a) a.act = 'NaOH ' + f2(a.base) + ' → ' + f2(S.set.naoh * (1 + S.corr)) + ' mL/min 자동 보정';
        if (!phOut && Math.abs(S.corr) < 0.01 && !a) { S.correcting = false; S.corr = 0 }
      }
    }
    for (const kk of [kind, other]) { const a = openAlarm(kk); if (a && !phOut && Math.abs(dev) < R.tol * 0.8) { a.end = 1; const d = S.clock - a.c; a.res = '복귀 · ' + Math.floor(d / 60) + '분 ' + (d % 60) + '초'; logEvent('pH ' + f2(S.ph) + ' — 범위 복귀'); toast('pH 가 범위로 돌아왔습니다 (' + f2(S.ph) + ')', 'ok') } }
    // NaOH 토출
    const exp = S.set.naoh * (S.mode === 'auto' ? 1 + S.corr : 1), bad = feeding && S.on.naoh && Math.abs(S.act.naoh - exp) / exp > 0.3;
    if (bad) { if (S.out.naoh === null) S.out.naoh = S.clock } else S.out.naoh = null;
    if (bad && S.clock - S.out.naoh >= R.alarm && !openAlarm('naoh')) { addAlarm({ c: S.out.naoh, sev: 'c', kind: 'naoh', msg: 'NaOH 펌프 토출 불량', val: f2(S.act.naoh) + ' mL/min (설정 ' + f2(exp) + ')', act: '알림 · 펌프 점검 요청', res: '진행 중' }); logEvent('NaOH 토출 불량 감지 (' + f2(S.act.naoh) + ' mL/min)'); toast('NaOH 펌프 토출 불량 — 설정 대비 크게 부족합니다', 'c') }
    const an = openAlarm('naoh'); if (an && !S.fault.naoh && feeding && !bad) { an.end = 1; an.res = '복귀' }
    // 온도
    const tOut = Math.abs(S.temp - R.temp) > R.ttol;
    if (tOut) { if (S.out.temp === null) S.out.temp = S.clock } else S.out.temp = null;
    if (tOut && S.clock - S.out.temp >= R.alarm && !openAlarm('temp')) { addAlarm({ c: S.out.temp, sev: 'w', kind: 'temp', msg: '온도 편차', val: f1(S.temp) + ' ℃ (상한 ' + f1(R.temp + R.ttol) + ')', act: '알림 · 순환기 점검', res: '진행 중' }); logEvent('온도 ' + f1(S.temp) + ' ℃ — 범위 이탈'); toast('반응 온도가 범위를 벗어났습니다 (' + f1(S.temp) + ' ℃)', 'w') }
    const at = openAlarm('temp'); if (at && !tOut) { at.end = 1; at.res = '복귀'; logEvent('온도 범위 복귀') }
  }
  S.hist.push({ c: S.clock, ph: S.ph, temp: S.temp, rpm: S.rpm, metal: S.act.metal, naoh: S.act.naoh, nh3: S.act.nh3 }); if (S.hist.length > N) S.hist.shift();
  if (S.fault.offline) S.buffered += 1; else S.lastRx = S.clock;
  render();
}
function interlock(why) {
  if (!R.autostop) { if (!openAlarm('nostop')) { addAlarm({ c: S.clock, sev: 'c', kind: 'nostop', msg: '정지 조건 도달 — 자동 정지 꺼짐', val: why, act: '알림 · 작업자 판단', res: '진행 중' }); toast('정지 조건에 도달했지만 자동 정지가 꺼져 있습니다', 'c') } return }
  stopFeed('인터록 — ' + why, 'interlock'); }
function stopFeed(why, reason) {
  if (S.feed === 'stop') return; S.feed = 'stop'; S.stopReason = reason; S.correcting = false; S.corr = 0;
  for (const a of S.alarms) if (!a.end && (a.kind === 'ph_low' || a.kind === 'ph_high')) { a.end = 1; a.res = '미복귀' }
  addAlarm({ c: S.clock, sev: 'c', kind: 'stop', msg: reason === 'interlock' ? '투입 정지(인터록)' : reason === 'remote' ? '투입 정지(웹 원격)' : '투입 정지(현장 조작)', val: why, act: '금속염 · NaOH · 암모니아 투입 정지, 교반·온도 유지', res: '정지 중' });
  logEvent('원료 투입 정지 — ' + why); toast('원료 투입을 정지했습니다 — ' + why, 'c'); if (hmiScreen === 'main' || hmiScreen === 'confirm') hmiScreen = 'main';
}
function resumeFeed() {
  if (S.fault.naoh) { toast('NaOH 토출이 아직 불량입니다 — [펌프 시험]으로 확인하거나 고장을 해제하세요', 'c'); return }
  S.feed = 'run'; S.stopReason = null; S.out.ph = null; S.corr = 0; S.correcting = Math.abs(S.ph - R.ph) > R.tol; for (const kk of ['metal', 'naoh', 'nh3']) S.on[kk] = true;
  const a = openAlarm('stop'); if (a) { a.end = 1; a.res = '재개 ' + hhmm(S.clock) }
  logEvent('원료 투입 재개'); toast('원료 투입을 재개했습니다', 'ok');
}
function abortBatch() { const a = openAlarm('stop'); if (a) { a.end = 1; a.res = '배치 중단' } for (const x of S.alarms) if (!x.end) { x.end = 1; x.res = '배치 종료' }
  PAST.unshift([S.batch.no, R.name + ' v' + R.ver, '07-12 ' + hhmm(S.batch.start), dur(S.elapsed), 'c', '중단·폐기', Math.round(S.outSec / 60) + '분', S.alarms.filter((x) => x.sev !== 'i').length, nf(S.tot.metal + S.tot.naoh + S.tot.nh3), 'c', '폐기']);
  S.batch.status = 'idle'; S.feed = 'stop'; logEvent('배치 ' + S.batch.no + ' 중단'); toast('배치를 중단했습니다. 기록은 배치 이력에 남습니다', 'c'); hmiScreen = 'main' }
function startBatch() { S.seq += 1; S.batch = { no: 'B-0712-0' + S.seq, status: 'running', start: S.clock }; S.elapsed = 0; S.feed = 'run'; S.stopReason = null; S.tot = { metal: 0, naoh: 0, nh3: 0 }; S.outSec = 0; S.corr = 0; S.correcting = false; S.mode = 'auto'; S.set = { metal: R.metal, naoh: R.naoh, nh3: R.nh3 }; S.on = { metal: true, naoh: true, nh3: true }; S.out = { ph: null, temp: null, naoh: null };
  addAlarm({ c: S.clock, sev: 'i', kind: 'start', msg: '배치 ' + S.batch.no + ' 시작', val: '레시피 ' + R.name + ' v' + R.ver, act: '—', res: '운전', end: 1, ack: true }); logEvent('배치 ' + S.batch.no + ' 시작'); toast('배치 ' + S.batch.no + ' 을 시작했습니다', 'ok'); hmiScreen = 'main' }
const PAST = [['B-0711-01', 'NCM811-A v7', '07-11 08:05', '20:04', 'ok', '정상 완료', '0분', 0, '12,352', 'ok', '적합'], ['B-0709-02', 'NCM811-A v6', '07-09 13:10', '20:02', 'ok', '정상 완료', '4분', 2, '12,371', 'ok', '적합'], ['B-0708-01', 'NCM622-B v4', '07-08 08:00', '18:01', 'ok', '정상 완료', '1분', 1, '11,105', 'ok', '적합'], ['B-0705-01', 'NCM811-A v6', '07-05 08:12', '11:36', 'c', '중단·폐기', '18분', 4, '7,020', 'c', '폐기'], ['B-0703-02', 'NCM811-A v6', '07-03 09:00', '20:00', 'ok', '정상 완료', '0분', 0, '12,340', 'ok', '적합'], ['B-0702-01', 'NCM523-C v2', '07-02 08:20', '16:03', 'w', '보정 후 완료', '9분', 3, '9,884', 'w', '조건부']];

// 상태 한 줄 요약
function status() {
  if (S.batch.status !== 'running') return { k: 'idle', t: '대기 — 배치 없음' };
  if (S.feed === 'stop') return { k: 'c', t: '투입 정지' };
  const open = S.alarms.filter((a) => !a.end);
  if (open.some((a) => a.sev === 'c')) return { k: 'c', t: '위험' };
  if (open.length) return { k: 'w', t: S.correcting ? '주의 · 보정 중' : '주의' };
  return { k: 'ok', t: '운전 중 · 정상' };
}

// ── 그래프 ───────────────────────────────────────────────────────────────────
function lc(o) { // o:{w,h,dark,series:[{d,c,min,max,sw}],band:[lo,hi],ticks,xt,right}
  const L = 44, Rr = o.right ? 40 : 12, T = 8, B = o.xt ? 22 : 8, W = o.w, H = o.h, s0 = o.series[0], n = s0.d.length;
  const x = (i) => L + (W - L - Rr) * i / (n - 1), y = (s, v) => T + (H - T - B) * (s.max - Math.max(s.min, Math.min(s.max, v))) / (s.max - s.min);
  const grid = o.dark ? '#26375A' : '#E6EBF3', txt = o.dark ? '#7D8BA3' : '#6B7A91';
  let g = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" style="width:100%;height:100%;display:block">`;
  (o.ticks || []).forEach((v) => { g += `<line x1="${L}" x2="${W - Rr}" y1="${y(s0, v)}" y2="${y(s0, v)}" stroke="${grid}"/><text x="${L - 6}" y="${y(s0, v) + 4}" text-anchor="end" font-size="11.5" fill="${txt}">${v}</text>` });
  if (o.right) o.right.ticks.forEach((v) => { g += `<text x="${W - Rr + 6}" y="${y(o.series[1], v) + 4}" font-size="11.5" fill="${o.series[1].c}">${v}</text>` });
  if (o.band) g += `<rect x="${L}" y="${y(s0, o.band[1])}" width="${W - L - Rr}" height="${y(s0, o.band[0]) - y(s0, o.band[1])}" fill="${o.dark ? '#3DD68C' : '#0E7A45'}" opacity=".12"/>`;
  (o.xt || []).forEach((t, k, a) => { g += `<text x="${L + (W - L - Rr) * k / (a.length - 1)}" y="${H - 5}" text-anchor="${k === 0 ? 'start' : k === a.length - 1 ? 'end' : 'middle'}" font-size="11.5" fill="${txt}">${t}</text>` });
  o.series.slice().reverse().forEach((s) => { g += `<path d="${s.d.map((v, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(s, v).toFixed(1)).join('')}" fill="none" stroke="${s.c}" stroke-width="${s.sw || 2}" vector-effect="non-scaling-stroke"/>` });
  return g + '</svg>';
}
const col = (k) => S.hist.map((p) => p[k]);
const xts = (n = 6) => { const a = S.hist[0].c, b = S.hist[S.hist.length - 1].c; return Array.from({ length: n + 1 }, (_, i) => hhmm(a + (b - a) * i / n)) };
const phBand = () => [R.ph - R.tol, R.ph + R.tol];
const phTicks = () => [R.ph - 0.2, R.ph - 0.1, R.ph, R.ph + 0.1, R.ph + 0.2].map((v) => +v.toFixed(1));

// ── 웹 화면 ──────────────────────────────────────────────────────────────────
let webScreen = 'dash', alarmFilter = 'all', reportOf = null;
const NAV = [['dash', '반응기 현황'], ['trend', '실시간 트렌드'], ['recipe', '레시피 관리'], ['batches', '배치 이력'], ['alarms', '알람·조치 내역'], ['kpi', 'KPI 리포트'], ['waste', '폐수처리 연계'], ['settings', '설정']];
const B = (cls, t) => `<span class="b ${cls}">${t}</span>`;
const sevB = { i: B('i', '정보'), w: B('w', '주의'), c: B('c', '위험') };
const resB = (a) => B(!a.end ? (a.sev === 'c' ? 'c' : 'w') : /미복귀|중단|정지/.test(a.res) ? 'c' : 'ok', a.res);
const head = (t, sub, right = '') => `<header><div><h1>${t}</h1><div class="sub">${sub}</div></div><div class="sp">${right}</div></header>`;
const offlineBar = () => S.fault.offline ? `<div class="card" style="flex-direction:row;gap:12px;align-items:center;padding:10px 16px;border-color:#E0A62E;background:#FFF8E8;font-size:14px"><b style="color:#9A5B00">장비 연결 끊김</b><span>마지막 수신 ${hhmm(S.lastRx, 1)} · 화면의 값은 그 시각의 것입니다. 장비는 단독으로 감시·보정·정지를 계속하고, 연결되면 보관한 ${S.buffered}건을 이어서 올립니다.</span></div>` : '';
const V = {};
V.dash = (ws) => { const st = status(), run = S.batch.status === 'running', p = ws.cur;
  const okPh = Math.abs(p.ph - R.ph) <= R.tol, okT = Math.abs(p.temp - R.temp) <= R.ttol;
  const kp = (t, v, u, s, ok) => `<div class="kpi"${ok === false ? ' style="border-color:#E0A62E;background:#FFF8E8"' : ''}><h2>${t} ${ok === undefined ? '' : ok ? '<em>✓ 정상</em>' : '<em style="color:#9A5B00">▲ 이탈</em>'}</h2><div class="v"${ok === false ? ' style="color:#9A5B00"' : ''}>${v}<small>${u}</small></div><div class="s">${s}</div></div>`;
  const total = S.tot.metal + S.tot.naoh + S.tot.nh3, plan = (R.metal + R.naoh + R.nh3) * S.elapsed / 60;
  const chip = `<span class="chip" style="background:${st.k === 'ok' ? '#0E7A4514' : st.k === 'idle' ? '#E8EDF5' : st.k === 'w' ? '#F5A52426' : '#C42B2B14'};color:${st.k === 'ok' ? '#0E7A45' : st.k === 'idle' ? '#42526B' : st.k === 'w' ? '#9A5B00' : '#C42B2B'};border:1px solid currentColor"><i style="width:8px;height:8px;border-radius:50%;background:currentColor"></i>${st.t}</span>`;
  const pump = (y, name, key, extra) => { const on = S.act[key] > 0.05; return `<g transform="translate(8,${y})"><rect width="124" height="70" rx="10" fill="#fff" stroke="${key === 'naoh' ? '#22A5C4' : '#D5DDEA'}" stroke-width="${key === 'naoh' ? 2 : 1.5}"/><circle cx="18" cy="20" r="6" fill="${on ? (key === 'naoh' && S.fault.naoh ? '#C42B2B' : '#0E7A45') : '#B8C2D2'}"/><text x="32" y="24" font-weight="800" fill="#0B1A33">${name}</text><text x="12" y="46" font-size="17" font-weight="800" fill="#0B1A33">${f2(p[key])}<tspan font-size="11" fill="#6B7A91"> mL/min</tspan></text><text x="12" y="62" fill="${extra ? '#0A5F86' : '#6B7A91'}" font-size="11" ${extra ? 'font-weight="700"' : ''}>${extra || '누적 ' + nf(S.tot[key]) + ' mL'}</text></g>` };
  return head(`반응기 R-01 <span style="font-weight:500;color:var(--t2);font-size:18px">· 5 L 전구체 공침반응기</span>`,
    run ? `배치 ${S.batch.no} · 레시피 ${R.name} v${R.ver} (pH ${f2(R.ph)} ± ${f2(R.tol)} / ${R.temp} ℃ / ${R.rpm} rpm) · 시작 ${hhmm(S.batch.start)}` : '도는 배치가 없습니다 — 현장 터치 화면에서 레시피를 골라 시작합니다',
    chip + (run && S.feed === 'run' ? `<span class="btn d" data-act="remote-stop">원격 투입 정지</span>` : run ? `<span class="btn" data-act="need-site">재개는 현장에서만</span>` : '')) + offlineBar() +
  `<div class="kpis">${kp('pH', f2(p.ph), '', `목표 ${f2(R.ph)} ± ${f2(R.tol)} · 이탈 누적 ${Math.round(S.outSec / 60)}분`, run ? okPh : undefined)}${kp('반응 온도', f1(p.temp), '℃', `목표 ${f1(R.temp)} ± ${f1(R.ttol)}`, run ? okT : undefined)}${kp('교반 속도', Math.round(p.rpm), 'rpm', `설정 ${R.rpm} · 편차 ±${R.rtol}`, run ? true : undefined)}${kp('누적 투입량', nf(total), 'mL', run && plan > 0 ? `계획 대비 ${(total - plan) / plan * 100 >= 0 ? '+' : ''}${((total - plan) / plan * 100).toFixed(1)} %` : '—')}${kp('경과 / 전체', dur(S.elapsed), '/ 20:00', `진행 ${Math.round(S.elapsed / 720)} %`)}</div>
  <div class="mid"><div class="card"><h3>pH · NaOH 투입량 실시간 트렌드 <small>최근 1시간 · 1초마다 갱신(10배속)</small><div class="lg"><span><i style="background:#0F3B78"></i>pH</span><span><i style="background:#22A5C4"></i>NaOH 투입(mL/min)</span><span><i style="background:#0E7A4533;height:10px"></i>목표 범위</span></div></h3>
   <div style="flex:1;min-height:0">${lc({ w: 880, h: 380, series: [{ d: ws.col.ph, c: '#0F3B78', min: R.ph - 0.3, max: R.ph + 0.3, sw: 2.6 }, { d: ws.col.naoh, c: '#22A5C4', min: 0, max: 8, sw: 1.8 }], band: phBand(), ticks: phTicks(), xt: ws.xt, right: { ticks: [2, 4, 6] } })}</div></div>
   <div class="card"><h3>반응기 상태도</h3><svg viewBox="0 0 400 380" style="width:100%;flex:1"><defs><linearGradient id="liq" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7FD3E8"/><stop offset="1" stop-color="#2E8FB3"/></linearGradient><marker id="ar" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="#42526B"/></marker></defs>
    <rect x="205" y="120" width="130" height="190" rx="18" fill="#EEF2F8" stroke="#8795AB" stroke-width="2.5"/><path d="M207 190h126v102a16 16 0 0 1-16 16H223a16 16 0 0 1-16-16z" fill="url(#liq)" opacity=".85"/><rect x="197" y="108" width="146" height="16" rx="5" fill="#8795AB"/><rect x="256" y="58" width="28" height="50" rx="5" fill="#1b2a44"/>
    <text x="270" y="50" text-anchor="middle" font-size="12" font-weight="700" fill="${run ? '#0E7A45' : '#6B7A91'}">교반 ${Math.round(p.rpm)} rpm</text><path d="M270 108v160M248 268h44M252 240h36" stroke="#42526B" stroke-width="3" stroke-linecap="round"/>
    <rect x="343" y="150" width="54" height="42" rx="7" fill="#fff" stroke="${okPh || !run ? '#D5DDEA' : '#E0A62E'}" stroke-width="${okPh || !run ? 1 : 2}"/><text x="370" y="167" text-anchor="middle" font-size="11" fill="#6B7A91">pH</text><text x="370" y="184" text-anchor="middle" font-size="15" font-weight="800" fill="${okPh || !run ? '#0B1A33' : '#9A5B00'}">${f2(p.ph)}</text>
    <rect x="343" y="200" width="54" height="42" rx="7" fill="#fff" stroke="#D5DDEA"/><text x="370" y="217" text-anchor="middle" font-size="11" fill="#6B7A91">온도</text><text x="370" y="234" text-anchor="middle" font-size="15" font-weight="800" fill="#0B1A33">${f1(p.temp)}℃</text>
    <g font-size="12">${pump(62, '금속염 펌프', 'metal')}${pump(150, 'NaOH 펌프', 'naoh', S.fault.naoh && S.feed === 'run' ? '토출 불량' : S.correcting ? 'pH 자동 보정 중' : 'pH 자동 보정 연동')}${pump(238, '암모니아 펌프', 'nh3')}</g>
    <path d="M132 97h56v40h16" stroke="#42526B" stroke-width="2.5" fill="none" marker-end="url(#ar)"/><path d="M132 185h70" stroke="#22A5C4" stroke-width="2.5" fill="none" marker-end="url(#ar)"/><path d="M132 273h56v-40h16" stroke="#42526B" stroke-width="2.5" fill="none" marker-end="url(#ar)"/></svg></div></div>
  <div class="low"><div class="card"><h3>알람·조치 내역 <small>감지 → 알람 → 보정 → (미복귀 시) 정지</small><span class="btn" style="margin-left:auto;padding:4px 10px;font-size:12.5px" data-go="alarms">전체 보기 ›</span></h3>
    <table><tr><th>시각</th><th>구분</th><th>내용</th><th>자동 조치</th><th>결과</th></tr>${S.alarms.slice(0, 4).map((a) => `<tr><td>${hhmm(a.c, 1)}</td><td>${sevB[a.sev]}</td><td><b>${a.msg}</b> — ${a.val}</td><td>${a.act}</td><td>${B(!a.end ? (a.sev === 'c' ? 'c' : 'w') : /미복귀|중단|정지/.test(a.res) ? 'c' : 'ok', a.res.split(' · ')[0])}</td></tr>`).join('')}</table></div>
   <div class="card"><h3>원료별 투입 현황</h3><table><tr><th>원료</th><th class="n">현재</th><th class="n">누적</th><th>상태</th></tr>
    ${[['금속염 용액 (Ni·Co·Mn)', 'metal'], ['NaOH', 'naoh'], ['암모니아수 (NH₄OH)', 'nh3']].map(([n, key]) => `<tr><td>${n}</td><td class="n">${f2(p[key])} mL/min</td><td class="n">${nf(S.tot[key])} mL</td><td>${S.act[key] < 0.05 ? B('g', '정지') : key === 'naoh' && S.fault.naoh ? B('c', '토출 불량') : key === 'naoh' && S.correcting ? B('w', '보정 중') : B('ok', '정상')}</td></tr>`).join('')}</table>
    <div style="margin-top:auto;font-size:12.5px;color:var(--t3)">※ 모의 데이터입니다. 아래 [상황 만들어 보기]로 이상을 일으켜 보세요.</div></div></div>` };
V.trend = (ws) => { const p = ws.cur, row = (t, val, leg, body, st) => `<div class="card" style="flex:1;min-height:0;padding:10px 14px"><h3 style="margin-bottom:2px">${t}<small>${leg}</small><span class="r"><b style="color:var(--tx);font-size:15px">${val}</b>${st}</span></h3><div class="grow">${body}</div></div>`;
  const ok = (c) => c ? B('ok', '정상') : B('w', '이탈');
  return head('실시간 트렌드', `반응기 R-01 · 배치 ${S.batch.no} · 레시피 ${R.name} v${R.ver} · 최근 1시간 · 1초마다 갱신(10배속)`, `<div class="seg"><span class="on">1시간</span><span>6시간</span><span>배치 전체</span></div><span class="btn" data-act="export">CSV 내보내기</span>`) + offlineBar() +
   row('pH', f2(p.ph), `목표 ${f2(R.ph)} ± ${f2(R.tol)}`, lc({ w: 1280, h: 170, series: [{ d: ws.col.ph, c: '#0F3B78', min: R.ph - 0.3, max: R.ph + 0.3, sw: 2.4 }], band: phBand(), ticks: phTicks() }), ok(Math.abs(p.ph - R.ph) <= R.tol)) +
   row('반응 온도', f1(p.temp) + ' ℃', `목표 ${f1(R.temp)} ± ${f1(R.ttol)}`, lc({ w: 1280, h: 150, series: [{ d: ws.col.temp, c: '#C2571A', min: R.temp - 3, max: R.temp + 4 }], band: [R.temp - R.ttol, R.temp + R.ttol], ticks: [R.temp - 2, R.temp, R.temp + 2] }), ok(Math.abs(p.temp - R.temp) <= R.ttol)) +
   row('교반 속도', Math.round(p.rpm) + ' rpm', `설정 ${R.rpm} ± ${R.rtol}`, lc({ w: 1280, h: 130, series: [{ d: ws.col.rpm, c: '#6B4FBB', min: R.rpm - 30, max: R.rpm + 30 }], band: [R.rpm - R.rtol, R.rpm + R.rtol], ticks: [R.rpm - 20, R.rpm, R.rpm + 20] }), ok(true)) +
   row('원료 투입량 (mL/min)', '합계 ' + f2(p.metal + p.naoh + p.nh3), '<span style="color:#0B1A33">■ 금속염</span> <span style="color:#22A5C4">■ NaOH</span> <span style="color:#0E7A45">■ 암모니아</span>', lc({ w: 1280, h: 170, series: [{ d: ws.col.metal, c: '#0B1A33', min: 0, max: 7 }, { d: ws.col.naoh, c: '#22A5C4', min: 0, max: 7 }, { d: ws.col.nh3, c: '#0E7A45', min: 0, max: 7 }], ticks: [1, 3, 5], xt: ws.xt }), S.feed === 'stop' ? B('c', '투입 정지') : B('ok', '투입 중')) };
V.recipe = () => { const inp = (k, step, unit) => `<label class="in" style="padding:0"><input data-r="${k}" type="number" step="${step}" value="${R[k]}" style="font:inherit;font-weight:700;border:0;background:transparent;padding:8px 11px;width:100%;min-width:0;color:inherit"><small style="padding-right:11px;white-space:nowrap">${unit}</small></label>`;
  const tg = (k, t) => `<label>${t}</label><div class="tog ${R[k] ? '' : 'off'}" data-rt="${k}" role="switch" aria-checked="${R[k]}" style="cursor:pointer"></div>`;
  return head('레시피 관리', '값을 바꾸고 저장하면 버전이 올라가고, 모의 반응기의 판정 기준이 바로 바뀝니다', `<span class="btn" data-act="clone">복제</span><span class="btn p" data-act="save-recipe">저장 후 장비로 전송</span>`) +
  `<div class="row grow" style="grid-template-columns:330px 1fr 380px"><div class="card"><h3>레시피 목록 <small>4개</small></h3>
   <div class="li on"><b>${R.name} ${B('ok', '사용 중')}</b><span>pH ${f2(R.ph)} · ${R.temp} ℃ · ${R.rpm} rpm · 20 h · v${R.ver}</span></div><div class="li"><b>NCM622-B ${B('g', 'v4')}</b><span>pH 11.20 · 50 ℃ · 750 rpm · 18 h</span></div><div class="li"><b>NCM523-C ${B('g', 'v2')}</b><span>pH 11.40 · 50 ℃ · 700 rpm · 16 h</span></div><div class="li"><b>시험용 T-01 ${B('w', '검토 중')}</b><span>pH 10.80 · 55 ℃ · 900 rpm · 12 h</span></div>
   <div class="memo" style="margin-top:auto">레시피를 바꾸면 버전이 올라가고, 배치 리포트에는 그 배치에 쓰인 버전이 남습니다.</div></div>
  <div class="card"><h3>${R.name} <small>버전 ${R.ver} · 값을 눌러 고칠 수 있습니다</small></h3>
   <div class="fld" style="margin-bottom:14px"><label>목표 pH</label><div class="two">${inp('ph', 0.01, '')}${inp('tol', 0.01, '± 허용 범위')}</div><label>반응 온도</label><div class="two">${inp('temp', 0.5, '℃')}${inp('ttol', 0.1, '± ℃')}</div><label>교반 속도</label><div class="two">${inp('rpm', 10, 'rpm')}${inp('rtol', 1, '± rpm')}</div></div>
   <h3>원료별 투입 속도 <small>mL/min</small></h3><div class="fld" style="margin-bottom:14px"><label>금속염 용액</label>${inp('metal', 0.1, 'mL/min · 정량')}<label>NaOH</label>${inp('naoh', 0.1, 'mL/min · pH 연동 보정')}<label>암모니아수</label>${inp('nh3', 0.1, 'mL/min · 정량')}</div>
   <h3>이상 시 대응 시간 <small>초 (데모는 10배속)</small></h3><div class="fld"><label>알람까지</label>${inp('alarm', 10, '초 계속 벗어나면')}<label>미복귀 정지</label>${inp('stop', 30, '초 안에 복귀 못 하면')}<label>즉시 정지 한계</label>${inp('hard', 0.05, '± pH')}<label>보정 한도</label>${inp('maxc', 5, '± %')}</div>
   <div class="memo" style="margin-top:auto">※ 값은 제안용 예시입니다. 실제 레시피는 귀사 조건으로 입력합니다.</div></div>
  <div class="card"><h3>이상 시 대응 (인터록)</h3><div class="tl"><p class="w"><b>① 알람</b> — pH가 허용 범위를 <b>${R.alarm}초</b> 이상 벗어나면</p><p class="w"><b>② 자동 보정</b> — NaOH 투입량을 최대 <b>± ${R.maxc} %</b> 까지</p><p><b>③ 투입 정지</b> — <b>${Math.round(R.stop / 60 * 10) / 10}분</b> 안에 복귀하지 않으면</p><p><b>④ 즉시 정지</b> — pH ± ${R.hard} 초과</p></div>
   <div class="fld" style="grid-template-columns:1fr auto;margin-top:6px">${tg('auto', 'pH 자동 보정')}${tg('autostop', '미복귀 시 자동 정지')}</div>
   <h3 style="margin-top:18px">변경 이력</h3><table>${R.hist.map((h) => `<tr><td><b>${h[0]}</b> ${h[1]}</td><td>${h[2]}</td></tr>`).join('')}</table></div></div>` };
V.batches = () => { const run = S.batch.status === 'running';
  const cur = run ? [[S.batch.no, R.name + ' v' + R.ver, '07-12 ' + hhmm(S.batch.start), dur(S.elapsed), S.feed === 'stop' ? 'c' : 'i', S.feed === 'stop' ? '투입 정지' : '운전 중', Math.round(S.outSec / 60) + '분', S.alarms.filter((a) => a.sev !== 'i').length, nf(S.tot.metal + S.tot.naoh + S.tot.nh3), 'g', '—']] : [];
  const rows = cur.concat(PAST), disc = rows.filter((r) => r[10] === '폐기').length;
  return head('배치 이력', '배치마다 운전조건 · 사용량 · 이상 및 조치 내역이 자동으로 남습니다', `<div class="seg"><span>이번 주</span><span class="on">최근 30일</span></div><span class="btn" data-act="export">엑셀 내보내기</span>`) +
  `<div class="row" style="grid-template-columns:repeat(4,1fr)"><div class="card kpi"><div class="k">배치 수</div><div class="v">${rows.length}<small>건</small></div><div class="s">${run ? '운전 중 1 · ' : ''}폐기 ${disc}</div></div><div class="card kpi"><div class="k">폐기 배치 비율</div><div class="v">${(disc / Math.max(1, rows.length - cur.length) * 100).toFixed(1)}<small>%</small></div><div class="s">끝난 배치 기준</div></div><div class="card kpi"><div class="k">이 배치 pH 이탈</div><div class="v">${Math.round(S.outSec / 60)}<small>분</small></div><div class="s">범위 밖에 있던 누적 시간</div></div><div class="card kpi"><div class="k">이 배치 알람</div><div class="v">${S.alarms.filter((a) => a.sev !== 'i').length}<small>건</small></div><div class="s">열려 있음 ${S.alarms.filter((a) => !a.end).length}</div></div></div>
  <div class="card grow"><h3>배치 목록 <small>행을 누르면 배치 리포트가 열립니다</small></h3><table><tr><th>배치 번호</th><th>레시피</th><th>시작</th><th>운전 시간</th><th>상태</th><th class="n">pH 이탈</th><th class="n">알람</th><th class="n">총 투입량(mL)</th><th>판정</th><th></th></tr>
  ${rows.map((r) => `<tr data-report="${r[0]}" style="cursor:pointer"><td><b>${r[0]}</b></td><td>${r[1]}</td><td>${r[2]}</td><td>${r[3]}</td><td>${B(r[4], r[5])}</td><td class="n">${r[6]}</td><td class="n">${r[7]}</td><td class="n">${r[8]}</td><td>${B(r[9], r[10])}</td><td style="color:var(--brand);font-weight:700">리포트 ›</td></tr>`).join('')}</table><div class="memo" style="margin-top:auto">※ 맨 위 줄이 지금 도는 모의 배치이고, 나머지는 예시 데이터입니다.</div></div>` };
V.report = (ws) => { if (reportOf !== S.batch.no || S.batch.status !== 'running') return WEB.report().replace('<span class="btn">‹ 목록</span>', '<span class="btn" data-go="batches">‹ 목록</span>').replace(/B-0711-01/g, reportOf || 'B-0711-01');
  const ph = ws.col.ph, avg = ph.reduce((a, b) => a + b, 0) / ph.length, tot = S.tot.metal + S.tot.naoh + S.tot.nh3, mine = S.alarms.filter((a) => a.c >= S.batch.start).slice().reverse();
  return head(`배치 리포트 · ${S.batch.no}`, `${R.name} v${R.ver} · 07-12 ${hhmm(S.batch.start)} 시작 · 운전 중(${dur(S.elapsed)} 경과) · 반응기 R-01`, B('i', '운전 중 — 끝나면 판정이 붙습니다') + `<span class="btn" data-go="batches">‹ 목록</span><span class="btn p" data-act="export">PDF 내보내기</span>`) +
  `<div class="row" style="grid-template-columns:repeat(5,1fr)"><div class="card kpi"><div class="k">최근 1시간 평균 pH</div><div class="v">${f2(avg)}</div><div class="s">범위 ${f2(Math.min(...ph))} – ${f2(Math.max(...ph))}</div></div><div class="card kpi"><div class="k">pH 이탈 누적</div><div class="v">${Math.round(S.outSec / 60)}<small>분</small></div><div class="s">경과 ${dur(S.elapsed)} 중</div></div><div class="card kpi"><div class="k">현재 온도</div><div class="v">${f1(ws.cur.temp)}<small>℃</small></div><div class="s">목표 ${f1(R.temp)} ± ${f1(R.ttol)}</div></div><div class="card kpi"><div class="k">총 투입량</div><div class="v">${nf(tot)}<small>mL</small></div><div class="s">금속염 ${nf(S.tot.metal)} · NaOH ${nf(S.tot.naoh)}</div></div><div class="card kpi"><div class="k">알람 / 인터록</div><div class="v">${mine.filter((a) => a.sev !== 'i').length}<small>건</small></div><div class="s">투입 정지 ${mine.filter((a) => a.kind === 'stop').length}회</div></div></div>
  <div class="row grow" style="grid-template-columns:1fr 420px"><div class="card"><h3>운전 곡선 <small>최근 1시간</small></h3><div class="grow">${lc({ w: 880, h: 300, series: [{ d: ph, c: '#0F3B78', min: R.ph - 0.3, max: R.ph + 0.3, sw: 2.2 }], band: phBand(), ticks: phTicks(), xt: ws.xt })}</div></div>
  <div class="card"><h3>운전 일지 <small>자동 기록</small></h3><div class="tl" style="overflow:hidden">${mine.slice(-9).map((a) => `<p class="${a.sev === 'i' ? 'o' : 'w'}"><b>${hhmm(a.c, 1)}</b> ${a.msg}<small>${a.val} · ${a.act} · ${a.res}</small></p>`).join('')}</div></div></div>` };
V.alarms = () => { const list = S.alarms.filter((a) => alarmFilter === 'all' || a.sev === alarmFilter), un = S.alarms.filter((a) => !a.ack).length;
  const seg = [['all', '전체'], ['c', '위험'], ['w', '주의'], ['i', '정보']].map(([k, t]) => `<span class="${alarmFilter === k ? 'on' : ''}" data-filter="${k}" style="cursor:pointer">${t}</span>`).join('');
  return head('알람·조치 내역', '감지 → 알람 → 보정 → (미복귀 시) 정지. 무슨 일이 있었고 어떻게 조치됐는지 전부 남습니다', `<div class="seg">${seg}</div>${un ? `<span class="btn p" data-act="ack-all">미확인 ${un}건 모두 확인</span>` : ''}<span class="btn" data-act="export">엑셀 내보내기</span>`) +
  `<div class="row grow" style="grid-template-columns:1fr 360px"><div class="card"><h3>내역 <small>이 배치 · ${list.length}건</small>${un ? `<span class="r">${B('w', '미확인 ' + un)}</span>` : ''}</h3><table><tr><th>발생 시각</th><th>등급</th><th>내용</th><th>감지 값</th><th>조치</th><th>결과</th><th>확인</th></tr>
   ${list.slice(0, 13).map((a) => `<tr class="${a.end ? '' : 'sel'}"><td>${hhmm(a.c, 1)}</td><td>${sevB[a.sev]}</td><td><b>${a.msg}</b></td><td style="white-space:normal">${a.val}</td><td style="white-space:normal">${a.act}</td><td>${resB(a)}</td><td>${a.ack ? '<span style="color:var(--t3)">확인됨</span>' : `<span class="btn" style="padding:3px 9px;font-size:12.5px" data-ack="${a.id}">확인</span>`}</td></tr>`).join('')}</table><div class="memo" style="margin-top:auto">아래 [상황 만들어 보기]에서 이상을 일으키면 여기에 줄이 생깁니다.</div></div>
  <div style="display:flex;flex-direction:column;gap:14px;min-height:0"><div class="card"><h3>종류별 건수 <small>이 배치</small></h3>${[['pH 이탈', (a) => /^ph_/.test(a.kind), '#E0A62E'], ['투입·펌프', (a) => a.kind === 'naoh' || a.kind === 'feed', '#22A5C4'], ['온도', (a) => a.kind === 'temp', '#C2571A'], ['투입 정지', (a) => a.kind === 'stop', '#C42B2B']].map(([t, fn, c]) => { const n = S.alarms.filter(fn).length; return `<div style="display:grid;grid-template-columns:96px 1fr 28px;gap:8px;align-items:center;font-size:13.5px;margin-bottom:9px"><span>${t}</span><div class="bar"><i style="width:${Math.min(100, n * 20)}%;background:${c}"></i></div><b style="text-align:right">${n}</b></div>` }).join('')}</div>
   <div class="card grow"><h3>알림 받는 사람</h3><table><tr><td><b>안○○</b> 대표</td><td>위험 · 주의</td><td>문자 · 웹</td></tr><tr><td><b>김○○</b> 작업자</td><td>전체</td><td>현장 화면 · 문자</td></tr><tr><td><b>야간 당직</b></td><td>위험만</td><td>문자</td></tr></table><div class="memo" style="margin-top:auto">데모에서는 문자를 보내지 않습니다.</div></div></div></div>` };
for (const k of ['kpi', 'waste', 'settings']) V[k] = () => WEB[k]();

const rw = document.getElementById('host-web').attachShadow({ mode: 'open' });
rw.innerHTML = `<style>${WEB_CSS}</style><div class="app"><aside>${LOGO_WEB}<nav id="nav"></nav><div class="foot" id="wfoot"></div></aside><main id="main"></main></div>`;
const LIVE_WEB = new Set(['dash', 'trend', 'batches', 'alarms', 'report']);
let WS = null;
function snap() { WS = { cur: S.hist[S.hist.length - 1], col: { ph: col('ph'), temp: col('temp'), rpm: col('rpm'), metal: col('metal'), naoh: col('naoh'), nh3: col('nh3') }, xt: xts() } }
function drawWeb(force) {
  if (!S.fault.offline || !WS) snap();
  rw.getElementById('wfoot').innerHTML = S.fault.offline ? `<span style="color:#FFB020">장비 R-01 연결 끊김</span><br>마지막 수신 ${hhmm(S.lastRx, 1)}` : `장비 R-01 연결됨 · 1초 주기<br>마지막 수신 ${hhmm(S.clock, 1)}`;
  const key = webScreen === 'report' ? 'batches' : webScreen, un = S.alarms.filter((a) => !a.ack).length;
  rw.getElementById('nav').innerHTML = NAV.map(([k, t]) => `<a data-go="${k}" class="${k === key ? 'on' : ''}">${t}${k === 'alarms' && un ? ` <em>${un}</em>` : ''}</a>`).join('');
  if (!force && !LIVE_WEB.has(webScreen)) return; // 입력 중인 화면은 건드리지 않는다
  const m = rw.getElementById('main');
  m.style.cssText = webScreen === 'dash' ? 'display:grid;grid-template-rows:auto ' + (S.fault.offline ? 'auto ' : '') + 'auto 1fr auto;gap:14px' : '';
  m.innerHTML = V[webScreen](WS);
}
const goWeb = (s) => { webScreen = s; drawWeb(true) };
rw.addEventListener('pointerdown', (e) => { const t = e.target;
  const go = t.closest('[data-go]'); if (go) return goWeb(go.dataset.go);
  const rep = t.closest('[data-report]'); if (rep) { reportOf = rep.dataset.report; return goWeb('report') }
  const fl = t.closest('[data-filter]'); if (fl) { alarmFilter = fl.dataset.filter; return drawWeb(true) }
  const ak = t.closest('[data-ack]'); if (ak) { const a = S.alarms.find((x) => x.id === +ak.dataset.ack); if (a) a.ack = true; toast('알람을 확인 처리했습니다', 'ok'); return drawWeb(true) }
  const rt = t.closest('[data-rt]'); if (rt) { R[rt.dataset.rt] = !R[rt.dataset.rt]; toast((rt.dataset.rt === 'auto' ? 'pH 자동 보정' : '미복귀 시 자동 정지') + (R[rt.dataset.rt] ? ' 켬' : ' 끔') + ' — 모의 반응기에 바로 적용됩니다', R[rt.dataset.rt] ? 'ok' : 'w'); return drawWeb(true) }
  const act = t.closest('[data-act]'); if (act) { const a = act.dataset.act;
    if (a === 'remote-stop') stopFeed('웹에서 원격 정지', 'remote');
    else if (a === 'need-site') toast('정지 뒤 재개는 현장 터치 화면에서만 할 수 있습니다 — [현장 터치 화면] 탭에서 [투입 재개]를 누르세요', 'w');
    else if (a === 'ack-all') { S.alarms.forEach((x) => { x.ack = true }); toast('미확인 알람을 모두 확인했습니다', 'ok') }
    else if (a === 'save-recipe') saveRecipe();
    else toast('데모 화면이라 파일은 만들어지지 않습니다', 'i');
    return drawWeb(true) }
  const tog = t.closest('.tog'); if (tog) { tog.classList.toggle('off'); return toast('설정을 바꿨습니다 (데모에서는 저장되지 않습니다)', 'i') }
  const seg = t.closest('.seg span'); if (seg) { seg.parentNode.querySelectorAll('span').forEach((x) => x.classList.remove('on')); seg.classList.add('on'); if (/시간|전체|주|일|월|분기|전후/.test(seg.textContent)) toast('데모는 최근 1시간만 가지고 있습니다', 'i'); return }
  const b = t.closest('.btn'); if (b) toast('데모 화면이라 이 동작은 실행되지 않습니다', 'i'); });
function saveRecipe() { const changed = []; rw.querySelectorAll('[data-r]').forEach((el) => { const k = el.dataset.r, v = parseFloat(el.value); if (Number.isFinite(v) && v !== R[k]) { changed.push(k + ' ' + R[k] + ' → ' + v); R[k] = v } });
  if (!changed.length) return toast('바뀐 값이 없습니다', 'i');
  if (R.stop <= R.alarm) R.stop = R.alarm + 30;
  R.ver += 1; R.hist.unshift(['v' + R.ver, '07-12', changed.join(', ').replace(/ph /g, '목표 pH ').replace(/tol /g, '허용 범위 ').replace(/naoh /g, 'NaOH ').replace(/metal /g, '금속염 ').replace(/nh3 /g, '암모니아 ').replace(/alarm /g, '알람까지 ').replace(/stop /g, '미복귀 정지 ').replace(/hard /g, '즉시 정지 ').replace(/maxc /g, '보정 한도 ').replace(/temp /g, '온도 ').replace(/ttol /g, '온도 범위 ').replace(/rpm /g, '교반 ').replace(/rtol /g, '교반 범위 ')]); R.hist.length = Math.min(R.hist.length, 6);
  S.set = { metal: R.metal, naoh: R.naoh, nh3: R.nh3 }; logEvent('레시피 ' + R.name + ' v' + R.ver + ' 저장 · 장비로 전송'); toast('레시피 v' + R.ver + ' 저장 — 모의 반응기가 새 기준으로 판정합니다', 'ok') }

// ── 터치 화면 ────────────────────────────────────────────────────────────────
let hmiScreen = 'main';
const LOGO = '<svg viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#1E4FA8"/><path d="M7 24 16 8 25 24" fill="none" stroke="#fff" stroke-width="2.75" stroke-linecap="round" stroke-linejoin="round"/><path d="M10.8 18.6q2.6-2.2 5.2 0t5.2 0" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/><circle cx="16" cy="8" r="2.6" fill="#22C3E6"/></svg>';
const pill = () => { const st = status(); const off = S.fault.offline ? ' · 서버 끊김' : ''; return `<div class="pill ${st.k === 'ok' ? '' : st.k === 'idle' ? 'g' : st.k}"><i></i>${st.t.replace(' · 정상', '')}${off}</div>` };
const hdr = (meta) => `<div class="top">${LOGO}<div class="wm">AMP<span>공침반응기</span></div><div class="meta">${meta}</div>${pill()}<div class="clock">${hhmm(S.clock)}</div></div>`;
const meta = () => S.batch.status === 'running' ? `R-01 · 배치 ${S.batch.no} · ${R.name}` : 'R-01 · 대기';
const hb = (t, a, cls = '', st = '') => `<div class="btn ${cls}" data-h="${a}" style="${st}">${t}</div>`;
const bot = (cols, ...b) => `<div class="bot" style="grid-auto-columns:auto;grid-template-columns:${cols}">${b.join('')}</div>`;
const tgh = (c, t) => `<span class="tg ${c}">${t}</span>`;
const pumpsRow = () => `<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px">${[['금속염 펌프', 'metal'], ['NaOH 펌프', 'naoh'], ['암모니아 펌프', 'nh3']].map(([n, k]) => { const on = S.act[k] > 0.05; return `<div class="box" style="padding:8px 12px"><h2 style="color:var(--txt-d);font-weight:700">${n} ${!on ? tgh('w', '정지') : k === 'naoh' && S.fault.naoh ? tgh('c', '토출 불량') : k === 'naoh' && S.correcting ? tgh('w', '보정 ' + (S.corr >= 0 ? '+' : '') + Math.round(S.corr * 100) + ' %') : tgh('ok', '운전')}</h2><div style="display:flex;justify-content:space-between;align-items:baseline"><b style="font-size:25px">${f2(S.act[k])}<small style="font-size:12.5px;color:var(--txt-d2);margin-left:3px">mL/min</small></b><span style="font-size:12.5px;color:var(--txt-d3)">누적 ${nf(S.tot[k])} mL</span></div><div class="bar"><b style="width:${Math.min(100, S.elapsed / 720)}%"></b></div></div>` }).join('')}</div>`;
const tiles = () => { const bad = Math.abs(S.ph - R.ph) > R.tol, tb = Math.abs(S.temp - R.temp) > R.ttol;
  return `<div style="display:grid;grid-template-columns:1.25fr 1fr 1fr 1fr;gap:8px;min-height:0"><div class="box" style="${bad ? 'border-color:var(--amber);background:linear-gradient(180deg,#FFB0201F,transparent 70%),var(--navy2)' : 'border-color:#22C3E688;background:linear-gradient(180deg,#22C3E614,transparent 60%),var(--navy2)'}"><h2>pH ${bad ? `<em style="color:var(--amber)">▲ ${S.ph < R.ph ? '하한' : '상한'} 이탈</em>` : '<em>✓ 정상</em>'}</h2><div class="v" style="font-size:70px${bad ? ';color:var(--amber)' : ''}">${f2(S.ph)}</div><div class="sub">목표 ${f2(R.ph)} ± ${f2(R.tol)}${bad && S.out.ph !== null ? ' · 이탈 ' + (S.clock - S.out.ph) + '초' : R.auto ? ' · 자동 보정' : ' · 자동 보정 꺼짐'}</div></div>
   <div class="box"${tb ? ' style="border-color:var(--amber)"' : ''}><h2>온도 ${tb ? '<em style="color:var(--amber)">▲</em>' : '<em>✓</em>'}</h2><div class="v"${tb ? ' style="color:var(--amber)"' : ''}>${f1(S.temp)}<small>℃</small></div><div class="sub">목표 ${f1(R.temp)} ± ${f1(R.ttol)}</div></div>
   <div class="box"><h2>교반 <em>✓</em></h2><div class="v">${Math.round(S.rpm)}<small>rpm</small></div><div class="sub">설정 ${R.rpm}</div></div><div class="box"><h2>경과 시간</h2><div class="v">${dur(S.elapsed)}</div><div class="sub">전체 20:00 · ${Math.round(S.elapsed / 720)} %</div></div></div>` };
const H = {};
H.main = () => {
  if (S.batch.status !== 'running') return hdr(meta()) + `<div class="body" style="place-items:center"><div class="box" style="width:520px;text-align:center;gap:10px;padding:26px"><div class="ttl">도는 배치가 없습니다</div><div class="sub" style="font-size:14.5px">레시피를 고르고 사전 점검을 통과하면 배치를 시작할 수 있습니다.</div>${hb('레시피 선택 ›', 'recipe', 'p', 'margin-top:8px')}</div></div>` + bot('1fr 1fr 1fr', hb('알람', 'alarms'), hb('트렌드', 'trend'), hb('설정', 'menu'));
  if (S.feed === 'stop') { const why = (openAlarm('stop') || {}).val || '';
    return hdr(meta()) + `<div class="body" style="grid-template-columns:1.15fr 1fr"><div class="box" style="border-color:#ff8a80;background:#B3261E26"><div class="ttl" style="color:#FFB4AB">■ 원료 투입을 정지했습니다</div><div style="font-size:15px;margin-top:8px;line-height:1.5">${why}${S.fault.naoh ? '<br>원인 추정: <b>NaOH 펌프 토출 불량</b>' : ''}</div><div class="kv" style="margin-top:auto"><span>현재 pH</span><b style="color:${Math.abs(S.ph - R.ph) > R.tol ? 'var(--red)' : 'var(--ok)'};font-size:22px">${f2(S.ph)}</b><span>정지된 것</span><b>금속염 · NaOH · 암모니아 펌프</b><span>유지 중</span><b>교반 ${Math.round(S.rpm)} rpm · 온도 ${f1(S.temp)} ℃</b></div></div>
     <div class="box"><h2 style="color:var(--txt-d);font-weight:800;font-size:16px">지금 할 일</h2><div class="lst" style="margin-top:8px"><div class="it" style="grid-template-columns:24px 1fr"><b>1</b><div>펌프 튜브·흡입구 확인<small>공기 유입, 튜브 꺾임, 약품 통 잔량</small></div></div><div class="it" style="grid-template-columns:24px 1fr"><b>2</b><div>[펌프 시험]으로 토출 확인<small>${S.fault.naoh ? '지금은 NaOH 토출이 불량입니다' : '세 펌프 모두 정상 토출'}</small></div></div><div class="it" style="grid-template-columns:24px 1fr"><b>3</b><div>재개 또는 배치 중단<small>재개하면 pH 복귀 후 투입을 잇습니다</small></div></div></div></div></div>` + bot('1fr 1fr 1fr 1fr', hb('알람 내역', 'alarms'), hb('펌프 시험', 'pump', 'o'), hb('투입 재개', 'resume', 'p'), hb('배치 중단', 'abort', 'r')) }
  const open = S.alarms.filter((a) => !a.end), a = open[0], left = S.out.ph !== null ? Math.max(0, R.stop - (S.clock - S.out.ph)) : null;
  const msg = S.fault.offline && !a ? `<div class="btn" style="justify-content:flex-start;border-color:#FFB02066;font-size:15px;text-align:left">인터넷이 끊겼습니다 — 감시·보정·정지는 장비에서 그대로 동작합니다<br><span style="font-weight:500;font-size:12.5px;color:var(--txt-d2)">값 ${S.buffered}건 보관 중 · 연결되면 이어서 올립니다</span></div>`
    : a ? `<div class="btn" style="justify-content:flex-start;border-color:var(--${a.sev === 'c' ? 'red' : 'amber'});background:${a.sev === 'c' ? '#FF6B6B24' : '#FFB0201A'};font-size:15px;text-align:left">⚠ ${a.msg} — ${a.act}<br><span style="font-weight:500;font-size:12.5px;color:var(--txt-d2)">${left !== null && R.autostop ? `돌아오지 않으면 투입을 정지합니다 (남은 시간 ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')})` : a.val}</span></div>`
      : `<div class="btn" style="justify-content:flex-start;border-color:#3DD68C55;background:#3DD68C14;font-size:15px;text-align:left">✓ 정상 운전 — 모든 값이 레시피 범위 안에 있습니다<br><span style="font-weight:500;font-size:12.5px;color:var(--txt-d2)">${S.mode === 'manual' ? '수동 모드 — 자동 보정이 멈춰 있습니다' : '자동 모드 · 레시피 ' + R.name + ' v' + R.ver}</span></div>`;
  return hdr(meta()) + `<div class="body" style="grid-template-rows:minmax(0,1fr) auto">${tiles()}${pumpsRow()}</div>` + bot('1fr auto auto auto auto', msg, hb('펌프', 'pump', '', 'min-width:70px'), hb('트렌드', 'trend', '', 'min-width:70px'), hb('알람' + (open.length ? ' ' + open.length : ''), 'alarms', '', 'min-width:70px'), hb('정지', 'confirm', 'r', 'min-width:84px')) };
let hmiTrend = 'ph';
H.trend = () => { const defs = { ph: ['pH', col('ph'), R.ph - 0.3, R.ph + 0.3, phBand(), phTicks(), f2(S.ph), '#22C3E6'], temp: ['온도', col('temp'), R.temp - 3, R.temp + 4, [R.temp - R.ttol, R.temp + R.ttol], [R.temp - 2, R.temp, R.temp + 2], f1(S.temp) + ' ℃', '#FF9F5A'], rpm: ['교반', col('rpm'), R.rpm - 30, R.rpm + 30, [R.rpm - R.rtol, R.rpm + R.rtol], [R.rpm - 20, R.rpm, R.rpm + 20], Math.round(S.rpm) + ' rpm', '#B79CFF'], feed: ['NaOH 투입', col('naoh'), 0, 7, [R.naoh * 0.97, R.naoh * 1.03], [1, 3, 5], f2(S.act.naoh) + ' mL/min', '#22C3E6'] }, d = defs[hmiTrend];
  return hdr(meta()) + `<div class="body" style="grid-template-rows:auto minmax(0,1fr)"><div style="display:grid;grid-template-columns:repeat(4,1fr) 1.3fr;gap:8px">${[['ph', 'pH'], ['temp', '온도'], ['rpm', '교반'], ['feed', '투입량']].map(([k, t]) => `<div class="btn sm ${hmiTrend === k ? 'p' : ''}" data-h="tr-${k}">${t}</div>`).join('')}<div class="btn sm" style="justify-content:center">최근 1시간</div></div>
   <div class="box" style="padding:8px 10px"><h2><span>${d[0]} · 목표 범위 표시</span><span style="color:var(--txt-d);font-weight:800;font-size:18px">현재 ${d[6]}</span></h2><div style="flex:1;min-height:0">${lc({ w: 770, h: 270, dark: 1, series: [{ d: d[1], c: d[7], min: d[2], max: d[3], sw: 2.6 }], band: d[4], ticks: d[5], xt: xts(3) })}</div></div></div>` + bot('1fr 1.6fr 1.2fr', hb('‹ 현재 화면', 'main'), `<div class="btn">최소 ${hmiTrend === 'ph' ? f2(Math.min(...d[1])) : Math.round(Math.min(...d[1]) * 10) / 10} · 최대 ${hmiTrend === 'ph' ? f2(Math.max(...d[1])) : Math.round(Math.max(...d[1]) * 10) / 10}</div>`, `<div class="btn">이탈 누적 ${Math.round(S.outSec / 60)}분</div>`) };
H.alarms = () => { const un = S.alarms.filter((a) => !a.ack).length; return hdr(meta()) + `<div class="body"><div class="box"><h2 style="color:var(--txt-d);font-weight:800;font-size:16px">알람 · 조치 내역 <span style="font-size:13px;color:var(--txt-d2);font-weight:500">열림 ${S.alarms.filter((a) => !a.end).length} · 미확인 ${un}</span></h2><div class="lst" style="margin-top:8px;overflow:hidden">
  ${S.alarms.slice(0, 5).map((a) => `<div class="it" style="grid-template-columns:70px 46px 1fr auto"><span style="color:var(--txt-d2)">${hhmm(a.c)}</span>${tgh(a.sev === 'c' ? 'c' : a.sev === 'w' ? 'w' : 'i', a.sev === 'c' ? '위험' : a.sev === 'w' ? '주의' : '정보')}<div><b>${a.msg} ${a.val.split(' (')[0]}</b><small>${a.act}</small></div>${tgh(!a.end ? 'w' : /미복귀|중단|정지/.test(a.res) ? 'c' : 'ok', a.res.split(' · ')[0])}</div>`).join('')}</div></div></div>` + bot('1fr 1.4fr', hb('‹ 현재 화면', 'main'), hb(un ? `알람 ${un}건 확인` : '모두 확인됨', 'ack', un ? 'p' : '')) };
H.pump = () => hdr(meta()) + `<div class="body" style="grid-template-rows:auto minmax(0,1fr)"><div style="display:grid;grid-template-columns:1fr 1fr 2fr;gap:8px">${hb('자동', 'mode-auto', 'sm ' + (S.mode === 'auto' ? 'p' : ''))}${hb('수동', 'mode-manual', 'sm ' + (S.mode === 'manual' ? 'p' : ''))}<div class="btn sm" style="justify-content:flex-start;${S.mode === 'manual' ? 'color:var(--amber);border-color:#FFB02066' : ''}">${S.mode === 'manual' ? '수동 모드 — 자동 보정이 멈춰 있습니다' : '자동 모드 — NaOH 는 pH 에 맞춰 보정됩니다'}</div></div>
  <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;min-height:0">${[['금속염 펌프', 'metal'], ['NaOH 펌프', 'naoh'], ['암모니아 펌프', 'nh3']].map(([n, k]) => { const on = S.on[k] && S.feed === 'run'; return `<div class="box"><h2 style="color:var(--txt-d);font-weight:800;font-size:16px">${n} ${on ? (k === 'naoh' && S.fault.naoh ? tgh('c', '토출 불량') : tgh('ok', '운전')) : tgh('w', '정지')}</h2>
   <div style="display:grid;grid-template-columns:52px 1fr 52px;gap:6px;align-items:center;margin-top:auto">${hb('−', 'dec-' + k, '', 'font-size:24px')}<div style="text-align:center"><b style="font-size:32px">${f2(S.set[k])}</b><div style="font-size:12.5px;color:var(--txt-d2)">설정 mL/min · 실제 ${f2(S.act[k])}</div></div>${hb('+', 'inc-' + k, '', 'font-size:24px')}</div>
   <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:8px">${hb('시작', 'on-' + k, 'sm ' + (S.on[k] ? 'p' : ''))}${hb('정지', 'off-' + k, 'sm ' + (S.on[k] ? '' : 'o'))}</div>${hb('10초 시험 토출', 'test-' + k, 'sm', 'margin-top:6px')}</div>` }).join('')}</div></div>` + bot('1fr 1.6fr 1fr', hb('‹ 현재 화면', 'main'), `<div class="btn">교반기 ${Math.round(S.rpm)} rpm</div>`, hb('전체 정지', 'confirm', 'r'));
H.confirm = () => hdr(meta()) + `<div class="body" style="grid-template-rows:minmax(0,1fr) auto;filter:blur(1px);opacity:.5">${tiles()}${pumpsRow()}</div>` + bot('1fr 1fr 1fr 1fr', hb('펌프', 'x'), hb('트렌드', 'x'), hb('알람', 'x'), hb('정지', 'x', 'r')) +
  `<div class="scrim"><div class="dlg"><div class="ttl">무엇을 정지할까요?</div><div style="font-size:14.5px;color:var(--txt-d2);margin:6px 0 14px">배치 ${S.batch.no} · ${dur(S.elapsed)} 경과. 정지 기록은 배치 리포트에 남습니다.</div><div class="lst"><div class="it" style="grid-template-columns:1fr auto;padding:12px 14px"><div><b style="font-size:16px">원료 투입만 정지</b><small>교반·온도 유지 · 나중에 이어서 재개 가능</small></div>${hb('투입 정지', 'stop', 'sm o', 'min-width:90px')}</div><div class="it" style="grid-template-columns:1fr auto;padding:12px 14px;border-color:#ff8a8088"><div><b style="font-size:16px">배치 중단</b><small>투입 · 교반 · 가열 모두 정지 · 재개 불가</small></div>${hb('배치 중단', 'abort', 'sm r', 'min-width:90px')}</div></div>${hb('취소', 'main', '', 'margin-top:12px')}</div></div>`;
H.recipe = () => hdr('R-01 · 레시피 선택') + `<div class="body" style="grid-template-columns:300px 1fr"><div class="box"><h2 style="color:var(--txt-d);font-weight:800;font-size:16px">레시피 선택</h2><div class="lst" style="margin-top:8px"><div class="it on" style="grid-template-columns:1fr auto"><div><b>${R.name}</b><small>v${R.ver} · 20시간</small></div>${tgh('i', '선택')}</div><div class="it" style="grid-template-columns:1fr" data-h="other-recipe"><div><b>NCM622-B</b><small>v4 · 18시간</small></div></div><div class="it" style="grid-template-columns:1fr" data-h="other-recipe"><div><b>NCM523-C</b><small>v2 · 16시간</small></div></div></div></div>
  <div class="box"><h2 style="color:var(--txt-d);font-weight:800;font-size:16px">${R.name} ${tgh('ok', '웹과 같은 버전 v' + R.ver)}</h2><div class="kv" style="margin-top:10px"><span>목표 pH</span><b>${f2(R.ph)} ± ${f2(R.tol)}</b><span>반응 온도</span><b>${f1(R.temp)} ± ${f1(R.ttol)} ℃</b><span>교반 속도</span><b>${R.rpm} ± ${R.rtol} rpm</b><span>금속염 용액</span><b>${f2(R.metal)} mL/min</b><span>NaOH</span><b>${f2(R.naoh)} mL/min · pH 연동</b><span>암모니아수</span><b>${f2(R.nh3)} mL/min</b><span>알람 / 미복귀 정지</span><b>${R.alarm}초 / ${R.stop}초</b></div><div class="sub" style="margin-top:auto">값을 바꾸려면 웹의 [레시피 관리]에서 수정합니다.</div></div></div>` + bot('1fr 1.8fr', hb('‹ 뒤로', 'main'), S.batch.status === 'running' ? `<div class="btn">배치가 도는 중에는 바꿀 수 없습니다</div>` : hb('이 레시피로 배치 준비 ›', 'start', 'p'));
H.start = () => hdr('R-01 · 배치 준비 · ' + R.name) + `<div class="body" style="grid-template-columns:1.2fr 1fr"><div class="box"><h2 style="color:var(--txt-d);font-weight:800;font-size:16px">사전 점검 ${tgh(S.fault.naoh ? 'c' : 'ok', S.fault.naoh ? '5 / 6 통과' : '6 / 6 통과')}</h2><div class="lst" style="margin-top:8px;gap:5px">${[['pH 센서 응답 · 교정 유효', '기울기 98.6 %', 1], ['온도 센서', '현재 ' + f1(S.temp) + ' ℃', 1], ['펌프 3대 통신 · 토출', S.fault.naoh ? 'NaOH 토출 불량' : '정상', !S.fault.naoh], ['교반기 응답', '준비', 1], ['투입 정지 인터록 출력', '자가 시험 통과', 1], ['서버 연결', S.fault.offline ? '끊김 — 장비에 보관' : '연결됨', 1]].map((c) => `<div class="it" style="grid-template-columns:22px 1fr auto;padding:6px 12px"><b style="color:var(--${c[2] ? 'ok' : 'red'})">${c[2] ? '✓' : '✕'}</b><div>${c[0]}</div><small>${c[1]}</small></div>`).join('')}</div></div>
  <div class="box"><h2 style="color:var(--txt-d);font-weight:800;font-size:16px">배치 정보</h2><div class="kv" style="margin-top:10px"><span>배치 번호</span><b>B-0712-0${S.seq + 1}</b><span>레시피</span><b>${R.name} v${R.ver}</b><span>작업자</span><b>김○○</b><span>자동 보정</span><b style="color:var(--${R.auto ? 'ok' : 'amber'})">${R.auto ? '켜짐' : '꺼짐'}</b><span>자동 정지</span><b style="color:var(--${R.autostop ? 'ok' : 'amber'})">${R.autostop ? '켜짐' : '꺼짐'}</b></div></div></div>` + bot('1fr 1.8fr', hb('‹ 레시피', 'recipe'), S.fault.naoh ? `<div class="btn">점검을 통과해야 시작할 수 있습니다</div>` : hb('배치 시작', 'start-go', 'p'));
H.menu = () => hdr('R-01 · 설정') + `<div class="body" style="grid-template-columns:repeat(4,1fr);grid-template-rows:1fr 1fr">${[['pH 센서 교정', '교정 07-08 · 다음 07-22', 'calib'], ['펌프 수동 · 시험', '유량 조절, 시험 토출', 'pump'], ['레시피 보기', R.name + ' v' + R.ver, 'recipe'], ['기기 정보', '프로그램 1.0.0', 'info'], ['알람 내역', '열림 ' + S.alarms.filter((a) => !a.end).length + '건', 'alarms'], ['트렌드', '최근 1시간', 'trend'], ['화면 · 밝기', '다크 · 80 %', 'noop'], ['잠금 · 사용자', '운전자 김○○', 'noop']].map((m) => `<div class="box" data-h="${m[2]}" style="cursor:pointer"><h2 style="color:var(--txt-d);font-weight:800;font-size:16px">${m[0]}</h2><div class="sub" style="margin-top:auto">${m[1]}</div></div>`).join('')}</div>` + bot('1fr', hb('‹ 현재 화면', 'main'));
H.calib = () => { const st = S.calib, steps = ['① 세척', '② pH 7 표준액', '③ pH 10 표준액', '④ 결과 확인'], val = st === 2 ? '7.02' : st === 3 ? '10.03' : st === 1 ? '—' : '98.6 %';
  return hdr('R-01 · pH 센서 교정') + `<div class="body" style="grid-template-rows:auto minmax(0,1fr)"><div class="step">${steps.map((t, i) => `<span class="${i + 1 < st ? 'dn' : i + 1 === st ? 'on' : ''}">${t}${i + 1 < st ? ' ✓' : ''}</span>`).join('')}</div>
   <div style="display:grid;grid-template-columns:1.1fr 1fr;gap:8px;min-height:0"><div class="box"><h2>${['전극을 증류수로 씻고 물기를 닦아 주세요', '전극을 pH 7.00 표준액에 담가 주세요', '전극을 pH 10.01 표준액에 담가 주세요', '교정 결과 — 기울기'][st - 1]}</h2><div class="v" style="font-size:76px">${val}</div><div class="sub">${st === 4 ? '영점 +2 mV · 정상 범위(95 % 이상)' : st === 1 ? '준비되면 [다음]을 누릅니다' : '값이 안정되면 [이 값으로 확정]을 누릅니다'}</div></div>
   <div class="box"><h2 style="color:var(--txt-d);font-weight:800;font-size:16px">지금까지</h2><div class="kv" style="margin-top:10px"><span>pH 7.00 표준액</span><b>${st > 2 ? '7.02 → 7.00 ✓' : st === 2 ? '측정 중' : '—'}</b><span>pH 10.01 표준액</span><b>${st > 3 ? '10.03 → 10.01 ✓' : st === 3 ? '측정 중' : '—'}</b><span>이전 교정</span><b>06-24 · 98.9 %</b></div><div class="sub" style="margin-top:auto">교정 중에는 배치의 pH 판정을 멈추지 않습니다(데모).</div></div></div></div>` + bot('1fr 1fr 1.8fr', hb('취소', 'menu'), st > 1 ? hb('‹ 이전 단계', 'cal-prev') : `<div class="btn" style="opacity:.4">‹ 이전 단계</div>`, hb(st === 4 ? '교정 저장' : st === 1 ? '다음 ›' : '이 값으로 확정 ›', 'cal-next', 'p')) };
H.info = () => hdr('R-01 · 기기 정보') + `<div class="body" style="grid-template-columns:1fr 1fr"><div class="box"><h2 style="color:var(--txt-d);font-weight:800;font-size:16px">장비</h2><div class="kv" style="margin-top:10px"><span>제품</span><b>공침반응기 모니터링 시스템</b><span>장비 번호</span><b>R-01</b><span>프로그램</span><b>1.0.0</b><span>레시피</span><b>${R.name} v${R.ver}</b></div><div class="sub" style="margin-top:auto">주식회사 컬리버</div></div>
  <div class="box"><h2 style="color:var(--txt-d);font-weight:800;font-size:16px">연결 상태</h2><div class="lst" style="margin-top:8px;gap:5px">${[['서버', S.fault.offline ? '끊김 · 값 ' + S.buffered + '건 보관 중' : '유선 LAN · 방금 전송', S.fault.offline ? 'w' : 'ok', S.fault.offline ? '끊김' : '정상'], ['pH · 온도', '1초마다 수신', 'ok', '정상'], ['NaOH 펌프', S.fault.naoh ? '토출 불량' : '운전상태 · 투입량', S.fault.naoh ? 'c' : 'ok', S.fault.naoh ? '이상' : '정상'], ['금속염 · 암모니아 펌프', '운전상태 · 투입량', 'ok', '정상']].map((c) => `<div class="it" style="grid-template-columns:1fr auto;padding:6px 12px"><div><b>${c[0]}</b><small>${c[1]}</small></div>${tgh(c[2], c[3])}</div>`).join('')}</div></div></div>` + bot('1fr', hb('‹ 설정', 'menu'));
const rh = document.getElementById('host-hmi').attachShadow({ mode: 'open' });
rh.innerHTML = `<style>${HMI_CSS}</style><div id="app"></div>`;
const SCREENS = [['main', '현재 화면', '상태에 따라 정상 · 주의 · 투입 정지로 바뀝니다'], ['trend', '트렌드', 'pH · 온도 · 교반 · 투입량'], ['alarms', '알람 내역', '확인 처리'], ['pump', '펌프 수동', '유량 조절, 시작/정지, 시험 토출'], ['confirm', '정지', '투입만 정지 / 배치 중단'], ['recipe', '레시피 · 배치 시작', '배치가 없을 때 시작'], ['menu', '설정 메뉴', '교정 · 기기 정보'], ['calib', 'pH 센서 교정', '단계별 진행'], ['info', '기기 정보', '연결 상태']];
const pick = document.getElementById('pick');
SCREENS.forEach(([k, t, d]) => { const b = document.createElement('button'); b.id = 'pick-' + k; b.innerHTML = `<span>${t}<small>${d}</small></span>`; b.onclick = () => { hmiScreen = k; drawHmi() }; pick.appendChild(b) });
function drawHmi() { if (hmiScreen === 'confirm' && (S.batch.status !== 'running' || S.feed === 'stop')) hmiScreen = 'main';
  rh.getElementById('app').innerHTML = H[hmiScreen](); SCREENS.forEach(([k]) => document.getElementById('pick-' + k).setAttribute('aria-current', k === hmiScreen)) }
rh.addEventListener('pointerdown', (e) => { const el = e.target.closest('[data-h]'); if (!el) return; const a = el.dataset.h; let m;
  if (H[a]) hmiScreen = a;
  else if (a === 'resume') resumeFeed();
  else if (a === 'abort') abortBatch();
  else if (a === 'stop') stopFeed('현장에서 수동 정지', 'manual');
  else if (a === 'start-go') startBatch();
  else if (a === 'ack') { S.alarms.forEach((x) => { x.ack = true }); toast('알람을 확인했습니다', 'ok') }
  else if (a === 'mode-auto') { S.mode = 'auto'; toast('자동 모드 — NaOH 보정을 다시 맡깁니다', 'ok') }
  else if (a === 'mode-manual') { S.mode = 'manual'; S.corr = 0; S.correcting = false; toast('수동 모드 — 자동 보정이 멈춥니다', 'w') }
  else if ((m = a.match(/^(inc|dec)-(\w+)$/))) { S.mode = 'manual'; S.corr = 0; S.set[m[2]] = Math.max(0, Math.round((S.set[m[2]] + (m[1] === 'inc' ? 0.1 : -0.1)) * 10) / 10); logEvent(m[2] + ' 설정 ' + f2(S.set[m[2]]) + ' mL/min (수동)') }
  else if ((m = a.match(/^(on|off)-(\w+)$/))) { S.on[m[2]] = m[1] === 'on'; logEvent(m[2] + ' 펌프 ' + (m[1] === 'on' ? '시작' : '정지') + ' (수동)') }
  else if ((m = a.match(/^test-(\w+)$/))) toast(m[1] === 'naoh' && S.fault.naoh ? 'NaOH 시험 토출: 0.4 mL/min — 불량. 튜브·흡입구를 확인하세요' : '시험 토출 정상 — 설정대로 나옵니다', m[1] === 'naoh' && S.fault.naoh ? 'c' : 'ok')
  else if ((m = a.match(/^tr-(\w+)$/))) hmiTrend = m[1];
  else if (a === 'cal-next') { if (S.calib === 4) { S.calib = 1; hmiScreen = 'menu'; toast('교정을 저장했습니다 — 기울기 98.6 %', 'ok'); logEvent('pH 센서 교정 저장') } else S.calib += 1 }
  else if (a === 'cal-prev') S.calib = Math.max(1, S.calib - 1);
  else if (a === 'other-recipe') toast('데모에서는 ' + R.name + ' 만 쓸 수 있습니다', 'i');
  else if (a === 'noop') toast('데모에는 이 설정 화면이 없습니다', 'i');
  render(); });

// ── 상황 만들어 보기 · 알림 · 탭 ─────────────────────────────────────────────
const FAULTS = [['ph', 'pH 떨어뜨리기', '원료 조건이 바뀌어 NaOH 가 더 필요해진 상황 → 알람 → 자동 보정 → 복귀'], ['naoh', 'NaOH 펌프 토출 불량', '보정해도 약이 안 나오는 상황 → 보정 한계 → 투입 정지'], ['temp', '온도 올리기', '순환기 이상 → 온도 알람'], ['offline', '인터넷 끊기', '웹은 멈추고 장비는 단독으로 계속']];
const fbox = document.getElementById('faults');
FAULTS.forEach(([k, t, d]) => { const b = document.createElement('button'); b.id = 'f-' + k; b.innerHTML = `<b>${t}</b><small>${d}</small>`; b.onclick = () => { S.fault[k] = !S.fault[k];
  if (k === 'offline') { if (S.fault.offline) { S.buffered = 0; logEvent('서버 연결 끊김 — 장비에 보관 시작'); toast('인터넷을 끊었습니다 — 웹 화면은 멈추고 터치 화면은 계속 돕니다', 'w') } else { logEvent('서버 연결 복구 — 보관분 ' + S.buffered + '건 전송'); toast('연결 복구 — 보관한 ' + S.buffered + '건을 이어서 올렸습니다', 'ok') } }
  else logEvent((S.fault[k] ? '[상황] ' : '[해제] ') + t);
  render() }; fbox.appendChild(b) });
document.getElementById('f-reset').onclick = () => { for (const k in S.fault) S.fault[k] = false; logEvent('[해제] 모든 상황을 정상으로'); toast('상황을 모두 해제했습니다' + (S.feed === 'stop' ? ' — 투입 재개는 터치 화면에서 합니다' : ''), 'i'); render() };
let toastTimer = null;
function toast(msg, kind = 'i') { const el = document.getElementById('toast'); el.textContent = msg; el.dataset.kind = kind; el.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true }, 4200) }
function drawPanel() { const st = status(); const el = document.getElementById('simstate');
  el.dataset.kind = st.k; el.innerHTML = `<b>${st.t}</b><span>pH ${f2(S.ph)} · ${f1(S.temp)} ℃ · NaOH ${f2(S.act.naoh)} mL/min · ${hhmm(S.clock, 1)}</span>`;
  FAULTS.forEach(([k]) => document.getElementById('f-' + k).setAttribute('aria-pressed', S.fault[k]));
  document.getElementById('simlog').innerHTML = S.log.slice(0, 6).map(([c, t]) => `<li><time>${hhmm(c, 1)}</time>${t}</li>`).join('') }
function render() { drawWeb(false); drawHmi(); drawPanel() }
function fit() { for (const [id, w] of [['web', 1600], ['hmi', 800]]) { const st = document.getElementById('stage-' + id); if (!st.clientWidth) continue; document.getElementById('host-' + id).style.transform = 'scale(' + st.clientWidth / w + ')' } }
function tab(which) { for (const id of ['web', 'hmi']) { document.getElementById('tab-' + id).setAttribute('aria-selected', id === which); document.getElementById('pane-' + id).hidden = id !== which } fit() }
document.getElementById('tab-web').onclick = () => tab('web'); document.getElementById('tab-hmi').onclick = () => tab('hmi');
new ResizeObserver(fit).observe(document.querySelector('.wrap')); window.addEventListener('resize', fit);
let paused = false; document.getElementById('pause').onclick = (e) => { paused = !paused; e.currentTarget.textContent = paused ? '▶ 다시 흐르게' : '❚❚ 시간 멈추기'; e.currentTarget.setAttribute('aria-pressed', paused) };
drawWeb(true); drawHmi(); drawPanel(); fit();
setInterval(() => { if (!paused && !document.hidden) tick() }, 1000);
