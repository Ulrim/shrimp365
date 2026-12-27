// 서비스 API 부르기 — 아라온실 툴킷의 app.ajax 를 Promise 로 감싼다.
// app.ajax 가 앱 이름·키 헤더를 붙여 주므로 fetch 를 직접 쓰지 않는다.
(function () {
  'use strict';
  var SERVICE_API = '/service/ai.culiver.farm365/bridge/api';
  var TIMEOUT_MS = 15000;

  function parse(data, xhr) {
    if (data && typeof data === 'object') return data;
    var text = typeof data === 'string' ? data : (xhr && typeof xhr.responseText === 'string' ? xhr.responseText : '');
    try { return text ? JSON.parse(text) : null; } catch (e) { return null; }
  }

  /** @returns {(method:string, url:string, body?:object) => Promise<{ok:boolean, status:number, data:object|null}>} */
  function create(app) {
    function request(method, url, body) {
      return new Promise(function (resolve) {
        var done = false;
        function finish(status, data) {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve({ ok: status >= 200 && status < 300, status: status, data: data });
        }
        // 15초 넘으면 실패로 본다 — 단추가 '저장하는 중'에 멈춰 있지 않게.
        var timer = setTimeout(function () { finish(-2, null); }, TIMEOUT_MS);
        try {
          app.ajax[method](url, body === undefined ? null : body, function (status, data) {
            if (status === AG.Ajax.Status.PROCESS) return;
            finish(status, parse(data, this));
          });
        } catch (e) {
          finish(-1, null);
        }
      });
    }
    return {
      /** 브리지 서비스 API */
      call: function (method, path, body) { return request(method, SERVICE_API + '/' + path, body); },
      /** 아라온실 서버 API(서비스 목록·시작) */
      server: function (method, url, body) { return request(method, url, body); },
    };
  }

  window.F365Api = { create: create };
})();
