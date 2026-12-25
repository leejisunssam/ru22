/**
 * 알유22(RU22) 연습계획 — Google Apps Script 백엔드
 * GitHub Pages 사이트(github.com/leejisunssam/ru22)에서 부르는 공동 편집 서버예요.
 *
 *  [흐름]  멤버 폰(GitHub Pages)  ──fetch/JSONP──▶  이 Apps Script  ──▶  Google Sheets 「알유22 2027 연습계획 DB」 (곡·일정·악보)
 *                                                                    └─▶  Google Drive 「🎸 알유22 (RU22) 악보 창고」 (악보 파일)
 *
 *  · 시트와 드라이브 폴더는 아래 ID로 고정되어 있어요. 따로 넣을 토큰이나 속성은 없습니다.
 *  · 배포: [배포 → 새 배포 → 유형: 웹 앱 → 실행: 나 / 액세스 권한: 모든 사용자] → …/exec 주소를 사이트 ⚙ 연동 설정에 붙여넣기
 *  · 앱 주소를 아는 사람은 누구나 곡·일정·악보를 추가·수정할 수 있어요. 단톡 멤버에게만 공유해 주세요.
 */

var SHEET_ID = '1ihphJ6OkXJc9JCoMX5j2yJWjyN_jUcUKkUxiJ_KV5as';   // 「알유22 2027 연습계획 DB」(비공개 유지 — 이 스크립트만 접근)
var DRIVE_FOLDER_ID = '1LlWc53bjFyjmKcvAzJmt7CdFrw10q1Av';      // 「🎸 알유22 (RU22) 악보 창고」
var NOTIFY_EMAIL = 'funfunmatht@gmail.com';                       // 새 연습곡 제안 시 즉시 이메일 알림 수신 주소
var SITE_URL = 'https://leejisunssam.github.io/ru22/';
var TIME_ZONE = 'Asia/Seoul';
var APP_NAME = '알유22 연습계획';
var APP_VERSION = '1.0';

var MAX_UPLOAD_BYTES = 10 * 1024 * 1024;                          // 악보 파일 최대 10MB
var VALID_STATUS = ['confirmed', 'practicing', 'proposed', 'archived'];
var YT_HOSTS = ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be'];
var MAP_PROVIDERS = ['naver', 'kakao', 'link', 'search', ''];
var UPLOAD_EXTS = ['pdf', 'jpg', 'jpeg', 'png', 'webp', 'gif', 'mxl', 'xml', 'zip'];
var FORMAT_FLAG = 'RU22_TEXT_FORMAT_V1';

var SHEET_DEFS = [
  {
    name: 'songs',
    headers: ['id', 'title', 'artist', 'youtubeUrl', 'status', 'order', 'memo', 'tags', 'proposer', 'updatedAt']
  },
  {
    name: 'schedules',
    headers: ['id', 'date', 'startTime', 'endTime', 'place', 'mapRaw', 'mapUrl', 'mapProvider', 'updatedAt']
  },
  {
    name: 'scores',
    headers: ['id', 'songId', 'session', 'title', 'url', 'driveFileId', 'memo', 'updatedAt']
  }
];

var __ss = null;

// ================================================================ 진입점 (GET / POST)
function doGet(e) {
  var params = (e && e.parameter) || {};
  var callback = params.callback || '';
  var out;
  try {
    var action = String(params.action || 'list');
    if (action === 'relay') {
      // POST가 막히는 환경을 위한 GET JSONP 중계 (작은 본문만 — 악보 파일 업로드는 POST로만)
      var parsed = null;
      try { parsed = JSON.parse(params.payload || ''); } catch (err) { parsed = null; }
      if (!parsed || typeof parsed !== 'object') out = err_('bad_request', '요청 본문을 읽지 못했어요.');
      else out = handleWrite_(parsed);
    } else if (action === 'ping') {
      out = actPing_();
    } else if (action === 'list' || action === '') {
      out = actList_();
    } else {
      out = err_('unknown_action', '알 수 없는 요청이에요: ' + action);
    }
  } catch (err) {
    out = err_('server_error', String(err && err.message ? err.message : err));
  }
  return output_(out, callback);
}

function doPost(e) {
  var body = '';
  try { body = (e && e.postData && e.postData.contents) ? e.postData.contents : ''; } catch (err) { body = ''; }
  var data = null;
  if (body) { try { data = JSON.parse(body); } catch (err) { data = null; } }
  if (!data && e && e.parameter && e.parameter.payload) {
    try { data = JSON.parse(e.parameter.payload); } catch (err) { data = null; }
  }
  var out;
  if (!data || typeof data !== 'object') {
    out = err_('bad_request', '요청 본문을 읽지 못했어요.');
  } else {
    try { out = handleWrite_(data); } catch (err) { out = err_('server_error', String(err && err.message ? err.message : err)); }
  }
  return output_(out, '');
}

// ================================================================ 응답 도우미
function ok_(obj) {
  var out = obj && typeof obj === 'object' ? obj : {};
  out.ok = true;
  return out;
}
function err_(code, message) { return { ok: false, code: code, error: message || '오류가 났어요.' }; }
function output_(obj, callback) {
  var text = JSON.stringify(obj);
  if (callback && /^[A-Za-z_$][0-9A-Za-z_$]*$/.test(callback)) {
    return ContentService.createTextOutput(callback + '(' + text + ')').setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(text).setMimeType(ContentService.MimeType.JSON);
}

// ================================================================ 읽기 전용 요청 (GET)
function actList_() {
  ensureSheets_();
  var removed = cleanupExpiredSchedules_();
  return statePayload_(removed);
}

function actPing_() {
  ensureSheets_();
  return ok_({
    app: APP_NAME,
    version: APP_VERSION,
    today: kstToday_(),
    songs: readSongs_().length,
    schedules: readSchedules_().length,
    scores: readScores_().length,
    driveFolderUrl: driveFolderUrl_()
  });
}

// ================================================================ 쓰기 요청 (POST · 잠금으로 동시 저장 충돌 방지)
function handleWrite_(data) {
  var action = String(data.action || '');
  var lock = LockService.getScriptLock();
  var locked = false;
  try {
    try {
      locked = lock.tryLock(30000);
    } catch (err) { locked = false; }
    if (!locked) return err_('busy', '다른 멤버가 저장 중이에요. 잠시 뒤 다시 시도해 주세요.');
    ensureSheets_();
    switch (action) {
      case 'upsertSong': return actUpsertSong_(data.song || data);
      case 'deleteSong': return actDeleteSong_(data);
      case 'reorderSongs': return actReorderSongs_(data);
      case 'upsertSchedule': return actUpsertSchedule_(data.schedule || data);
      case 'deleteSchedule': return actDeleteSchedule_(data);
      case 'uploadScoreFile': return actUploadScoreFile_(data);
      case 'upsertScoreLink': return actUpsertScoreLink_(data.score || data);
      case 'deleteScore': return actDeleteScore_(data);
    }
    return err_('unknown_action', '알 수 없는 요청이에요: ' + action);
  } catch (err) {
    return err_('server_error', String(err && err.message ? err.message : err));
  } finally {
    if (locked) { try { lock.releaseLock(); } catch (err) {} }
  }
}

// ================================================================ 상태 묶음
function driveFolderUrl_() { return 'https://drive.google.com/drive/folders/' + DRIVE_FOLDER_ID; }
function statePayload_(removedPast) {
  var out = ok_({
    songs: readSongs_(),
    schedules: readSchedules_(),
    scores: readScores_(),
    driveFolderUrl: driveFolderUrl_(),
    today: kstToday_()
  });
  if (typeof removedPast === 'number') out.removedPast = removedPast;
  return out;
}

// ================================================================ 시트 준비
function getSs_() {
  if (!__ss) __ss = SpreadsheetApp.openById(SHEET_ID);
  return __ss;
}

/**
 * songs / schedules / scores 탭과 헤더가 없으면 자동으로 만들고,
 * 날짜·시간·id 같은 값이 시트에서 날짜/숫자로 바뀌지 않게 텍스트 서식으로 맞춰 둔다.
 */
function ensureSheets_() {
  var ss = getSs_();
  var props = PropertiesService.getScriptProperties();
  var formatDone = props.getProperty(FORMAT_FLAG) === '1';
  for (var i = 0; i < SHEET_DEFS.length; i++) {
    var def = SHEET_DEFS[i];
    var sh = ss.getSheetByName(def.name);
    if (!sh) sh = ss.insertSheet(def.name);

    var lastRow = sh.getLastRow();
    var lastCol = sh.getLastColumn();
    var headers = [];
    if (lastRow >= 1 && lastCol >= 1) {
      var cur = sh.getRange(1, 1, 1, lastCol).getValues()[0];
      for (var c = 0; c < cur.length; c++) headers.push(String(cur[c] == null ? '' : cur[c]).trim());
    }
    var hasHeader = false;
    for (var h = 0; h < headers.length; h++) { if (headers[h]) { hasHeader = true; break; } }

    if (!hasHeader) {
      sh.getRange(1, 1, 1, def.headers.length).setValues([def.headers]);
      try { sh.setFrozenRows(1); } catch (err) {}
      headers = def.headers.slice();
    } else {
      // 빠진 헤더가 있으면 오른쪽 끝에 덧붙인다 (기존 데이터는 건드리지 않음)
      var missing = [];
      for (var m = 0; m < def.headers.length; m++) {
        if (headers.indexOf(def.headers[m]) === -1) missing.push(def.headers[m]);
      }
      if (missing.length > 0) {
        sh.getRange(1, headers.length + 1, 1, missing.length).setValues([missing]);
        headers = headers.concat(missing);
      }
    }

    if (!formatDone) {
      var maxRows = sh.getMaxRows();
      for (var k = 0; k < headers.length; k++) {
        var key = headers[k];
        if (!key) continue;
        if (def.name === 'songs' && key === 'order') continue;   // order 는 숫자로 둔다
        sh.getRange(1, k + 1, maxRows, 1).setNumberFormat('@');
      }
    }
  }
  if (!formatDone) props.setProperty(FORMAT_FLAG, '1');
  return ss;
}

function sheetByName_(name) { return getSs_().getSheetByName(name); }

/** 시트 전체를 헤더 이름 기준의 객체 배열로 읽는다 (빈 행은 건너뜀, __row 는 1부터 시작하는 시트 행 번호). */
function readTable_(name) {
  var sh = sheetByName_(name);
  if (!sh) return [];
  var values = sh.getDataRange().getValues();
  if (!values || values.length < 2) return [];
  var headers = [];
  for (var c = 0; c < values[0].length; c++) headers.push(String(values[0][c] == null ? '' : values[0][c]).trim());
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var obj = {};
    var hasData = false;
    for (var j = 0; j < headers.length; j++) {
      if (!headers[j]) continue;
      var v = values[r][j];
      obj[headers[j]] = v;
      if (v !== '' && v !== null && v !== undefined) hasData = true;
    }
    if (!hasData) continue;
    obj.__row = r + 1;
    out.push(obj);
  }
  return out;
}

function objRowValues_(sh, obj) {
  var lastCol = Math.max(1, sh.getLastColumn());
  var headers = sh.getRange(1, 1, 1, lastCol).getValues()[0];
  var vals = [];
  for (var i = 0; i < headers.length; i++) {
    var key = String(headers[i] == null ? '' : headers[i]).trim();
    var v = key && Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : '';
    vals.push(v === undefined || v === null ? '' : v);
  }
  return vals;
}
function appendObj_(sh, obj) {
  var vals = objRowValues_(sh, obj);
  var row = sh.getLastRow() + 1;
  sh.getRange(row, 1, 1, vals.length).setValues([vals]);
  return row;
}
function writeRowObj_(sh, rowIndex, obj) {
  var vals = objRowValues_(sh, obj);
  sh.getRange(rowIndex, 1, 1, vals.length).setValues([vals]);
}
function findRowById_(table, id) {
  var want = String(id == null ? '' : id).trim();
  for (var i = 0; i < table.length; i++) {
    if (String(table[i].id == null ? '' : table[i].id).trim() === want) return table[i].__row;
  }
  return 0;
}
function rowById_(table, id) {
  var want = String(id == null ? '' : id).trim();
  for (var i = 0; i < table.length; i++) {
    if (String(table[i].id == null ? '' : table[i].id).trim() === want) return table[i];
  }
  return null;
}
function deleteRowsDesc_(sh, rows) {
  rows.sort(function (a, b) { return b - a; });
  for (var i = 0; i < rows.length; i++) sh.deleteRow(rows[i]);
}

// ================================================================ 값 정리 도우미
function str_(v) { return v === null || v === undefined ? '' : String(v).trim(); }
function num_(v, fallback) { var n = Number(v); return isFinite(n) ? n : fallback; }
function pad2_(n) { n = Number(n); return (n < 10 ? '0' : '') + n; }
function nowIso_() { return new Date().toISOString(); }
function kstToday_() { return Utilities.formatDate(new Date(), TIME_ZONE, 'yyyy-MM-dd'); }
function cleanId_(v, max) { return String(v == null ? '' : v).replace(/[^A-Za-z0-9_-]/g, '').slice(0, max || 80); }
function newId_(prefix) { return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

function parseTags_(v) {
  var arr = Array.isArray(v) ? v : String(v == null ? '' : v).split(',');
  var out = [];
  for (var i = 0; i < arr.length; i++) {
    var t = String(arr[i] == null ? '' : arr[i]).replace(/[<>]/g, '').trim().slice(0, 20);
    if (t && out.indexOf(t) === -1) out.push(t);
  }
  return out.slice(0, 12);
}

function hostOf_(url) {
  var m = /^https:\/\/([^\/?#]+)/i.exec(String(url || '').trim());
  if (!m) return '';
  return m[1].toLowerCase().replace(/^[^@]*@/, '').replace(/:\d+$/, '');
}

/** https:// 로 시작하는 주소만 통과시킨다 (그 외는 ''). */
function httpsUrl_(raw) {
  var s = str_(raw);
  if (!s || s.length > 2500) return '';
  if (!/^https:\/\/[^\s"'<>]+$/i.test(s)) return '';
  if (hostOf_(s).indexOf('.') === -1) return '';
  return s;
}

/** 유튜브(youtu.be · youtube.com) https 주소만 통과시킨다. */
function youtubeUrl_(raw) {
  var u = httpsUrl_(raw);
  if (!u) return '';
  if (YT_HOSTS.indexOf(hostOf_(u)) === -1) return '';
  return u;
}

function providerOf_(v) {
  var p = String(v == null ? '' : v).trim().toLowerCase();
  return MAP_PROVIDERS.indexOf(p) === -1 ? '' : p;
}

function iso_(v) {
  if (v === null || v === undefined || v === '') return '';
  if (v instanceof Date) return isNaN(v.getTime()) ? '' : v.toISOString();
  if (typeof v === 'number') { var d = new Date(v); return isNaN(d.getTime()) ? '' : d.toISOString(); }
  var s = String(v).trim();
  var t = Date.parse(s);
  return isNaN(t) ? '' : new Date(t).toISOString();
}

function dateStr_(v) {
  if (v instanceof Date) {
    try { return Utilities.formatDate(v, TIME_ZONE, 'yyyy-MM-dd'); } catch (err) { return ''; }
  }
  var s = str_(v);
  var m = /^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})/.exec(s);
  if (!m) return '';
  return m[1] + '-' + pad2_(m[2]) + '-' + pad2_(m[3]);
}

function timeStr_(v) {
  if (v instanceof Date) {
    try { return Utilities.formatDate(v, TIME_ZONE, 'HH:mm'); } catch (err) { return ''; }
  }
  if (typeof v === 'number' && isFinite(v)) {
    var mins = Math.round(v * 24 * 60);
    mins = ((mins % 1440) + 1440) % 1440;
    return pad2_(Math.floor(mins / 60)) + ':' + pad2_(mins % 60);
  }
  var s = str_(v);
  var m = /^(\d{1,2}):(\d{2})/.exec(s);
  if (!m) return '';
  return pad2_(m[1]) + ':' + m[2];
}

function cleanFileName_(v) {
  var s = String(v == null ? '' : v).replace(/[\\\/]/g, '_');
  s = s.replace(/[\u0000-\u001f\u007f"<>|:*?]/g, '');
  s = s.replace(/\s+/g, ' ').trim();
  return s.slice(0, 150);
}
function extOf_(name) {
  var m = /\.([A-Za-z0-9]+)$/.exec(String(name || ''));
  return m ? m[1].toLowerCase() : '';
}
function mimeForExt_(ext) {
  switch (ext) {
    case 'pdf': return 'application/pdf';
    case 'jpg': case 'jpeg': return 'image/jpeg';
    case 'png': return 'image/png';
    case 'webp': return 'image/webp';
    case 'gif': return 'image/gif';
    case 'mxl': return 'application/vnd.recordare.musicxml';
    case 'xml': return 'application/xml';
    case 'zip': return 'application/zip';
  }
  return 'application/octet-stream';
}

// ================================================================ 시트 → 앱 데이터
function readSongs_() {
  var rows = readTable_('songs');
  var out = [];
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    var id = cleanId_(r.id, 80);
    if (!id) continue;
    var status = str_(r.status);
    if (VALID_STATUS.indexOf(status) === -1) status = 'proposed';
    out.push({
      id: id,
      title: str_(r.title).slice(0, 200),
      artist: str_(r.artist).slice(0, 120),
      youtubeUrl: youtubeUrl_(r.youtubeUrl),
      status: status,
      order: num_(r.order, 0),
      memo: str_(r.memo).slice(0, 4000),
      tags: parseTags_(r.tags),
      proposer: str_(r.proposer).slice(0, 40),
      updatedAt: iso_(r.updatedAt)
    });
  }
  return out;
}

function readSchedules_() {
  var rows = readTable_('schedules');
  var out = [];
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    var id = cleanId_(r.id, 80);
    var date = dateStr_(r.date);
    if (!id || !date) continue;
    out.push({
      id: id,
      date: date,
      startTime: timeStr_(r.startTime) || '14:00',
      endTime: timeStr_(r.endTime) || '16:00',
      place: str_(r.place).slice(0, 200),
      mapRaw: str_(r.mapRaw).slice(0, 2000),
      mapUrl: httpsUrl_(r.mapUrl),
      mapProvider: providerOf_(r.mapProvider),
      updatedAt: iso_(r.updatedAt)
    });
  }
  return out;
}

function readScores_() {
  var rows = readTable_('scores');
  var out = [];
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    var id = cleanId_(r.id, 80);
    var songId = cleanId_(r.songId, 80);
    var url = httpsUrl_(r.url);
    if (!id || !songId || !url) continue;
    out.push({
      id: id,
      songId: songId,
      session: str_(r.session).slice(0, 40) || '그외',
      title: str_(r.title).slice(0, 200),
      url: url,
      driveFileId: cleanId_(r.driveFileId, 120),
      memo: str_(r.memo).slice(0, 300),
      updatedAt: iso_(r.updatedAt)
    });
  }
  return out;
}

function songToRow_(song) {
  return {
    id: song.id,
    title: song.title,
    artist: song.artist,
    youtubeUrl: song.youtubeUrl,
    status: song.status,
    order: song.order,
    memo: song.memo,
    tags: (song.tags || []).join(','),
    proposer: str_(song.proposer).slice(0, 40),
    updatedAt: song.updatedAt
  };
}

// ================================================================ 지난 연습일 자동 정리
/** 오늘(Asia/Seoul)보다 이전 날짜인 schedules 행을 삭제하고 지운 건수를 돌려준다. */
function cleanupExpiredSchedules_() {
  var today = kstToday_();
  var sh = sheetByName_('schedules');
  if (!sh) return 0;
  var table = readTable_('schedules');
  var rows = [];
  for (var i = 0; i < table.length; i++) {
    var d = dateStr_(table[i].date);
    if (d && d < today) rows.push(table[i].__row);
  }
  deleteRowsDesc_(sh, rows);
  return rows.length;
}

// ================================================================ 곡 (songs)
function actUpsertSong_(s) {
  if (!s || typeof s !== 'object') return err_('bad_request', '곡 정보를 읽지 못했어요.');
  var title = str_(s.title).replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!title) return err_('invalid_title', '곡명을 입력해 주세요.');
  var artist = str_(s.artist).replace(/\s+/g, ' ').trim().slice(0, 80);
  var proposer = str_(s.proposer).replace(/\s+/g, ' ').trim().slice(0, 40);
  var ytRaw = str_(s.youtubeUrl);
  var youtubeUrl = '';
  if (ytRaw) {
    youtubeUrl = youtubeUrl_(ytRaw);
    if (!youtubeUrl) return err_('invalid_url', '유튜브(youtu.be · youtube.com) https:// 주소만 넣을 수 있어요.');
  }
  var status = VALID_STATUS.indexOf(s.status) !== -1 ? s.status : 'proposed';
  var memo = str_(s.memo).slice(0, 2000);
  var tags = parseTags_(s.tags);

  var table = readTable_('songs');
  var wantedId = cleanId_(s.id, 80);
  var rowIndex = wantedId ? findRowById_(table, wantedId) : 0;
  var prev = rowIndex > 0 ? rowById_(table, wantedId) : null;
  var id = rowIndex > 0 ? cleanId_(prev.id, 80) : (wantedId || newId_('s'));

  var order = num_(s.order, NaN);
  if (!isFinite(order)) {
    if (rowIndex > 0) order = num_(prev.order, 0);
    else {
      order = 0;
      for (var k = 0; k < table.length; k++) {
        if (str_(table[k].status) === status) order = Math.max(order, num_(table[k].order, 0) + 1);
      }
    }
  }
  order = Math.max(0, Math.round(order));

  var row = songToRow_({
    id: id, title: title, artist: artist, youtubeUrl: youtubeUrl, status: status,
    order: order, memo: memo, tags: tags,
    proposer: (proposer || (prev ? str_(prev.proposer).slice(0, 40) : '')),
    updatedAt: nowIso_()
  });
  var sh = sheetByName_('songs');
  var isNew = !(rowIndex > 0);
  if (rowIndex > 0) writeRowObj_(sh, rowIndex, row); else appendObj_(sh, row);
  if (isNew) notifyNewSong_(row);

  var out = statePayload_();
  out.songId = id;
  return out;
}

function notifyNewSong_(row) {
  if (!NOTIFY_EMAIL || !row) return;
  try {
    var statusLabelMap = {
      confirmed: '공연곡 확정',
      practicing: '연습해보기',
      proposed: '제안',
      archived: '취소한 곡'
    };
    var title = str_(row.title) || '제목 없음';
    var artist = str_(row.artist);
    var statusLabel = statusLabelMap[str_(row.status)] || str_(row.status) || '제안';
    var subject = '[알유22] 새 연습곡 ' + statusLabel + ': ' + title + (artist ? ' (' + artist + ')' : '');
    var lines = [
      '알유22 연습계획에 새 곡이 올라왔어요!',
      '',
      '· 곡명: ' + title
    ];
    if (artist) lines.push('· 가수: ' + artist);
    if (str_(row.proposer)) lines.push('· 제안자: ' + str_(row.proposer));
    lines.push('· 상태: ' + statusLabel);
    if (str_(row.memo)) lines.push('· 메모: ' + str_(row.memo));
    if (str_(row.youtubeUrl)) lines.push('· 유튜브: ' + str_(row.youtubeUrl));
    lines.push('');
    lines.push('사이트 열기: ' + SITE_URL);
    MailApp.sendEmail(NOTIFY_EMAIL, subject, lines.join('\n'));
  } catch (err) {
    // 메일 발송 실패가 곡 저장을 막지 않도록 무시
  }
}

function actDeleteSong_(data) {
  var id = cleanId_(data && data.id, 80);
  if (!id) return err_('bad_request', '곡을 찾지 못했어요.');
  var songTable = readTable_('songs');
  var songRow = findRowById_(songTable, id);
  if (!songRow) return err_('not_found', '이미 삭제된 곡이에요.');

  // 이 곡에 연결된 악보 행과 드라이브 파일 정리
  var scoreTable = readTable_('scores');
  var scoreSh = sheetByName_('scores');
  var delRows = [];
  for (var i = 0; i < scoreTable.length; i++) {
    var r = scoreTable[i];
    if (cleanId_(r.songId, 80) !== id) continue;
    delRows.push(r.__row);
    var fid = cleanId_(r.driveFileId, 120);
    if (fid) trashFile_(fid);
  }
  if (delRows.length) deleteRowsDesc_(scoreSh, delRows);
  sheetByName_('songs').deleteRow(songRow);
  return statePayload_();
}

function actReorderSongs_(data) {
  var status = String((data && data.status) || '');
  if (status !== 'confirmed' && status !== 'practicing') {
    return err_('bad_request', '순서를 바꿀 수 있는 그룹이 아니에요.');
  }
  var ids = data && data.ids;
  if (!Array.isArray(ids) || ids.length === 0) return err_('bad_request', '순서 정보를 읽지 못했어요.');
  var table = readTable_('songs');
  var sh = sheetByName_('songs');
  var stamp = nowIso_();
  for (var i = 0; i < ids.length; i++) {
    var id = cleanId_(ids[i], 80);
    if (!id) continue;
    var r = rowById_(table, id);
    if (!r) continue;
    var row = songToRow_({
      id: id,
      title: str_(r.title).slice(0, 200),
      artist: str_(r.artist).slice(0, 120),
      youtubeUrl: youtubeUrl_(r.youtubeUrl),
      status: str_(r.status) === status ? str_(r.status) : status,
      order: i,
      memo: str_(r.memo).slice(0, 4000),
      tags: parseTags_(r.tags),
      proposer: str_(r.proposer).slice(0, 40),
      updatedAt: stamp
    });
    writeRowObj_(sh, r.__row, row);
  }
  return statePayload_();
}

// ================================================================ 모일 일정 (schedules)
function actUpsertSchedule_(sc) {
  if (!sc || typeof sc !== 'object') return err_('bad_request', '일정 정보를 읽지 못했어요.');
  var date = dateStr_(sc.date);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return err_('invalid_date', '날짜를 먼저 골라 주세요.');
  if (date < kstToday_()) return err_('past_date', '지난 날짜는 연습일로 정할 수 없어요. 오늘 이후 날짜를 골라 주세요.');
  var startTime = timeStr_(sc.startTime);
  var endTime = timeStr_(sc.endTime);
  if (!startTime || !endTime) return err_('invalid_time', '시작·종료 시간을 확인해 주세요.');
  if (endTime <= startTime) return err_('invalid_time', '종료 시간이 시작 시간보다 늦어야 해요.');

  var place = str_(sc.place).replace(/\s+/g, ' ').trim().slice(0, 120);
  var mapRaw = str_(sc.mapRaw).slice(0, 2000);
  var mapProvider = providerOf_(sc.mapProvider);
  var mapUrl = '';
  if (str_(sc.mapUrl)) {
    mapUrl = httpsUrl_(sc.mapUrl);
    if (!mapUrl) return err_('invalid_url', '지도 링크는 https:// 주소만 저장할 수 있어요.');
    if (!mapProvider || mapProvider === 'search') mapProvider = 'link';
  } else {
    if (!mapRaw) mapProvider = '';
    else if (!mapProvider) mapProvider = 'search';
  }

  var table = readTable_('schedules');
  var wantedId = cleanId_(sc.id, 80);
  var rowIndex = wantedId ? findRowById_(table, wantedId) : 0;
  var id = wantedId || newId_('c');
  var row = {
    id: id, date: date, startTime: startTime, endTime: endTime, place: place,
    mapRaw: mapRaw, mapUrl: mapUrl, mapProvider: mapProvider, updatedAt: nowIso_()
  };
  var sh = sheetByName_('schedules');
  if (rowIndex > 0) writeRowObj_(sh, rowIndex, row); else appendObj_(sh, row);

  var out = statePayload_();
  out.scheduleId = id;
  return out;
}

function actDeleteSchedule_(data) {
  var id = cleanId_(data && data.id, 80);
  if (!id) return err_('bad_request', '연습일을 찾지 못했어요.');
  var table = readTable_('schedules');
  var rowIndex = findRowById_(table, id);
  if (!rowIndex) return err_('not_found', '이미 지워진 연습일이에요.');
  sheetByName_('schedules').deleteRow(rowIndex);
  return statePayload_();
}

// ================================================================ 악보 (scores) — 드라이브 파일 업로드 · 외부 링크
function trashFile_(fileId) {
  try {
    var fid = String(fileId || '').trim();
    if (fid) DriveApp.getFileById(fid).setTrashed(true);
  } catch (err) { /* 이미 지워졌거나 권한이 없으면 무시 */ }
}

function actUploadScoreFile_(data) {
  if (!data || typeof data !== 'object') return err_('bad_request', '업로드 정보를 읽지 못했어요.');
  var songId = cleanId_(data.songId, 80);
  var session = str_(data.session).replace(/\s+/g, ' ').trim().slice(0, 40);
  var fileName = cleanFileName_(data.fileName || data.title);
  var memo = str_(data.memo).slice(0, 300);

  if (!songId) return err_('bad_request', '어느 곡의 악보인지 확인하지 못했어요.');
  if (!session) return err_('invalid_session', '세션 이름을 입력해 주세요.');
  if (!fileName) return err_('invalid_file', '파일 이름을 확인하지 못했어요.');

  var songTable = readTable_('songs');
  if (!findRowById_(songTable, songId)) return err_('not_found', '곡을 찾지 못했어요. 새로고침 후 다시 시도해 주세요.');

  var ext = extOf_(fileName);
  if (UPLOAD_EXTS.indexOf(ext) === -1) return err_('invalid_file', 'PDF·JPG·PNG·WEBP·MXL·XML·ZIP 파일만 올릴 수 있어요.');

  var b64 = String(data.dataBase64 || '');
  var comma = b64.indexOf(',');
  if (b64.indexOf('data:') === 0 && comma >= 0) b64 = b64.slice(comma + 1);
  b64 = b64.replace(/\s+/g, '');
  if (!b64) return err_('invalid_file', '파일 내용을 읽지 못했어요.');
  if (b64.length > Math.ceil(MAX_UPLOAD_BYTES * 4 / 3) + 16) return err_('too_large', '10MB 이하 파일만 올릴 수 있어요.');

  var bytes;
  try { bytes = Utilities.base64Decode(b64); } catch (err) { return err_('invalid_file', '파일 내용을 읽지 못했어요.'); }
  if (!bytes || bytes.length === 0) return err_('invalid_file', '빈 파일은 올릴 수 없어요.');
  if (bytes.length > MAX_UPLOAD_BYTES) return err_('too_large', '10MB 이하 파일만 올릴 수 있어요.');

  var mime = str_(data.mimeType).slice(0, 100);
  if (!mime || mime.indexOf('/') === -1) mime = mimeForExt_(ext);

  var folder = DriveApp.getFolderById(DRIVE_FOLDER_ID);
  var blob = Utilities.newBlob(bytes, mime, fileName);
  var file = folder.createFile(blob);
  try {
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (err) { /* 공유 설정이 막혀도 파일은 남긴다 */ }

  var score = {
    id: newId_('f'),
    songId: songId,
    session: session,
    title: fileName,
    url: file.getUrl(),
    driveFileId: file.getId(),
    memo: memo,
    updatedAt: nowIso_()
  };
  try {
    appendObj_(sheetByName_('scores'), score);
  } catch (err) {
    trashFile_(score.driveFileId);   // 시트 저장에 실패하면 방금 올린 파일을 휴지통으로 되돌린다
    throw err;
  }

  var out = statePayload_();
  out.scoreId = score.id;
  return out;
}

function actUpsertScoreLink_(sc) {
  if (!sc || typeof sc !== 'object') return err_('bad_request', '악보 정보를 읽지 못했어요.');
  var songId = cleanId_(sc.songId, 80);
  var session = str_(sc.session).replace(/\s+/g, ' ').trim().slice(0, 40);
  var title = str_(sc.title).replace(/\s+/g, ' ').trim().slice(0, 120);
  var memo = str_(sc.memo).slice(0, 300);
  var url = httpsUrl_(sc.url);
  if (!songId) return err_('bad_request', '어느 곡의 악보인지 확인하지 못했어요.');
  if (!session) return err_('invalid_session', '세션 이름을 입력해 주세요.');
  if (!url) return err_('invalid_url', 'https:// 로 시작하는 악보 주소만 저장할 수 있어요.');

  var songTable = readTable_('songs');
  if (!findRowById_(songTable, songId)) return err_('not_found', '곡을 찾지 못했어요. 새로고침 후 다시 시도해 주세요.');

  var table = readTable_('scores');
  var wantedId = cleanId_(sc.id, 80);
  var rowIndex = wantedId ? findRowById_(table, wantedId) : 0;
  if (rowIndex > 0) {
    var prev = rowById_(table, wantedId);
    if (prev && cleanId_(prev.driveFileId, 120)) {
      return err_('bad_request', '드라이브에 올린 파일은 링크로 바꿀 수 없어요. 지우고 새로 올려 주세요.');
    }
  }
  var id = wantedId || newId_('f');
  var row = {
    id: id, songId: songId, session: session, title: title, url: url,
    driveFileId: '', memo: memo, updatedAt: nowIso_()
  };
  var sh = sheetByName_('scores');
  if (rowIndex > 0) writeRowObj_(sh, rowIndex, row); else appendObj_(sh, row);

  var out = statePayload_();
  out.scoreId = id;
  return out;
}

function actDeleteScore_(data) {
  var id = cleanId_(data && data.id, 80);
  if (!id) return err_('bad_request', '악보를 찾지 못했어요.');
  var table = readTable_('scores');
  var rowIndex = findRowById_(table, id);
  if (!rowIndex) return err_('not_found', '이미 삭제된 악보예요.');
  var prev = rowById_(table, id);
  sheetByName_('scores').deleteRow(rowIndex);
  var fid = prev ? cleanId_(prev.driveFileId, 120) : '';
  if (fid && !(data && data.trashFile === false)) trashFile_(fid);
  return statePayload_();
}
