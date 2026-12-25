/**
 * 알유22(RU22) 연습계획 — GitHub Pages 화면 스크립트
 * 구조: GitHub Pages(정적 화면) → Google Apps Script(gas/Code.gs) → Google Sheets(곡·일정·악보) + Google Drive(악보 파일)
 * localStorage 에는 Apps Script 웹 앱 주소(ru22_gas_url)만 저장한다. ?api=... 로 열면 자동 저장해 바로 연결된다.
 */
(function () {
  'use strict';

  /* ───────────── 상수 ───────────── */
  var DRIVE_FOLDER_URL = 'https://drive.google.com/drive/folders/1LlWc53bjFyjmKcvAzJmt7CdFrw10q1Av';
  var DEFAULT_GAS_URL = 'https://script.google.com/macros/s/AKfycbwuuk4Tb59zHr2yVoWxP2vf4GuuAl_tmaNB-jCsoH9v5s6rE0NGq0yJSlichl7R8v6W/exec';
  var LS_API_KEY = 'ru22_gas_url';
  var LS_MY_NAME_KEY = 'ru22_my_name';
  var LS_MY_UPLOADS_KEY = 'ru22_my_uploads';
  var DRIVE_DELETE_WINDOW_MS = 30 * 60 * 1000;

  function loadMyUploads() {
    var map = {}, now = Date.now(), dirty = false;
    try {
      var raw = JSON.parse(localStorage.getItem(LS_MY_UPLOADS_KEY) || '{}');
      if (raw && typeof raw === 'object') {
        Object.keys(raw).forEach(function (id) {
          var ts = Number(raw[id]);
          if (ts > 0 && now - ts < DRIVE_DELETE_WINDOW_MS) map[id] = ts;
          else dirty = true;
        });
      }
    } catch (e) {}
    if (dirty) { try { localStorage.setItem(LS_MY_UPLOADS_KEY, JSON.stringify(map)); } catch (e) {} }
    return map;
  }
  function markMyUpload(scoreId) {
    if (!scoreId) return;
    var map = loadMyUploads();
    map[String(scoreId)] = Date.now();
    try { localStorage.setItem(LS_MY_UPLOADS_KEY, JSON.stringify(map)); } catch (e) {}
  }
  function unmarkMyUpload(scoreId) {
    if (!scoreId) return;
    var map = loadMyUploads();
    if (map[String(scoreId)] != null) {
      delete map[String(scoreId)];
      try { localStorage.setItem(LS_MY_UPLOADS_KEY, JSON.stringify(map)); } catch (e) {}
    }
  }
  function myUploadRemainMin(scoreId) {
    var ts = loadMyUploads()[String(scoreId)];
    if (!ts) return 0;
    var left = DRIVE_DELETE_WINDOW_MS - (Date.now() - ts);
    return left > 0 ? Math.max(1, Math.ceil(left / 60000)) : 0;
  }
  var YT_HOSTS = ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be'];
  var NAVER_HOSTS = ['naver.me', 'map.naver.com', 'm.map.naver.com'];
  var KAKAO_HOSTS = ['kko.to', 'place.map.kakao.com', 'map.kakao.com'];
  var PART_TAGS = ['공통', '보컬', '기타', '베이스', '드럼', '건반'];
  var DEFAULT_SESSIONS = ['보컬', '피아노', '기타', '드럼', '베이스'];
  var VALID_STATUS = ['confirmed', 'practicing', 'proposed', 'archived'];
  var TAB_KEY = 'ru22_last_tab';
  var KIND_LABEL = { drive: '드라이브', link: '링크' };
  var MAX_UPLOAD = 10 * 1024 * 1024;
  var UPLOAD_EXTS = ['pdf', 'jpg', 'jpeg', 'png', 'webp', 'gif', 'mxl', 'xml', 'zip'];
  var POLL_MS = 20000;
  var KST_FMT = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' });
  var DATE_KO = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'short' });
  var CLOCK_FMT = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false });
  var SVG_NS = 'http://www.w3.org/2000/svg';

  /* ───────────── DOM 참조 ───────────── */
  var $ = function (id) { return document.getElementById(id); };
  var chipsEl = $('chips');
  var topBar = $('topBar');
  var tabSongs = $('tabSongs'), tabSched = $('tabSched');
  var panelSongs = $('panelSongs'), panelSched = $('panelSched');
  var sheetOverlay = $('sheetOverlay'), sheetBody = $('sheetBody'), sheetTitle = $('sheetTitle'), sheetClose = $('sheetClose');
  var calOverlay = $('calOverlay');
  var confirmOverlay = $('confirmOverlay'), confirmTitle = $('confirmTitle'), confirmMsg = $('confirmMsg'), confirmCancel = $('confirmCancel'), confirmOk = $('confirmOk');
  var toastEl = $('toast');

  /* ───────────── 상태 ───────────── */
  var state = {
    gasUrl: '',
    songs: [],
    scheds: [],
    scores: [],
    driveFolderUrl: DRIVE_FOLDER_URL,
    lastSync: 0,
    loading: false,
    saving: 0,
    online: null,
    errMsg: '',
    removedPast: 0
  };
  var ui = { tab: 'songs', archiveOpen: false, memoEditId: null };
  var calState = { y: 0, m: 0, selected: '', onPick: null };
  var confirmCb = null;
  var toastTimer = 0;
  var sheetOpen = false;
  var sheetReturnFocus = null;
  var loadingPromise = null;
  var netChain = Promise.resolve();
  var pendingOps = 0;

  /* ───────────── 작은 도구 ───────────── */
  function h(tag, props) {
    var node = document.createElement(tag);
    if (props) {
      for (var k in props) {
        if (!Object.prototype.hasOwnProperty.call(props, k)) continue;
        var v = props[k];
        if (v === null || v === undefined || v === false) continue;
        if (k === 'class') node.className = v;
        else if (k === 'text') node.textContent = v;
        else if (k.slice(0, 2) === 'on' && typeof v === 'function') node.addEventListener(k.slice(2), v);
        else if (v === true) node.setAttribute(k, '');
        else node.setAttribute(k, String(v));
      }
    }
    for (var i = 2; i < arguments.length; i++) appendChild(node, arguments[i]);
    return node;
  }
  function appendChild(node, c) {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) { for (var i = 0; i < c.length; i++) appendChild(node, c[i]); return; }
    node.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
  function svgEl(tag, attrs) {
    var el = document.createElementNS(SVG_NS, tag);
    for (var k in attrs) if (Object.prototype.hasOwnProperty.call(attrs, k)) el.setAttribute(k, attrs[k]);
    return el;
  }
  function calendarIcon() {
    var svg = svgEl('svg', { viewBox: '0 0 24 24', width: '22', height: '22', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' });
    svg.appendChild(svgEl('rect', { x: '3', y: '5', width: '18', height: '16', rx: '3' }));
    svg.appendChild(svgEl('path', { d: 'M8 3v4M16 3v4M3 10h18' }));
    return svg;
  }
  function pad2(n) { return String(n).padStart(2, '0'); }
  function newId(prefix) { return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

  /* ───────────── 알림 ───────────── */
  function toast(msg) {
    if (!msg) return;
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('show'); }, 2800);
  }

  /* ───────────── 날짜·시간 ───────────── */
  function kstTodayStr() {
    var parts = KST_FMT.formatToParts(new Date());
    var y = '', m = '', d = '';
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      if (p.type === 'year') y = p.value;
      else if (p.type === 'month') m = p.value;
      else if (p.type === 'day') d = p.value;
    }
    return y + '-' + m + '-' + d;
  }
  function formatDateKo(ds) {
    try {
      var parts = DATE_KO.formatToParts(new Date(ds + 'T12:00:00+09:00'));
      var y = '', m = '', d = '', w = '';
      for (var i = 0; i < parts.length; i++) {
        var p = parts[i];
        if (p.type === 'year') y = p.value;
        else if (p.type === 'month') m = p.value;
        else if (p.type === 'day') d = p.value;
        else if (p.type === 'weekday') w = p.value;
      }
      return y + '년 ' + m + '월 ' + d + '일 (' + w + ')';
    } catch (e) { return ds; }
  }
  function dayDiff(ds, today) {
    return Math.round((Date.parse(ds + 'T00:00:00+09:00') - Date.parse(today + 'T00:00:00+09:00')) / 86400000);
  }
  function ddayText(diff) { return diff <= 0 ? '오늘!' : 'D-' + diff; }
  function fmtTime24(t) {
    var m = /^(\d{2}):(\d{2})$/.exec(t || '');
    if (!m) return t || '';
    var H = Number(m[1]), M = Number(m[2]);
    var ampm = H < 12 ? '오전' : '오후';
    var hr = H % 12;
    if (hr === 0) hr = 12;
    return ampm + ' ' + hr + ':' + pad2(M);
  }
  function to24(ampm, h12, m) {
    var H;
    if (ampm === 'am') H = (h12 === 12) ? 0 : h12;
    else H = (h12 === 12) ? 12 : h12 + 12;
    return pad2(H) + ':' + pad2(m);
  }
  function from24(t) {
    var m = /^(\d{2}):(\d{2})$/.exec(t || '');
    if (!m) return { ampm: 'pm', h: 2, m: 0 };
    var H = Number(m[1]);
    return { ampm: H < 12 ? 'am' : 'pm', h: (H % 12) === 0 ? 12 : H % 12, m: Number(m[2]) };
  }
  function fmtClock(ms) {
    try { return CLOCK_FMT.format(new Date(ms)); } catch (e) { return ''; }
  }
  function tsMs(v) {
    if (typeof v === 'number' && isFinite(v)) return v;
    var t = Date.parse(String(v || ''));
    return isNaN(t) ? 0 : t;
  }

  /* ───────────── URL 검증 ───────────── */
  function safeHttpsUrl(raw) {
    if (typeof raw !== 'string') return null;
    var s = raw.trim();
    if (!s) return null;
    var u;
    try { u = new URL(s); } catch (e) { return null; }
    if (u.protocol !== 'https:') return null;
    return u.href;
  }
  function hostOfUrl(url) {
    try { return new URL(url).hostname.toLowerCase(); } catch (e) { return ''; }
  }
  function safeYoutubeUrl(raw) {
    var href = safeHttpsUrl(raw);
    if (!href) return null;
    var host = hostOfUrl(href);
    if (YT_HOSTS.indexOf(host) === -1) return null;
    return href;
  }
  function firstUrlToken(text) {
    var m = String(text).match(/https?:\/\/[^\s<>"'`]+/i);
    if (!m) return null;
    return m[0].replace(/[)\],.;!?]+$/g, '');
  }
  function extractYoutubeLink(raw) {
    var text = String(raw || '').trim();
    if (!text) return { url: '' };
    var candidate = firstUrlToken(text);
    if (!candidate) {
      var bare = text.split(/\s+/)[0];
      if (/^(www\.|m\.|music\.)?(youtube\.com|youtu\.be)\//i.test(bare)) candidate = 'https://' + bare;
    }
    if (!candidate) return { error: '유튜브 주소(https://...)를 찾지 못했어요. 주소를 그대로 붙여넣어 주세요.' };
    var u;
    try { u = new URL(candidate); } catch (e) { return { error: '유튜브 주소를 확인할 수 없어요. 주소를 다시 확인해 주세요.' }; }
    if (u.protocol !== 'https:') return { error: 'https:// 로 시작하는 유튜브 주소만 넣을 수 있어요.' };
    var host = u.hostname.toLowerCase();
    if (YT_HOSTS.indexOf(host) === -1) return { error: '유튜브(youtu.be · youtube.com) 주소만 넣을 수 있어요.' };
    var hasVideo = host === 'youtu.be'
      ? u.pathname.length > 1
      : (u.searchParams.has('v') || /^\/(shorts|live|embed)\/[^/]+/.test(u.pathname));
    if (!hasVideo) return { error: '영상 주소가 맞는지 한 번 더 확인해 주세요.' };
    return { url: u.href };
  }
  function extractHttpsLink(raw) {
    var text = String(raw || '').trim();
    if (!text) return { error: '악보 주소를 붙여 넣어 주세요.' };
    var token = firstUrlToken(text);
    if (!token) {
      var bare = text.split(/\s+/)[0];
      if (/^[a-z0-9-]+(\.[a-z0-9-]+)+\/\S*/i.test(bare)) {
        var href = safeHttpsUrl('https://' + bare);
        if (href) return { url: href };
      }
      return { error: 'https:// 로 시작하는 악보 주소를 확인해 주세요.' };
    }
    var candidate = token.replace(/^http:\/\//i, 'https://');
    var safe = safeHttpsUrl(candidate);
    if (!safe) return { error: 'https:// 로 시작하는 주소만 저장할 수 있어요.' };
    return { url: safe };
  }
  function extractMapInfo(text) {
    var raw = String(text || '').trim();
    if (!raw) return { empty: true };
    var token = firstUrlToken(raw);
    if (token) {
      var candidate = token.replace(/^http:\/\//i, 'https://');
      var href = safeHttpsUrl(candidate);
      if (href) {
        var host = hostOfUrl(href);
        var kind = 'link';
        if (NAVER_HOSTS.indexOf(host) !== -1) kind = 'naver';
        else if (KAKAO_HOSTS.indexOf(host) !== -1) kind = 'kakao';
        return { url: href, kind: kind, label: kind === 'naver' ? '네이버지도' : kind === 'kakao' ? '카카오맵' : '링크' };
      }
    }
    var query = raw.replace(/https?:\/\/\S+/gi, ' ').replace(/\s+/g, ' ').trim() || raw;
    return { query: query, kind: 'search', label: '주소 검색' };
  }
  function naverSearchUrl(q) { return 'https://map.naver.com/p/search/' + encodeURIComponent(q); }
  function kakaoSearchUrl(q) { return 'https://map.kakao.com/link/search/' + encodeURIComponent(q); }

  /* ───────────── 데이터 정리 ───────────── */
  function normalizeSong(o) {
    if (!o || typeof o !== 'object') return null;
    var id = typeof o.id === 'string' ? o.id : '';
    if (!id) return null;
    var status = VALID_STATUS.indexOf(o.status) !== -1 ? o.status : 'proposed';
    var tags = Array.isArray(o.tags) ? o.tags.filter(function (t) { return typeof t === 'string'; }).slice(0, 12) : [];
    var order = Number(o.order);
    return {
      id: id,
      title: typeof o.title === 'string' ? o.title : '',
      artist: typeof o.artist === 'string' ? o.artist : '',
      youtubeUrl: safeYoutubeUrl(o.youtubeUrl) || '',
      status: status,
      order: isFinite(order) ? order : 0,
      memo: typeof o.memo === 'string' ? o.memo : '',
      tags: tags,
      proposer: typeof o.proposer === 'string' ? o.proposer : '',
      updatedAt: tsMs(o.updatedAt)
    };
  }
  function normalizeSched(o) {
    if (!o || typeof o !== 'object') return null;
    var id = typeof o.id === 'string' ? o.id : '';
    if (!id || typeof o.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.date)) return null;
    var st = /^\d{2}:\d{2}$/.test(o.startTime || '') ? o.startTime : '14:00';
    var et = /^\d{2}:\d{2}$/.test(o.endTime || '') ? o.endTime : '16:00';
    var prov = (o.mapProvider === 'naver' || o.mapProvider === 'kakao' || o.mapProvider === 'link' || o.mapProvider === 'search') ? o.mapProvider : '';
    return {
      id: id,
      date: o.date,
      startTime: st,
      endTime: et,
      place: typeof o.place === 'string' ? o.place : '',
      mapRaw: typeof o.mapRaw === 'string' ? o.mapRaw : '',
      mapUrl: safeHttpsUrl(o.mapUrl) || '',
      mapProvider: prov,
      updatedAt: tsMs(o.updatedAt)
    };
  }
  function normalizeScore(o) {
    if (!o || typeof o !== 'object') return null;
    var id = typeof o.id === 'string' ? o.id : '';
    var songId = typeof o.songId === 'string' ? o.songId : '';
    var url = safeHttpsUrl(o.url);
    if (!id || !songId || !url) return null;
    var session = (typeof o.session === 'string' && o.session.trim()) ? o.session.trim() : '그외';
    return {
      id: id,
      songId: songId,
      session: session,
      title: typeof o.title === 'string' ? o.title : '',
      url: url,
      driveFileId: typeof o.driveFileId === 'string' ? o.driveFileId : '',
      memo: typeof o.memo === 'string' ? o.memo : '',
      updatedAt: tsMs(o.updatedAt)
    };
  }
  function prunePastSchedules() {
    var today = kstTodayStr();
    var before = state.scheds.length;
    state.scheds = state.scheds.filter(function (s) { return s.date >= today; });
    return before - state.scheds.length;
  }
  function applyState(data) {
    if (!data || typeof data !== 'object') return;
    if (Array.isArray(data.songs)) state.songs = data.songs.map(normalizeSong).filter(function (x) { return !!x; });
    if (Array.isArray(data.schedules)) state.scheds = data.schedules.map(normalizeSched).filter(function (x) { return !!x; });
    if (Array.isArray(data.scores)) state.scores = data.scores.map(normalizeScore).filter(function (x) { return !!x; });
    var df = safeHttpsUrl(data.driveFolderUrl);
    if (df) state.driveFolderUrl = df;
    var removed = Number(data.removedPast) || 0;
    removed += prunePastSchedules();
    state.removedPast = removed;
    state.lastSync = Date.now();
    state.online = true;
    state.errMsg = '';
  }
  function shareLinkFor(url) {
    var base = location.href.split('#')[0].split('?')[0];
    return base + '?api=' + encodeURIComponent(url);
  }
  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text);
    }
    return new Promise(function (resolve, reject) {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '0';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      document.body.removeChild(ta);
      if (ok) resolve(); else reject(new Error('copy failed'));
    });
  }

  /* ───────────── 서버 통신 (Apps Script) ───────────── */
  function toQuery(params) {
    var out = [];
    for (var k in params) {
      if (!Object.prototype.hasOwnProperty.call(params, k)) continue;
      if (params[k] === undefined || params[k] === null) continue;
      out.push(encodeURIComponent(k) + '=' + encodeURIComponent(params[k]));
    }
    return out.join('&');
  }
  function fetchJson(url, init, timeoutMs) {
    return new Promise(function (resolve) {
      var done = false;
      var timer = setTimeout(function () { if (!done) { done = true; resolve({ __net: true, timeout: true }); } }, timeoutMs || 25000);
      try {
        fetch(url, init).then(function (res) { return res.text(); }).then(function (t) {
          if (done) return;
          done = true;
          clearTimeout(timer);
          var j = null;
          try { j = JSON.parse(t); } catch (e) { j = null; }
          if (j && typeof j === 'object') resolve(j);
          else resolve({ __net: true, raw: String(t).slice(0, 200) });
        }).catch(function (err) {
          if (!done) { done = true; clearTimeout(timer); resolve({ __net: true, error: String(err && err.message ? err.message : err) }); }
        });
      } catch (e) {
        done = true; clearTimeout(timer); resolve({ __net: true, error: String(e && e.message ? e.message : e) });
      }
    });
  }
  function jsonpGet(url, timeoutMs) {
    return new Promise(function (resolve) {
      var cb = '__ru22_jsonp_' + Math.random().toString(36).slice(2, 10);
      var s = document.createElement('script');
      var finished = false;
      var t = setTimeout(function () { finish({ ok: false, code: 'timeout', error: '서버 응답이 오지 않아요. 잠시 뒤 다시 시도해 주세요.' }); }, timeoutMs || 25000);
      function finish(v) {
        if (finished) return;
        finished = true;
        clearTimeout(t);
        try { delete window[cb]; } catch (e) { window[cb] = undefined; }
        if (s.parentNode) s.parentNode.removeChild(s);
        resolve(v && typeof v === 'object' ? v : { ok: false, code: 'bad_response', error: '서버 응답을 읽지 못했어요.' });
      }
      window[cb] = function (data) { finish(data); };
      s.onerror = function () { finish({ ok: false, code: 'network', error: '서버에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.' }); };
      s.src = url + (url.indexOf('?') >= 0 ? '&' : '?') + 'callback=' + encodeURIComponent(cb);
      document.head.appendChild(s);
    });
  }
  function apiGet(params, timeoutMs) {
    var url = state.gasUrl + (state.gasUrl.indexOf('?') >= 0 ? '&' : '?') + toQuery(params);
    return fetchJson(url, { method: 'GET', redirect: 'follow', cache: 'no-store' }, timeoutMs || 25000).then(function (d) {
      if (!d.__net) return d;
      return jsonpGet(url, timeoutMs || 25000);   // CORS가 막히는 환경이면 JSONP로 한 번 더
    });
  }
  function apiPost(payload, timeoutMs) {
    var body = JSON.stringify(payload);
    var ms = timeoutMs || 30000;
    return fetchJson(state.gasUrl, {
      method: 'POST', redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: body
    }, ms).then(function (d) {
      if (!d.__net) return d;
      if (body.length <= 6000) {
        // POST가 CORS에 막히면 GET JSONP 중계(relay)로 한 번 더 (작은 본문만)
        var p = { action: 'relay', payload: body };
        return jsonpGet(state.gasUrl + (state.gasUrl.indexOf('?') >= 0 ? '&' : '?') + toQuery(p), ms);
      }
      return { ok: false, code: 'network', error: '서버에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.' };
    });
  }
  function netTask(fn) {
    pendingOps++;
    var p = netChain.then(fn, fn);
    netChain = p.then(function () { pendingOps = Math.max(0, pendingOps - 1); }, function () { pendingOps = Math.max(0, pendingOps - 1); });
    return p;
  }
  function errText(d, fallback) {
    if (d && typeof d === 'object') return d.error || d.message || d.code || fallback;
    return fallback;
  }

  function loadState(opts) {
    opts = opts || {};
    if (!state.gasUrl) { render(); return Promise.resolve(false); }
    if (loadingPromise) return loadingPromise;
    state.loading = true;
    renderTopBar();
    loadingPromise = netTask(function () {
      return apiGet({ action: 'list' });
    }).then(function (d) {
      if (!d || d.ok !== true) throw new Error(errText(d, '불러오지 못했어요.'));
      applyState(d);
      if (state.removedPast > 0) toast('지난 연습일 ' + state.removedPast + '건이 자동 정리됐어요');
      if (opts.successToast) toast(opts.successToast);
      if (!sheetOpen) render(); else { renderChips(); renderTopBar(); }
      return true;
    }).catch(function (err) {
      state.online = false;
      state.errMsg = (err && err.message) ? err.message : '서버에 연결하지 못했어요.';
      if (!opts.silent) toast('불러오지 못했어요. ' + state.errMsg);
      if (!sheetOpen) render(); else { renderChips(); renderTopBar(); }
      return false;
    }).then(function (v) {
      state.loading = false;
      loadingPromise = null;
      renderTopBar();
      return v;
    });
    return loadingPromise;
  }
  function refreshNow() {
    if (!state.gasUrl) { toast('먼저 ⚙ 연동 설정에서 함께 쓰는 앱 주소를 넣어 주세요.'); openSettings(); return; }
    if (state.loading) return;
    loadState({ silent: false }).then(function (ok) {
      if (ok) toast('최신 목록으로 불러왔어요');
    });
  }
  function requireApi() {
    if (state.gasUrl) return true;
    toast('먼저 ⚙ 연동 설정에서 함께 쓰는 앱 주소를 넣어 주세요.');
    openSettings();
    return false;
  }
  function mutate(payload, opts) {
    opts = opts || {};
    if (!state.gasUrl) {
      toast('먼저 ⚙ 연동 설정에서 함께 쓰는 앱 주소를 넣어 주세요.');
      openSettings();
      return Promise.reject(new Error('no-api'));
    }
    state.saving++;
    renderTopBar();
    var ms = payload && payload.action === 'uploadScoreFile' ? 120000 : 30000;
    return netTask(function () { return apiPost(payload, ms); }).then(function (d) {
      if (!d || d.ok !== true) throw new Error(errText(d, '저장하지 못했어요.'));
      applyState(d);
      if (!sheetOpen) render(); else { renderChips(); renderTopBar(); }
      return d;
    }).catch(function (err) {
      if (err && err.message === 'no-api') throw err;
      var msg = (err && err.message) ? err.message : '서버에 연결하지 못했어요.';
      state.errMsg = msg;
      if (!opts.quiet) toast('저장하지 못했어요. ' + msg);
      throw err;
    }).then(function (v) {
      state.saving = Math.max(0, state.saving - 1);
      renderTopBar();
      return v;
    }, function (e) {
      state.saving = Math.max(0, state.saving - 1);
      renderTopBar();
      throw e;
    });
  }

  /* ───────────── 시트 / 확인 / 달력 ───────────── */
  function openSheet(title, contentNode) {
    sheetTitle.textContent = title;
    sheetBody.replaceChildren(contentNode);
    sheetOverlay.hidden = false;
    sheetOpen = true;
    document.body.classList.add('no-scroll');
    try { sheetReturnFocus = document.activeElement; } catch (e) { sheetReturnFocus = null; }
    setTimeout(function () {
      var first = sheetBody.querySelector('input:not([type=file]):not([hidden]), textarea, select, button');
      if (first && typeof first.focus === 'function') {
        try { first.focus({ preventScroll: true }); } catch (e) { try { first.focus(); } catch (e2) {} }
      }
    }, 30);
  }
  function closeSheet() {
    sheetOverlay.hidden = true;
    sheetOpen = false;
    document.body.classList.remove('no-scroll');
    sheetBody.replaceChildren();
    if (sheetReturnFocus && typeof sheetReturnFocus.focus === 'function') {
      try { sheetReturnFocus.focus({ preventScroll: true }); } catch (e) {}
    }
    sheetReturnFocus = null;
    ui.memoEditId = null;
    render();
  }
  function openConfirm(opts) {
    confirmTitle.textContent = opts.title;
    confirmMsg.textContent = opts.message;
    confirmOk.textContent = opts.okLabel || '삭제';
    confirmCb = opts.onOk;
    confirmOverlay.hidden = false;
    setTimeout(function () { try { confirmCancel.focus(); } catch (e) {} }, 20);
  }
  function closeConfirm() {
    confirmOverlay.hidden = true;
    confirmCb = null;
  }
  function openCalendar(initial, onPick) {
    var today = kstTodayStr();
    var base = (initial && /^\d{4}-\d{2}-\d{2}$/.test(initial) && initial >= today) ? initial : today;
    var parts = base.split('-');
    calState.y = Number(parts[0]);
    calState.m = Number(parts[1]) - 1;
    calState.selected = initial || '';
    calState.onPick = onPick;
    renderCalendar();
    calOverlay.hidden = false;
  }
  function closeCalendar() {
    calOverlay.hidden = true;
    calState.onPick = null;
  }
  function renderCalendar() {
    var today = kstTodayStr();
    var tp = today.split('-');
    var ty = Number(tp[0]), tm = Number(tp[1]);
    var y = calState.y, m = calState.m;
    var atMinMonth = (y < ty) || (y === ty && m <= tm - 1);
    var prevBtn = h('button', {
      type: 'button', class: 'icon-btn', 'aria-label': '이전 달', disabled: atMinMonth,
      onclick: function () { calState.m--; if (calState.m < 0) { calState.m = 11; calState.y--; } renderCalendar(); }
    }, '◀');
    var nextBtn = h('button', {
      type: 'button', class: 'icon-btn', 'aria-label': '다음 달',
      onclick: function () { calState.m++; if (calState.m > 11) { calState.m = 0; calState.y++; } renderCalendar(); }
    }, '▶');
    var grid = h('div', { class: 'cal-grid' });
    var wds = ['일', '월', '화', '수', '목', '금', '토'];
    for (var wi = 0; wi < wds.length; wi++) grid.appendChild(h('span', { class: 'cal-wd', 'aria-hidden': 'true' }, wds[wi]));
    var first = new Date(y, m, 1).getDay();
    var daysIn = new Date(y, m + 1, 0).getDate();
    for (var i = 0; i < first; i++) grid.appendChild(h('span', { class: 'cal-blank', 'aria-hidden': 'true' }));
    for (var d = 1; d <= daysIn; d++) {
      (function (dd) {
        var ds = y + '-' + pad2(m + 1) + '-' + pad2(dd);
        var past = ds < today;
        var cls = 'cal-day' + (ds === today ? ' is-today' : '') + (ds === calState.selected ? ' is-sel' : '');
        grid.appendChild(h('button', {
          type: 'button', class: cls, disabled: past,
          'aria-pressed': String(ds === calState.selected),
          'aria-label': y + '년 ' + (m + 1) + '월 ' + dd + '일' + (ds === today ? ' (오늘)' : ''),
          'data-date': ds,
          onclick: function () {
            var cb = calState.onPick;
            closeCalendar();
            if (cb) cb(ds);
          }
        }, String(dd)));
      })(d);
    }
    var panel = h('div', { class: 'cal-pop', role: 'dialog', 'aria-modal': 'true', 'aria-label': '날짜 선택' },
      h('div', { class: 'cal-head' }, prevBtn, h('strong', { class: 'cal-title' }, y + '년 ' + (m + 1) + '월'), nextBtn),
      grid,
      h('div', { class: 'cal-foot' },
        h('span', { class: 'hint' }, '지난 날짜는 고를 수 없어요'),
        h('button', { type: 'button', class: 'btn', onclick: closeCalendar }, '닫기'))
    );
    calOverlay.replaceChildren(panel);
  }

  /* ───────────── 머리말 요약 · 탭 · 상단 바 ───────────── */
  function chipEl(k, v, unit, none) {
    return h('div', { class: 'chip' },
      h('span', { class: 'chip-k' }, k),
      h('span', { class: 'chip-v' + (none ? ' none' : '') }, v, unit ? h('small', null, unit) : null)
    );
  }
  function renderChips() {
    var today = kstTodayStr();
    var c = { confirmed: 0, practicing: 0, proposed: 0 };
    for (var i = 0; i < state.songs.length; i++) {
      var s = state.songs[i];
      if (c[s.status] !== undefined) c[s.status]++;
    }
    var upcoming = state.scheds.slice().sort(cmpSched)[0];
    var nextVal = '없음', nextNone = true;
    if (upcoming) {
      nextVal = ddayText(dayDiff(upcoming.date, today));
      nextNone = false;
    }
    chipsEl.replaceChildren(
      chipEl('확정 곡', String(c.confirmed), '곡', false),
      chipEl('연습 곡', String(c.practicing), '곡', false),
      chipEl('제안 곡', String(c.proposed), '곡', false),
      chipEl('다음 연습', nextVal, null, nextNone)
    );
  }
  function renderTabs() {
    var isSongs = ui.tab === 'songs';
    tabSongs.setAttribute('aria-selected', String(isSongs));
    tabSched.setAttribute('aria-selected', String(!isSongs));
    panelSongs.hidden = !isSongs;
    panelSched.hidden = isSongs;
  }
  function syncLineEl() {
    if (!state.gasUrl) {
      return h('p', { class: 'sync-line', id: 'syncLine', 'data-state': 'off' },
        h('span', { class: 'sync-dot', 'aria-hidden': 'true' }),
        h('span', null, '아직 연동 전이에요. ⚙ 연동 설정에서 함께 쓰는 앱 주소를 넣으면 멤버들과 실시간으로 함께 편집할 수 있어요.')
      );
    }
    if (state.loading && !state.lastSync) {
      return h('p', { class: 'sync-line busy', id: 'syncLine', 'data-state': 'busy' },
        h('span', { class: 'sync-dot', 'aria-hidden': 'true' }), h('span', null, '불러오는 중…'));
    }
    if (state.online === false) {
      return h('p', { class: 'sync-line err', id: 'syncLine', 'data-state': 'err' },
        h('span', { class: 'sync-dot', 'aria-hidden': 'true' }),
        h('span', null, '⚠ ' + (state.errMsg || '서버에 연결하지 못했어요.') + ' — 🔄 새로고침으로 다시 시도해 주세요.'));
    }
    var mod = lastModifiedLabel();
    return h('p', { class: 'sync-line ok', id: 'syncLine', 'data-state': 'ok' },
      h('span', { class: 'sync-dot', 'aria-hidden': 'true' }),
      h('span', null, '☁ 실시간 공동 편집 중' + (mod ? ' · 마지막 수정 ' + mod : '') + (state.saving > 0 ? ' · 저장 중…' : '')));
  }
  function lastModifiedLabel() {
    var best = 0;
    var lists = [state.songs, state.schedules, state.scores];
    for (var i = 0; i < lists.length; i++) {
      var arr = lists[i] || [];
      for (var j = 0; j < arr.length; j++) {
        var raw = arr[j] && arr[j].updatedAt;
        var ms = typeof raw === 'number' ? raw : Date.parse(raw);
        if (ms > best && isFinite(ms)) best = ms;
      }
    }
    if (!best) return '';
    var d = new Date(best);
    var now = new Date();
    var hh = String(d.getHours()).padStart(2, '0');
    var mm = String(d.getMinutes()).padStart(2, '0');
    if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()) {
      return hh + ':' + mm;
    }
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + hh + ':' + mm;
  }
  function isAdminMode() {
    try { return sessionStorage.getItem('ru22_admin') === '1'; } catch (e) { return false; }
  }
  function setAdminMode(on) {
    try {
      if (on) sessionStorage.setItem('ru22_admin', '1');
      else sessionStorage.removeItem('ru22_admin');
    } catch (e) {}
    renderTopBar();
  }
  function renderTopBar() {
    topBar.replaceChildren();
    var df = safeHttpsUrl(state.driveFolderUrl) || DRIVE_FOLDER_URL;
    var bar = h('div', { class: 'score-bar top-acts' },
      h('a', { class: 'btn', href: df, target: '_blank', rel: 'noopener', 'data-act': 'drive-folder' }, '📂 드라이브 폴더 ↗'),
      h('button', { type: 'button', class: 'btn', 'data-act': 'refresh', disabled: state.loading, onclick: refreshNow }, state.loading ? '불러오는 중…' : '🔄 새로고침'),
      isAdminMode() ? h('button', { type: 'button', class: 'btn', 'data-act': 'settings', onclick: function () { openSettings(); } }, '⚙ 연동 설정') : null
    );
    topBar.appendChild(bar);
    topBar.appendChild(syncLineEl());
  }
  function render() {
    renderChips();
    renderTabs();
    renderTopBar();
    renderSongs();
    renderSched();
  }
  function setTab(tab, opts) {
    ui.tab = tab === 'sched' ? 'sched' : 'songs';
    if (opts && opts.user) {
      try { sessionStorage.setItem(TAB_KEY, ui.tab); } catch (e) {}
    }
    render();
    if (ui.tab === 'sched' && state.gasUrl && state.online === true && !loadingPromise && pendingOps === 0) {
      loadState({ silent: true });   // 탭을 열 때 서버에서 지난 연습일을 한 번 더 정리한다
    }
  }

  /* ───────────── 정렬 ───────────── */
  function cmpOrder(a, b) {
    if (a.order !== b.order) return a.order - b.order;
    if (a.updatedAt !== b.updatedAt) return a.updatedAt - b.updatedAt;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  }
  function cmpProposed(a, b) {
    if (a.updatedAt !== b.updatedAt) return b.updatedAt - a.updatedAt;
    return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
  }
  function cmpSched(a, b) {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    if (a.startTime !== b.startTime) return a.startTime < b.startTime ? -1 : 1;
    if (a.updatedAt !== b.updatedAt) return a.updatedAt - b.updatedAt;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  }
  function nextOrder(status, excludeId) {
    if (status === 'proposed' || status === 'archived') return 0;
    var max = -1;
    for (var i = 0; i < state.songs.length; i++) {
      var s = state.songs[i];
      if (excludeId && s.id === excludeId) continue;
      if (s.status === status && isFinite(s.order)) max = Math.max(max, s.order);
    }
    return max + 1;
  }
  function songPayload(song, patch) {
    var out = {
      id: song.id, title: song.title, artist: song.artist, youtubeUrl: song.youtubeUrl,
      status: song.status, order: song.order, memo: song.memo, tags: song.tags.slice(),
      proposer: song.proposer || ''
    };
    if (patch) for (var k in patch) if (Object.prototype.hasOwnProperty.call(patch, k)) out[k] = patch[k];
    return out;
  }

  /* ───────────── 연습곡 탭 ───────────── */
  function emptyEl(o) {
    return h('div', { class: 'empty' },
      h('h2', null, o.title),
      h('p', null, o.body),
      h('button', { type: 'button', class: 'btn primary', onclick: o.onClick }, o.btn)
    );
  }
  function renderSongs() {
    panelSongs.replaceChildren();
    if (state.songs.length === 0) {
      if (!state.gasUrl) {
        panelSongs.appendChild(emptyEl({
          title: '아직 연동 전이에요',
          body: '단톡방에 공유된 링크로 열거나, 위의 ⚙ 연동 설정에서 함께 쓰는 앱 주소를 넣으면 곡과 악보가 여기에 나타나요.',
          btn: '⚙ 연동 설정 열기',
          onClick: function () { openSettings(); }
        }));
      } else {
        panelSongs.appendChild(emptyEl({
          title: '아직 올라온 곡이 없어요',
          body: '공연에서 함께 하고 싶은 곡, 연습해 보고 싶은 곡을 첫 번째로 제안해 보세요.',
          btn: '+ 곡 제안하기',
          onClick: function () { openSongSheet(null); }
        }));
      }
      return;
    }
    panelSongs.appendChild(h('button', { type: 'button', class: 'btn primary wide add-btn', onclick: function () { openSongSheet(null); } }, '+ 곡 제안하기'));

    var confirmed = state.songs.filter(function (s) { return s.status === 'confirmed'; }).sort(cmpOrder);
    var practicing = state.songs.filter(function (s) { return s.status === 'practicing'; }).sort(cmpOrder);
    var proposed = state.songs.filter(function (s) { return s.status === 'proposed'; }).sort(cmpProposed);
    var archived = state.songs.filter(function (s) { return s.status === 'archived'; }).sort(function (a, b) { return (b.updatedAt - a.updatedAt) || (b.id < a.id ? -1 : 1); });

    panelSongs.appendChild(groupEl('confirmed', '공연곡 확정', confirmed, true, '공연에서 하기로 정한 곡을 여기에 모아요.'));
    panelSongs.appendChild(groupEl('practicing', '연습해보기', practicing, true, '다음 공연 후보로 쳐 보는 곡이에요.'));
    panelSongs.appendChild(groupEl('proposed', '연습곡 제안', proposed, false, '아직 아무 곡도 제안되지 않았어요.'));
    if (archived.length) panelSongs.appendChild(archiveEl(archived));
  }
  function groupEl(status, title, list, reorderable, emptyMsg) {
    var sec = h('section', { class: 'group', 'data-group': status, 'aria-label': title });
    sec.appendChild(h('div', { class: 'group-head' },
      h('span', { class: 'dot d-' + status }),
      h('h2', null, title),
      h('span', { class: 'count' }, list.length + '곡')
    ));
    var cards = h('div', { class: 'cards' });
    if (list.length === 0) {
      cards.appendChild(h('p', { class: 'group-empty' }, emptyMsg));
    } else {
      list.forEach(function (song, idx) { cards.appendChild(songCard(song, idx, list.length, reorderable)); });
    }
    sec.appendChild(cards);
    return sec;
  }
  function archiveEl(list) {
    var sec = h('section', { class: 'group archive', 'data-group': 'archived', 'aria-label': '취소한 곡' });
    var head = h('button', {
      type: 'button', class: 'archive-head', 'aria-expanded': String(ui.archiveOpen),
      onclick: function () { ui.archiveOpen = !ui.archiveOpen; render(); }
    },
      h('span', { class: 'dot d-archived' }),
      h('span', { class: 'archive-title' }, '취소한 곡'),
      h('span', { class: 'count' }, list.length + '곡'),
      h('span', { class: 'chev', 'aria-hidden': 'true' }, '▼')
    );
    sec.appendChild(head);
    if (ui.archiveOpen) {
      var cards = h('div', { class: 'cards' });
      list.forEach(function (song) { cards.appendChild(songCard(song, 0, 1, false)); });
      sec.appendChild(cards);
    }
    return sec;
  }
  function songTitleEl(song) {
    var yt = safeYoutubeUrl(song.youtubeUrl);
    var ttl = h('span', { class: 'ttl' }, song.title || '제목 없음');
    if (yt) {
      return h('a', { class: 'song-link', href: yt, target: '_blank', rel: 'noopener', 'data-act': 'song-youtube' }, ttl, h('span', { class: 'play', 'aria-hidden': 'true' }, ' ▶'));
    }
    return h('button', {
      type: 'button', class: 'song-link plain',
      'aria-label': (song.title || '제목 없음') + ' — 눌러서 수정하기',
      onclick: function () { openSongSheet(song); }
    }, ttl);
  }
  function scoresForSong(songId) {
    return state.scores.filter(function (sc) { return sc.songId === songId; });
  }
  function scoresForSession(songId, session) {
    return state.scores.filter(function (sc) { return sc.songId === songId && sc.session === session; });
  }
  function scoreKind(sc) {
    if (sc.driveFileId) return 'drive';
    var host = hostOfUrl(sc.url);
    if (/(^|\.)(drive|docs)\.google\.com$/.test(host)) return 'drive';
    return 'link';
  }
  function scoreChipEl(song, session, items) {
    if (items.length === 0) {
      return h('button', {
        type: 'button', class: 'score-chip', 'data-score-session': session, 'data-filled': '0',
        onclick: function () { openScoreAdd(song, session, null); }
      }, session);
    }
    var kind = scoreKind(items[0]);
    return h('button', {
      type: 'button', class: 'score-chip s-' + kind, 'data-score-session': session, 'data-filled': '1',
      onclick: function () { openScoreView(song, session); }
    },
      h('span', { class: 'sc-name' }, session),
      h('span', { class: 'sc-src' }, KIND_LABEL[kind])
    );
  }
  function scoresBlockEl(song) {
    var mine = scoresForSong(song.id);
    var sessions = DEFAULT_SESSIONS.slice();
    for (var i = 0; i < mine.length; i++) {
      if (sessions.indexOf(mine[i].session) === -1) sessions.push(mine[i].session);
    }
    var chips = h('div', { class: 'score-chips' });
    for (var j = 0; j < sessions.length; j++) {
      chips.appendChild(scoreChipEl(song, sessions[j], scoresForSession(song.id, sessions[j])));
    }
    chips.appendChild(h('button', {
      type: 'button', class: 'score-chip add', 'data-act': 'score-add-custom',
      onclick: function () { openScoreAdd(song, null, null); }
    }, '+ 세션 추가'));
    return h('div', { class: 'scores' }, h('span', { class: 'scores-k' }, '악보'), chips);
  }
  function songCard(song, idx, total, reorderable) {
    var card = h('article', { class: 'card song-card', 'data-song-id': song.id, 'data-status': song.status });
    var top = h('div', { class: 'song-top' }, h('h3', { class: 'song-title' }, songTitleEl(song)));
    if (reorderable) {
      top.appendChild(h('div', { class: 'order-btns' },
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': '위로 올리기', 'data-act': 'up', disabled: idx === 0, onclick: function () { moveSong(song.id, -1); } }, '↑'),
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': '아래로 내리기', 'data-act': 'down', disabled: idx === total - 1, onclick: function () { moveSong(song.id, 1); } }, '↓')
      ));
    }
    card.appendChild(top);

    if (song.artist || song.proposer) {
      var metaText = song.artist || '';
      if (song.proposer) metaText = (metaText ? metaText + ' · ' : '') + '제안: ' + song.proposer;
      card.appendChild(h('p', { class: 'artist' }, metaText));
    }

    if (song.status !== 'archived') card.appendChild(scoresBlockEl(song));

    if (song.tags.length > 0) {
      card.appendChild(h('div', { class: 'tags' }, song.tags.map(function (t) { return h('span', { class: 'tag' }, t); })));
    }

    var memo = h('div', { class: 'memo' });
    if (ui.memoEditId === song.id && song.status !== 'archived') {
      var ta = h('textarea', { class: 'textarea memo-ta', rows: '3', placeholder: '예) 키 D, 템포 92, 인트로 4카운트, 2절부터 기타 솔로', 'aria-label': '세션 메모' });
      ta.value = song.memo;
      memo.appendChild(h('div', { class: 'memo-head' }, h('span', { class: 'memo-k' }, '세션 메모')));
      memo.appendChild(ta);
      memo.appendChild(h('div', { class: 'memo-edit-row' },
        h('button', { type: 'button', class: 'btn ok', onclick: function () { saveMemo(song.id, ta.value); } }, '저장'),
        h('button', { type: 'button', class: 'btn', onclick: function () { ui.memoEditId = null; render(); } }, '취소')
      ));
      setTimeout(function () { try { ta.focus(); } catch (e) {} }, 0);
    } else {
      var head = h('div', { class: 'memo-head' }, h('span', { class: 'memo-k' }, '세션 메모'));
      if (song.status !== 'archived') {
        head.appendChild(h('button', {
          type: 'button', class: 'memo-edit', 'data-act': 'memo-edit',
          onclick: function () { ui.memoEditId = song.id; render(); }
        }, song.memo ? '메모 수정' : '메모 추가'));
      }
      memo.appendChild(head);
      if (song.memo) memo.appendChild(h('p', { class: 'memo-text' }, song.memo));
      else memo.appendChild(h('p', { class: 'memo-empty' }, '아직 적어 둔 세션 메모가 없어요.'));
    }
    card.appendChild(memo);

    var acts = h('div', { class: 'acts' });
    function addAct(label, cls, fn) {
      acts.appendChild(h('button', { type: 'button', class: 'btn' + (cls ? ' ' + cls : ''), onclick: fn }, label));
    }
    if (song.status === 'proposed') {
      addAct('연습해보기', 'warn', function () { setSongStatus(song.id, 'practicing'); });
      addAct('공연곡 확정', 'ok', function () { setSongStatus(song.id, 'confirmed'); });
      addAct('취소', '', function () { setSongStatus(song.id, 'archived'); });
      addAct('수정', '', function () { openSongSheet(song); });
    } else if (song.status === 'practicing') {
      addAct('공연곡 확정', 'ok', function () { setSongStatus(song.id, 'confirmed'); });
      addAct('제안', 'info', function () { setSongStatus(song.id, 'proposed'); });
      addAct('취소', '', function () { setSongStatus(song.id, 'archived'); });
      addAct('수정', '', function () { openSongSheet(song); });
    } else if (song.status === 'confirmed') {
      addAct('연습으로', 'warn', function () { setSongStatus(song.id, 'practicing'); });
      addAct('취소', '', function () { setSongStatus(song.id, 'archived'); });
      addAct('수정', '', function () { openSongSheet(song); });
    } else if (song.status === 'archived') {
      addAct('다시 제안', 'info', function () { setSongStatus(song.id, 'proposed'); });
      addAct('연습해보기', 'warn', function () { setSongStatus(song.id, 'practicing'); });
      addAct('완전 삭제', 'danger-ghost', function () { askDeleteSong(song); });
    }
    card.appendChild(acts);
    return card;
  }

  function moveSong(id, dir) {
    if (!requireApi()) return;
    var song = state.songs.filter(function (s) { return s.id === id; })[0];
    if (!song) return;
    var group = state.songs.filter(function (s) { return s.status === song.status; }).sort(cmpOrder);
    var i = group.map(function (s) { return s.id; }).indexOf(id);
    var j = i + dir;
    if (i < 0 || j < 0 || j >= group.length) return;
    var swapped = group.slice();
    var tmp = swapped[i];
    swapped[i] = swapped[j];
    swapped[j] = tmp;
    var ids = swapped.map(function (s) { return s.id; });
    var prevOrders = group.map(function (s) { return { id: s.id, order: s.order }; });
    swapped.forEach(function (s, idx) { s.order = idx; });   // 먼저 화면에 반영하고 서버에 저장
    render();
    toast(dir < 0 ? '위로 올렸어요' : '아래로 내렸어요');
    mutate({ action: 'reorderSongs', status: song.status, ids: ids }, { quiet: true }).catch(function () {
      prevOrders.forEach(function (o) {
        for (var k = 0; k < state.songs.length; k++) if (state.songs[k].id === o.id) state.songs[k].order = o.order;
      });
      render();
      toast('순서를 저장하지 못했어요. 다시 시도해 주세요.');
    });
  }
  function setSongStatus(id, status) {
    if (!requireApi()) return;
    var song = state.songs.filter(function (s) { return s.id === id; })[0];
    if (!song) return;
    var copy = songPayload(song, { status: status, order: nextOrder(status, id) });
    mutate({ action: 'upsertSong', song: copy }).then(function () {
      if (ui.memoEditId === id) { ui.memoEditId = null; render(); }
      var msg = { confirmed: '공연곡으로 확정했어요', practicing: '연습해보기로 옮겼어요', proposed: '연습곡 제안으로 되돌렸어요', archived: '취소한 곡 보관함으로 옮겼어요' };
      toast(msg[status] || '옮겼어요');
    }).catch(function () {});
  }
  function saveMemo(id, text) {
    if (!requireApi()) return;
    var song = state.songs.filter(function (s) { return s.id === id; })[0];
    if (!song) return;
    mutate({ action: 'upsertSong', song: songPayload(song, { memo: String(text).trim() }) }).then(function () {
      ui.memoEditId = null;
      render();
      toast('세션 메모를 저장했어요');
    }).catch(function () {});
  }
  function askDeleteSong(song) {
    if (!requireApi()) return;
    openConfirm({
      title: '곡을 완전히 삭제할까요?',
      message: '「' + (song.title || '제목 없음') + '」을(를) 보관함에서도 지워요. 이 곡에 올린 악보 링크와 드라이브 악보 파일도 함께 지워지고, 되돌릴 수 없어요.',
      okLabel: '완전 삭제',
      onOk: function () {
        mutate({ action: 'deleteSong', id: song.id }).then(function () { toast('곡을 삭제했어요'); }).catch(function () {});
      }
    });
  }

  /* ───────────── 곡 제안/수정 시트 ───────────── */
  function openSongSheet(existing) {
    if (!requireApi()) return;
    var isEdit = !!existing;
    var pickedStatus = existing ? existing.status : 'proposed';
    if (pickedStatus === 'archived') pickedStatus = 'proposed';
    var pickedTags = {};
    (existing ? existing.tags : []).forEach(function (t) { if (PART_TAGS.indexOf(t) !== -1) pickedTags[t] = true; });

    var titleInput = h('input', { id: 'songTitleInput', class: 'input', type: 'text', placeholder: '예) 흐린 기억 속의 그대', autocomplete: 'off', maxlength: '120' });
    titleInput.value = existing ? existing.title : '';
    var artistInput = h('input', { id: 'songArtistInput', class: 'input', type: 'text', placeholder: '예) 싸이', autocomplete: 'off', maxlength: '80' });
    artistInput.value = existing ? existing.artist : '';
    var savedMyName = '';
    try { savedMyName = localStorage.getItem(LS_MY_NAME_KEY) || ''; } catch (e) {}
    var proposerInput = h('input', { id: 'songProposerInput', class: 'input', type: 'text', placeholder: '예) 지선 (한 번 적으면 자동 기억)', autocomplete: 'name', maxlength: '40' });
    proposerInput.value = existing ? (existing.proposer || '') : savedMyName;
    var ytInput = h('input', { id: 'songYtInput', class: 'input', type: 'text', inputmode: 'url', placeholder: 'https://youtu.be/...', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
    ytInput.value = existing ? existing.youtubeUrl : '';
    var ytHint = h('p', { class: 'hint', id: 'songYtHint', 'aria-live': 'polite' });
    function syncYtHint() {
      var v = ytInput.value.trim();
      if (!v) {
        ytHint.textContent = '유튜브 영상 주소를 붙여넣으면 곡명을 눌러 바로 열 수 있어요.';
        ytHint.className = 'hint';
        return;
      }
      var res = extractYoutubeLink(v);
      if (res.error) { ytHint.textContent = res.error; ytHint.className = 'hint err'; }
      else { ytHint.textContent = '유튜브 링크로 연결돼요.'; ytHint.className = 'hint ok'; }
    }
    ytInput.addEventListener('input', syncYtHint);
    syncYtHint();

    var memoInput = h('textarea', { id: 'songMemoInput', class: 'textarea', rows: '3', placeholder: '예) 키 D, 템포 92, 인트로 4카운트, 2절부터 기타 솔로', maxlength: '2000' });
    memoInput.value = existing ? existing.memo : '';

    var errEl = h('p', { class: 'form-err', role: 'alert', hidden: true });
    function showErr(msg) { errEl.textContent = msg; errEl.hidden = false; }
    function clearErr() { errEl.hidden = true; errEl.textContent = ''; }

    var form = h('form', { class: 'form', novalidate: true });

    form.appendChild(h('div', { class: 'field' },
      h('label', { class: 'label', for: 'songTitleInput' }, '곡명 ', h('span', { class: 'req', 'aria-hidden': 'true' }, '*')),
      titleInput));
    form.appendChild(h('div', { class: 'field' },
      h('label', { class: 'label', for: 'songArtistInput' }, '아티스트 ', h('span', { class: 'opt' }, '선택')),
      artistInput));
    form.appendChild(h('div', { class: 'field' },
      h('label', { class: 'label', for: 'songProposerInput' }, '제안자 ', h('span', { class: 'opt' }, '선택')),
      proposerInput));
    form.appendChild(h('div', { class: 'field' },
      h('label', { class: 'label', for: 'songYtInput' }, '유튜브 링크 ', h('span', { class: 'opt' }, '선택')),
      ytInput, ytHint));

    if (!isEdit) {
      var statusButtons = [];
      var statusWrap = h('div', { class: 'picks', role: 'radiogroup', 'aria-label': '초기 상태' });
      var opts = [['proposed', '제안'], ['practicing', '연습해보기'], ['confirmed', '공연곡 확정']];
      for (var oi = 0; oi < opts.length; oi++) {
        (function (val, label) {
          var b = h('button', {
            type: 'button', class: 'pick', role: 'radio', 'aria-checked': String(pickedStatus === val), 'data-status': val,
            onclick: function () {
              pickedStatus = val;
              for (var x = 0; x < statusButtons.length; x++) statusButtons[x].setAttribute('aria-checked', String(statusButtons[x] === b));
            }
          }, label);
          statusButtons.push(b);
          statusWrap.appendChild(b);
        })(opts[oi][0], opts[oi][1]);
      }
      form.appendChild(h('div', { class: 'field' },
        h('span', { class: 'label' }, '처음 상태'),
        statusWrap,
        h('p', { class: 'hint' }, '나중에 카드에서 언제든 바꿀 수 있어요.')));
    }

    var tagWrap = h('div', { class: 'picks', role: 'group', 'aria-label': '파트 태그' });
    PART_TAGS.forEach(function (t) {
      var b = h('button', {
        type: 'button', class: 'pick', 'aria-pressed': String(!!pickedTags[t]),
        onclick: function () {
          if (pickedTags[t]) delete pickedTags[t]; else pickedTags[t] = true;
          b.setAttribute('aria-pressed', String(!!pickedTags[t]));
        }
      }, t);
      tagWrap.appendChild(b);
    });
    form.appendChild(h('div', { class: 'field' },
      h('span', { class: 'label' }, '파트 태그 ', h('span', { class: 'opt' }, '선택 · 여러 개 가능')),
      tagWrap));

    form.appendChild(h('div', { class: 'field' },
      h('label', { class: 'label', for: 'songMemoInput' }, '세션들이 알아야 할 것 ', h('span', { class: 'opt' }, '선택')),
      memoInput,
      h('p', { class: 'hint' }, '키, 템포, 인트로 카운트, 파트 분배처럼 합주 전에 미리 알아 두면 좋은 내용을 적어 주세요.')));

    form.appendChild(errEl);
    var submitBtn = h('button', { type: 'submit', class: 'btn primary' }, isEdit ? '수정 저장' : '제안 올리기');
    form.appendChild(h('div', { class: 'sheet-acts' },
      h('button', { type: 'button', class: 'btn', onclick: closeSheet }, '취소'),
      submitBtn));

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      clearErr();
      var title = titleInput.value.trim();
      if (!title) { showErr('곡명을 입력해 주세요.'); titleInput.focus(); return; }
      var yt = '';
      if (ytInput.value.trim()) {
        var res = extractYoutubeLink(ytInput.value);
        if (res.error) { showErr(res.error); ytInput.focus(); return; }
        yt = res.url;
      }
      var tags = PART_TAGS.filter(function (t) { return !!pickedTags[t]; });
      var memo = memoInput.value.trim();
      var artist = artistInput.value.trim();
      var song;
      var proposer = proposerInput.value.trim();
      if (!isEdit && proposer) { try { localStorage.setItem(LS_MY_NAME_KEY, proposer); } catch (e) {} }
      if (isEdit) {
        song = { id: existing.id, title: title, artist: artist, youtubeUrl: yt, status: existing.status, order: existing.order, memo: memo, tags: tags, proposer: proposer };
      } else {
        song = { id: newId('s'), title: title, artist: artist, youtubeUrl: yt, status: pickedStatus, order: nextOrder(pickedStatus), memo: memo, tags: tags, proposer: proposer };
      }
      submitBtn.disabled = true;
      mutate({ action: 'upsertSong', song: song }).then(function () {
        closeSheet();
        if (isEdit) toast('곡 정보를 고쳤어요');
        else if (pickedStatus === 'confirmed') toast('공연곡으로 확정해 올렸어요');
        else if (pickedStatus === 'practicing') toast('연습해보기로 올렸어요');
        else toast('곡을 제안했어요');
      }).catch(function (err) {
        submitBtn.disabled = false;
        if (err && err.message === 'no-api') return;
        showErr((err && err.message) ? err.message : '저장하지 못했어요.');
      });
    });

    openSheet(isEdit ? '곡 수정' : '곡 제안하기', form);
  }

  /* ───────────── 악보: 보기 시트 ───────────── */
  function openScoreView(song, session) {
    var items = scoresForSession(song.id, session);
    var wrap = h('div', { class: 'score-view' });

    if (items.length === 1) {
      wrap.appendChild(h('a', { class: 'btn primary wide', href: items[0].url, target: '_blank', rel: 'noopener', 'data-act': 'score-open-primary' }, '악보 바로 열기 ↗'));
    }

    items.forEach(function (sc) {
      var kind = scoreKind(sc);
      var box = h('div', { class: 'score-item', 'data-score-id': sc.id });
      var head = h('div', { class: 'score-item-head' },
        h('span', { class: 'src-badge s-' + kind }, KIND_LABEL[kind])
      );
      if (sc.title) head.appendChild(h('span', { class: 'score-title' }, sc.title));
      box.appendChild(head);
      if (sc.memo) box.appendChild(h('p', { class: 'score-note' }, sc.memo));
      box.appendChild(h('a', {
        class: 'btn link-btn', href: sc.url, target: '_blank', rel: 'noopener', 'data-act': 'score-open'
      }, kind === 'drive' ? (sc.driveFileId ? '드라이브에서 열기 ↗' : '드라이브 링크 열기 ↗') : '악보 열기 ↗'));
      var remainMin = kind === 'drive' ? myUploadRemainMin(sc.id) : 0;
      if (kind === 'link') {
        box.appendChild(h('div', { class: 'score-item-acts' },
          h('button', { type: 'button', class: 'btn', onclick: function () { openScoreAdd(song, session, sc); } }, '수정'),
          h('button', { type: 'button', class: 'btn danger-ghost', onclick: function () { askDeleteScore(song, sc); } }, '삭제')
        ));
      } else if (remainMin > 0) {
        box.appendChild(h('div', { class: 'score-item-acts' },
          h('button', { type: 'button', class: 'btn danger-ghost', onclick: function () { askDeleteScore(song, sc); } }, '내가 올린 파일 삭제 (' + remainMin + '분 남음)')
        ));
      }
      wrap.appendChild(box);
    });

    wrap.appendChild(h('div', { class: 'score-quick' },
      h('button', { type: 'button', class: 'btn', 'data-act': 'score-add-file', onclick: function () { openScoreAdd(song, session, null, 'file'); } }, '📁 악보 파일 추가'),
      h('button', { type: 'button', class: 'btn', 'data-act': 'score-add-link', onclick: function () { openScoreAdd(song, session, null, 'link'); } }, '🔗 외부 링크 추가')
    ));

    openSheet((song.title || '제목 없음') + ' · ' + session + ' 악보', wrap);
  }
  function askDeleteScore(song, sc) {
    if (!requireApi()) return;
    if (sc && sc.driveFileId && myUploadRemainMin(sc.id) <= 0) {
      toast('드라이브 악보는 올린 직후 30분 동안만 올린 기기에서 삭제할 수 있어요.');
      return;
    }
    openConfirm({
      title: '악보를 삭제할까요?',
      message: '「' + (song.title || '제목 없음') + '」 ' + sc.session + ' 악보' + (sc.driveFileId ? '를 지워요. 드라이브에 올린 파일도 휴지통으로 옮겨져요.' : ' 링크를 지워요.') + ' 되돌릴 수 없어요.',
      okLabel: '삭제',
      onOk: function () {
        mutate({ action: 'deleteScore', id: sc.id, trashFile: true }).then(function () {
          unmarkMyUpload(sc.id);
          closeSheet();
          toast('악보를 삭제했어요');
        }).catch(function () {});
      }
    });
  }

  /* ───────────── 악보: 추가/수정 시트 (파일 업로드 · 외부 링크) ───────────── */
  function fmtBytes(n) {
    if (n < 1024) return n + 'B';
    if (n < 1024 * 1024) return Math.round(n / 1024) + 'KB';
    return (n / (1024 * 1024)).toFixed(1) + 'MB';
  }
  function extOf(name) {
    var m = /\.([A-Za-z0-9]+)$/.exec(String(name || ''));
    return m ? m[1].toLowerCase() : '';
  }
  function readFileBase64(file) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () {
        var s = String(fr.result || '');
        var i = s.indexOf(',');
        resolve(i >= 0 ? s.slice(i + 1) : s);
      };
      fr.onerror = function () { reject(new Error('파일을 읽지 못했어요.')); };
      fr.readAsDataURL(file);
    });
  }
  function openScoreAdd(song, sessionName, existing, initialMode) {
    if (!requireApi()) return;
    var isEdit = !!existing;
    var isCustom = sessionName === null || sessionName === undefined;
    var fixedSession = isEdit ? existing.session : (isCustom ? '' : sessionName);
    var mode = isEdit ? 'link' : (initialMode === 'link' ? 'link' : 'file');
    var pickedFile = null;
    var busy = false;

    var wrap = h('div', { class: 'form' });
    wrap.appendChild(h('p', { class: 'score-hint' }, '악보 파일(PDF·이미지, 최대 10MB)을 고르면 구글 드라이브 「🎸 알유22 (RU22) 악보 창고」에 저장되고, 멤버 모두가 링크로 바로 열어 볼 수 있어요. 외부 링크를 붙여넣어도 돼요.'));

    var sessionInput = h('input', { id: 'scoreSessionInput', class: 'input', type: 'text', placeholder: '예) 건반, 코러스, 색소폰, 퍼커션', autocomplete: 'off', maxlength: '40' });
    if (isCustom && !isEdit) {
      wrap.appendChild(h('div', { class: 'field' },
        h('label', { class: 'label', for: 'scoreSessionInput' }, '세션 이름 ', h('span', { class: 'req', 'aria-hidden': 'true' }, '*')),
        sessionInput));
    }

    var fileModeBtn = h('button', { type: 'button', class: 'seg-opt', 'data-mode': 'file' }, '📁 악보 파일');
    var linkModeBtn = h('button', { type: 'button', class: 'seg-opt', 'data-mode': 'link' }, '🔗 외부 링크');
    var modeSeg = null;
    if (!isEdit) {
      modeSeg = h('div', { class: 'mode-seg', role: 'group', 'aria-label': '악보 넣는 방법' }, fileModeBtn, linkModeBtn);
      wrap.appendChild(modeSeg);
    }

    /* 파일 업로드 */
    function sanitizeFilePart(s) {
      return String(s || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim();
    }
    function autoScoreFileName(sess, ext) {
      var s = sanitizeFilePart(sess) || '세션';
      var a = sanitizeFilePart(song && song.artist);
      var t = sanitizeFilePart(song && song.title) || '제목없음';
      var e = sanitizeFilePart(ext).toLowerCase() || 'pdf';
      return '(' + s + ')' + (a ? a + '_' : '') + t + '.' + e;
    }
    function normCmp(s) { return String(s || '').toLowerCase().replace(/\s+/g, ''); }

    var fileInput = h('input', { type: 'file', id: 'scoreFileInput', hidden: true, accept: '.pdf,.jpg,.jpeg,.png,.webp,.gif,.mxl,.xml,.zip,application/pdf,image/*', 'aria-label': '악보 파일 고르기' });
    var fileBtn = h('button', { type: 'button', class: 'file-drop', id: 'scoreFileBtn', onclick: function () { fileInput.click(); } },
      h('span', { class: 'fd-main' }, '📁 악보 파일 고르기'),
      h('small', null, 'PDF · JPG · PNG · WEBP · MXL · XML · ZIP / 최대 10MB'));
    var filePicked = h('div', { class: 'file-picked', id: 'scoreFilePicked', hidden: true });
    var fileNameInput = h('input', { id: 'scoreFileNameInput', class: 'input', type: 'text', placeholder: '예) ' + autoScoreFileName(fixedSession || '세션', 'pdf'), autocomplete: 'off', maxlength: '140' });
    var fileNameHint = h('p', { class: 'hint' }, '파일 이름에 곡명을 꼭 써 주세요. 비워 두거나 곡명이 빠지면 자동으로 (세션명)가수명_곡명.확장자 로 바꿔 올려요.');
    var fileMemoInput = h('input', { id: 'scoreFileMemoInput', class: 'input', type: 'text', placeholder: '예) PDF 2쪽, Am키, 원키', autocomplete: 'off', maxlength: '120' });
    var fileSec = h('div', { class: 'form', 'data-sec': 'file' },
      h('div', { class: 'field' },
        h('span', { class: 'label' }, '악보 파일 ', h('span', { class: 'req', 'aria-hidden': 'true' }, '*')),
        fileInput, fileBtn, filePicked),
      h('div', { class: 'field' },
        h('label', { class: 'label', for: 'scoreFileNameInput' }, '저장할 파일 이름 ', h('span', { class: 'opt' }, '곡명 포함 권장')),
        fileNameInput, fileNameHint),
      h('div', { class: 'field' },
        h('label', { class: 'label', for: 'scoreFileMemoInput' }, '메모 ', h('span', { class: 'opt' }, '선택')),
        fileMemoInput)
    );
    function refreshAutoNameHint() {
      var curSess = (isCustom && !isEdit) ? (sessionInput.value.trim() || '세션명') : (fixedSession || '세션명');
      var curExt = pickedFile ? (extOf(pickedFile.name) || 'pdf') : 'pdf';
      var autoName = autoScoreFileName(curSess, curExt);
      fileNameInput.placeholder = '예) ' + autoName;
      fileNameHint.textContent = pickedFile
        ? ('곡명을 써 주세요. 안 쓰면 자동으로 「' + autoName + '」 로 저장돼요.')
        : ('파일 이름에 곡명을 꼭 써 주세요. 비워 두면 자동으로 「' + autoName + '」 로 저장돼요.');
    }
    if (isCustom && !isEdit) sessionInput.addEventListener('input', refreshAutoNameHint);

    /* 외부 링크 */
    var titleInput = h('input', { id: 'scoreTitleInput', class: 'input', type: 'text', placeholder: '예) 반주 악보 PDF, 기타 코드표', autocomplete: 'off', maxlength: '120' });
    titleInput.value = existing ? (existing.title || '') : '';
    var urlInput = h('input', { id: 'scoreUrlInput', class: 'input', type: 'text', inputmode: 'url', placeholder: 'https://... (노션 페이지 · 구글 드라이브 · PDF 링크)', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', maxlength: '2000' });
    urlInput.value = existing ? existing.url : '';
    var linkMemoInput = h('input', { id: 'scoreLinkMemoInput', class: 'input', type: 'text', placeholder: '예) PDF 2쪽, Am키, 원키', autocomplete: 'off', maxlength: '120' });
    linkMemoInput.value = existing ? (existing.memo || '') : '';
    var linkSec = h('div', { class: 'form', 'data-sec': 'link' },
      h('div', { class: 'field' },
        h('label', { class: 'label', for: 'scoreUrlInput' }, '악보 주소 ', h('span', { class: 'req', 'aria-hidden': 'true' }, '*')),
        urlInput,
        h('p', { class: 'hint' }, '노션 페이지, 구글 드라이브, PDF·이미지 등 https:// 링크를 붙여넣어 주세요.')),
      h('div', { class: 'field' },
        h('label', { class: 'label', for: 'scoreTitleInput' }, '악보 이름 ', h('span', { class: 'opt' }, '선택')),
        titleInput),
      h('div', { class: 'field' },
        h('label', { class: 'label', for: 'scoreLinkMemoInput' }, '메모 ', h('span', { class: 'opt' }, '선택')),
        linkMemoInput)
    );

    wrap.appendChild(fileSec);
    wrap.appendChild(linkSec);

    var errEl = h('p', { class: 'form-err', role: 'alert', hidden: true });
    function showErr(msg) { errEl.textContent = msg; errEl.hidden = false; }
    function clearErr() { errEl.hidden = true; errEl.textContent = ''; }
    wrap.appendChild(errEl);

    var cancelBtn = h('button', { type: 'button', class: 'btn', onclick: closeSheet }, '취소');
    var submitBtn = h('button', { type: 'button', class: 'btn primary', id: 'scoreSubmitBtn', onclick: submit }, '저장');
    wrap.appendChild(h('div', { class: 'sheet-acts' }, cancelBtn, submitBtn));

    function syncMode() {
      if (isEdit) mode = 'link';
      var isFile = mode === 'file';
      fileSec.hidden = !isFile;
      linkSec.hidden = isFile;
      if (modeSeg) {
        fileModeBtn.classList.toggle('on', isFile);
        linkModeBtn.classList.toggle('on', !isFile);
        fileModeBtn.setAttribute('aria-pressed', String(isFile));
        linkModeBtn.setAttribute('aria-pressed', String(!isFile));
      }
      if (!busy) submitBtn.textContent = isFile ? '📤 드라이브에 올리기' : (isEdit ? '수정 저장' : '링크 저장');
      clearErr();
    }
    fileModeBtn.addEventListener('click', function () { mode = 'file'; syncMode(); });
    linkModeBtn.addEventListener('click', function () { mode = 'link'; syncMode(); });

    fileInput.addEventListener('change', function () {
      clearErr();
      var f = (fileInput.files && fileInput.files[0]) ? fileInput.files[0] : null;
      pickedFile = f;
      if (!f) {
        filePicked.hidden = true;
        fileBtn.classList.remove('has-file');
        fileBtn.replaceChildren(h('span', { class: 'fd-main' }, '📁 악보 파일 고르기'), h('small', null, 'PDF · JPG · PNG · WEBP · MXL · XML · ZIP / 최대 10MB'));
        return;
      }
      fileBtn.classList.add('has-file');
      fileBtn.replaceChildren(h('span', { class: 'fd-main' }, '✅ 다른 파일 고르기'), h('small', null, 'PDF · JPG · PNG · WEBP · MXL · XML · ZIP / 최대 10MB'));
      filePicked.hidden = false;
      filePicked.replaceChildren(h('span', { class: 'fp-name' }, f.name), h('span', null, '(' + fmtBytes(f.size) + ')'));
      var fBase = f.name.replace(/\.[^.]+$/, '');
      var songKey = normCmp(song && song.title);
      if (songKey && normCmp(fBase).indexOf(songKey) !== -1) {
        fileNameInput.value = sanitizeFilePart(fBase) + '.' + (extOf(f.name) || 'pdf');
      } else {
        fileNameInput.value = '';
      }
      refreshAutoNameHint();
    });
    urlInput.addEventListener('input', clearErr);

    function setBusy(b) {
      busy = b;
      cancelBtn.disabled = b;
      submitBtn.disabled = b;
      fileBtn.disabled = b;
      modeSeg && modeSeg.querySelectorAll('button').forEach(function (x) { x.disabled = b; });
      if (b) submitBtn.replaceChildren(h('span', { class: 'spinner', 'aria-hidden': 'true' }), ' 드라이브에 올리는 중…');
      else syncMode();
    }

    function submit() {
      if (busy) return;
      clearErr();
      var session = fixedSession;
      if (isCustom && !isEdit) {
        session = sessionInput.value.trim();
        if (!session) { showErr('세션 이름을 입력해 주세요. (예: 건반, 코러스, 색소폰)'); sessionInput.focus(); return; }
      }
      if (mode === 'file') {
        if (!pickedFile) { showErr('악보 파일을 먼저 골라 주세요.'); return; }
        var ext = extOf(pickedFile.name);
        if (UPLOAD_EXTS.indexOf(ext) === -1) { showErr('PDF·JPG·PNG·WEBP·MXL·XML·ZIP 파일만 올릴 수 있어요.'); return; }
        if (pickedFile.size > MAX_UPLOAD) { showErr('10MB 이하 파일만 올릴 수 있어요. (이 파일: ' + fmtBytes(pickedFile.size) + ')'); return; }
        if (pickedFile.size === 0) { showErr('빈 파일은 올릴 수 없어요.'); return; }
        var f = pickedFile;
        var rawCustom = sanitizeFilePart(fileNameInput.value);
        var uploadName;
        if (rawCustom) {
          var customBase = rawCustom.replace(/\.[^.]+$/, '').trim();
          var songKey2 = normCmp(song && song.title);
          if (!customBase || (songKey2 && normCmp(customBase).indexOf(songKey2) === -1)) {
            uploadName = autoScoreFileName(session, ext);
          } else {
            uploadName = customBase + '.' + ext;
          }
        } else {
          var origBase = sanitizeFilePart(f.name.replace(/\.[^.]+$/, ''));
          var songKey3 = normCmp(song && song.title);
          uploadName = (songKey3 && normCmp(origBase).indexOf(songKey3) !== -1)
            ? (origBase + '.' + ext)
            : autoScoreFileName(session, ext);
        }
        var prevScoreIds = {};
        (state.scores || []).forEach(function (it) { if (it && it.id) prevScoreIds[String(it.id)] = true; });
        setBusy(true);
        readFileBase64(f).then(function (b64) {
          return mutate({
            action: 'uploadScoreFile',
            songId: song.id,
            session: session,
            title: uploadName,
            fileName: uploadName,
            mimeType: f.type || '',
            dataBase64: b64,
            memo: fileMemoInput.value.trim()
          });
        }).then(function (d) {
          busy = false;
          if (d && d.score && d.score.id) markMyUpload(d.score.id);
          else if (d && d.id) markMyUpload(d.id);
          (state.scores || []).forEach(function (it) {
            if (it && it.id && !prevScoreIds[String(it.id)] && it.songId === song.id && it.session === session) {
              markMyUpload(it.id);
            }
          });
          closeSheet();
          toast('「' + uploadName + '」 저장했어요 (30분 내 삭제 가능)');
        }).catch(function (err) {
          setBusy(false);
          if (err && err.message === 'no-api') return;
          showErr((err && err.message) ? err.message : '업로드하지 못했어요. 연결을 확인해 주세요.');
        });
        return;
      }
      var res = extractHttpsLink(urlInput.value);
      if (res.error) { showErr(res.error); urlInput.focus(); return; }
      var payload = {
        action: 'upsertScoreLink',
        score: {
          id: isEdit ? existing.id : newId('f'),
          songId: song.id,
          session: session,
          title: titleInput.value.trim(),
          url: res.url,
          memo: linkMemoInput.value.trim()
        }
      };
      submitBtn.disabled = true;
      mutate(payload).then(function () {
        closeSheet();
        toast(isEdit ? '악보 링크를 고쳤어요' : '악보 링크를 저장했어요');
      }).catch(function (err) {
        submitBtn.disabled = false;
        if (err && err.message === 'no-api') return;
        showErr((err && err.message) ? err.message : '저장하지 못했어요.');
      });
    }

    var titleText;
    if (isEdit) titleText = '악보 링크 수정';
    else if (isCustom) titleText = '세션 악보 추가';
    else titleText = sessionName + ' 악보 추가';
    openSheet(titleText, wrap);
    syncMode();
  }

  /* ───────────── 모일 일정 탭 ───────────── */
  function schedMapLink(sc) {
    var u = safeHttpsUrl(sc.mapUrl);
    if (u) {
      var kind = (sc.mapProvider === 'naver' || sc.mapProvider === 'kakao') ? sc.mapProvider : 'link';
      var label = kind === 'naver' ? '네이버지도' : kind === 'kakao' ? '카카오맵' : '링크';
      return { href: u, kind: kind, label: label };
    }
    var info = extractMapInfo(sc.mapRaw);
    if (info.url) return { href: info.url, kind: info.kind, label: info.label };
    var q = info.query || String(sc.place || '').trim();
    if (!q) return null;
    return { href: naverSearchUrl(q), kind: 'search', label: '주소 검색', query: q };
  }
  function renderSched() {
    panelSched.replaceChildren();
    var sorted = state.scheds.slice().sort(cmpSched);
    if (sorted.length === 0) {
      if (!state.gasUrl) {
        panelSched.appendChild(emptyEl({
          title: '아직 연동 전이에요',
          body: '위의 ⚙ 연동 설정에서 함께 쓰는 앱 주소를 넣으면 모일 일정도 멤버들과 함께 정할 수 있어요.',
          btn: '⚙ 연동 설정 열기',
          onClick: function () { openSettings(); }
        }));
      } else {
        panelSched.appendChild(emptyEl({
          title: '아직 정해진 연습일이 없어요',
          body: '다음에 모여서 연습할 날짜와 시간, 장소를 추가해 보세요. 지난 날짜의 연습일은 자동으로 정리돼요.',
          btn: '+ 연습일 추가',
          onClick: function () { openSchedSheet(null); }
        }));
      }
      return;
    }
    panelSched.appendChild(h('button', { type: 'button', class: 'btn primary wide add-btn', onclick: function () { openSchedSheet(null); } }, '+ 연습일 추가'));
    var today = kstTodayStr();
    var cards = h('div', { class: 'cards' });
    sorted.forEach(function (sc) { cards.appendChild(schedCard(sc, today)); });
    panelSched.appendChild(cards);
  }
  function schedCard(sc, today) {
    var diff = dayDiff(sc.date, today);
    var badgeCls = 'dday' + (diff <= 0 ? ' today' : diff <= 2 ? ' soon' : '');
    var card = h('article', { class: 'card sched-card', 'data-sched-id': sc.id });
    card.appendChild(h('div', { class: 'sched-top' },
      h('span', { class: badgeCls }, ddayText(diff)),
      h('h3', { class: 'sched-date' }, formatDateKo(sc.date))
    ));
    card.appendChild(h('p', { class: 'sched-time' }, fmtTime24(sc.startTime) + ' ~ ' + fmtTime24(sc.endTime)));
    var place = String(sc.place || '').trim();
    card.appendChild(h('p', { class: 'sched-place' + (place ? '' : ' unset') }, place || '장소 미정'));

    var acts = h('div', { class: 'acts' });
    var link = schedMapLink(sc);
    if (link) {
      var safe = safeHttpsUrl(link.href);
      if (safe) {
        acts.appendChild(h('a', { class: 'btn link-btn', href: safe, target: '_blank', rel: 'noopener', 'data-act': 'map' }, '주소 보기'));
        if (link.kind === 'search' && link.query) {
          var kUrl = safeHttpsUrl(kakaoSearchUrl(link.query));
          if (kUrl) acts.appendChild(h('a', { class: 'btn link-btn', href: kUrl, target: '_blank', rel: 'noopener', 'data-act': 'map-kakao' }, '카카오맵'));
        }
      }
    }
    acts.appendChild(h('button', { type: 'button', class: 'btn', onclick: function () { openSchedSheet(sc); } }, '수정'));
    acts.appendChild(h('button', { type: 'button', class: 'btn danger-ghost', onclick: function () { askDeleteSched(sc); } }, '삭제'));
    card.appendChild(acts);
    return card;
  }
  function askDeleteSched(sc) {
    if (!requireApi()) return;
    openConfirm({
      title: '연습일을 삭제할까요?',
      message: formatDateKo(sc.date) + ' ' + fmtTime24(sc.startTime) + ' 연습일을 지워요.',
      okLabel: '삭제',
      onOk: function () {
        mutate({ action: 'deleteSchedule', id: sc.id }).then(function () { toast('연습일을 삭제했어요'); }).catch(function () {});
      }
    });
  }

  /* ───────────── 연습일 추가/수정 시트 ───────────── */
  function openSchedSheet(existing) {
    if (!requireApi()) return;
    var isEdit = !!existing;
    var start = existing ? from24(existing.startTime) : { ampm: 'pm', h: 2, m: 0 };
    var end = existing ? from24(existing.endTime) : { ampm: 'pm', h: 4, m: 0 };
    var sel = { date: existing ? existing.date : '', sAmPm: start.ampm, sH: start.h, sM: start.m, eAmPm: end.ampm, eH: end.h, eM: end.m };

    var errEl = h('p', { class: 'form-err', role: 'alert', hidden: true });
    function showErr(msg) { errEl.textContent = msg; errEl.hidden = false; }
    function clearErr() { errEl.hidden = true; errEl.textContent = ''; }

    var dateVal = h('span', { class: 'date-val' });
    var dateBtn = h('button', {
      type: 'button', class: 'date-btn', id: 'schedDateBtn', 'aria-haspopup': 'dialog',
      onclick: function () {
        openCalendar(sel.date, function (ds) { sel.date = ds; syncDate(); clearErr(); });
      }
    }, dateVal, calendarIcon());
    function syncDate() {
      if (sel.date) {
        dateVal.textContent = formatDateKo(sel.date);
        dateBtn.classList.remove('unset');
      } else {
        dateVal.textContent = '날짜를 선택해 주세요';
        dateBtn.classList.add('unset');
      }
    }
    syncDate();

    function buildTimeRow(prefix, label) {
      var amBtn = h('button', { type: 'button', class: 'seg-opt' }, '오전');
      var pmBtn = h('button', { type: 'button', class: 'seg-opt' }, '오후');
      var hourSel = h('select', { class: 'select', 'aria-label': label + ' 시' });
      for (var i = 1; i <= 12; i++) hourSel.appendChild(h('option', { value: String(i) }, i + '시'));
      var minSel = h('select', { class: 'select', 'aria-label': label + ' 분' });
      for (var m = 0; m < 60; m += 5) { var v = pad2(m); minSel.appendChild(h('option', { value: v }, v + '분')); }
      function sync() {
        var isAm = sel[prefix + 'AmPm'] === 'am';
        amBtn.classList.toggle('on', isAm);
        pmBtn.classList.toggle('on', !isAm);
        amBtn.setAttribute('aria-pressed', String(isAm));
        pmBtn.setAttribute('aria-pressed', String(!isAm));
        hourSel.value = String(sel[prefix + 'H']);
        minSel.value = pad2(sel[prefix + 'M']);
      }
      amBtn.addEventListener('click', function () { sel[prefix + 'AmPm'] = 'am'; sync(); clearErr(); });
      pmBtn.addEventListener('click', function () { sel[prefix + 'AmPm'] = 'pm'; sync(); clearErr(); });
      hourSel.addEventListener('change', function () { sel[prefix + 'H'] = Number(hourSel.value); clearErr(); });
      minSel.addEventListener('change', function () { sel[prefix + 'M'] = Number(minSel.value); clearErr(); });
      sync();
      return h('div', { class: 'time-row', 'data-time': label },
        h('span', { class: 'time-label' }, label),
        h('div', { class: 'seg', role: 'group', 'aria-label': label + ' 오전 오후' }, amBtn, pmBtn),
        h('span', { class: 'sel-wrap' }, hourSel),
        h('span', { class: 'sel-wrap' }, minSel)
      );
    }

    var placeInput = h('input', { id: 'schedPlaceInput', class: 'input', type: 'text', placeholder: '예) 수원 ○○합주실 B룸', autocomplete: 'off', maxlength: '120' });
    placeInput.value = existing ? existing.place : '';
    var mapInput = h('textarea', { id: 'schedMapInput', class: 'textarea', rows: '3', placeholder: '네이버지도·카카오맵에서 공유하기를 눌러 복사한 내용을 그대로 붙여넣어도 돼요. 주소만 적어도 돼요.', maxlength: '2000' });
    mapInput.value = existing ? existing.mapRaw : '';
    var mapPreview = h('div', { class: 'map-preview', id: 'schedMapPreview', 'aria-live': 'polite' });

    function syncMapPreview() {
      mapPreview.replaceChildren();
      var text = mapInput.value.trim();
      if (!text) { mapPreview.hidden = true; return; }
      mapPreview.hidden = false;
      var info = extractMapInfo(text);
      if (info.url) {
        var safe = safeHttpsUrl(info.url);
        mapPreview.appendChild(h('div', { class: 'map-row' },
          h('span', { class: 'map-badge' }, info.label),
          h('span', { class: 'map-url' }, info.url)
        ));
        if (safe) mapPreview.appendChild(h('a', { class: 'map-link', href: safe, target: '_blank', rel: 'noopener' }, '지도 링크 확인'));
      } else {
        var q = info.query;
        var nUrl = safeHttpsUrl(naverSearchUrl(q));
        var kUrl = safeHttpsUrl(kakaoSearchUrl(q));
        mapPreview.appendChild(h('div', { class: 'map-row' },
          h('span', { class: 'map-badge' }, '주소 검색'),
          h('span', { class: 'map-url' }, q)
        ));
        var links = h('div', { class: 'map-links' });
        if (nUrl) links.appendChild(h('a', { class: 'map-link', href: nUrl, target: '_blank', rel: 'noopener' }, '네이버지도 검색'));
        if (kUrl) links.appendChild(h('a', { class: 'map-link', href: kUrl, target: '_blank', rel: 'noopener' }, '카카오맵 검색'));
        mapPreview.appendChild(links);
        mapPreview.appendChild(h('p', { class: 'hint' }, '링크가 없어 「주소 보기」는 네이버지도·카카오맵 주소 검색으로 열려요.'));
      }
    }
    mapInput.addEventListener('input', syncMapPreview);
    syncMapPreview();

    var form = h('form', { class: 'form', novalidate: true });
    form.appendChild(h('div', { class: 'field' },
      h('span', { class: 'label' }, '날짜 ', h('span', { class: 'req', 'aria-hidden': 'true' }, '*')),
      dateBtn));
    form.appendChild(h('div', { class: 'field' },
      h('span', { class: 'label' }, '시간'),
      buildTimeRow('s', '시작'),
      buildTimeRow('e', '종료'),
      h('p', { class: 'hint' }, '오전/오후를 먼저 고르고 시·분을 선택해 주세요.')));
    form.appendChild(h('div', { class: 'field' },
      h('label', { class: 'label', for: 'schedPlaceInput' }, '장소 ', h('span', { class: 'opt' }, '선택')),
      placeInput));
    form.appendChild(h('div', { class: 'field' },
      h('label', { class: 'label', for: 'schedMapInput' }, '지도 공유 텍스트 ', h('span', { class: 'opt' }, '선택')),
      mapInput, mapPreview,
      h('p', { class: 'hint' }, '네이버지도·카카오맵 공유하기에서 복사한 여러 줄 텍스트를 그대로 붙여넣어 주세요.')));
    form.appendChild(errEl);
    var submitBtn = h('button', { type: 'submit', class: 'btn primary' }, isEdit ? '수정 저장' : '연습일 추가');
    form.appendChild(h('div', { class: 'sheet-acts' },
      h('button', { type: 'button', class: 'btn', onclick: closeSheet }, '취소'),
      submitBtn));

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      clearErr();
      if (!sel.date) { showErr('날짜를 먼저 골라 주세요.'); dateBtn.focus(); return; }
      if (sel.date < kstTodayStr()) { showErr('지난 날짜는 연습일로 정할 수 없어요. 오늘 이후 날짜를 골라 주세요.'); dateBtn.focus(); return; }
      var st = to24(sel.sAmPm, sel.sH, sel.sM);
      var et = to24(sel.eAmPm, sel.eH, sel.eM);
      if (et <= st) { showErr('종료 시간이 시작 시간보다 늦어야 해요.'); return; }
      var mapRaw = mapInput.value.trim();
      var info = extractMapInfo(mapRaw);
      var mapUrl = info.url || '';
      var mapProvider = mapUrl ? info.kind : (mapRaw ? 'search' : '');
      var sc = {
        id: isEdit ? existing.id : newId('c'),
        date: sel.date,
        startTime: st,
        endTime: et,
        place: placeInput.value.trim(),
        mapRaw: mapRaw,
        mapUrl: mapUrl,
        mapProvider: mapProvider
      };
      submitBtn.disabled = true;
      mutate({ action: 'upsertSchedule', schedule: sc }).then(function () {
        closeSheet();
        toast(isEdit ? '연습일을 고쳤어요' : '연습일을 추가했어요');
      }).catch(function (err) {
        submitBtn.disabled = false;
        if (err && err.message === 'no-api') return;
        showErr((err && err.message) ? err.message : '저장하지 못했어요.');
      });
    });

    openSheet(isEdit ? '연습일 수정' : '연습일 추가', form);
  }

  /* ───────────── 연동 설정 시트 ───────────── */
  function openSettings(msg, msgKind) {
    var wrap = h('div', { class: 'settings' });
    var connected = !!state.gasUrl && state.online === true;
    var stateEl = h('div', { class: 'conn-state', id: 'connState' },
      h('span', { class: 'dot ' + (connected ? 'd-confirmed' : 'd-archived') }),
      h('span', null, connected
        ? ('연결됨 · 곡 ' + state.songs.length + '곡 · 악보 ' + state.scores.length + '개 · 일정 ' + state.scheds.length + '개')
        : (state.gasUrl ? '주소는 저장돼 있어요. 아직 연결하지 못했어요.' : '아직 연동 전이에요.'))
    );
    wrap.appendChild(stateEl);

    var urlInput = h('input', { id: 'gasUrlInput', class: 'input', type: 'text', inputmode: 'url', placeholder: 'https://script.google.com/macros/s/AKfycb…/exec', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
    urlInput.value = state.gasUrl || '';
    wrap.appendChild(h('div', { class: 'field' },
      h('label', { class: 'label', for: 'gasUrlInput' }, '함께 쓰는 앱 주소 (Apps Script 웹 앱 URL)'),
      urlInput,
      h('p', { class: 'hint' }, 'README 설치 가이드 4단계에서 복사한 …/exec 주소를 붙여넣어 주세요. 한 번 넣으면 이 기기에 기억돼요.')));

    var msgEl = h('p', { class: 'hint conn-msg' + (msg ? (msgKind === 'bad' ? ' err' : ' ok') : ''), id: 'connMsg', 'aria-live': 'polite' }, msg || '');
    wrap.appendChild(msgEl);

    var saveBtn = h('button', { type: 'button', class: 'btn primary', id: 'gasSaveBtn' }, '💾 저장하고 연결');
    var clearBtn = h('button', { type: 'button', class: 'btn', id: 'gasClearBtn' }, '연동 해제');
    wrap.appendChild(h('div', { class: 'sheet-acts' }, clearBtn, saveBtn));

    if (state.gasUrl) {
      var shareInput = h('input', { id: 'shareUrlInput', class: 'input', type: 'text', readonly: true, 'aria-label': '단톡 공유 링크' });
      shareInput.value = shareLinkFor(state.gasUrl);
      var copyBtn = h('button', { type: 'button', class: 'btn ok', id: 'copyShareBtn' }, '📋 공유 링크 복사');
      copyBtn.addEventListener('click', function () {
        copyText(shareInput.value).then(function () {
          try { shareInput.select(); } catch (e) {}
          toast('공유 링크를 복사했어요. 단톡방에 붙여넣어 보내세요.');
        }).catch(function () {
          try { shareInput.select(); } catch (e) {}
          toast('링크를 길게 눌러 복사해 주세요.');
        });
      });
      wrap.appendChild(h('div', { class: 'share-box' },
        h('span', { class: 'label' }, '단톡방에 보낼 공유 링크'),
        h('div', { class: 'copy-row' }, shareInput, copyBtn),
        h('p', { class: 'hint' }, '이 링크를 받은 사람은 설정 없이 바로 연결돼요. 주소를 아는 사람은 누구나 곡·일정을 함께 편집할 수 있으니 우리 단톡 멤버에게만 보내 주세요.')
      ));
    }

    saveBtn.addEventListener('click', function () {
      var url = safeHttpsUrl(urlInput.value);
      if (!url) {
        msgEl.className = 'hint conn-msg err';
        msgEl.textContent = 'https:// 로 시작하는 Apps Script 웹 앱 주소를 넣어 주세요.';
        urlInput.focus();
        return;
      }
      state.gasUrl = url;
      try { localStorage.setItem(LS_API_KEY, url); } catch (e) {}
      saveBtn.disabled = true;
      saveBtn.textContent = '연결하는 중…';
      loadState({ silent: true }).then(function (ok) {
        if (ok) openSettings('저장했어요. 멤버들과 함께 편집할 준비가 됐어요.', 'ok');
        else openSettings('주소는 저장했어요. 다만 지금 연결하지 못했어요: ' + (state.errMsg || '연결 오류') + ' — 주소를 확인하고 다시 저장해 보세요.', 'bad');
      });
    });

    clearBtn.addEventListener('click', function () {
      try { localStorage.removeItem(LS_API_KEY); } catch (e) {}
      state.gasUrl = '';
      state.songs = []; state.scheds = []; state.scores = [];
      state.online = null; state.errMsg = ''; state.lastSync = 0;
      render();
      openSettings('연동을 해제했어요. 이 기기에 저장된 주소만 지워졌어요.', 'ok');
    });

    openSheet('⚙ 연동 설정', wrap);
  }

  /* ───────────── 시작 ───────────── */
  function consumeApiParam() {
    var api = null;
    try { api = new URLSearchParams(location.search).get('api'); } catch (e) { api = null; }
    if (!api) return;
    var url = safeHttpsUrl(api);
    if (url) {
      state.gasUrl = url;
      try { localStorage.setItem(LS_API_KEY, url); } catch (e) {}
    }
    // 주소창에서는 api 파라미터를 지운다
    try {
      var params = new URLSearchParams(location.search);
      params.delete('api');
      var q = params.toString();
      var clean = location.origin + location.pathname + (q ? '?' + q : '') + location.hash;
      history.replaceState(null, '', clean);
    } catch (e) {}
  }

  function consumeAdminParam() {
    try {
      var params = new URLSearchParams(location.search);
      if (!params.has('admin')) return;
      var val = params.get('admin');
      if (val === '1' || val === 'true') sessionStorage.setItem('ru22_admin', '1');
      else sessionStorage.removeItem('ru22_admin');
      params.delete('admin');
      var q = params.toString();
      var clean = location.origin + location.pathname + (q ? '?' + q : '') + location.hash;
      history.replaceState(null, '', clean);
    } catch (e) {}
  }

  function init() {
    try { state.gasUrl = localStorage.getItem(LS_API_KEY) || ''; } catch (e) { state.gasUrl = ''; }
    consumeApiParam();
    consumeAdminParam();
    if (!state.gasUrl) state.gasUrl = DEFAULT_GAS_URL;

    // 제목 5번 연속 터치 시 관리자 모드 토글
    var titleHeading = document.querySelector('h1');
    if (titleHeading) {
      var tapCount = 0, tapTimer = 0;
      titleHeading.addEventListener('click', function () {
        tapCount++;
        clearTimeout(tapTimer);
        if (tapCount >= 5) {
          tapCount = 0;
          var next = !isAdminMode();
          setAdminMode(next);
          toast(next ? '관리자 모드를 켰어요' : '관리자 모드를 껐어요');
          return;
        }
        tapTimer = setTimeout(function () { tapCount = 0; }, 2000);
      });
    }

    var tab = 'songs';
    try {
      var saved = sessionStorage.getItem(TAB_KEY);
      if (saved === 'songs' || saved === 'sched') tab = saved;
    } catch (e) {}
    ui.tab = tab;

    render();

    sheetClose.addEventListener('click', closeSheet);
    sheetOverlay.addEventListener('click', function (e) { if (e.target === sheetOverlay) closeSheet(); });
    calOverlay.addEventListener('click', function (e) { if (e.target === calOverlay) closeCalendar(); });
    confirmCancel.addEventListener('click', closeConfirm);
    confirmOk.addEventListener('click', function () {
      var cb = confirmCb;
      closeConfirm();
      if (cb) cb();
    });
    confirmOverlay.addEventListener('click', function (e) { if (e.target === confirmOverlay) closeConfirm(); });
    tabSongs.addEventListener('click', function () { setTab('songs', { user: true }); });
    tabSched.addEventListener('click', function () { setTab('sched', { user: true }); });

    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      if (!calOverlay.hidden) { closeCalendar(); e.preventDefault(); return; }
      if (!confirmOverlay.hidden) { closeConfirm(); e.preventDefault(); return; }
      if (sheetOpen) closeSheet();
    });

    window.addEventListener('storage', function (e) {
      if (e.key !== null && e.key !== LS_API_KEY) return;
      var stored = '';
      try { stored = localStorage.getItem(LS_API_KEY) || ''; } catch (err) { stored = ''; }
      state.gasUrl = stored;
      if (!stored) { state.songs = []; state.scheds = []; state.scores = []; state.online = null; render(); }
      else loadState({ silent: true });
    });

    if (state.gasUrl) loadState({ silent: false });

    // 다른 멤버가 바꾼 내용을 20초마다 조용히 다시 불러온다
    setInterval(function () {
      if (!state.gasUrl || document.hidden || loadingPromise || pendingOps > 0) return;
      loadState({ silent: true });
    }, POLL_MS);

    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && state.gasUrl && !loadingPromise && pendingOps === 0 && !sheetOpen) {
        loadState({ silent: true });
      }
    });
  }

  init();
})();
