// Farm365 연동 설정 화면. 서버에서 온 글은 모두 textContent 로만 넣는다(innerHTML 을 쓰지 않는다).
// 기기 키 값은 console·주소·localStorage 어디에도 남기지 않고, 저장이 끝나면 입력 칸을 비운다.
// 코드로 연결(③)에서 이 화면이 받는 것은 6자리 코드와 남은 시간뿐이다 — 연결 비밀과 기기 키는 서비스 안에만 있다.
(function () {
  'use strict';

  var TEXT = {
    loading: '상태를 읽는 중입니다…',
    verdictConfig: '설정에 문제가 있어 보내지 못하고 있습니다. 아래에서 고쳐 주세요.',
    verdictKey: '기기 키가 맞지 않습니다({names}). ③에서 「다시 연결」을 눌러 주세요. 그동안의 값은 지워지지 않고 기다립니다.',
    verdictInactive: 'Farm365 에서 꺼 둔 기기입니다({names}). Farm365 의 기기 목록에서 다시 켜 주세요. 키는 바꾸지 않아도 됩니다. 그동안의 값은 지워지지 않고 기다립니다.',
    verdictNoKey: '기기 키가 없습니다({names}). ③에서 「Farm365와 연결」을 눌러 주세요. 그동안의 값은 지워지지 않고 기다립니다.',
    verdictAhead: '장비 시계가 앞서 있을 때 기록된 값이 {n}줄 있습니다. 기다리지 않고 보내며(기기마다 1분에 50줄쯤), 새로 잰 값이 먼저 갑니다. 이 줄들은 잰 시각이 아니라 Farm365 가 받은 시각으로 저장됩니다. 엣지 서버의 시각 설정을 확인해 주세요.',
    verdictBacklog: '보내지 못한 값이 {n}줄 있습니다. 통신이 돌아오면 이어서 보냅니다.',
    verdictClock: '이 장비의 시계가 {m}분 틀립니다. 엣지 서버의 시각 설정을 확인해 주세요.',
    verdictOk: '정상입니다. 마지막으로 보낸 때 {time}.',
    verdictNever: '아직 보낸 값이 없습니다. ②~④를 채운 뒤 ⑤로 시험해 주세요.',
    down: "연동 서비스가 응답하지 않습니다. 아라온실의 앱 관리에서 'Farm365 전송' 서비스가 실행 중인지 확인해 주세요.",
    downStopped: "연동 서비스가 꺼져 있습니다. '서비스 시작'을 눌러 주세요.",
    saved: '저장했습니다. 다시 시작하지 않아도 바로 반영됩니다.',
    savedNotApplied: '저장했지만 아직 반영되지 않았습니다. ① 연결 상태의 오류를 확인해 주세요.',
    savedKeysCleared: '저장했습니다. 주소의 서버가 바뀌어 기기 키를 지웠습니다. ③에서 다시 연결해 주세요.',
    saveFailed: '저장하지 못했습니다: {why}',
    saving: '저장하는 중…',
    timeout: '응답이 없습니다(15초). 잠시 뒤 다시 해 주세요.',
    urlInvalid: 'https:// 로 시작하는 주소를 적어 주세요.',
    mapEmpty: "매핑이 한 줄 이상 있어야 저장할 수 있습니다. '줄 추가'로 시설코드를 넣어 주세요.",
    rowIncomplete: '{n}번째 줄에 빈 칸이 있습니다.',
    scaleInvalid: '{n}번째 줄의 배율은 0 보다 큰 숫자입니다.',
    keyNameInvalid: '키 이름은 영문 대문자·숫자·밑줄입니다(예: FARM365_KEY_BED1).',
    keyNameExists: '이미 있는 이름입니다.',
    keyEmpty: '키를 적어 주세요.',
    keyStored: '연결됨 · 키 저장됨 ●●●●',
    keyNone: '아직 연결하지 않았습니다',
    keyRejected: '키 저장됨 ●●●● — Farm365 가 받지 않습니다',
    keyInactive: '키 저장됨 ●●●● — Farm365 에서 꺼 둔 기기입니다(Farm365 에서 다시 켜 주세요)',
    keyWaiting: '{state} · Farm365 의 승인을 기다리는 중',
    keyPending: ' · 밀린 줄 {n}',
    keyNew: '{name} 새 키',
    keyPaste: '새 키 붙여넣기',
    pairStart: 'Farm365와 연결',
    pairAgain: '다시 연결',
    pairStarting: '코드를 받는 중…',
    pairFailed: '연결을 시작하지 못했습니다: {why}',
    pairReplaceAsk: '이 이름에는 이미 기기 키가 있습니다. 다시 연결하면 Farm365 에서 승인하는 순간 지금 키가 새 키로 바뀝니다. 승인 전까지는 지금 키를 그대로 씁니다.',
    pairReplaceYes: '새 코드 받기',
    pairTitle: '아래 코드를 Farm365 에 입력해 주세요',
    pairCodeLabel: '{name} 연결 코드 {digits}',
    pairStep1: '휴대폰이나 PC 에서 Farm365({host})에 농장 주인 계정으로 로그인합니다.',
    pairStep2: '「농장·기기 관리」 화면에서 이 기기({name})를 붙일 베드를 찾습니다.',
    pairStep3: '그 베드 카드 아래쪽의 「코드로 기기 연결」을 누르고, 위 코드 6자리를 넣은 뒤 「연결」을 누릅니다.',
    pairLeft: '남은 시간 ',
    pairAuto: ' · 승인되면 이 화면이 저절로 바뀝니다. 이 창을 닫아도 연결은 계속됩니다.',
    pairUnreachable: 'Farm365 에 닿지 못하고 있습니다. 인터넷 연결을 확인해 주세요. 코드는 그대로 두고 계속 확인합니다.',
    pairCancel: '연결 취소',
    pairCancelled: '{name} 연결을 취소했습니다. Farm365 에도 알려 이 코드는 더 쓸 수 없습니다. 인터넷이 끊겨 있었다면 15분 동안은 살아 있으니 Farm365 에 입력하지 마세요.',
    pairDone: '연결되었습니다',
    pairAccount: 'Farm365 계정 {account}',
    pairCheck: '맞는 농장·베드인지 확인해 주세요. 다른 베드에 붙었으면 「다시 연결」로 새 코드를 받아 맞는 베드에 입력하면 옮겨집니다.',
    pairUnverified: '기기 키는 받아 저장했습니다. 아직 연결 시험은 통과하지 못했습니다 — ⑤ 연결 시험으로 확인해 주세요.',
    pairInactive: 'Farm365 에서 꺼 둔 기기입니다. Farm365 의 기기 목록에서 켜야 값이 저장됩니다.',
    pairOk: '확인',
    pairExpired: '코드가 만료되었습니다. 새 코드를 받아 주세요.',
    pairFailedState: '연결하지 못했습니다. 새 코드를 받아 다시 해 주세요.',
    pairRetry: '새 코드 받기',
    pairClose: '닫기',
    advanced: '키를 직접 넣기(고급 · A/S 용)',
    advancedHelp: 'Farm365 의 기기 화면에서 복사한 기기 키가 있을 때만 씁니다. 보통은 위의 「Farm365와 연결」을 쓰세요.',
    keySaved: '{name} 키를 저장했습니다.',
    keyDeleted: '{name} 키를 지웠습니다.',
    testing: '시험하는 중…',
    testFailed: '시험하지 못했습니다: {why}',
    testNone: '시험할 기기 키가 없습니다. ③·④를 먼저 저장해 주세요.',
    testOk: '연결됨',
    testBad: '실패',
    testInactive: '(Farm365 에서 꺼 둔 기기)',
    diagMaking: '만드는 중…',
    diagDone: '{file} 을 내려받았습니다.',
    diagFailed: '진단 묶음을 만들지 못했습니다: {why}',
    unknown: '알 수 없는 오류',
    none: '없음',
    del: '지우기', cancel: '취소', delAsk: '이 줄을 지울까요?', save: '저장', keyDel: '키 지우기', keyDelAsk: '이 키를 지울까요?',
    unsaved: '저장하지 않은 변경이 있습니다.',
    more: ' 외 {n}개',
    statusAhead: '시각이 앞선 줄',
    statusAheadValue: '{n} (가장 이른 값 {time})',
  };
  var KEY_NAME = /^[A-Z_][A-Z0-9_]{0,63}$/;
  var DEFAULT_URL = 'https://www.shrimp365.kr';
  var SERVICE_CLIENT = 'service/ai.culiver.farm365/bridge';
  var REFRESH_MS = 30000;
  var PAIR_POLL_MS = 3000;   // 코드 연결을 기다리는 동안 서비스에 진행을 묻는 간격(서비스가 Farm365 에 묻는 것은 5초)

  var app = new AG.Application({ system: true });
  var api = null;
  var state = {
    loaded: false,
    saved: { url: '', intervalS: 60, topics: [], devices: {} },   // 마지막으로 저장된 설정
    rows: [],          // 화면의 매핑 줄 {id, facility, code, key_env, metric, scale}
    keys: [],          // [{key_env, has_key}] — 값은 받지 않는다
    metrics: [{ id: 'ppfd', unit: 'umol/m2/s' }, { id: 'flow', unit: 'L/min' }, { id: 'water_temp', unit: 'degC' }],
    status: null,
    pairings: {},      // 키 이름 → 코드 연결 진행 {state, code, deadline, …} — 연결 비밀·기기 키는 오지 않는다
    ask: null,         // 줄 안에서 묻는 중인 확인 {name, kind:'replace'|'delete'} — 다시 그려도 남게
    dirty: { url: false, map: false },
    seq: 0,
  };
  var METRIC_LABEL = { ppfd: '광량(PPFD)', flow: '순환 유량', water_temp: '양액 수온' };

  function $(id) { return document.getElementById(id); }
  function fill(text, vars) {
    return String(text).replace(/\{(\w+)\}/g, function (_, k) { return vars && vars[k] !== undefined ? String(vars[k]) : ''; });
  }
  /** 요소 만들기 — 글은 textContent 로만. */
  function el(tag, props, children) {
    var node = document.createElement(tag);
    Object.keys(props || {}).forEach(function (k) {
      if (k === 'text') node.textContent = props[k];
      else if (k === 'className') node.className = props[k];
      else if (k === 'dataset') Object.keys(props[k]).forEach(function (d) { node.dataset[d] = props[k][d]; });
      else if (k in node && k !== 'list') node[k] = props[k];
      else node.setAttribute(k, props[k]);
    });
    (children || []).forEach(function (c) { if (c) node.appendChild(c); });
    return node;
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }
  function show(node, on) { node.hidden = !on; }
  function note(id, text, kind) {
    var n = $(id);
    n.textContent = text || '';
    if (kind) n.dataset.kind = kind; else delete n.dataset.kind;
  }
  function when(iso) {
    if (!iso) return TEXT.none;
    var d = new Date(iso);
    return isNaN(d.getTime()) ? TEXT.none : d.toLocaleString('ko-KR', { hour12: false });
  }
  function why(res) {
    if (res.status === -2) return TEXT.timeout;
    var m = res.data && typeof res.data.message === 'string' ? res.data.message : null;
    return m || (res.status > 0 ? 'HTTP ' + res.status : TEXT.unknown);
  }
  /** 요청 중에는 그 단추만 잠그고 글을 바꾼다. */
  function busy(button, label, work) {
    var before = button.textContent;
    button.disabled = true;
    button.textContent = label;
    return work().then(function (v) { button.disabled = false; button.textContent = before; return v; },
      function (e) { button.disabled = false; button.textContent = before; throw e; });
  }
  function setDirty(part, on) {
    state.dirty[part] = on;
    show($(part === 'url' ? 'urlDirty' : 'mapDirty'), on);
  }

  // ── ① 연결 상태 ────────────────────────────────────────────────
  function verdictOf(s) {
    var keys = s.keys || [];
    var names = function (list) {
      var n = list.map(function (k) { return k.key_env; });
      return n.slice(0, 3).join(', ') + (n.length > 3 ? fill(TEXT.more, { n: n.length - 3 }) : '');
    };
    var pending = s.outbox ? s.outbox.pending : 0;
    var skew = s.clock ? s.clock.skew_s : null;
    if (s.config_ok === false) return ['bad', '■', TEXT.verdictConfig];
    // 꺼 둔 기기는 키를 바꿀 일이 아니다 — '키가 맞지 않습니다'보다 먼저, 아래 ③의 줄과 같은 말로 알린다.
    var off = keys.filter(function (k) { return k.has_key !== false && (k.state === 'inactive' || k.inactive === true); });
    if (off.length) return ['bad', '■', fill(TEXT.verdictInactive, { names: names(off) })];
    var rejected = keys.filter(function (k) { return k.state === 'key_rejected'; });
    if (rejected.length) return ['bad', '■', fill(TEXT.verdictKey, { names: names(rejected) })];
    // 키가 없는 기기의 줄은 통신과 상관없이 나가지 않는다 — '통신이 돌아오면'이라고 하지 않는다.
    var noKey = keys.filter(function (k) { return k.state === 'missing' || k.has_key === false; });
    if (noKey.length) return ['bad', '■', fill(TEXT.verdictNoKey, { names: names(noKey) })];
    // 시계가 앞서 있을 때 쌓인 줄 — 통신은 멀쩡하다. '통신이 돌아오면'이라고 하지 않는다.
    var ahead = s.outbox && s.outbox.ahead ? s.outbox.ahead.count : 0;
    if (pending > 0 && ahead > 0) return ['warn', '▲', fill(TEXT.verdictAhead, { n: ahead.toLocaleString('ko-KR') })];
    if (pending > 0) return ['warn', '▲', fill(TEXT.verdictBacklog, { n: pending.toLocaleString('ko-KR') })];
    if (s.clock && s.clock.warning) return ['warn', '▲', fill(TEXT.verdictClock, { m: Math.max(1, Math.round(Math.abs(skew) / 60)) })];
    if (!s.sent || !s.sent.last_at) return ['mute', '○', TEXT.verdictNever];
    return ['ok', '●', fill(TEXT.verdictOk, { time: when(s.sent.last_at) })];
  }
  function renderStatus() {
    var s = state.status;
    if (!s) return;
    var v = verdictOf(s);
    $('verdict').dataset.level = v[0];
    $('verdictMark').textContent = v[1];
    $('verdictText').textContent = v[2];
    var err = s.last_error ? when(s.last_error.at) + ' — ' + s.last_error.message : TEXT.none;
    var skew = s.clock && s.clock.skew_s !== null && s.clock.skew_s !== undefined ? s.clock.skew_s + '초' : '아직 모름';
    var items = [
      ['마지막으로 보낸 때', when(s.sent && s.sent.last_at)],
      ['밀린 줄', String(s.outbox ? s.outbox.pending : 0) + (s.outbox && s.outbox.oldest_at ? ' (가장 오래된 값 ' + when(s.outbox.oldest_at) + ')' : '')],
      ['거절 누계', String(s.rejected ? s.rejected.count : 0)],
      ['마지막 오류', err],
      ['시계 차이', skew],
      ['아라온실 연결', s.connected ? '연결됨' : '연결 안 됨'],
      ['버전', String(s.version || '')],
      ['켜진 때', when(s.started_at)],
    ];
    if (s.outbox && s.outbox.dropped > 0) items.splice(3, 0, ['상한을 넘어 버린 줄', String(s.outbox.dropped)]);
    if (s.outbox && s.outbox.ahead && s.outbox.ahead.count > 0) items.splice(2, 0, [TEXT.statusAhead, fill(TEXT.statusAheadValue, { n: s.outbox.ahead.count, time: when(s.outbox.ahead.oldest_at) })]);
    if (s.config_error) items.unshift(['설정 오류', s.config_error]);
    var list = $('statusList');
    clear(list);
    items.forEach(function (it) {
      list.appendChild(el('div', {}, [el('dt', { text: it[0] }), el('dd', { text: it[1] })]));
    });
    $('statusAt').textContent = when(s.generated_at) + ' 기준';
    renderKeys();
  }
  function loadStatus() {
    return api.call('get', 'status').then(function (res) {
      if (res.ok && res.data) {
        state.status = res.data;
        show($('serviceDown'), false);
        renderStatus();
        return true;
      }
      serviceDown();
      return false;
    });
  }
  // 서비스가 답하지 않으면 아라온실 서버에 서비스가 켜져 있는지 물어 안내를 고른다.
  function serviceDown() {
    $('serviceDownText').textContent = TEXT.down;
    show($('serviceStartButton'), false);
    show($('serviceDown'), true);
    $('verdict').dataset.level = 'bad';
    $('verdictMark').textContent = '■';
    $('verdictText').textContent = TEXT.down;
    api.server('get', '/service').then(function (res) {
      if (!res.ok || !Array.isArray(res.data)) return;
      var me = res.data.filter(function (x) { return x && x.clientId === SERVICE_CLIENT; })[0];
      if (me && Number(me.status) !== 1) {
        $('serviceDownText').textContent = TEXT.downStopped;
        show($('serviceStartButton'), true);
      }
    });
  }
  function startService() {
    var b = $('serviceStartButton');
    busy(b, '시작하는 중…', function () {
      return api.server('put', '/service/ai.culiver.farm365/bridge/start').then(function () {
        return new Promise(function (r) { setTimeout(r, 2500); });
      });
    }).then(loadAll);
  }

  // ── ②·④ 설정 ─────────────────────────────────────────────────
  function applyConfig(cfg) {
    var m = cfg && cfg.mapping;
    if (cfg && Array.isArray(cfg.metrics) && cfg.metrics.length) state.metrics = cfg.metrics;
    // 화면에서 막 추가한(아직 키도 매핑도 없는) 이름은 서버 목록에 없다 — 지우지 않고 남긴다.
    var local = state.keys.map(function (k) { return k.key_env; });
    state.keys = (cfg && cfg.keys ? cfg.keys : []).map(function (k) { return { key_env: k.key_env, has_key: !!k.has_key }; });
    local.forEach(function (n) {
      if (!state.keys.some(function (k) { return k.key_env === n; })) state.keys.push({ key_env: n, has_key: false });
    });
    if (m) {
      state.saved = { url: m.farm365_url || '', intervalS: m.interval_s || 60, topics: (m.live && m.live.topics) || [], devices: m.devices || {} };
      state.rows = ((m.live && m.live.facility) || []).map(function (c) {
        var dev = state.saved.devices[c.device] || {};
        return { id: ++state.seq, facility: c.facility, code: c.code, key_env: dev.key_env || '', metric: c.metric, scale: c.scale === undefined ? '' : String(c.scale) };
      });
    }
    $('urlInput').value = state.saved.url || DEFAULT_URL;
    setDirty('url', false);
    setDirty('map', false);
    renderRows();
    renderKeys();
  }
  function loadConfig() {
    return api.call('get', 'config').then(function (res) {
      if (!res.ok || !res.data) return false;
      applyConfig(res.data);
      state.loaded = true;
      return true;
    });
  }
  function keyNames() {
    var names = state.keys.map(function (k) { return k.key_env; });
    state.rows.forEach(function (r) { if (r.key_env && names.indexOf(r.key_env) < 0) names.push(r.key_env); });
    return names.sort();
  }
  // 보이는 이름표는 짧게, 읽어 주는 이름에는 몇 번째 줄인지 붙인다.
  function field(n, labelText, control, id) {
    control.id = id;
    control.setAttribute('aria-label', n + '번째 줄 ' + labelText);
    return [el('label', { htmlFor: id, text: labelText }), control];
  }
  function renderRows() {
    var body = $('mapRows');
    clear(body);
    show($('mapEmpty'), state.rows.length === 0);
    show($('mapTable'), state.rows.length > 0);
    var names = keyNames();
    state.rows.forEach(function (row, index) {
      var n = index + 1;
      function input(prop, label, attrs) {
        var c = el('input', Object.assign({ type: 'text', value: row[prop], autocomplete: 'off', spellcheck: false }, attrs || {}));
        c.addEventListener('input', function () { row[prop] = c.value.trim(); setDirty('map', true); });
        return el('td', {}, field(n, label, c, 'row' + row.id + prop));
      }
      function select(prop, label, options) {
        var c = el('select', {});
        c.appendChild(el('option', { value: '', text: '고르기' }));
        options.forEach(function (o) { c.appendChild(el('option', { value: o[0], text: o[1] })); });
        c.value = row[prop];
        // 칸이 좁아 글이 잘려도 마우스를 올리면 고른 값이 다 보이게.
        var showChoice = function () { c.title = c.selectedIndex > 0 ? c.options[c.selectedIndex].text : ''; };
        showChoice();
        c.addEventListener('change', function () { row[prop] = c.value; showChoice(); setDirty('map', true); });
        return el('td', {}, field(n, label, c, 'row' + row.id + prop));
      }
      var delCell = el('td', { className: 'f365-cell-del' });
      var delButton = el('button', { type: 'button', className: 'f365-btn f365-btn-ghost', text: TEXT.del });
      delButton.setAttribute('aria-label', n + '번째 줄 ' + TEXT.del);
      // 확인 창 대신 줄 안에서 [지우기] [취소] 로 바꿔 묻는다.
      delButton.addEventListener('click', function () {
        clear(delCell);
        var yes = el('button', { type: 'button', className: 'f365-btn f365-btn-danger', text: TEXT.del });
        var no = el('button', { type: 'button', className: 'f365-btn f365-btn-ghost', text: TEXT.cancel });
        yes.addEventListener('click', function () {
          state.rows = state.rows.filter(function (r) { return r !== row; });
          setDirty('map', true);
          renderRows();
        });
        no.addEventListener('click', renderRows);
        delCell.appendChild(el('span', { className: 'f365-mute', text: TEXT.delAsk, role: 'alert' }));
        delCell.appendChild(el('div', { className: 'f365-actions' }, [yes, no]));
        yes.focus();
      });
      delCell.appendChild(delButton);
      body.appendChild(el('tr', {}, [
        input('facility', '시설 ID', { placeholder: 'W4.1' }),
        input('code', '시설코드', { placeholder: 'CIar_B1' }),
        select('key_env', '기기(키 이름)', names.map(function (k) { return [k, k]; })),
        select('metric', '항목', state.metrics.map(function (m) { return [m.id, (METRIC_LABEL[m.id] || m.id) + ' ' + m.unit]; })),
        input('scale', '배율', { inputMode: 'decimal', placeholder: '1' }),
        delCell,
      ]));
    });
  }
  function addRow() {
    var last = state.rows[state.rows.length - 1];
    state.rows.push({ id: ++state.seq, facility: last ? last.facility : '', code: '', key_env: '', metric: '', scale: '' });
    setDirty('map', true);
    renderRows();
    var first = $('row' + state.seq + (last ? 'code' : 'facility'));
    if (first) first.focus();
  }
  /**
   * 화면의 줄 → 설정 JSON. 화면은 '기기(키 이름)'만 고르게 하고, 브리지 설정의 장치 이름은 여기서 정한다:
   * 저장된 설정에서 그 키·항목을 맡던 장치가 있으면 그 이름을 그대로, 없으면 키 이름을 소문자로 바꿔 쓴다.
   */
  function buildMapping(url) {
    var owner = {}, taken = {}, devices = {};
    Object.keys(state.saved.devices).forEach(function (name) {
      var d = state.saved.devices[name];
      taken[name] = d.key_env;
      (d.metrics || []).forEach(function (m) { owner[d.key_env + '|' + m] = name; });
    });
    var facility = state.rows.map(function (row) {
      var slot = row.key_env + '|' + row.metric;
      var dev = owner[slot];
      if (!dev) {
        var base = row.key_env.toLowerCase(), n = 2;
        dev = base;
        while (taken[dev] && taken[dev] !== row.key_env) dev = base + '-' + (n++);
        taken[dev] = row.key_env;
        owner[slot] = dev;
      }
      if (!devices[dev]) devices[dev] = { key_env: row.key_env, metrics: [] };
      if (devices[dev].metrics.indexOf(row.metric) < 0) devices[dev].metrics.push(row.metric);
      var out = { facility: row.facility, code: row.code, device: dev, metric: row.metric };
      if (row.scale !== '') out.scale = Number(row.scale);
      return out;
    });
    // 기록 토픽(live.topics)을 손으로 넣어 쓰는 현장은 매핑 줄이 없는 장치도 쓰고 있다 — 지우지 않는다.
    if (state.saved.topics.length) {
      Object.keys(state.saved.devices).forEach(function (name) {
        var d = state.saved.devices[name];
        if (!devices[name]) devices[name] = { key_env: d.key_env, metrics: (d.metrics || []).slice() };
      });
    }
    return { farm365_url: url, interval_s: state.saved.intervalS, devices: devices, live: { facility: facility, topics: state.saved.topics } };
  }
  function originOf(url) { try { return new URL(url).origin; } catch (e) { return null; } }
  function checkBeforeSave() {
    var url = $('urlInput').value.trim().replace(/\/+$/, '');
    var parsed = null;
    try { parsed = new URL(url); } catch (e) { parsed = null; }
    var local = parsed && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
    var urlOk = parsed && (parsed.protocol === 'https:' || (local && parsed.protocol === 'http:'));
    $('urlError').textContent = urlOk ? '' : TEXT.urlInvalid;
    show($('urlError'), !urlOk);
    var mapProblem = null;
    if (state.rows.length === 0) mapProblem = TEXT.mapEmpty;
    state.rows.forEach(function (r, i) {
      if (mapProblem) return;
      if (!r.facility || !r.code || !r.key_env || !r.metric) mapProblem = fill(TEXT.rowIncomplete, { n: i + 1 });
      else if (r.scale !== '' && !(Number(r.scale) > 0 && isFinite(Number(r.scale)))) mapProblem = fill(TEXT.scaleInvalid, { n: i + 1 });
    });
    $('mapError').textContent = mapProblem || '';
    show($('mapError'), !!mapProblem);
    return urlOk && !mapProblem ? url : null;
  }
  // ②와 ④의 저장은 같은 요청이다(설정은 주소와 매핑이 함께 있어야 검사를 통과한다).
  function saveConfig(button, noteId, confirmed) {
    note('urlNote', ''); note('mapNote', '');
    var url = checkBeforeSave();
    if (!url) {
      note(noteId, fill(TEXT.saveFailed, { why: $('urlError').textContent || $('mapError').textContent }), 'bad');
      return;
    }
    var hasKeys = state.keys.some(function (k) { return k.has_key; });
    var moved = state.saved.url && originOf(state.saved.url) !== originOf(url);
    if (moved && hasKeys && !confirmed) {
      state.pendingSave = { button: button, noteId: noteId };
      show($('urlConfirm'), true);
      $('urlConfirmYes').focus();
      return;
    }
    show($('urlConfirm'), false);
    busy(button, TEXT.saving, function () { return api.call('put', 'config', { mapping: buildMapping(url) }); }).then(function (res) {
      if (!res.ok || !res.data) {
        note(noteId, fill(TEXT.saveFailed, { why: why(res) }), 'bad');
        return;
      }
      applyConfig(res.data.config);
      if (res.data.status) { state.status = res.data.status; renderStatus(); }
      note(noteId, res.data.keys_cleared ? TEXT.savedKeysCleared : (res.data.applied ? TEXT.saved : TEXT.savedNotApplied), res.data.applied ? 'ok' : 'bad');
    });
  }

  // ── ③ 기기 연결(코드로 연결 · 키 직접 넣기) ──────────────────────
  function keyStatus(name) {
    var list = state.status && state.status.keys ? state.status.keys : [];
    return list.filter(function (k) { return k.key_env === name; })[0] || null;
  }
  function clock(ms) {
    var sec = Math.max(0, Math.ceil(ms / 1000));
    return Math.floor(sec / 60) + ':' + pad(sec % 60);
  }
  function farmHost() {
    try { return new URL(state.saved.url).host; } catch (e) { return 'Farm365'; }
  }
  function confirmBox(text, yesText, yesClass, onYes, onNo, idBase) {
    var yes = el('button', { type: 'button', className: 'f365-btn ' + yesClass, text: yesText, id: idBase + '-yes' });
    var no = el('button', { type: 'button', className: 'f365-btn f365-btn-ghost', text: TEXT.cancel, id: idBase + '-no' });
    yes.addEventListener('click', function () { onYes(yes); });
    no.addEventListener('click', onNo);
    return el('div', { className: 'f365-confirm', role: 'alert' }, [el('p', { text: text }), el('div', { className: 'f365-actions' }, [yes, no])]);
  }
  /** 코드 연결 진행 칸 — 기다리는 중(코드), 연결됨, 만료·실패. */
  function pairPanel(name, p) {
    var kids = [];
    if (p.state === 'pending') {
      var code = String(p.code || '');
      var codeNode = el('p', { className: 'f365-code', text: code.slice(0, 3) + ' ' + code.slice(3), id: 'pair-code-' + name, tabIndex: -1 });
      codeNode.setAttribute('aria-label', fill(TEXT.pairCodeLabel, { name: name, digits: code.split('').join(' ') }));
      var cancel = el('button', { type: 'button', className: 'f365-btn f365-btn-ghost', text: TEXT.pairCancel, id: 'pair-cancel-' + name });
      cancel.setAttribute('aria-label', name + ' ' + TEXT.pairCancel);
      cancel.addEventListener('click', function () { closePair(name, cancel, fill(TEXT.pairCancelled, { name: name })); });
      kids = [
        el('p', { className: 'f365-pair-title', text: TEXT.pairTitle }),
        codeNode,
        el('ol', { className: 'f365-steps' }, [
          el('li', { text: fill(TEXT.pairStep1, { host: farmHost() }) }),
          el('li', { text: fill(TEXT.pairStep2, { name: name }) }),
          el('li', { text: TEXT.pairStep3 }),
        ]),
        el('p', { className: 'f365-mute' }, [
          document.createTextNode(TEXT.pairLeft),
          el('span', { className: 'f365-mono', id: 'pair-left-' + name, text: clock(p.deadline - performance.now()) }),
          document.createTextNode(TEXT.pairAuto),
        ]),
        p.unreachable ? el('p', { className: 'f365-error', role: 'alert', text: TEXT.pairUnreachable }) : null,
        p.message ? el('p', { className: 'f365-error', role: 'alert', text: p.message }) : null,
        el('div', { className: 'f365-actions' }, [cancel]),
      ];
    } else if (p.state === 'paired') {
      var where = [p.farm_name, p.tank_name, p.device_name].filter(Boolean).join(' · ');
      var ok = el('button', { type: 'button', className: 'f365-btn', text: TEXT.pairOk, id: 'pair-ok-' + name });
      ok.setAttribute('aria-label', name + ' ' + TEXT.pairOk);
      ok.addEventListener('click', function () { closePair(name, ok, ''); });
      kids = [
        el('p', { className: 'f365-pair-title' }, [el('span', { className: 'f365-mark', 'aria-hidden': 'true', text: '● ' }), document.createTextNode(TEXT.pairDone)]),
        where ? el('p', { className: 'f365-pair-where', text: where }) : null,
        p.account ? el('p', { className: 'f365-mute', text: fill(TEXT.pairAccount, { account: p.account }) }) : null,
        p.active === false ? el('p', { className: 'f365-error', text: TEXT.pairInactive }) : null,
        p.message ? el('p', { className: 'f365-error', text: p.message }) : null,
        el('p', { className: 'f365-mute', text: p.verified ? TEXT.pairCheck : TEXT.pairUnverified }),
        el('div', { className: 'f365-actions' }, [ok]),
      ];
    } else {
      var retry = el('button', { type: 'button', className: 'f365-btn', text: TEXT.pairRetry, id: 'pair-retry-' + name });
      retry.setAttribute('aria-label', name + ' ' + TEXT.pairRetry);
      retry.addEventListener('click', function () { startPair(name, retry, true); });
      var close = el('button', { type: 'button', className: 'f365-btn f365-btn-ghost', text: TEXT.pairClose, id: 'pair-close-' + name });
      close.setAttribute('aria-label', name + ' ' + TEXT.pairClose);
      close.addEventListener('click', function () { closePair(name, close, ''); });
      kids = [
        el('p', { className: 'f365-error', role: 'alert', text: p.message || (p.state === 'expired' ? TEXT.pairExpired : TEXT.pairFailedState) }),
        el('div', { className: 'f365-actions' }, [retry, close]),
      ];
    }
    var panel = el('div', { className: 'f365-pair', role: 'group', dataset: { state: p.state } }, kids);
    panel.setAttribute('aria-label', name + ' ' + TEXT.pairStart);
    return panel;
  }
  function renderKeys() {
    var box = $('keyRows');
    // 다시 그리면서 입력 중인 값·펼쳐 둔 칸·초점을 잃지 않게(30초마다 상태를, 연결 중에는 3초마다 진행을 다시 읽는다).
    var typing = {}, opened = {};
    Array.prototype.forEach.call(box.querySelectorAll('input'), function (i) { if (i.value) typing[i.dataset.key] = i.value; });
    Array.prototype.forEach.call(box.querySelectorAll('details'), function (d) { if (d.open) opened[d.dataset.key] = true; });
    var focusedId = document.activeElement && box.contains(document.activeElement) ? document.activeElement.id : null;
    clear(box);
    var names = keyNames();
    show($('keyEmpty'), names.length === 0);
    names.forEach(function (name) {
      var info = state.keys.filter(function (k) { return k.key_env === name; })[0] || { has_key: false };
      var st = keyStatus(name);
      var pairing = state.pairings[name] || null;
      var ask = state.ask && state.ask.name === name ? state.ask.kind : null;
      var inactive = info.has_key && st && (st.state === 'inactive' || st.inactive === true);
      var rejected = info.has_key && !inactive && st && st.state === 'key_rejected';
      var stateText = !info.has_key ? TEXT.keyNone : (inactive ? TEXT.keyInactive : (rejected ? TEXT.keyRejected : TEXT.keyStored));
      if (pairing && pairing.state === 'pending') stateText = fill(TEXT.keyWaiting, { state: stateText });
      if (st && st.pending > 0) stateText += fill(TEXT.keyPending, { n: st.pending });

      var children = [
        el('div', { className: 'f365-key-head' }, [
          el('div', { className: 'f365-key-name', text: name }),
          el('div', { className: 'f365-key-state', text: stateText, dataset: { level: !info.has_key ? 'mute' : (rejected || inactive ? 'bad' : 'ok') } }),
        ]),
      ];
      // 코드를 기다리는 동안에는 연결 단추 대신 진행 칸(코드·취소)을 보인다.
      if (!(pairing && pairing.state === 'pending') && ask !== 'replace') {
        var pairButton = el('button', { type: 'button', className: 'f365-btn' + (info.has_key ? ' f365-btn-ghost' : ''), text: info.has_key ? TEXT.pairAgain : TEXT.pairStart, id: 'pair-start-' + name });
        pairButton.setAttribute('aria-label', name + ' ' + (info.has_key ? TEXT.pairAgain : TEXT.pairStart));
        pairButton.addEventListener('click', function () {
          // 이미 키가 있으면 바꿀지 먼저 묻는다(승인 전까지는 지금 키를 그대로 쓴다).
          if (info.has_key) { state.ask = { name: name, kind: 'replace' }; renderKeys(); var y = $('ask-' + name + '-yes'); if (y) y.focus(); return; }
          startPair(name, pairButton, false);
        });
        children.push(el('div', { className: 'f365-actions' }, [pairButton]));
      }
      if (ask === 'replace') {
        children.push(confirmBox(TEXT.pairReplaceAsk, TEXT.pairReplaceYes, '', function (yes) { startPair(name, yes, true); },
          function () { state.ask = null; renderKeys(); var b = $('pair-start-' + name); if (b) b.focus(); }, 'ask-' + name));
      }
      if (pairing) children.push(pairPanel(name, pairing));

      // 키를 손으로 넣는 길은 A/S 용으로 접어 둔다.
      var input = el('input', { type: 'password', className: 'f365-input f365-mono', autocomplete: 'off', spellcheck: false, placeholder: TEXT.keyPaste, id: 'key-in-' + name });
      input.dataset.key = name;
      input.setAttribute('aria-describedby', 'key-adv-help-' + name);
      if (typing[name]) input.value = typing[name];
      var saveButton = el('button', { type: 'button', className: 'f365-btn', text: TEXT.save, id: 'key-save-' + name });
      saveButton.setAttribute('aria-label', name + ' ' + TEXT.save);
      saveButton.addEventListener('click', function () { saveKey(name, input, saveButton); });
      var advanced = [
        el('p', { className: 'f365-mute', id: 'key-adv-help-' + name, text: TEXT.advancedHelp }),
        el('div', { className: 'f365-field' }, [el('label', { htmlFor: input.id, text: fill(TEXT.keyNew, { name: name }) }), input]),
      ];
      var buttons = [saveButton];
      if (info.has_key && ask !== 'delete') {
        var delButton = el('button', { type: 'button', className: 'f365-btn f365-btn-ghost', text: TEXT.keyDel, id: 'key-del-' + name });
        delButton.setAttribute('aria-label', name + ' ' + TEXT.keyDel);
        // 확인 창 대신 줄 안에서 [지우기] [취소] 로 바꿔 묻는다.
        delButton.addEventListener('click', function () { state.ask = { name: name, kind: 'delete' }; renderKeys(); var y = $('ask-' + name + '-yes'); if (y) y.focus(); });
        buttons.push(delButton);
      }
      advanced.push(el('div', { className: 'f365-actions' }, buttons));
      if (ask === 'delete') {
        advanced.push(confirmBox(TEXT.keyDelAsk, TEXT.del, 'f365-btn-danger', function (yes) { deleteKey(name, yes); },
          function () { state.ask = null; renderKeys(); }, 'ask-' + name));
      }
      var details = el('details', { className: 'f365-adv' }, [el('summary', { text: TEXT.advanced, id: 'key-adv-' + name })].concat(advanced));
      details.dataset.key = name;
      if (opened[name] || typing[name] || ask === 'delete') details.open = true;
      children.push(details);
      box.appendChild(el('div', { className: 'f365-key' }, children));
    });
    var back = focusedId ? $(focusedId) : null;
    if (back) back.focus();
  }

  // 코드로 연결 — 서비스가 Farm365 에 코드를 청하고, 승인될 때까지 묻는다. 화면은 진행만 읽는다.
  var pairTimer = null;
  function pairSignature() {
    return JSON.stringify(Object.keys(state.pairings).sort().map(function (k) {
      var p = state.pairings[k];
      return [k, p.state, p.code, p.unreachable, p.message, p.verified, p.farm_name, p.tank_name, p.device_name, p.account, p.active];
    }));
  }
  function anyPending() {
    return Object.keys(state.pairings).some(function (k) { return state.pairings[k].state === 'pending'; });
  }
  function watchPairs() {
    if (pairTimer || !anyPending()) return;
    pairTimer = setTimeout(function () { pairTimer = null; loadPairs(); }, PAIR_POLL_MS);
  }
  function applyPairs(list) {
    var before = pairSignature();
    var was = state.pairings;
    state.pairings = {};
    var linked = false;
    (list || []).forEach(function (p) {
      if (!p || typeof p.key_env !== 'string') return;
      // 남은 시간은 서비스가 준 초를 이 화면의 단조 시계에 얹어 센다(장비·브라우저 시계와 무관).
      p.deadline = performance.now() + (Number(p.expires_in_s) || 0) * 1000;
      state.pairings[p.key_env] = p;
      if (p.state === 'paired' && !(was[p.key_env] && was[p.key_env].state === 'paired')) linked = true;
    });
    if (pairSignature() !== before) renderKeys();
    // 방금 연결됐다 — 키가 들어왔는지와 ① 상태를 다시 읽는다(저장하지 않은 매핑 줄은 건드리지 않는다).
    if (linked) refreshKeys().then(loadStatus);
    watchPairs();
  }
  function loadPairs() {
    return api.call('get', 'pair/status').then(function (res) {
      if (res.ok && res.data) applyPairs(res.data.pairings);
      else watchPairs();
      return res.ok;
    });
  }
  function refreshKeys() {
    return api.call('get', 'config').then(function (res) {
      if (!res.ok || !res.data) return;
      var known = {};
      (res.data.keys || []).forEach(function (k) { known[k.key_env] = !!k.has_key; });
      state.keys = keyNames().map(function (n) { return { key_env: n, has_key: !!known[n] }; });
      renderKeys();
    });
  }
  function startPair(name, button, replace) {
    note('keyNote', '');
    busy(button, TEXT.pairStarting, function () { return api.call('post', 'pair/start', { key_env: name, replace: !!replace }); }).then(function (res) {
      if (res.ok && res.data && res.data.pairing) {
        state.ask = null;
        var list = Object.keys(state.pairings).filter(function (k) { return k !== name; }).map(function (k) { return state.pairings[k]; });
        list.forEach(function (p) { p.expires_in_s = Math.max(0, (p.deadline - performance.now()) / 1000); });
        applyPairs(list.concat([res.data.pairing]));
        var code = $('pair-code-' + name);
        if (code) code.focus();
        return;
      }
      // 화면이 모르던 키가 서비스에 있다 — 바꿀지 묻는다.
      if (res.status === 409 && res.data && res.data.code === 'KEY_EXISTS' && !replace) {
        state.ask = { name: name, kind: 'replace' };
        refreshKeys();
        return;
      }
      note('keyNote', fill(TEXT.pairFailed, { why: why(res) }), 'bad');
    });
  }
  function closePair(name, button, okText) {
    busy(button, TEXT.saving, function () { return api.call('post', 'pair/cancel', { key_env: name }); }).then(function (res) {
      if (!res.ok || !res.data) { note('keyNote', fill(TEXT.saveFailed, { why: why(res) }), 'bad'); return; }
      applyPairs(res.data.pairings);
      note('keyNote', okText, okText ? 'ok' : undefined);
      var b = $('pair-start-' + name);
      if (b) b.focus();
    });
  }
  // 남은 시간은 1초마다 그 글자만 바꾼다(줄 전체를 다시 그리지 않는다). 0 이 되면 서비스에 바로 묻는다.
  function tickPairs() {
    Object.keys(state.pairings).forEach(function (k) {
      var p = state.pairings[k];
      if (p.state !== 'pending') return;
      var left = p.deadline - performance.now();
      var node = $('pair-left-' + k);
      if (node) node.textContent = clock(left);
      if (left <= 0 && !p.asked) { p.asked = true; loadPairs(); }
    });
  }
  function putKeys(body, button, okText) {
    note('keyNote', '');
    return busy(button, TEXT.saving, function () { return api.call('put', 'keys', body); }).then(function (res) {
      if (!res.ok || !res.data) { note('keyNote', fill(TEXT.saveFailed, { why: why(res) }), 'bad'); return false; }
      // 응답에는 키 값이 없다 — 들어 있는지 여부만 온다.
      var known = {};
      (res.data.keys || []).forEach(function (k) { known[k.key_env] = !!k.has_key; });
      state.keys = keyNames().map(function (n) { return { key_env: n, has_key: !!known[n] }; });
      note('keyNote', okText, 'ok');
      return true;
    });
  }
  function saveKey(name, input, button) {
    var value = input.value.trim();
    if (!value) { note('keyNote', TEXT.keyEmpty, 'bad'); input.focus(); return; }
    var body = {};
    body[name] = value;
    putKeys(body, button, fill(TEXT.keySaved, { name: name })).then(function (ok) {
      if (ok) input.value = '';
      renderKeys();
      loadStatus();
      if (ok) loadPairs();   // 손으로 넣으면 그 이름으로 기다리던 코드 연결은 서비스가 그만둔다
    });
  }
  function deleteKey(name, button) {
    var body = {};
    body[name] = null;
    putKeys(body, button, fill(TEXT.keyDeleted, { name: name })).then(function () { state.ask = null; renderKeys(); loadStatus(); });
  }
  function addKeyName() {
    var input = $('newKeyName');
    var name = input.value.trim().toUpperCase();
    var problem = !KEY_NAME.test(name) ? TEXT.keyNameInvalid : (keyNames().indexOf(name) >= 0 ? TEXT.keyNameExists : null);
    $('newKeyError').textContent = problem || '';
    show($('newKeyError'), !!problem);
    if (problem) { input.focus(); return; }
    state.keys.push({ key_env: name, has_key: false });
    input.value = '';
    renderKeys();
    renderRows();
  }

  // ── ⑤ 연결 시험 ───────────────────────────────────────────────
  function runTest() {
    var list = $('testResults');
    clear(list);
    note('testNote', '');
    busy($('testButton'), TEXT.testing, function () { return api.call('post', 'test', {}); }).then(function (res) {
      if (!res.ok || !res.data) { note('testNote', fill(TEXT.testFailed, { why: why(res) }), 'bad'); return; }
      var results = res.data.results || [];
      if (results.length === 0) { note('testNote', TEXT.testNone, 'bad'); return; }
      note('testNote', when(res.data.tested_at) + ' · ' + String(res.data.url || ''));
      results.forEach(function (r) {
        var text = r.ok
          ? TEXT.testOk + ' — ' + [r.farm_name, r.tank_name, r.device_name, r.account].filter(Boolean).join(' · ') + (r.active === false ? ' ' + TEXT.testInactive : '')
          : TEXT.testBad + ' — ' + String(r.message || TEXT.unknown);
        list.appendChild(el('li', { dataset: { ok: String(!!r.ok) } }, [
          el('span', { className: 'f365-mark', text: r.ok ? '● ' : '■ ', 'aria-hidden': 'true' }),
          el('span', { className: 'f365-mono', text: String(r.key_env) + ' ' }),
          el('span', { text: text }),
        ]));
      });
    });
  }

  // ── ⑥ 진단 묶음 ───────────────────────────────────────────────
  function downloadDiagnostics() {
    note('diagNote', '');
    busy($('diagButton'), TEXT.diagMaking, function () { return api.call('get', 'diagnostics'); }).then(function (res) {
      if (!res.ok || !res.data) { note('diagNote', fill(TEXT.diagFailed, { why: why(res) }), 'bad'); return; }
      var d = new Date();
      var file = 'farm365-diag-' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + '.json';
      var blob = new Blob([JSON.stringify(res.data, null, 2)], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = el('a', { href: url, download: file });
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      note('diagNote', fill(TEXT.diagDone, { file: file }), 'ok');
    });
  }

  function loadAll() {
    return loadStatus().then(function (up) {
      // 저장하지 않은 변경이 있으면 설정을 다시 읽어 덮지 않는다.
      if (up) loadPairs();   // 화면을 다시 열어도 기다리던 코드가 그대로 보이게
      if (up && (!state.loaded || (!state.dirty.url && !state.dirty.map))) return loadConfig();
      return up;
    });
  }

  app.on('create', function () {
    api = window.F365Api.create(app);
    $('urlInput').addEventListener('input', function () { setDirty('url', $('urlInput').value.trim().replace(/\/+$/, '') !== state.saved.url); });
    $('urlSaveButton').addEventListener('click', function () { saveConfig($('urlSaveButton'), 'urlNote', false); });
    $('mapSaveButton').addEventListener('click', function () { saveConfig($('mapSaveButton'), 'mapNote', false); });
    $('urlConfirmYes').addEventListener('click', function () {
      var p = state.pendingSave || { button: $('urlSaveButton'), noteId: 'urlNote' };
      saveConfig(p.button, p.noteId, true);
    });
    $('urlConfirmNo').addEventListener('click', function () { show($('urlConfirm'), false); });
    $('mapAddButton').addEventListener('click', addRow);
    $('newKeyButton').addEventListener('click', addKeyName);
    $('newKeyName').addEventListener('keydown', function (e) { if (e.key === 'Enter') addKeyName(); });
    $('testButton').addEventListener('click', runTest);
    $('diagButton').addEventListener('click', downloadDiagnostics);
    $('refreshButton').addEventListener('click', function () { busy($('refreshButton'), '읽는 중…', loadStatus); });
    $('retryButton').addEventListener('click', function () { busy($('retryButton'), '확인하는 중…', loadAll); });
    $('serviceStartButton').addEventListener('click', startService);
    window.addEventListener('beforeunload', function (e) {
      if (!state.dirty.url && !state.dirty.map) return;
      e.preventDefault();
      e.returnValue = TEXT.unsaved;
    });
    loadAll();
    setInterval(function () { if (!document.hidden) loadStatus(); }, REFRESH_MS);
    setInterval(tickPairs, 1000);
  });
})();
