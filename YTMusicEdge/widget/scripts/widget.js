// YTMusicEdge widget for the CORSAIR XENEON EDGE.
// A small YouTube Music client: player, home, search, library and queue. It talks to the
// local YTMusicEdge bridge (ws://127.0.0.1:47826), which relays to the YTMusicEdge Chrome
// extension running inside YouTube Music.

// iCUE API binding: bare assignment on purpose (see iCUE widget docs).
icueEvents = {
  onDataUpdated: onIcueDataUpdated,
  onICUEInitialized: onIcueInitialized,
};

// ?port=NNNN in the page URL is only for development previews in a browser.
var DEV_PORT = (location.search.match(/[?&]port=([0-9]+)/) || [])[1];
var BRIDGE_URL = 'ws://127.0.0.1:' + (DEV_PORT || '47826');
var RECONNECT_MS = 3000;
var REQUEST_TIMEOUT_MS = 25000;
var LONG_PRESS_MS = 550;
var RECENT_KEY = 'ytmusicedge:recentSearches';
var MINI_KEY = 'ytmusicedge:miniPlayer';

var $ = function (id) { return document.getElementById(id); };

// ---------------------------------------------------------------- language
// Setting "language": "auto" follows the Windows display language (the bridge asks Windows;
// iCUE's built-in browser only knows iCUE's own language), or "es" / "en" chosen by hand.
// ?lang=es|en forces one in a browser preview.
var WIN_LANG_KEY = 'edgewidgets:windowsLanguage';
function pickLang() {
  var forced = (location.search.match(/[?&]lang=([a-z]+)/) || [])[1];
  var choice = forced || getIcueProperty('language');
  if (choice === 'es' || choice === 'en') return choice;
  var win = '';
  try { win = localStorage.getItem(WIN_LANG_KEY) || ''; } catch (e) { /* no storage */ }
  var l = win || (navigator.languages && navigator.languages[0]) || navigator.language || '';
  return /^es/i.test(l) ? 'es' : 'en';
}
var LANG = pickLang();
function L(es, en) { return LANG === 'es' ? es : en; }
// Static text in index.html keeps its English version in data-en / data-en-aria.
function translatePage() {
  document.documentElement.lang = LANG;
  Array.prototype.forEach.call(document.querySelectorAll('[data-en]'), function (el) {
    if (el.getAttribute('data-es') === null) el.setAttribute('data-es', el.textContent);
    el.textContent = el.getAttribute(LANG === 'es' ? 'data-es' : 'data-en');
  });
  Array.prototype.forEach.call(document.querySelectorAll('[data-en-aria]'), function (el) {
    if (el.getAttribute('data-es-aria') === null) el.setAttribute('data-es-aria', el.getAttribute('aria-label') || '');
    el.setAttribute('aria-label', el.getAttribute(LANG === 'es' ? 'data-es-aria' : 'data-en-aria'));
  });
}
function updateLang() {
  var l = pickLang();
  if (l === LANG) return false;
  LANG = l;
  translatePage();
  renderAllPanes();
  renderNow();
  return true;
}
function setWindowsLanguage(code) {
  try { localStorage.setItem(WIN_LANG_KEY, String(code || '')); } catch (e) { /* no storage */ }
  return updateLang();
}

// ---------------------------------------------------------------- iCUE properties
function getIcueProperty(name) {
  if (typeof window !== 'undefined' && Object.prototype.hasOwnProperty.call(window, name)) {
    var v = window[name];
    if (v !== undefined && v !== null && v !== '') return v;
  }
  try {
    var v2 = Function('return typeof ' + name + ' !== "undefined" ? ' + name + ' : undefined')();
    if (v2 !== undefined && v2 !== null && v2 !== '') return v2;
  } catch (e) { /* not injected (browser) */ }
  return undefined;
}
function prop(name, fallback) {
  var v = getIcueProperty(name);
  return v === undefined ? fallback : v;
}
function clampRange(v, min, max, d) {
  v = Number(v);
  if (!Number.isFinite(v)) return d;
  return Math.max(min, Math.min(max, v));
}

var root = $('root');

function applyStyles() {
  var s = document.documentElement.style;
  var tc = prop('textColor', '#ffffff');
  var ac = prop('accentColor', '#ff3355');
  var bg = prop('backgroundColor', '#0b0b0f');
  s.setProperty('--text-color', typeof tc === 'string' ? tc : '#ffffff');
  s.setProperty('--accent-color', typeof ac === 'string' ? ac : '#ff3355');
  s.setProperty('--bg-color', typeof bg === 'string' ? bg : '#0b0b0f');
  s.setProperty('--bg-opacity', clampRange(prop('transparency', 100), 0, 100, 100) / 100);
  root.classList.toggle('art-on', prop('artBackground', true) !== false);
  var fit = prop('fullFit', 'contain');
  $('fullArt').style.objectFit = fit === 'cover' || fit === 'fill' ? fit : 'contain';
}

function onIcueDataUpdated() {
  updateLang();
  applyStyles();
}

var started = false;
function onIcueInitialized() {
  onIcueDataUpdated();
  if (started) return;
  started = true;
  var t = prop('startTab', 'home');
  showTab(TAB_NAMES.indexOf(t) >= 0 ? t : 'home');
  connect();
}

// ---------------------------------------------------------------- layout mode
function updateLayout() {
  var w = window.innerWidth;
  var h = window.innerHeight;
  var ratio = w / Math.max(1, h);
  var mode = ratio >= 1.8 ? (h < 420 ? 'strip' : 'split') : 'stack';
  ['strip', 'split', 'stack'].forEach(function (m) { root.classList.toggle('mode-' + m, m === mode); });
  root.classList.toggle('narrow', w < 560);
  // five tabs with labels do not fit in M: only the active tab keeps its label
  root.classList.toggle('compact-tabs', (mode === 'split' ? w - h * 0.62 : w) < 1000);
  if (mode !== 'strip') root.classList.remove('browse-open');
  updateKeyboardClass();
}
window.addEventListener('resize', updateLayout);

// ---------------------------------------------------------------- icons
var ICON = {
  play: '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>',
  more: '<svg viewBox="0 0 24 24"><path d="M12 8a2 2 0 1 0 0-4 2 2 0 0 0 0 4zm0 2a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm0 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4z"/></svg>',
  back: '<svg viewBox="0 0 24 24"><path d="M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z"/></svg>',
  next: '<svg viewBox="0 0 24 24"><path d="M3 10h11v2H3zm0-4h11v2H3zm0 8h7v2H3zm13-1v8l6-4z"/></svg>',
  add: '<svg viewBox="0 0 24 24"><path d="M14 10H3v2h11v-2zm0-4H3v2h11V6zm4 8v-4h-2v4h-4v2h4v4h2v-4h4v-2h-4zM3 16h7v-2H3v2z"/></svg>',
  open: '<svg viewBox="0 0 24 24"><path d="M10 6 8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z"/></svg>',
  artist: '<svg viewBox="0 0 24 24"><path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z"/></svg>',
  album: '<svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 14.5a4.5 4.5 0 1 1 0-9 4.5 4.5 0 0 1 0 9zm0-5.5a1 1 0 1 0 0 2 1 1 0 0 0 0-2z"/></svg>',
  shuffle: '<svg viewBox="0 0 24 24"><path d="M10.59 9.17 5.41 4 4 5.41l5.17 5.17 1.42-1.41zM14.5 4l2.04 2.04L4 18.59 5.41 20 17.96 7.46 20 9.5V4h-5.5zm.33 9.41-1.41 1.41 3.13 3.13L14.5 20H20v-5.5l-2.04 2.04-3.13-3.13z"/></svg>',
  radio: '<svg viewBox="0 0 24 24"><path d="M3.24 6.15C2.51 6.43 2 7.17 2 8v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8c0-1.11-.89-2-2-2H8.3l8.26-3.34L15.88 1 3.24 6.15zM7 20a3 3 0 1 1 0-6 3 3 0 0 1 0 6zm13-8h-2v-2h-2v2H4V8h16v4z"/></svg>',
  remove: '<svg viewBox="0 0 24 24"><path d="M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg>',
  search: '<svg viewBox="0 0 24 24"><path d="M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"/></svg>',
  history: '<svg viewBox="0 0 24 24"><path d="M13 3a9 9 0 0 0-9 9H1l3.89 3.89.07.14L9 12H6a7 7 0 1 1 2.05 4.95l-1.42 1.42A9 9 0 1 0 13 3zm-1 5v5l4.25 2.52.77-1.28-3.52-2.09V8H12z"/></svg>',
  clear: '<svg viewBox="0 0 24 24"><path d="M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg>',
  backspace: '<svg viewBox="0 0 24 24"><path d="M22 3H7c-.69 0-1.23.35-1.59.88L0 12l5.41 8.11c.36.53.9.89 1.59.89h15a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zm-3 12.59L17.59 17 14 13.41 10.41 17 9 15.59 12.59 12 9 8.41 10.41 7 14 10.59 17.59 7 19 8.41 15.41 12 19 15.59z"/></svg>',
  keyboard: '<svg viewBox="0 0 24 24"><path d="M20 5H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2zm-9 3h2v2h-2V8zm0 3h2v2h-2v-2zM8 8h2v2H8V8zm0 3h2v2H8v-2zm-1 2H5v-2h2v2zm0-3H5V8h2v2zm9 7H8v-2h8v2zm0-4h-2v-2h2v2zm0-3h-2V8h2v2zm3 3h-2v-2h2v2zm0-3h-2V8h2v2z"/></svg>',
  eq: '<svg class="eq" viewBox="0 0 24 24" style="width:calc(var(--u)*4.6);height:calc(var(--u)*4.6);color:var(--accent-color)"><path d="M4 20h3V10H4v10zm6.5 0h3V4h-3v16zM17 20h3v-7h-3v7z"/></svg>',
};

// ---------------------------------------------------------------- small DOM helpers
function h(tag, cls, text) {
  var e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
function safeUrl(u) {
  u = String(u || '');
  return /^(https:\/\/|data:image\/)/.test(u) ? u : '';
}
function imgEl(src, cls) {
  var i = document.createElement('img');
  i.className = cls || '';
  i.alt = '';
  i.loading = 'lazy';
  i.referrerPolicy = 'no-referrer';
  // A picture that cannot load leaves the placeholder background instead of a broken icon.
  i.onerror = function () { i.style.visibility = 'hidden'; };
  var u = safeUrl(src);
  if (u) i.src = u;
  return i;
}
function button(cls, html, label) {
  var b = h('button', cls);
  b.type = 'button';
  if (html) b.innerHTML = html;
  if (label) b.setAttribute('aria-label', label);
  return b;
}
function fmtTime(s) {
  s = Math.max(0, Math.floor(Number(s) || 0));
  var hh = Math.floor(s / 3600);
  var m = Math.floor((s % 3600) / 60);
  var ss = String(s % 60).padStart(2, '0');
  return hh ? hh + ':' + String(m).padStart(2, '0') + ':' + ss : m + ':' + ss;
}

var toastTimer = null;
function toast(text) {
  var t = $('toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { t.hidden = true; }, 2200);
}

// ---------------------------------------------------------------- bridge connection
var ws = null;
var connected = false;
var hasPlayer = false;
var ps = null;          // player state from the extension
var psAt = 0;           // when ps arrived (ms), to advance the progress bar locally
var queue = { items: [], selected: -1 };
var reqSeq = 0;
var reqs = {};

function connect() {
  try { ws = new WebSocket(BRIDGE_URL); } catch (e) { setTimeout(connect, RECONNECT_MS); return; }
  ws.onopen = function () { connected = true; renderStatus(); };
  ws.onmessage = function (ev) {
    var msg;
    try { msg = JSON.parse(ev.data); } catch (e) { return; }
    if (!msg) return;
    if (msg.type === 'lang') setWindowsLanguage(msg.lang);
    else if (msg.type === 'status') onStatus(!!msg.player);
    else if (msg.type === 'state') { ps = msg.data || null; psAt = Date.now(); renderNow(); markPlaying(); ensureLyrics(); }
    else if (msg.type === 'queue') onQueue(msg.data);
    else if (msg.type === 'reply') onReply(msg);
  };
  ws.onclose = function () {
    var was = connected;
    connected = false;
    ws = null;
    failRequests(L('Se perdió la conexión con el puente', 'Lost the connection to the bridge'));
    if (was) { hasPlayer = false; renderStatus(); }
    setTimeout(connect, RECONNECT_MS);
  };
  ws.onerror = function () { /* onclose follows */ };
}

function send(cmd, args) {
  if (!ws || ws.readyState !== 1) return false;
  var msg = { cmd: cmd };
  if (args) for (var k in args) msg[k] = args[k];
  ws.send(JSON.stringify(msg));
  return true;
}

function request(cmd, args) {
  return new Promise(function (resolve, reject) {
    if (!ws || ws.readyState !== 1) { reject(new Error(L('Sin conexión con el puente', 'Not connected to the bridge'))); return; }
    var id = ++reqSeq;
    reqs[id] = {
      resolve: resolve,
      reject: reject,
      timer: setTimeout(function () { delete reqs[id]; reject(new Error(L('YouTube Music no responde', 'YouTube Music is not answering'))); }, REQUEST_TIMEOUT_MS),
    };
    var msg = { cmd: cmd, id: id };
    if (args) for (var k in args) msg[k] = args[k];
    ws.send(JSON.stringify(msg));
  });
}

function onReply(msg) {
  var r = reqs[msg.id];
  if (!r) return;
  delete reqs[msg.id];
  clearTimeout(r.timer);
  if (msg.error) r.reject(new Error(msg.error));
  else r.resolve(msg.data);
}

function failRequests(text) {
  Object.keys(reqs).forEach(function (id) {
    clearTimeout(reqs[id].timer);
    reqs[id].reject(new Error(text));
    delete reqs[id];
  });
}

function onStatus(player) {
  var was = hasPlayer;
  hasPlayer = player;
  if (!player) { ps = null; queue = { items: [], selected: -1 }; }
  renderStatus();
  // Pages that failed or never loaded while YouTube Music was closed try again.
  if (player && !was) {
    TAB_NAMES.forEach(function (t) {
      tabs[t].stack.forEach(function (p) { if (p.error) p.error = null; });
    });
    renderAllPanes();
  }
}

function onQueue(data) {
  var prevSel = queue.selected;
  queue = data && Array.isArray(data.items) ? data : { items: [], selected: -1 };
  if (activeTab === 'queue') renderPane('queue', prevSel !== queue.selected);
}

// ---------------------------------------------------------------- now playing
var dragSeek = null;   // seconds while the seek bar is being dragged
var dragVol = null;

function curPosition() {
  if (!ps) return 0;
  var p = Number(ps.position) || 0;
  if (ps.playing && !ps.buffering) p += (Date.now() - psAt) / 1000;
  return Math.min(p, Number(ps.duration) || p);
}

function renderStatus() {
  var msg = $('browserMsg');
  if (!connected) {
    msg.innerHTML = '';
    msg.appendChild(document.createTextNode(L('No encuentro el puente YTMusicEdge', 'YTMusicEdge bridge not found')));
    msg.appendChild(h('small', '', L('Arráncalo en el PC (bridge\\start-hidden.vbs)', 'Start it on the PC (bridge\\start-hidden.vbs)')));
    msg.hidden = false;
  } else if (!hasPlayer) {
    msg.innerHTML = '';
    msg.appendChild(document.createTextNode(L('YouTube Music no está abierto', 'YouTube Music is not open')));
    msg.appendChild(h('small', '', L('Necesita la extensión YTMusicEdge en Chrome', 'It needs the YTMusicEdge extension in Chrome')));
    var lb = button('pill launch-btn', '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>');
    lb.appendChild(h('span', '', launchLabel()));
    lb.disabled = launching;
    lb.addEventListener('click', launchYTM);
    msg.appendChild(lb);
    msg.hidden = false;
  } else {
    msg.hidden = true;
  }
  root.classList.toggle('no-player', !connected || !hasPlayer);
  root.classList.toggle('can-launch', connected && !hasPlayer);
  if (hasPlayer) launching = false;
  [$('btnLaunchNow'), $('fullLaunch')].forEach(function (b) {
    b.disabled = launching;
    b.querySelector('span').textContent = launchLabel();
  });
  renderNow();
  if (connected && hasPlayer) ensureLoaded(topPage(activeTab));
}

// ---------------------------------------------------------------- open YouTube Music
// With no player connected, a button asks the bridge to open YouTube Music: the app
// installed from Chrome if there is one, otherwise music.youtube.com in Chrome.
var launching = false;
var launchTimer = null;
function launchLabel() { return launching ? L('Abriendo YouTube Music…', 'Opening YouTube Music…') : L('Abrir YouTube Music', 'Open YouTube Music'); }
function launchYTM(ev) {
  if (ev) ev.stopPropagation();
  if (launching || !connected) return;
  launching = true;
  renderStatus();
  request('launch').catch(function (err) { launching = false; renderStatus(); toast(err.message || String(err)); });
  // the extension usually connects within a few seconds; give up waiting after 30 s
  clearTimeout(launchTimer);
  launchTimer = setTimeout(function () { if (launching) { launching = false; renderStatus(); } }, 30000);
}
$('btnLaunchNow').addEventListener('click', launchYTM);
$('fullLaunch').addEventListener('click', launchYTM);

var lastArt = '';
function renderNow() {
  var t = ps && ps.track;
  root.classList.toggle('no-track', !t);
  root.classList.toggle('is-playing', !!(ps && ps.playing));
  eachCtl('playPause', function (b) { b.setAttribute('aria-label', ps && ps.playing ? L('Pausa', 'Pause') : L('Reproducir', 'Play')); });

  if (t) {
    $('title').textContent = t.title || '';
    $('artist').textContent = [t.artist, t.album].filter(Boolean).join(' • ');
    $('fullTitle').textContent = t.title || '';
    $('fullArtist').textContent = [t.artist, t.album].filter(Boolean).join(' • ');
  } else {
    $('fullTitle').textContent = hasPlayer ? L('Nada sonando', 'Nothing playing') : 'YTMusicEdge';
    $('fullArtist').textContent = '';
    $('title').textContent = hasPlayer ? L('Nada sonando', 'Nothing playing') : 'YTMusicEdge';
    $('artist').textContent = !connected ? L('Puente no encontrado', 'Bridge not found')
      : !hasPlayer ? L('Abre YouTube Music en Chrome', 'Open YouTube Music in Chrome')
        : L('Elige algo en Inicio o Buscar', 'Pick something in Home or Search');
  }

  var art = safeUrl(t && t.art);
  if (art !== lastArt) {
    lastArt = art;
    var img = $('art');
    if (art) { img.src = art; img.hidden = false; $('artEmpty').hidden = true; }
    else { img.removeAttribute('src'); img.hidden = true; $('artEmpty').hidden = false; }
    var bg = $('artBg');
    var css = art ? 'url("' + art.replace(/"/g, '%22') + '")' : '';
    bg.style.backgroundImage = css;
    bg.classList.toggle('has-art', !!art);
    $('fullBg').style.backgroundImage = css;
    var fimg = $('fullArt');
    if (art) { fimg.src = art; fimg.hidden = false; $('fullEmpty').hidden = true; }
    else { fimg.removeAttribute('src'); fimg.hidden = true; $('fullEmpty').hidden = false; }
  }

  var like = ps ? ps.like : 'INDIFFERENT';
  var rep = ps ? ps.repeat : 'NONE';
  eachCtl('like', function (b) { b.classList.toggle('on', like === 'LIKE'); });
  eachCtl('dislike', function (b) { b.classList.toggle('on', like === 'DISLIKE'); });
  eachCtl('shuffle', function (b) { b.classList.toggle('on', !!(ps && ps.shuffle)); });
  eachCtl('repeat', function (b) {
    b.classList.toggle('on', rep === 'ALL' || rep === 'ONE');
    b.classList.toggle('one', rep === 'ONE');
  });
  $('btnVol').classList.toggle('muted', !!(ps && (ps.muted || ps.volume === 0)));
  if (dragVol === null) {
    var v = ps ? clampRange(ps.volume, 0, 100, 100) : 100;
    setSlider($('volInline'), v / 100);
    setSlider($('volPopSlider'), v / 100);
    $('volValue').textContent = String(Math.round(v));
  }
  renderProgress();
}

function renderProgress() {
  var dur = ps ? Number(ps.duration) || 0 : 0;
  var pos = dragSeek !== null ? dragSeek : curPosition();
  $('tCur').textContent = fmtTime(pos);
  $('tDur').textContent = fmtTime(dur);
  var pct = (dur ? Math.min(100, (pos / dur) * 100) : 0) + '%';
  $('bar').style.setProperty('--v', pct);
  $('miniBar').style.setProperty('--v', pct);
  updateLyrics(pos);
  if (!$('full').hidden) {
    $('fullCur').textContent = fmtTime(pos);
    $('fullDur').textContent = fmtTime(dur);
    $('fullBar').style.setProperty('--v', pct);
  }
}

// Player buttons exist twice (player and full view); data-ctl ties both to one action.
function eachCtl(name, fn) {
  Array.prototype.forEach.call(document.querySelectorAll('[data-ctl="' + name + '"]'), fn);
}
setInterval(renderProgress, 250);

function setSlider(el, frac) {
  el.style.setProperty('--v', (Math.max(0, Math.min(1, frac)) * 100) + '%');
}

// Drag handling shared by the seek bar and the volume sliders.
function makeDraggable(el, onMove, onEnd) {
  var active = false;
  function frac(ev) {
    var r = el.getBoundingClientRect();
    return Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width));
  }
  el.addEventListener('pointerdown', function (ev) {
    active = true;
    el.classList.add('dragging');
    try { el.setPointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
    onMove(frac(ev));
  });
  el.addEventListener('pointermove', function (ev) { if (active) onMove(frac(ev)); });
  function end(ev) {
    if (!active) return;
    active = false;
    el.classList.remove('dragging');
    onEnd(frac(ev));
  }
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
}

[$('bar'), $('fullBar')].forEach(function (el) {
  makeDraggable(el, function (f) {
    dragSeek = f * ((ps && ps.duration) || 0);
    renderProgress();
    pokeFull();
  }, function (f) {
    var dur = (ps && ps.duration) || 0;
    dragSeek = null;
    if (!dur) return;
    send('seek', { position: f * dur });
    ps.position = f * dur;
    psAt = Date.now();
    renderProgress();
  });
});

var volSentAt = 0;
var volTimer = null;
function sendVolume(v, force) {
  clearTimeout(volTimer);
  var now = Date.now();
  if (force || now - volSentAt > 100) { volSentAt = now; send('volume', { value: v }); }
  else volTimer = setTimeout(function () { sendVolume(v, true); }, 100);
}
[$('volInline'), $('volPopSlider')].forEach(function (el) {
  makeDraggable(el, function (f) {
    dragVol = Math.round(f * 100);
    setSlider($('volInline'), f);
    setSlider($('volPopSlider'), f);
    $('volValue').textContent = String(dragVol);
    sendVolume(dragVol);
  }, function (f) {
    var v = Math.round(f * 100);
    sendVolume(v, true);
    if (ps) { ps.volume = v; ps.muted = false; }
    dragVol = null;
    renderNow();
  });
});

document.addEventListener('click', function (ev) {
  var b = ev.target.closest && ev.target.closest('[data-ctl]');
  if (!b) return;
  var c = b.dataset.ctl;
  if (c === 'playPause') {
    if (send('playPause') && ps) { ps.position = curPosition(); psAt = Date.now(); ps.playing = !ps.playing; renderNow(); }
  } else {
    send(c);
  }
  pokeFull();
});
$('btnVol').addEventListener('click', function () { $('volPop').hidden = false; });
$('volPop').addEventListener('click', function (ev) { if (ev.target === $('volPop')) $('volPop').hidden = true; });
// Tapping the cover shrinks the player to one row (M and vertical slots) to leave more
// room for browsing; tapping it again brings it back. Remembered between sessions.
function setMini(on) {
  root.classList.toggle('mini', on);
  try { localStorage.setItem(MINI_KEY, on ? '1' : '0'); } catch (e) { /* no storage */ }
}
try { root.classList.toggle('mini', localStorage.getItem(MINI_KEY) === '1'); } catch (e) { /* no storage */ }
document.querySelector('.now-art').addEventListener('click', function () {
  if (root.classList.contains('mode-stack')) setMini(!root.classList.contains('mini'));
});

// ---------------------------------------------------------------- lyrics
// Lyrics of the song that is playing, from YouTube Music. Synced lyrics highlight the
// current line and keep it in view (unless the user scrolled them a moment ago); a tap
// on a line jumps there. Shown in the Lyrics tab and, optionally, in the full view.
var FULL_LYRICS_KEY = 'ytmusicedge:fullLyrics';
var LYRICS_LEAD_MS = 250;         // highlight a line slightly before it is sung
var lyrics = { videoId: '', status: 'idle', data: null, error: '' };
var lyricsCache = {};
var lyricBoxes = [];              // rendered containers: { box, lines, idx, scroller }
var lyricsTouchedAt = 0;

function lyricsWanted() {
  return (activeTab === 'lyrics' && !panes.lyrics.hidden) || (!$('full').hidden && $('full').classList.contains('lyr-on'));
}

function ensureLyrics(force) {
  var vid = ps && ps.track ? ps.track.videoId : '';
  if (!vid) {
    if (lyrics.videoId) { lyrics = { videoId: '', status: 'idle', data: null, error: '' }; renderLyricsAll(); }
    return;
  }
  if (!lyricsWanted() && !force) return;
  if (lyrics.videoId === vid && lyrics.status !== 'error' && lyrics.status !== 'idle') return;
  if (lyricsCache[vid]) {
    lyrics = { videoId: vid, status: lyricsCache[vid].status === 'ok' ? 'ok' : 'none', data: lyricsCache[vid], error: '' };
    renderLyricsAll();
    return;
  }
  if (!connected || !hasPlayer) return;
  lyrics = { videoId: vid, status: 'loading', data: null, error: '' };
  renderLyricsAll();
  request('lyrics', { videoId: vid }).then(function (d) {
    lyricsCache[vid] = d || { status: 'none' };
    if (lyrics.videoId !== vid) return;
    lyrics = { videoId: vid, status: d && d.status === 'ok' ? 'ok' : 'none', data: d, error: '' };
    renderLyricsAll();
  }, function (err) {
    if (lyrics.videoId !== vid) return;
    lyrics = { videoId: vid, status: 'error', data: null, error: err.message || String(err) };
    renderLyricsAll();
  });
}

function renderLyricsAll() {
  if (activeTab === 'lyrics' && !panes.lyrics.hidden) renderPane('lyrics');
  if (!$('full').hidden && $('full').classList.contains('lyr-on')) fillLyrics($('fullLyrics'), $('fullLyrics'));
}

function renderLyricsPane(pane) {
  var t = ps && ps.track;
  var head = pageHead('lyrics', t ? t.title : L('Letra', 'Lyrics'));
  if (t && t.artist) head.querySelector('.page-title').appendChild(h('span', 'lyr-artist', ' • ' + t.artist));
  pane.appendChild(head);
  var sc = h('div', 'scroll lyr-scroll');
  pane.appendChild(sc);
  fillLyrics(sc, sc);
  ensureLyrics();
}

// Fills a container with the current lyrics and registers it for highlighting.
function fillLyrics(box, scroller) {
  lyricBoxes = lyricBoxes.filter(function (b) { return b.box !== box && b.box.isConnected; });
  box.innerHTML = '';
  if (!connected || !hasPlayer) return;
  var t = ps && ps.track;
  if (!t) { box.appendChild(h('div', 'state-box', L('No suena nada', 'Nothing is playing'))); return; }
  if (lyrics.status === 'loading' || lyrics.status === 'idle') { box.appendChild(h('div', 'spinner')); return; }
  if (lyrics.status === 'error') {
    var eb = h('div', 'state-box', lyrics.error);
    var retry = button('pill ghost');
    retry.textContent = L('Reintentar', 'Try again');
    retry.addEventListener('click', function (ev) { ev.stopPropagation(); lyrics.status = 'idle'; ensureLyrics(true); });
    eb.appendChild(h('br'));
    eb.appendChild(retry);
    box.appendChild(eb);
    return;
  }
  if (lyrics.status !== 'ok' || !lyrics.data) {
    box.appendChild(h('div', 'state-box', L('Esta canción no tiene letra en YouTube Music', 'This song has no lyrics on YouTube Music')));
    return;
  }
  var d = lyrics.data;
  var wrap = h('div', 'lyr-lines' + (d.synced ? ' synced' : ''));
  var lines = [];
  if (d.synced) {
    (d.lines || []).forEach(function (l) {
      var el = h('div', 'lyr-line timed' + (l.text ? '' : ' gap'), l.text || ' ');
      el.dataset.t = String(l.t);
      lines.push(el);
      wrap.appendChild(el);
    });
  } else {
    String(d.text || '').split('\n').forEach(function (line) { wrap.appendChild(h('div', 'lyr-line' + (line.trim() ? '' : ' gap'), line || ' ')); });
  }
  box.appendChild(wrap);
  if (d.source) box.appendChild(h('div', 'lyr-source', d.source));
  if (!d.synced) box.appendChild(h('div', 'lyr-source', L('Letra sin sincronizar', 'Lyrics are not synced')));
  if (d.synced) {
    lyricBoxes.push({ box: box, lines: lines, idx: -2, scroller: scroller });
    updateLyrics(curPosition(), true);
  }
}

function lyricIndex(lines, ms) {
  var lo = 0, hi = lines.length - 1, ans = -1;
  while (lo <= hi) {
    var mid = (lo + hi) >> 1;
    if (Number(lines[mid].dataset.t) <= ms) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

function updateLyrics(pos, jump) {
  if (!lyricBoxes.length) return;
  var ms = pos * 1000 + LYRICS_LEAD_MS;
  lyricBoxes.forEach(function (b) {
    if (!b.box.isConnected || !b.lines.length) return;
    var idx = lyricIndex(b.lines, ms);
    if (idx === b.idx && !jump) return;
    b.lines.forEach(function (el, i) {
      el.classList.toggle('cur', i === idx);
      el.classList.toggle('past', i < idx);
    });
    b.idx = idx;
    if (Date.now() - lyricsTouchedAt < 4000) return;
    var target = b.lines[Math.max(0, idx)];
    var sc = b.scroller;
    var top = target.offsetTop - sc.clientHeight * 0.38 + target.offsetHeight / 2;
    if (jump || !sc.scrollTo) sc.scrollTop = top;
    else sc.scrollTo({ top: top, behavior: 'smooth' });
  });
}

// Manual scrolling pauses the auto-scroll for a few seconds; a tap on a line seeks.
document.addEventListener('pointerdown', function (ev) { if (ev.target.closest('.lyr-scroll, .full-lyrics')) lyricsTouchedAt = Date.now(); }, true);
document.addEventListener('wheel', function (ev) { if (ev.target.closest && ev.target.closest('.lyr-scroll, .full-lyrics')) lyricsTouchedAt = Date.now(); }, { passive: true, capture: true });
document.addEventListener('click', function (ev) {
  var line = ev.target.closest && ev.target.closest('.lyr-line.timed');
  if (!line || !ps || !ps.duration) return;
  var pos = Math.max(0, Number(line.dataset.t) / 1000);
  send('seek', { position: pos });
  ps.position = pos;
  psAt = Date.now();
  lyricsTouchedAt = 0;
  updateLyrics(pos, false);
  pokeFull();
});

function setFullLyrics(on) {
  $('full').classList.toggle('lyr-on', on);
  $('fullLyrics').hidden = !on;
  $('fullLyricsBtn').classList.toggle('on', on);
  try { localStorage.setItem(FULL_LYRICS_KEY, on ? '1' : '0'); } catch (e) { /* no storage */ }
  if (on) { fillLyrics($('fullLyrics'), $('fullLyrics')); ensureLyrics(); }
}
$('fullLyricsBtn').addEventListener('click', function (ev) {
  ev.stopPropagation();
  setFullLyrics(!$('full').classList.contains('lyr-on'));
  pokeFull();
});

// ---------------------------------------------------------------- full view
// The cover fills the widget. A tap or mouse movement shows the basic controls, which
// fade out again after the "fullHideDelay" setting (seconds). They stay while paused.
var FULL_KEY = 'ytmusicedge:fullView';
var fullTimer = null;
var fullDownWasOn = false;

function fullHideMs() { return clampRange(prop('fullHideDelay', 3), 1, 10, 3) * 1000; }

function setFull(on) {
  $('full').hidden = !on;
  try { localStorage.setItem(FULL_KEY, on ? '1' : '0'); } catch (e) { /* no storage */ }
  if (on) { renderProgress(); pokeFull(); }
  else clearTimeout(fullTimer);
}

function pokeFull() {
  if ($('full').hidden) return;
  $('full').classList.add('ui-on');
  clearTimeout(fullTimer);
  fullTimer = setTimeout(hideFullUi, fullHideMs());
}

function hideFullUi() {
  var paused = !ps || !ps.playing;
  if (paused || dragSeek !== null) { fullTimer = setTimeout(hideFullUi, fullHideMs()); return; }
  $('full').classList.remove('ui-on');
}

$('btnFull').addEventListener('click', function () { setFull(true); });
$('fullExit').addEventListener('click', function (ev) { ev.stopPropagation(); setFull(false); });
$('full').addEventListener('pointerdown', function (ev) {
  fullDownWasOn = $('full').classList.contains('ui-on');
  if (!fullDownWasOn) { pokeFull(); ev.preventDefault(); }
});
$('full').addEventListener('pointermove', function (ev) {
  if (ev.pointerType === 'mouse' && (ev.movementX || ev.movementY)) pokeFull();
});
// A tap on the picture (not on a control) toggles the controls, like a video player.
$('full').addEventListener('click', function (ev) {
  if (ev.target.closest('button, .bar, .lyr-line.timed')) return;
  if (fullDownWasOn) { clearTimeout(fullTimer); $('full').classList.remove('ui-on'); }
});
try { if (localStorage.getItem(FULL_KEY) === '1') setFull(true); } catch (e) { /* no storage */ }
try { if (localStorage.getItem(FULL_LYRICS_KEY) === '1') setFullLyrics(true); } catch (e) { /* no storage */ }

$('btnBrowse').addEventListener('click', function () {
  root.classList.add('browse-open');
  updateKeyboardClass();
  renderPane(activeTab);
});
$('btnCloseBrowse').addEventListener('click', function () {
  root.classList.remove('browse-open');
  updateKeyboardClass();
});

// ---------------------------------------------------------------- tabs and pages
var TAB_NAMES = ['home', 'search', 'library', 'queue', 'lyrics'];
var LIBRARY = [
  { browseId: 'FEmusic_liked_playlists', es: 'Playlists', en: 'Playlists' },
  { browseId: 'VLLM', es: 'Me gusta', en: 'Liked' },
  { browseId: 'FEmusic_liked_albums', es: 'Álbumes', en: 'Albums' },
  { browseId: 'FEmusic_library_corpus_track_artists', es: 'Artistas', en: 'Artists' },
];
var tabs = {
  home: { stack: [{ type: 'browse', args: { browseId: 'FEmusic_home' }, root: true }] },
  search: { stack: [{ type: 'searchRoot', query: '', params: undefined, editing: true, suggestions: [] }] },
  library: { stack: [{ type: 'library', sub: 0, root: true }] },
  queue: { stack: [{ type: 'queue' }] },
  lyrics: { stack: [{ type: 'lyrics' }] },
};
var panes = {};
var activeTab = 'home';

TAB_NAMES.forEach(function (t) {
  var p = h('div', 'pane');
  p.hidden = true;
  p.dataset.tab = t;
  $('panes').appendChild(p);
  panes[t] = p;
});

function topPage(t) { var s = tabs[t].stack; return s[s.length - 1]; }

function showTab(t) {
  if (activeTab === t && !panes[t].hidden) {
    // Tapping the active tab again goes back to its first page.
    var s = tabs[t].stack;
    if (s.length > 1) { s.length = 1; renderPane(t); }
    else if (t === 'search') { s[0].editing = true; renderPane(t); }
    return;
  }
  saveScroll(activeTab);
  activeTab = t;
  Array.prototype.forEach.call(document.querySelectorAll('.tab[data-tab]'), function (b) {
    b.classList.toggle('active', b.dataset.tab === t);
  });
  TAB_NAMES.forEach(function (x) { panes[x].hidden = x !== t; });
  renderPane(t, t === 'queue');
}

Array.prototype.forEach.call(document.querySelectorAll('.tab[data-tab]'), function (b) {
  b.addEventListener('click', function () { showTab(b.dataset.tab); });
});

function push(t, page) {
  saveScroll(t);
  tabs[t].stack.push(page);
  if (activeTab !== t) showTab(t);
  else renderPane(t);
}

function back(t) {
  var s = tabs[t].stack;
  if (s.length > 1) { s.pop(); renderPane(t); }
}

function saveScroll(t) {
  var sc = panes[t] && panes[t].querySelector('.scroll');
  if (sc) topPage(t).scroll = sc.scrollTop;
}

function renderAllPanes() {
  TAB_NAMES.forEach(function (t) { if (!panes[t].hidden) renderPane(t); });
}

// Loads the data a page needs (browse / search / library section).
function pageRequest(page) {
  if (page.type === 'browse') return ['browse', page.args];
  if (page.type === 'search') return ['search', page.args];
  if (page.type === 'library') return ['browse', { browseId: LIBRARY[page.sub].browseId }];
  if (page.type === 'searchRoot' && page.query && !page.editing) return ['search', { query: page.query, params: page.params }];
  return null;
}

function ensureLoaded(page) {
  if (!page || page.data || page.loading || page.error) return;
  if (!connected || !hasPlayer) return;
  var r = pageRequest(page);
  if (!r) return;
  var gen = page.gen = (page.gen || 0) + 1;
  page.loading = true;
  request(r[0], r[1]).then(function (data) {
    if (page.gen !== gen) return;
    page.loading = false;
    page.data = data;
    page.scroll = 0;
    rerenderIfVisible(page);
  }, function (err) {
    if (page.gen !== gen) return;
    page.loading = false;
    page.error = err.message || String(err);
    rerenderIfVisible(page);
  });
}

function reload(page) {
  page.data = null;
  page.error = null;
  page.loading = false;
  page.scroll = 0;
  page.gen = (page.gen || 0) + 1;
  rerenderIfVisible(page);
}

function rerenderIfVisible(page) {
  TAB_NAMES.forEach(function (t) { if (topPage(t) === page && !panes[t].hidden) renderPane(t); });
}

function loadMore(page) {
  var c = page.data && page.data.continuation;
  if (!c || page.moreLoading) return;
  page.moreLoading = true;
  var endpoint = page.type === 'search' || page.type === 'searchRoot' ? 'search' : 'browse';
  var gen = page.gen;
  request('more', { token: c.token, style: c.style, endpoint: endpoint }).then(function (extra) {
    page.moreLoading = false;
    if (page.gen !== gen || !page.data) return;
    var secs = page.data.sections;
    (extra.sections || []).forEach(function (s, i) {
      var last = secs[secs.length - 1];
      if (i === 0 && !s.title && last && last.layout === s.layout && s.layout !== 'cards') last.items = last.items.concat(s.items);
      else secs.push(s);
    });
    page.data.continuation = extra.continuation || null;
    saveScrollOf(page);
    rerenderIfVisible(page);
  }, function () {
    page.moreLoading = false;
    page.data.continuation = null;
    rerenderIfVisible(page);
  });
}
function saveScrollOf(page) {
  TAB_NAMES.forEach(function (t) { if (topPage(t) === page) saveScroll(t); });
}

// ---------------------------------------------------------------- pane rendering
function renderPane(t, scrollToCurrent) {
  var pane = panes[t];
  if (pane.hidden) return;
  var page = topPage(t);
  // Re-rendering the same page keeps its scroll position.
  var keepScroll = pane.__page === page && pane.querySelector('.scroll');
  if (keepScroll && page.scroll == null) page.scroll = keepScroll.scrollTop;
  pane.__page = page;
  pane.innerHTML = '';
  if (page.type === 'searchRoot') renderSearchRoot(pane, page);
  else if (page.type === 'queue') renderQueue(pane, scrollToCurrent);
  else if (page.type === 'lyrics') renderLyricsPane(pane);
  else renderPage(pane, t, page);
  updateKeyboardClass();
  ensureLoaded(page);
}

function pageHead(t, title) {
  var head = h('div', 'page-head');
  if (tabs[t].stack.length > 1) {
    var b = button('icon-btn', ICON.back, L('Atrás', 'Back'));
    b.addEventListener('click', function () { back(t); });
    head.appendChild(b);
  }
  head.appendChild(h('div', 'page-title', title || ''));
  return head;
}

function renderPage(pane, t, page) {
  var title = page.title || (page.data && page.data.title) || '';
  // Artist / album / playlist pages show their name in the header block instead, and
  // the first page of a tab is already named by the tab.
  if (page.data && page.data.header) title = '';
  if (tabs[t].stack.length > 1 || title) pane.appendChild(pageHead(t, title));
  else pane.appendChild(h('div', 'page-gap'));

  var sc = h('div', 'scroll');
  pane.appendChild(sc);

  if (page.type === 'library') {
    sc.appendChild(chipRow(LIBRARY.map(function (l, i) {
      return { label: L(l.es, l.en), selected: i === page.sub, fn: function () { if (page.sub !== i) { page.sub = i; reload(page); } } };
    })));
  }

  fillContent(sc, page);
  if (page.scroll) sc.scrollTop = page.scroll;
  page.scroll = null;
  watchScroll(sc, page);
}

function fillContent(sc, page) {
  if (!connected || !hasPlayer) return;
  if (page.error) {
    var box = h('div', 'state-box', page.error);
    var retry = button('pill ghost', null, null);
    retry.textContent = L('Reintentar', 'Try again');
    retry.addEventListener('click', function () { reload(page); });
    box.appendChild(h('br'));
    box.appendChild(retry);
    sc.appendChild(box);
    return;
  }
  if (!page.data) { sc.appendChild(h('div', 'spinner')); return; }
  var d = page.data;

  if (d.chips && d.chips.length) {
    sc.appendChild(chipRow(d.chips.map(function (c) {
      return { label: c.label, selected: c.selected, fn: function () { runAction(c.action, c.label, page); } };
    })));
  }
  if (d.header) sc.appendChild(pageHeader(d.header));

  var any = false;
  (d.sections || []).forEach(function (s) {
    if (!s.items || !s.items.length) return;
    any = true;
    sc.appendChild(section(s, page));
  });
  if (!any) sc.appendChild(h('div', 'state-box', L('No hay nada aquí', 'Nothing here')));
  if (d.continuation) {
    var more = h('div', 'more-zone');
    more.appendChild(h('div', 'spinner small'));
    sc.appendChild(more);
  }
  markPlaying();
}

function watchScroll(sc, page) {
  function check() {
    if (page.data && page.data.continuation && sc.scrollTop + sc.clientHeight > sc.scrollHeight - sc.clientHeight * 0.6) loadMore(page);
  }
  sc.addEventListener('scroll', check, { passive: true });
  setTimeout(check, 0);
}

function chipRow(chips) {
  var row = h('div', 'chips');
  chips.forEach(function (c) {
    var b = button('chip' + (c.selected ? ' on' : ''));
    b.textContent = c.label;
    b.addEventListener('click', c.fn);
    row.appendChild(b);
  });
  return row;
}

// Chips and "more" buttons: a search (filter) or a page to open.
function runAction(action, label, page) {
  if (!action) return;
  if (action.search) {
    if (page && (page.type === 'search' || page.type === 'searchRoot')) {
      if (page.type === 'search') page.args = { query: action.search.query, params: action.search.params };
      else { page.query = action.search.query; page.params = action.search.params; }
      reload(page);
    } else {
      push(activeTab, { type: 'search', args: action.search, title: label || action.search.query });
    }
  } else if (action.browse) {
    openBrowse(action.browse, label);
  }
}

function openBrowse(b, title) {
  if (!b || !b.browseId) return;
  var t = activeTab === 'queue' ? 'home' : activeTab;
  push(t, { type: 'browse', args: { browseId: b.browseId, params: b.params }, title: title || '' });
}

function pageHeader(hd) {
  var box = h('div', 'page-header');
  if (hd.thumb) box.appendChild(imgEl(hd.thumb, 'ph-thumb' + (hd.round ? ' round' : '')));
  var tx = h('div', 'ph-text');
  tx.appendChild(h('div', 'ph-title', hd.title || ''));
  if (hd.subtitle) tx.appendChild(h('div', 'ph-sub', hd.subtitle));
  var acts = h('div', 'ph-actions');
  if (hd.play) {
    var p = button('pill', ICON.play);
    p.appendChild(h('span', '', L('Reproducir', 'Play')));
    p.addEventListener('click', function () { playEndpoint(hd.play); });
    acts.appendChild(p);
    // Album and playlist headers carry no shuffle action of their own; YouTube Music's
    // "Shuffle play" is the same request for any list, with these params.
    var shuffleEp = hd.shuffle || (!hd.round && playlistIdOf(hd.play)
      ? { watchPlaylistEndpoint: { playlistId: playlistIdOf(hd.play), params: 'wAEB8gECKAE%3D' } } : null);
    if (shuffleEp) {
      var sh = button('pill ghost', ICON.shuffle);
      sh.appendChild(h('span', '', L('Aleatorio', 'Shuffle')));
      sh.addEventListener('click', function () { playEndpoint(shuffleEp); });
      acts.appendChild(sh);
    }
    var pl = playlistIdOf(hd.play);
    if (pl && !hd.round && ps && ps.canEditQueue !== false) {
      var q = button('pill ghost', ICON.add);
      q.appendChild(h('span', '', L('A la cola', 'Add to queue')));
      q.addEventListener('click', function () { enqueue({ playlistId: pl }, false); });
      acts.appendChild(q);
    }
  }
  if (acts.children.length) tx.appendChild(acts);
  box.appendChild(tx);
  return box;
}

function playlistIdOf(play) {
  if (!play) return '';
  if (play.watchPlaylistEndpoint) return play.watchPlaylistEndpoint.playlistId || '';
  return (play.watchEndpoint && play.watchEndpoint.playlistId) || '';
}

function section(s, page) {
  var box = h('div', 'sec');
  if (s.title || s.more) {
    var head = h('div', 'sec-head');
    head.appendChild(h('div', 'sec-title', s.title || ''));
    if (s.more) {
      var m = button('sec-more');
      m.textContent = L('Más', 'More');
      m.addEventListener('click', function () { runAction(s.more, s.title, null); });
      head.appendChild(m);
    }
    box.appendChild(head);
  }
  if (s.layout === 'cards' || s.layout === 'grid') {
    var wrap = h('div', s.layout === 'cards' ? 'cards' : 'grid');
    s.items.forEach(function (it) { wrap.appendChild(card(it)); });
    box.appendChild(wrap);
  } else {
    var noThumbs = s.items.every(function (it) { return !it.thumb; });
    s.items.forEach(function (it, i) { box.appendChild(row(it, noThumbs ? i + 1 : 0)); });
  }
  return box;
}

function row(it, num) {
  var r = h('div', 'row' + (it.top ? ' top' : ''));
  r.__item = it;
  if (it.videoId) r.dataset.vid = it.videoId;
  if (num) r.appendChild(h('div', 'thumb num', String(num)));
  else r.appendChild(imgEl(it.thumb, 'thumb' + (it.kind === 'artist' ? ' round' : '')));
  var tx = h('div', 'row-text');
  tx.appendChild(h('div', 'row-title', it.title));
  if (it.subtitle) tx.appendChild(h('div', 'row-sub', it.subtitle));
  r.appendChild(tx);
  if (it.length && !it.top) r.appendChild(h('div', 'row-len', it.length));
  var more = button('icon-btn row-more', ICON.more, L('Más opciones', 'More options'));
  more.dataset.act = 'menu';
  r.appendChild(more);
  return r;
}

function card(it) {
  var c = h('div', 'card' + (it.kind === 'artist' ? ' round' : ''));
  c.__item = it;
  if (it.videoId) c.dataset.vid = it.videoId;
  var art = h('div', 'card-art');
  art.appendChild(imgEl(it.thumb, ''));
  if (it.play && it.kind !== 'artist') {
    var p = button('card-play', ICON.play, L('Reproducir', 'Play'));
    p.dataset.act = 'play';
    art.appendChild(p);
  }
  c.appendChild(art);
  c.appendChild(h('div', 'card-title', it.title));
  if (it.subtitle) c.appendChild(h('div', 'card-sub', it.subtitle));
  return c;
}

// Highlights rows of the song that is playing.
function markPlaying() {
  var vid = ps && ps.track ? ps.track.videoId : '';
  Array.prototype.forEach.call(document.querySelectorAll('.pane:not([hidden]) [data-vid]'), function (e) {
    e.classList.toggle('playing', !!vid && e.dataset.vid === vid);
  });
}

// ---------------------------------------------------------------- queue pane
function renderQueue(pane, scrollToCurrent) {
  var head = pageHead('queue', L('Cola', 'Queue'));
  if (queue.items.length) {
    var n = h('div', 'row-len', String(queue.items.length));
    head.appendChild(n);
  }
  pane.appendChild(head);
  var sc = h('div', 'scroll');
  pane.appendChild(sc);
  var page = topPage('queue');
  if (!connected || !hasPlayer) return;
  if (!queue.items.length) {
    sc.appendChild(h('div', 'state-box', L('La cola está vacía', 'The queue is empty')));
    return;
  }
  var current = null;
  queue.items.forEach(function (q) {
    var it = { kind: 'song', title: q.title, subtitle: q.artist, length: q.length, thumb: q.thumb, videoId: q.videoId, queueIndex: q.i };
    var r = row(it, 0);
    delete r.dataset.vid;
    if (q.i === queue.selected) {
      r.classList.add('current');
      var eq = h('span');
      eq.innerHTML = ICON.eq;
      r.insertBefore(eq.firstChild, r.querySelector('.row-len') || r.querySelector('.row-more'));
      current = r;
    } else if (q.i < queue.selected) {
      r.classList.add('past');
    }
    sc.appendChild(r);
  });
  if (scrollToCurrent && current) {
    setTimeout(function () { sc.scrollTop = Math.max(0, current.offsetTop - sc.clientHeight * 0.25); }, 0);
  } else if (page.scroll != null) {
    sc.scrollTop = page.scroll;
  }
  page.scroll = null;
}

// ---------------------------------------------------------------- search pane
var KEY_ROWS = [
  '1234567890'.split(''),
  'qwertyuiop'.split(''),
  'asdfghjklñ'.split(''),
  ['z', 'x', 'c', 'v', 'b', 'n', 'm', "'", '-', 'BACK'],
  ['CLEAR', 'SPACE', 'GO'],
];
var suggestTimer = null;
var suggestGen = 0;

function recentSearches() {
  try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]').filter(function (x) { return typeof x === 'string'; }); } catch (e) { return []; }
}
function addRecent(q) {
  var list = recentSearches().filter(function (x) { return x.toLowerCase() !== q.toLowerCase(); });
  list.unshift(q);
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 10))); } catch (e) { /* no storage */ }
}

function renderSearchRoot(pane, page) {
  var box = h('div', 'search-box');
  box.innerHTML = ICON.search;
  var text = h('div', 'sb-text');
  box.appendChild(text);
  if (page.query) {
    var clr = button('icon-btn', ICON.clear, L('Borrar', 'Clear'));
    clr.addEventListener('click', function (ev) {
      ev.stopPropagation();
      page.query = '';
      page.params = undefined;
      page.data = null;
      page.suggestions = [];
      page.editing = true;
      renderPane('search');
    });
    box.appendChild(clr);
  } else if (!page.editing) {
    var kb = button('icon-btn', ICON.keyboard, L('Teclado', 'Keyboard'));
    box.appendChild(kb);
  }
  box.addEventListener('click', function () {
    if (!page.editing) { page.editing = true; renderPane('search'); }
  });
  pane.appendChild(box);
  updateSearchText(page);

  if (page.editing) {
    var sug = h('div', 'suggest');
    sug.id = 'suggest';
    pane.appendChild(sug);
    renderSuggestions(page);
    pane.appendChild(keyboard(page));
    return;
  }

  var sc = h('div', 'scroll');
  pane.appendChild(sc);
  if (!page.query) {
    var recent = recentSearches();
    if (!recent.length) sc.appendChild(h('div', 'state-box', L('Busca canciones, artistas, álbumes o playlists', 'Search for songs, artists, albums or playlists')));
    recent.forEach(function (q) { sc.appendChild(suggestionButton(q, ICON.history, page)); });
    return;
  }
  fillContent(sc, page);
  if (page.scroll) sc.scrollTop = page.scroll;
  page.scroll = null;
  watchScroll(sc, page);
}

function updateSearchText(page) {
  var el = document.querySelector('.pane[data-tab="search"] .sb-text');
  if (!el) return;
  el.textContent = '';
  if (page.query) {
    el.classList.remove('placeholder');
    el.appendChild(document.createTextNode(page.query));
  } else {
    el.classList.add('placeholder');
    if (!page.editing) el.textContent = L('Buscar en YouTube Music', 'Search YouTube Music');
  }
  if (page.editing) el.appendChild(h('span', 'caret'));
  if (!page.query && page.editing) {
    var ph = h('span', '', ' ' + L('Buscar en YouTube Music', 'Search YouTube Music'));
    ph.style.color = 'var(--muted)';
    el.appendChild(ph);
  }
}

function suggestionButton(q, icon, page) {
  var b = button('sug', icon);
  b.appendChild(h('span', '', q));
  b.addEventListener('click', function () { page.query = q; doSearch(page); });
  return b;
}

function renderSuggestions(page) {
  var box = $('suggest');
  if (!box) return;
  box.innerHTML = '';
  var list = page.query ? page.suggestions : recentSearches();
  list.slice(0, 8).forEach(function (q) { box.appendChild(suggestionButton(q, page.query ? ICON.search : ICON.history, page)); });
}

function requestSuggestions(page) {
  clearTimeout(suggestTimer);
  if (!page.query.trim()) { page.suggestions = []; renderSuggestions(page); return; }
  suggestTimer = setTimeout(function () {
    var gen = ++suggestGen;
    request('suggest', { query: page.query }).then(function (list) {
      if (gen !== suggestGen) return;
      page.suggestions = Array.isArray(list) ? list : [];
      renderSuggestions(page);
    }, function () { /* suggestions are optional */ });
  }, 250);
}

function keyboard(page) {
  var kb = h('div', 'kb');
  KEY_ROWS.forEach(function (keys) {
    var r = h('div', 'kb-row');
    keys.forEach(function (k) {
      var b;
      if (k === 'BACK') { b = button('key mod', ICON.backspace, L('Borrar', 'Backspace')); }
      else if (k === 'SPACE') { b = button('key space'); b.textContent = L('espacio', 'space'); }
      else if (k === 'GO') { b = button('key go'); b.textContent = L('Buscar', 'Search'); }
      else if (k === 'CLEAR') { b = button('key mod'); b.textContent = L('Cerrar', 'Close'); }
      else { b = button('key'); b.textContent = k; }
      b.addEventListener('click', function () { pressKey(page, k); });
      r.appendChild(b);
    });
    kb.appendChild(r);
  });
  return kb;
}

function pressKey(page, k) {
  if (k === 'GO') { doSearch(page); return; }
  if (k === 'CLEAR') { page.editing = false; renderPane('search'); return; }
  if (k === 'BACK') page.query = page.query.slice(0, -1);
  else if (k === 'SPACE') { if (page.query && !/ $/.test(page.query)) page.query += ' '; }
  else if (page.query.length < 80) page.query += k;
  // Re-render the search box only, so the keyboard does not flicker.
  var box = document.querySelector('.pane[data-tab="search"] .search-box');
  if (box && (!!page.query) !== !!box.querySelector('.icon-btn')) renderPane('search');
  else updateSearchText(page);
  requestSuggestions(page);
}

function doSearch(page) {
  var q = page.query.trim();
  if (!q) return;
  page.query = q;
  page.params = undefined;
  page.editing = false;
  addRecent(q);
  reload(page);
}

// Physical keyboard, handy in a browser preview.
document.addEventListener('keydown', function (ev) {
  if (activeTab !== 'search' || panes.search.hidden) return;
  var page = topPage('search');
  if (page.type !== 'searchRoot' || !page.editing) return;
  if (ev.key === 'Enter') pressKey(page, 'GO');
  else if (ev.key === 'Backspace') pressKey(page, 'BACK');
  else if (ev.key === 'Escape') pressKey(page, 'CLEAR');
  else if (ev.key === ' ') pressKey(page, 'SPACE');
  else if (ev.key.length === 1 && !ev.ctrlKey && !ev.metaKey) pressKey(page, ev.key.toLowerCase());
  else return;
  ev.preventDefault();
});

function updateKeyboardClass() {
  var page = topPage('search');
  var open = activeTab === 'search' && page.type === 'searchRoot' && page.editing &&
    (!root.classList.contains('mode-strip') || root.classList.contains('browse-open'));
  root.classList.toggle('kb-open', open);
}

// ---------------------------------------------------------------- item actions
function playEndpoint(ep) {
  if (send('play', { endpoint: ep })) toast(L('Reproduciendo', 'Playing'));
}

function enqueue(target, next) {
  request('enqueue', { videoId: target.videoId, playlistId: target.playlistId, next: !!next }).then(function () {
    toast(next ? L('Sonará a continuación', 'Playing next') : L('Añadido a la cola', 'Added to queue'));
  }, function (err) { toast(err.message || String(err)); });
}

function activate(it) {
  if (it.queueIndex != null) { send('playIndex', { index: it.queueIndex }); return; }
  if (it.kind === 'song' && it.play) { playEndpoint(it.play); return; }
  if (it.browse) { openBrowse(it.browse, it.title); return; }
  if (it.play) playEndpoint(it.play);
}

function openMenu(it) {
  var acts = [];
  var canQueue = hasPlayer && !(ps && ps.canEditQueue === false);
  if (it.queueIndex != null) {
    acts.push({ icon: ICON.play, label: L('Reproducir', 'Play'), fn: function () { send('playIndex', { index: it.queueIndex }); } });
    if (it.queueIndex !== queue.selected) {
      acts.push({
        icon: ICON.remove,
        label: L('Quitar de la cola', 'Remove from queue'),
        fn: function () {
          request('removeIndex', { index: it.queueIndex }).catch(function (e) { toast(e.message); });
        },
      });
    }
  } else {
    if (it.browse && it.kind !== 'song') acts.push({ icon: ICON.open, label: L('Abrir', 'Open'), fn: function () { openBrowse(it.browse, it.title); } });
    if (it.play) acts.push({ icon: ICON.play, label: it.kind === 'artist' ? L('Reproducir radio', 'Play radio') : L('Reproducir', 'Play'), fn: function () { playEndpoint(it.play); } });
    if (it.shuffle) acts.push({ icon: ICON.shuffle, label: L('Reproducción aleatoria', 'Shuffle play'), fn: function () { playEndpoint(it.shuffle); } });
    if (it.radio && it.kind !== 'artist') acts.push({ icon: ICON.radio, label: it.kind === 'song' ? L('Iniciar radio', 'Start radio') : L('Iniciar mix', 'Start mix'), fn: function () { playEndpoint(it.radio); } });
    if (canQueue && (it.videoId || it.playlistId)) {
      var target = it.videoId ? { videoId: it.videoId } : { playlistId: it.playlistId };
      acts.push({ icon: ICON.next, label: L('Reproducir a continuación', 'Play next'), fn: function () { enqueue(target, true); } });
      acts.push({ icon: ICON.add, label: L('Añadir a la cola', 'Add to queue'), fn: function () { enqueue(target, false); } });
    }
  }
  (it.links || []).forEach(function (l) {
    acts.push({
      icon: l.kind === 'artist' ? ICON.artist : ICON.album,
      label: (l.kind === 'artist' ? L('Ir al artista: ', 'Go to artist: ') : L('Ir al álbum: ', 'Go to album: ')) + l.label,
      fn: function () { openBrowse(l, l.label); },
    });
  });
  if (!acts.length) return;

  var th = $('sheetThumb');
  var u = safeUrl(it.thumb);
  if (u) { th.src = u; th.hidden = false; } else { th.removeAttribute('src'); th.hidden = true; }
  th.classList.toggle('round', it.kind === 'artist');
  $('sheetTitle').textContent = it.title || '';
  $('sheetSub').textContent = it.subtitle || '';
  var box = $('sheetActions');
  box.innerHTML = '';
  acts.forEach(function (a) {
    var b = button('act', a.icon);
    b.appendChild(h('span', '', a.label));
    b.addEventListener('click', function () { closeMenu(); a.fn(); });
    box.appendChild(b);
  });
  $('sheet').hidden = false;
}
function closeMenu() { $('sheet').hidden = true; }
$('sheetClose').addEventListener('click', closeMenu);
$('sheet').addEventListener('click', function (ev) { if (ev.target === $('sheet')) closeMenu(); });

// Taps, long presses and the "more" button on rows and cards (event delegation).
var suppressClickUntil = 0;
var press = null;

$('panes').addEventListener('click', function (ev) {
  var el = ev.target.closest('.row, .card');
  if (!el || !el.__item) return;
  var act = ev.target.closest('[data-act]');
  if (act && act.dataset.act === 'menu') { openMenu(el.__item); return; }
  if (act && act.dataset.act === 'play') { if (el.__item.play) playEndpoint(el.__item.play); return; }
  activate(el.__item);
});

$('panes').addEventListener('pointerdown', function (ev) {
  var el = ev.target.closest('.row, .card');
  if (!el || !el.__item || ev.target.closest('[data-act]')) return;
  if (Date.now() < suppressClickUntil) return;  // this touch only stopped a gliding list
  press = {
    x: ev.clientX,
    y: ev.clientY,
    timer: setTimeout(function () {
      press = null;
      suppressClickUntil = Date.now() + 600;
      openMenu(el.__item);
    }, LONG_PRESS_MS),
  };
});
function cancelPress() { if (press) { clearTimeout(press.timer); press = null; } }
document.addEventListener('pointerup', cancelPress, true);
document.addEventListener('pointercancel', cancelPress, true);
document.addEventListener('contextmenu', function (ev) {
  ev.preventDefault();
  var el = ev.target.closest && ev.target.closest('.row, .card');
  if (el && el.__item) { cancelPress(); openMenu(el.__item); }
});

// Drag-to-scroll for touch and mouse alike, with momentum when the finger lets go.
// iCUE's built-in browser does not scroll lists on touch by itself, so the widget
// moves them (the CSS sets touch-action: none on scrollable areas). A drag never
// counts as a tap.
var drag = null;
var glide = null;

function stopGlide() { if (glide) { cancelAnimationFrame(glide.raf); glide = null; } }

function startGlide(sc, horiz, v) {
  stopGlide();
  if (Math.abs(v) < 0.05) return;           // px per ms
  var last = performance.now();
  glide = { raf: 0 };
  function step(now) {
    var dt = Math.min(40, Math.max(0, now - last));
    last = now;
    v *= Math.pow(0.95, dt / 16);             // friction
    var before = horiz ? sc.scrollLeft : sc.scrollTop;
    if (horiz) sc.scrollLeft -= v * dt; else sc.scrollTop -= v * dt;
    var after = horiz ? sc.scrollLeft : sc.scrollTop;
    if (Math.abs(v) < 0.02 || before === after) { glide = null; return; }
    glide.raf = requestAnimationFrame(step);
  }
  glide.raf = requestAnimationFrame(step);
}

document.addEventListener('pointerdown', function (ev) {
  if (ev.pointerType === 'mouse' && ev.button !== 0) return;
  var wasGliding = !!glide;
  stopGlide();
  if (ev.target.closest('.bar, .slider, .kb')) return;
  var sc = ev.target.closest('.scroll, .cards, .chips, .sheet-actions, .lyr-scroll');
  if (!sc) return;
  drag = {
    id: ev.pointerId, sc: sc, x: ev.clientX, y: ev.clientY, l: sc.scrollLeft, t: sc.scrollTop,
    horiz: sc.classList.contains('cards') || sc.classList.contains('chips'), moved: false,
    samples: [{ t: performance.now(), x: ev.clientX, y: ev.clientY }],
  };
  // A tap that only stops a gliding list should not also open what is under the finger.
  if (wasGliding) { suppressClickUntil = Date.now() + 400; cancelPress(); }
}, true);

document.addEventListener('pointermove', function (ev) {
  if (press && Math.hypot(ev.clientX - press.x, ev.clientY - press.y) > 10) cancelPress();
  if (!drag || ev.pointerId !== drag.id) return;
  if (ev.pointerType === 'mouse' && ev.buttons === 0) { drag = null; return; }
  var dx = ev.clientX - drag.x;
  var dy = ev.clientY - drag.y;
  if (!drag.moved) {
    if (Math.hypot(dx, dy) < 8) return;
    drag.moved = true;
    cancelPress();
    // A vertical swipe on a horizontal carousel scrolls the page around it.
    if (drag.horiz && Math.abs(dy) > Math.abs(dx)) {
      var outer = drag.sc.parentElement && drag.sc.parentElement.closest('.scroll');
      if (outer) { drag.sc = outer; drag.horiz = false; drag.t = outer.scrollTop; }
    }
  }
  if (drag.horiz) drag.sc.scrollLeft = drag.l - dx;
  else drag.sc.scrollTop = drag.t - dy;
  var now = performance.now();
  drag.samples.push({ t: now, x: ev.clientX, y: ev.clientY });
  while (drag.samples.length > 2 && now - drag.samples[0].t > 100) drag.samples.shift();
}, true);

function endDrag(ev, cancelled) {
  if (!drag || (ev && ev.pointerId !== drag.id)) return;
  var d = drag;
  drag = null;
  if (!d.moved) return;
  suppressClickUntil = Date.now() + 80;
  if (cancelled) return;
  var first = d.samples[0];
  var last = d.samples[d.samples.length - 1];
  var dt = last.t - first.t;
  if (dt <= 0 || performance.now() - last.t > 80) return;  // finger rested before lifting
  startGlide(d.sc, d.horiz, ((d.horiz ? last.x - first.x : last.y - first.y)) / dt);
}
document.addEventListener('pointerup', function (ev) { endDrag(ev, false); }, true);
document.addEventListener('pointercancel', function (ev) { endDrag(ev, true); }, true);
document.addEventListener('click', function (ev) {
  if (Date.now() < suppressClickUntil) { ev.stopPropagation(); ev.preventDefault(); }
}, true);
document.addEventListener('dragstart', function (ev) { ev.preventDefault(); });

// ---------------------------------------------------------------- boot
// A single false read of iCUE_initialized is a race, not proof this is a browser.
var bootAttempts = 0;
function bootCheck() {
  if (typeof iCUE_initialized !== 'undefined' && iCUE_initialized) { onIcueInitialized(); return; }
  if (bootAttempts < 15) { bootAttempts++; setTimeout(bootCheck, 100); return; }
  onIcueInitialized(); // plain browser (development)
}
translatePage();
updateLayout();
renderStatus();
bootCheck();
