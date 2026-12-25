// Farm365 연동 설정 화면. 서버에서 온 글은 모두 textContent 로만 넣는다(innerHTML 을 쓰지 않는다).
// 기기 키 값은 console·주소·localStorage 어디에도 남기지 않고, 저장이 끝나면 입력 칸을 비운다.
(function () {
  'use strict';

  var TEXT = {
    loading: '상태를 읽는 중입니다…',
    verdictConfig: '설정에 문제가 있어 보내지 못하고 있습니다. 아래에서 고쳐 주세요.',
    verdictKey: '기기 키가 맞지 않습니다. ③에서 키를 다시 넣어 주세요. 그동안의 값은 지워지지 않고 기다립니다.',
    verdictBacklog: '보내지 못한 값이 {n}줄 있습니다. 통신이 돌아오면 이어서 보냅니다.',
    verdictClock: '이 장비의 시계가 {m}분 틀립니다. 엣지 서버의 시각 설정을 확인해 주세요.',
    verdictOk: '정상입니다. 마지막으로 보낸 때 {time}.',
    verdictNever: '아직 보낸 값이 없습니다. ②~④를 채운 뒤 ⑤로 시험해 주세요.',
    down: "연동 서비스가 응답하지 않습니다. 아라온실의 앱 관리에서 'Farm365 전송' 서비스가 실행 중인지 확인해 주세요.",
    downStopped: "연동 서비스가 꺼져 있습니다. '서비스 시작'을 눌러 주세요.",
    saved: '저장했습니다. 다시 시작하지 않아도 바로 반영됩니다.',
    savedNotApplied: '저장했지만 아직 반영되지 않았습니다. ① 연결 상태의 오류를 확인해 주세요.',
    savedKeysCleared: '저장했습니다. 주소의 서버가 바뀌어 기기 키를 지웠습니다. ③에서 다시 넣어 주세요.',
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
    keyStored: '저장됨 ●●●●',
    keyNone: '없음',
    keyRejected: '저장됨 ●●●● — Farm365 가 받지 않습니다',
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
  };
  var KEY_NAME = /^[A-Z_][A-Z0-9_]{0,63}$/;
  var DEFAULT_URL = 'https://www.shrimp365.kr';
  var SERVICE_CLIENT = 'service/ai.culiver.farm365/bridge';
  var REFRESH_MS = 30000;

  var app = new AG.Application({ system: true });
  var api = null;
  var state = {
    loaded: false,
    saved: { url: '', intervalS: 60, topics: [], devices: {} },   // 마지막으로 저장된 설정
    rows: [],          // 화면의 매핑 줄 {id, facility, code, key_env, metric, scale}
    keys: [],          // [{key_env, has_key}] — 값은 받지 않는다
    metrics: [{ id: 'ppfd', unit: 'umol/m2/s' }, { id: 'flow', unit: 'L/min' }, { id: 'water_temp', unit: 'degC' }],
    status: null,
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
    var rejected = (s.keys || []).some(function (k) { return k.state === 'key_rejected'; });
    var pending = s.outbox ? s.outbox.pending : 0;
    var skew = s.clock ? s.clock.skew_s : null;
    if (s.config_ok === false) return ['bad', '■', TEXT.verdictConfig];
    if (rejected) return ['bad', '■', TEXT.verdictKey];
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
        c.addEventListener('change', function () { row[prop] = c.value; setDirty('map', true); });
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

  // ── ③ 기기 키 ─────────────────────────────────────────────────
  function keyStatus(name) {
    var list = state.status && state.status.keys ? state.status.keys : [];
    return list.filter(function (k) { return k.key_env === name; })[0] || null;
  }
  function renderKeys() {
    var box = $('keyRows');
    // 입력 중인 값을 다시 그리면서 지우지 않게(30초마다 상태를 다시 읽는다).
    var typing = {};
    Array.prototype.forEach.call(box.querySelectorAll('input'), function (i) { if (i.value) typing[i.dataset.key] = i.value; });
    var focused = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.key : null;
    clear(box);
    var names = keyNames();
    show($('keyEmpty'), names.length === 0);
    names.forEach(function (name, index) {
      var info = state.keys.filter(function (k) { return k.key_env === name; })[0] || { has_key: false };
      var st = keyStatus(name);
      var rejected = info.has_key && st && st.state === 'key_rejected';
      var stateText = !info.has_key ? TEXT.keyNone : (rejected ? TEXT.keyRejected : TEXT.keyStored);
      if (st && st.pending > 0) stateText += ' · 밀린 줄 ' + st.pending;
      var input = el('input', { type: 'password', className: 'f365-input f365-mono', autocomplete: 'off', spellcheck: false, placeholder: '새 키 붙여넣기' });
      input.id = 'key' + index;
      input.dataset.key = name;
      input.setAttribute('aria-describedby', 'keyHelp');
      if (typing[name]) input.value = typing[name];
      var saveButton = el('button', { type: 'button', className: 'f365-btn', text: TEXT.save });
      saveButton.setAttribute('aria-label', name + ' ' + TEXT.save);
      saveButton.addEventListener('click', function () { saveKey(name, input, saveButton); });
      var delWrap = el('div', {});
      if (info.has_key) {
        var delButton = el('button', { type: 'button', className: 'f365-btn f365-btn-ghost', text: TEXT.keyDel });
        delButton.setAttribute('aria-label', name + ' ' + TEXT.keyDel);
        delButton.addEventListener('click', function () {
          clear(delWrap);
          var yes = el('button', { type: 'button', className: 'f365-btn f365-btn-danger', text: TEXT.del });
          var no = el('button', { type: 'button', className: 'f365-btn f365-btn-ghost', text: TEXT.cancel });
          yes.addEventListener('click', function () { deleteKey(name, yes); });
          no.addEventListener('click', renderKeys);
          delWrap.appendChild(el('span', { className: 'f365-mute', text: TEXT.keyDelAsk, role: 'alert' }));
          delWrap.appendChild(el('div', { className: 'f365-actions' }, [yes, no]));
          yes.focus();
        });
        delWrap.appendChild(delButton);
      }
      box.appendChild(el('div', { className: 'f365-key' }, [
        el('div', { className: 'f365-key-name', text: name }),
        el('div', { className: 'f365-key-state', text: stateText, dataset: { level: !info.has_key ? 'mute' : (rejected ? 'bad' : 'ok') } }),
        el('div', {}, [el('label', { htmlFor: input.id, text: name + ' 새 키' }), input]),
        saveButton,
        delWrap,
      ]));
      if (focused === name) input.focus();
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
    });
  }
  function deleteKey(name, button) {
    var body = {};
    body[name] = null;
    putKeys(body, button, fill(TEXT.keyDeleted, { name: name })).then(function () { renderKeys(); loadStatus(); });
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
  function pad(n) { return (n < 10 ? '0' : '') + n; }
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
  });
})();
