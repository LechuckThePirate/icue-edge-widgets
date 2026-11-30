// DiscordEdge widget for the CORSAIR XENEON EDGE.
// Talks to the local DiscordEdge bridge over WebSocket (ws://127.0.0.1:47823).

// iCUE API binding: bare assignment on purpose (see iCUE widget docs).
icueEvents = {
  onDataUpdated: onIcueDataUpdated,
  onICUEInitialized: onIcueInitialized,
};

// ?port=NNNN in the page URL is only for development previews in a browser.
var DEV_PORT = (location.search.match(/[?&]port=([0-9]+)/) || [])[1];
var BRIDGE_URL = 'ws://127.0.0.1:' + (DEV_PORT || '47823');
var RECONNECT_MS = 3000;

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
// Re-checks the language after a settings change or a report from the bridge; true if it changed.
function updateLang() {
  var l = pickLang();
  if (l === LANG) return false;
  LANG = l;
  translatePage();
  return true;
}
function setWindowsLanguage(code) {
  try { localStorage.setItem(WIN_LANG_KEY, String(code || '')); } catch (e) { /* no storage */ }
  return updateLang();
}

var el = {
  root: document.querySelector('.widget-root'),
  statusDot: $('statusDot'),
  channelName: $('channelName'),
  guildName: $('guildName'),
  badge: $('notifBadge'),
  notifCount: $('notifCount'),
  btnMute: $('btnMute'),
  btnDeaf: $('btnDeaf'),
  members: $('members'),
  message: $('message'),
  notifPanel: $('notifPanel'),
  notifications: $('notifications'),
  notifEmpty: $('notifEmpty'),
  btnClear: $('btnClear'),
  sheet: $('sheet'),
  sheetAvatar: $('sheetAvatar'),
  sheetName: $('sheetName'),
  sheetClose: $('sheetClose'),
  volTrack: $('volTrack'),
  volFill: $('volFill'),
  volValue: $('volValue'),
  volDown: $('volDown'),
  volUp: $('volUp'),
  sheetMute: $('sheetMute'),
};

var ICON_MIC_OFF = '<svg viewBox="0 0 24 24"><path d="M19 11h-2a5 5 0 0 1-.7 2.56l1.46 1.46A6.96 6.96 0 0 0 19 11zM15 11V5a3 3 0 0 0-5.94-.6L15 10.34zM4.27 3 3 4.27l6 6V11a3 3 0 0 0 4.5 2.6l1.65 1.65A5 5 0 0 1 7 11H5a7 7 0 0 0 6 6.92V21h2v-3.08a6.9 6.9 0 0 0 3.32-1.33L19.73 20 21 18.73z"/></svg>';
var ICON_DEAF = '<svg viewBox="0 0 24 24"><path d="M3.27 2 2 3.27l3.3 3.3A8.94 8.94 0 0 0 3 12v7a2 2 0 0 0 2 2h2a2 2 0 0 0 2-2v-4a2 2 0 0 0-2-2H5v-1c0-1.5.46-2.88 1.25-4.03L15 15.73V19a2 2 0 0 0 2 2h1.73l2 2L22 21.73zM12 5a7 7 0 0 1 7 7v1h-2a2 2 0 0 0-1.42.6l4.8 4.8c.39-.36.62-.86.62-1.4v-5a9 9 0 0 0-13.8-7.6l1.46 1.46A6.96 6.96 0 0 1 12 5z"/></svg>';
var ICON_VOL_OFF = '<svg viewBox="0 0 24 24"><path d="M16.5 12A4.5 4.5 0 0 0 14 7.97v2.21l2.45 2.45c.03-.2.05-.41.05-.63zM19 12c0 .94-.2 1.82-.54 2.64l1.51 1.51A8.8 8.8 0 0 0 21 12c0-4.28-2.99-7.86-7-8.77v2.06A7 7 0 0 1 19 12zM4.27 3 3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06a8.99 8.99 0 0 0 3.69-1.81L19.73 21 21 19.73l-9-9zM12 4 9.91 6.09 12 8.18z"/></svg>';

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

function applyStyles() {
  var root = document.documentElement;
  var tc = prop('textColor', '#ffffff');
  var ac = prop('accentColor', '#5865f2');
  var bg = prop('backgroundColor', '#000000');
  root.style.setProperty('--text-color', typeof tc === 'string' ? tc : '#ffffff');
  root.style.setProperty('--accent-color', typeof ac === 'string' ? ac : '#5865f2');
  root.style.setProperty('--bg-color', typeof bg === 'string' ? bg : '#000000');
  root.style.setProperty('--bg-opacity', clampRange(prop('transparency', 100), 0, 100, 100) / 100);

  el.root.classList.toggle('hide-names', prop('showNames', true) === false);
  lastFit = '';
  el.notifPanel.classList.toggle('off', prop('showNotifications', true) === false);
  el.root.classList.toggle('no-notifs', prop('showNotifications', true) === false);
}

function onIcueDataUpdated() {
  updateLang();
  applyStyles();
  render();
}

var started = false;
function onIcueInitialized() {
  onIcueDataUpdated();
  if (!started) { started = true; connect(); }
}

// ---------------------------------------------------------------- bridge connection
var ws = null;
var connected = false;
var state = null;

function connect() {
  try {
    ws = new WebSocket(BRIDGE_URL);
  } catch (e) {
    scheduleReconnect();
    return;
  }
  ws.onopen = function () { connected = true; render(); };
  ws.onmessage = function (ev) {
    var msg;
    try { msg = JSON.parse(ev.data); } catch (e) { return; }
    if (!msg) return;
    if (msg.type === 'lang') { if (setWindowsLanguage(msg.lang)) render(); }
    else if (msg.type === 'state') { state = msg.data; render(); }
    else if (msg.type === 'guilds') onGuilds(msg.data || []);
    else if (msg.type === 'channels') onChannels(msg.guildId, msg.data || [], msg.error);
  };
  ws.onclose = function () {
    var was = connected;
    connected = false;
    ws = null;
    if (was) render();
    scheduleReconnect();
  };
  ws.onerror = function () { /* onclose follows */ };
}

function scheduleReconnect() {
  setTimeout(connect, RECONNECT_MS);
}

function send(cmd, extra) {
  if (!ws || ws.readyState !== 1) return;
  var msg = { cmd: cmd };
  if (extra) for (var k in extra) msg[k] = extra[k];
  ws.send(JSON.stringify(msg));
}

// ---------------------------------------------------------------- open Discord
// With Discord not running, a button asks the bridge to open it (it stays disabled
// for a while so a slow start doesn't look like a dead button).
var launching = false;
var launchTimer = null;
function launchLabel() { return launching ? L('Abriendo Discord…', 'Opening Discord…') : L('Abrir Discord', 'Open Discord'); }
function launchDiscordNow() {
  if (launching || !connected) return;
  launching = true;
  render();
  send('launch');
  clearTimeout(launchTimer);
  launchTimer = setTimeout(function () { if (launching) { launching = false; render(); } }, 30000);
}
// Delegated on document (not bound to the button itself): the button only exists
// while Discord is off, so it is re-created on every render() call.
document.addEventListener('click', function (ev) {
  var t = ev.target;
  while (t) { if (t.classList && t.classList.contains('launch-btn')) { launchDiscordNow(); return; } t = t.parentElement; }
});

// ---------------------------------------------------------------- rendering
function setMessage(html) {
  if (html) { el.message.innerHTML = html; el.message.hidden = false; }
  else { el.message.hidden = true; el.message.innerHTML = ''; }
}

function render() {
  var ready = connected && state && state.status === 'ready';
  $('btnChannels').classList.toggle('disabled', !ready);
  if (!ready && !chanSheet.hidden) closeChannels();
  if (!chanSheet.hidden) markCurrentChannel();

  // status dot + header
  el.statusDot.className = 'status-dot ' + (ready ? 'ok' : connected ? 'warn' : 'bad');
  var showChannel = prop('showChannel', true) !== false;
  if (ready && state.channel && showChannel) {
    el.channelName.textContent = state.channel.name;
    el.guildName.textContent = state.channel.guildName || '';
  } else {
    el.channelName.textContent = 'Discord';
    el.guildName.textContent = ready && state.user ? state.user.name : '';
  }

  // mute / deafen
  var voice = (state && state.voice) || { mute: false, deaf: false };
  el.btnMute.classList.toggle('disabled', !ready);
  el.btnDeaf.classList.toggle('disabled', !ready);
  el.btnMute.classList.toggle('is-off', ready && (voice.mute || voice.deaf));
  el.btnDeaf.classList.toggle('is-off', ready && voice.deaf);

  // central message
  if (!state || state.status !== 'discord-off') launching = false;
  if (!connected) {
    setMessage(L('No encuentro el puente DiscordEdge', 'DiscordEdge bridge not found') + '<small>' + L('Arráncalo en el PC', 'Start it on the PC') + ' (start-hidden.vbs)</small>');
  } else if (!state || state.status === 'starting') {
    setMessage('Conectando…');
  } else if (state.status === 'no-config') {
    setMessage(L('Falta configurar la app de Discord', 'The Discord app is not set up') + '<small>' + L('Edita', 'Edit') + ' bridge\\config.json</small>');
  } else if (state.status === 'discord-off') {
    setMessage(L('Discord no está abierto', 'Discord is not open') + '<small>' + L('Se conectará solo cuando lo abras', 'It will connect when you open it') + '</small>' +
      '<button class="pill launch-btn" type="button"' + (launching ? ' disabled' : '') + '>' +
      '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg><span>' + launchLabel() + '</span></button>');
  } else if (state.status === 'authorizing') {
    setMessage(L('Acepta la autorización en Discord', 'Accept the authorization in Discord') + '<small>' + L('Aparece una ventana en la app de Discord', 'A window shows up in the Discord app') + '</small>');
  } else if (state.status === 'error') {
    setMessage(L('Error de conexión', 'Connection error') + '<small>' + escapeHtml(state.message || '') + '</small>');
  } else if (!state.channel) {
    setMessage(L('No estás en un canal de voz', 'You are not in a voice channel'));
  } else {
    setMessage('');
  }

  renderMembers(ready && state.channel ? state.members : []);
  renderNotifications(ready ? state.notifications : []);
  renderSheet();
}

var memberEls = {};

// Picks the biggest avatar size that lets every member fit in the panel.
// Each tile leaves room for the speaking zoom (x1.18) so nobody gets clipped.
// Names are dropped automatically once avatars get too small to label.
var SPEAK_ZOOM = 1.18;
var lastFit = '';
function fitMembers() {
  var n = el.members.children.length;
  var r = el.members.getBoundingClientRect();
  var key = n + 'x' + Math.round(r.width) + 'x' + Math.round(r.height) + (el.root.classList.contains('hide-names') ? 'h' : '');
  if (!n || r.width <= 0 || r.height <= 0 || key === lastFit) return;
  lastFit = key;
  var vmin = Math.min(window.innerWidth, window.innerHeight) / 100;
  var gap = 1.5 * vmin;
  var namesWanted = !el.root.classList.contains('hide-names');
  var nameH = 5.5 * vmin;
  var minNamed = 11 * vmin;          // below this avatar size names are hidden
  var maxS = Math.min(r.height / SPEAK_ZOOM, 46 * vmin);
  var fit = null;
  for (var s = maxS; s >= 4 * vmin; s -= 0.25 * vmin) {
    var names = namesWanted && s >= minNamed;
    var tileW = s * 1.32;
    var tileH = s * SPEAK_ZOOM + (names ? nameH : 0);
    var cols = Math.max(1, Math.floor((r.width + gap) / (tileW + gap)));
    cols = Math.min(cols, n);
    var rows = Math.ceil(n / cols);
    if (rows * tileH + (rows - 1) * gap <= r.height) {
      fit = { s: s, w: tileW, h: tileH, cols: cols, names: names };
      break;
    }
  }
  if (!fit) fit = { s: 4 * vmin, w: 4 * vmin * 1.32, h: 4 * vmin * SPEAK_ZOOM, cols: Math.max(1, Math.floor(r.width / (5.3 * vmin))), names: false };
  var st = el.members.style;
  st.setProperty('--avatar', fit.s.toFixed(1) + 'px');
  st.setProperty('--tile-w', fit.w.toFixed(1) + 'px');
  st.setProperty('--tile-h', fit.h.toFixed(1) + 'px');
  st.setProperty('--cols', String(fit.cols));
  st.setProperty('--gap-m', gap.toFixed(1) + 'px');
  el.members.classList.toggle('no-names', !fit.names);
}
if (typeof ResizeObserver === 'function') new ResizeObserver(function () { lastFit = ''; fitMembers(); }).observe(el.members);

function renderMembers(list) {
  var seen = {};
  list = list.slice().sort(function (a, b) {
    if (a.isMe !== b.isMe) return a.isMe ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  list.forEach(function (m, idx) {
    seen[m.id] = true;
    var node = memberEls[m.id];
    if (!node) {
      node = document.createElement('button');
      node.type = 'button';
      node.className = 'member';
      node.innerHTML =
        '<div class="avatar-wrap"><img class="avatar" alt="" /><div class="member-icons"></div></div>' +
        '<div class="member-name"></div><div class="member-vol"></div>';
      node.addEventListener('click', function () { openSheet(node.dataset.id); });
      memberEls[m.id] = node;
    }
    node.dataset.id = m.id;
    var img = node.querySelector('.avatar');
    if (m.avatar && img.getAttribute('src') !== m.avatar) img.setAttribute('src', m.avatar);
    node.querySelector('.member-name').textContent = m.name;
    var volEl = node.querySelector('.member-vol');
    volEl.textContent = !m.isMe && m.volume !== 100 ? m.volume + '%' : '';
    var icons = '';
    if (m.localMute && !m.isMe) icons += '<span>' + ICON_VOL_OFF + '</span>';
    if (m.selfDeaf || m.serverDeaf) icons += '<span>' + ICON_DEAF + '</span>';
    else if (m.selfMute || m.serverMute) icons += '<span>' + ICON_MIC_OFF + '</span>';
    var iconsEl = node.querySelector('.member-icons');
    if (iconsEl.innerHTML !== icons) iconsEl.innerHTML = icons;
    node.classList.toggle('speaking', !!m.speaking);
    node.classList.toggle('local-muted', !!m.localMute && !m.isMe);
    if (el.members.children[idx] !== node) el.members.insertBefore(node, el.members.children[idx] || null);
  });
  Object.keys(memberEls).forEach(function (id) {
    if (!seen[id]) { memberEls[id].remove(); delete memberEls[id]; }
  });
  fitMembers();
}

var notifEls = {};

function renderNotifications(list) {
  list = list || [];
  var panelVisible = prop('showNotifications', true) !== false &&
    getComputedStyle(el.notifPanel).display !== 'none';
  el.badge.hidden = panelVisible || list.length === 0 || prop('showNotifications', true) === false;
  el.notifCount.textContent = String(list.length);
  el.notifEmpty.hidden = list.length > 0;

  var seen = {};
  list.forEach(function (n, idx) {
    seen[n.id] = true;
    var node = notifEls[n.id];
    if (!node) {
      node = document.createElement('div');
      node.className = 'notif';
      node.innerHTML = '<img alt="" /><div class="notif-text"><div class="notif-title"></div><div class="notif-body"></div><div class="notif-time"></div></div>';
      node.addEventListener('click', function () { send('dismissNotification', { id: n.id }); });
      var img = node.querySelector('img');
      if (n.icon) img.setAttribute('src', n.icon); else img.remove();
      node.querySelector('.notif-title').textContent = n.title;
      node.querySelector('.notif-body').textContent = n.body;
      notifEls[n.id] = node;
    }
    node.querySelector('.notif-time').textContent = timeAgo(n.ts);
    if (el.notifications.children[idx] !== node) el.notifications.insertBefore(node, el.notifications.children[idx] || null);
  });
  Object.keys(notifEls).forEach(function (id) {
    if (!seen[id]) { notifEls[id].remove(); delete notifEls[id]; }
  });
}

function timeAgo(ts) {
  var s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 60) return L('ahora', 'now');
  var m = Math.round(s / 60);
  if (m < 60) return L('hace ' + m + ' min', m + ' min ago');
  return L('hace ' + Math.round(m / 60) + ' h', Math.round(m / 60) + ' h ago');
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

// ---------------------------------------------------------------- volume sheet
var sheetUserId = null;
var dragging = false;
var dragVolume = 100;
var lastSent = 0;
var pendingSend = null;

function currentMember() {
  if (!state || !sheetUserId) return null;
  for (var i = 0; i < state.members.length; i++) if (state.members[i].id === sheetUserId) return state.members[i];
  return null;
}

function openSheet(id) {
  if (!state) return;
  var m = null;
  state.members.forEach(function (x) { if (x.id === id) m = x; });
  if (!m || m.isMe) return;
  sheetUserId = id;
  renderSheet();
}

function closeSheet() {
  sheetUserId = null;
  el.sheet.hidden = true;
}

function showVolume(v) {
  el.volFill.style.width = (v / 2) + '%';
  el.volValue.textContent = v + '%';
}

function renderSheet() {
  var m = currentMember();
  if (!m || !connected) { if (sheetUserId) closeSheet(); return; }
  el.sheet.hidden = false;
  if (m.avatar && el.sheetAvatar.getAttribute('src') !== m.avatar) el.sheetAvatar.setAttribute('src', m.avatar);
  el.sheetName.textContent = m.name;
  if (!dragging) showVolume(m.volume);
  el.sheetMute.classList.toggle('active', !!m.localMute);
  el.sheetMute.textContent = m.localMute ? L('Silenciado para mí (tocar para activar)', 'Muted for me (tap to unmute)') : L('Silenciar para mí', 'Mute for me');
}

function sendVolume(v, force) {
  var now = Date.now();
  clearTimeout(pendingSend);
  if (force || now - lastSent > 120) {
    lastSent = now;
    send('setUserVolume', { userId: sheetUserId, volume: v });
  } else {
    pendingSend = setTimeout(function () { sendVolume(v, true); }, 120);
  }
}

function volumeFromEvent(ev) {
  var r = el.volTrack.getBoundingClientRect();
  var x = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width));
  var v = Math.round(x * 200 / 5) * 5;
  if (Math.abs(v - 100) <= 5) v = 100; // snap to 100%
  return v;
}

el.volTrack.addEventListener('pointerdown', function (ev) {
  dragging = true;
  el.volTrack.setPointerCapture(ev.pointerId);
  dragVolume = volumeFromEvent(ev);
  showVolume(dragVolume);
  sendVolume(dragVolume);
});
el.volTrack.addEventListener('pointermove', function (ev) {
  if (!dragging) return;
  dragVolume = volumeFromEvent(ev);
  showVolume(dragVolume);
  sendVolume(dragVolume);
});
function endDrag() {
  if (!dragging) return;
  dragging = false;
  sendVolume(dragVolume, true);
}
el.volTrack.addEventListener('pointerup', endDrag);
el.volTrack.addEventListener('pointercancel', endDrag);

function stepVolume(delta) {
  var m = currentMember();
  if (!m) return;
  var v = Math.max(0, Math.min(200, m.volume + delta));
  m.volume = v;
  showVolume(v);
  sendVolume(v, true);
}
el.volDown.addEventListener('click', function () { stepVolume(-10); });
el.volUp.addEventListener('click', function () { stepVolume(10); });
el.sheetMute.addEventListener('click', function () { send('toggleUserMute', { userId: sheetUserId }); });
el.sheetClose.addEventListener('click', closeSheet);
el.sheet.addEventListener('click', function (ev) { if (ev.target === el.sheet) closeSheet(); });

// ---------------------------------------------------------------- buttons
el.btnMute.addEventListener('click', function () { send('toggleMute'); });
el.btnDeaf.addEventListener('click', function () { send('toggleDeaf'); });
el.btnClear.addEventListener('click', function () { send('clearNotifications'); });

// ---------------------------------------------------------------- channel picker
var chanSheet = $('chanSheet');
var guildList = $('guildList');
var chanList = $('chanList');
var ICON_SPEAKER = '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 7.97v8.05c1.48-.73 2.5-2.25 2.5-4.02z"/></svg>';
var ICON_STAGE = '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M12 2a4 4 0 0 0-4 4v5a4 4 0 0 0 8 0V6a4 4 0 0 0-4-4zM6 11H4a8 8 0 0 0 7 7.93V22h2v-3.07A8 8 0 0 0 20 11h-2a6 6 0 0 1-12 0z"/></svg>';
var guilds = [];
var selectedGuild = '';
var chanRefresh = null;

function openChannels() {
  if (!state || state.status !== 'ready') return;
  chanSheet.hidden = false;
  selectedGuild = (state.channel && state.channel.guildId) || selectedGuild;
  chanList.innerHTML = '<div class="chan-empty">' + L('Cargando canales…', 'Loading channels…') + '</div>';
  $('btnLeave').hidden = !state.channel;
  send('listGuilds');
  clearInterval(chanRefresh);
  chanRefresh = setInterval(function () { if (selectedGuild) send('listChannels', { guildId: selectedGuild }); }, 5000);
}

function closeChannels() {
  chanSheet.hidden = true;
  clearInterval(chanRefresh);
}

function selectGuild(id) {
  selectedGuild = id;
  renderGuilds();
  chanList.innerHTML = '<div class="chan-empty">' + L('Cargando canales…', 'Loading channels…') + '</div>';
  send('listChannels', { guildId: id });
}

function onGuilds(list) {
  guilds = list;
  if (!guilds.some(function (g) { return g.id === selectedGuild; })) selectedGuild = guilds.length ? guilds[0].id : '';
  renderGuilds();
  if (selectedGuild) send('listChannels', { guildId: selectedGuild });
  else chanList.innerHTML = '<div class="chan-empty">' + L('No hay servidores', 'No servers') + '</div>';
}

function renderGuilds() {
  guildList.innerHTML = '';
  guilds.forEach(function (g) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'guild' + (g.id === selectedGuild ? ' active' : '');
    var ini = g.name.split(/\s+/).map(function (w) { return w.charAt(0); }).join('').slice(0, 3);
    b.innerHTML = (g.icon ? '<img alt="" src="' + escapeHtml(g.icon) + '" />' : '<span class="ini">' + escapeHtml(ini) + '</span>') +
      '<span>' + escapeHtml(g.name) + '</span>';
    b.addEventListener('click', function () { selectGuild(g.id); });
    guildList.appendChild(b);
  });
  var active = guildList.querySelector('.active');
  if (active && active.scrollIntoView) active.scrollIntoView({ inline: 'nearest', block: 'nearest' });
}

function onChannels(guildId, list, error) {
  if (guildId !== selectedGuild || chanSheet.hidden) return;
  if (error) { chanList.innerHTML = '<div class="chan-empty">' + L('No se pudieron leer los canales', 'Could not read the channels') + '</div>'; return; }
  if (!list.length) { chanList.innerHTML = '<div class="chan-empty">' + L('Este servidor no tiene canales de voz que puedas ver', 'This server has no voice channels you can see') + '</div>'; return; }
  var scroll = chanList.scrollTop;
  chanList.innerHTML = '';
  list.forEach(function (c) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'chan';
    b.dataset.id = c.id;
    var people = c.members.slice(0, 5).map(function (m) {
      return '<img alt="" src="' + escapeHtml(m.avatar) + '" />';
    }).join('');
    if (c.members.length > 5) people += '<span class="more">+' + (c.members.length - 5) + '</span>';
    else if (c.members.length) people += '<span class="more">' + c.members.length + '</span>';
    b.innerHTML = (c.stage ? ICON_STAGE : ICON_SPEAKER) +
      '<span class="chan-name">' + escapeHtml(c.name) + '</span>' +
      '<span class="chan-people">' + people + '</span>';
    b.addEventListener('click', function () {
      if (state && state.channel && state.channel.id === c.id) { closeChannels(); return; }
      send('joinChannel', { channelId: c.id });
      chanList.querySelectorAll('.chan').forEach(function (x) { x.classList.toggle('current', x === b); });
      setTimeout(closeChannels, 350);
    });
    chanList.appendChild(b);
  });
  chanList.scrollTop = scroll;
  markCurrentChannel();
}

function markCurrentChannel() {
  var cur = state && state.channel ? state.channel.id : '';
  chanList.querySelectorAll('.chan').forEach(function (x) { x.classList.toggle('current', x.dataset.id === cur); });
  $('btnLeave').hidden = !cur;
}

$('btnChannels').addEventListener('click', openChannels);
$('chanClose').addEventListener('click', closeChannels);
chanSheet.addEventListener('click', function (ev) { if (ev.target === chanSheet) closeChannels(); });
$('btnLeave').addEventListener('click', function () { send('leaveChannel'); closeChannels(); });
el.badge.addEventListener('click', function () { send('clearNotifications'); });

// Refresh "hace X min" labels.
setInterval(function () { if (state) renderNotifications(state.notifications); }, 30000);

// ---------------------------------------------------------------- boot
// A single false read of iCUE_initialized is a race, not proof this is a browser.
var bootAttempts = 0;
function bootCheck() {
  if (typeof iCUE_initialized !== 'undefined' && iCUE_initialized) { onIcueInitialized(); return; }
  if (bootAttempts < 15) { bootAttempts++; setTimeout(bootCheck, 100); return; }
  onIcueInitialized(); // plain browser (development)
}
translatePage();
bootCheck();
