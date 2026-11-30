// MixerEdge: per-app volume mixer for the XENEON EDGE.
// Data and control go through the local MixerEdge bridge (ws://127.0.0.1:47825).

// iCUE API binding: bare assignment on purpose (see iCUE widget docs).
icueEvents = {
  onDataUpdated: onIcueDataUpdated,
  onICUEInitialized: onIcueInitialized,
};

// ?port=NNNN in the page URL is only for development previews in a browser.
var DEV_PORT = (location.search.match(/[?&]port=([0-9]+)/) || [])[1];
var PORT = DEV_PORT || '47825';
var BRIDGE_URL = 'ws://127.0.0.1:' + PORT;
var HTTP_BASE = 'http://127.0.0.1:' + PORT;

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
var ws = null;
var connected = false;
var state = null;
var dragging = {};          // key -> local volume while the finger is on the fader

var ICON_VOL = '<svg viewBox="0 0 24 24"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 7.97v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/></svg>';
var ICON_MUTED = '<svg viewBox="0 0 24 24"><path d="M16.5 12A4.5 4.5 0 0 0 14 7.97v2.21l2.45 2.45c.03-.2.05-.41.05-.63zM19 12c0 .94-.2 1.82-.54 2.64l1.51 1.51A8.8 8.8 0 0 0 21 12c0-4.28-2.99-7.86-7-8.77v2.06A7 7 0 0 1 19 12zM4.27 3 3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06a8.99 8.99 0 0 0 3.69-1.81L19.73 21 21 19.73l-9-9zM12 4 9.91 6.09 12 8.18z"/></svg>';
var ICON_OUT = '<svg viewBox="0 0 24 24"><path d="M12 3a9 9 0 0 0-9 9v7a2 2 0 0 0 2 2h2a2 2 0 0 0 2-2v-4a2 2 0 0 0-2-2H5v-1a7 7 0 0 1 14 0v1h-2a2 2 0 0 0-2 2v4a2 2 0 0 0 2 2h2a2 2 0 0 0 2-2v-7a9 9 0 0 0-9-9z"/></svg>';
var ICON_SPEAKER = '<svg viewBox="0 0 24 24"><path d="M17 2H7a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2zm-5 2a2 2 0 1 1 0 4 2 2 0 0 1 0-4zm0 16a5 5 0 1 1 0-10 5 5 0 0 1 0 10zm0-8a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"/></svg>';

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
function prop(name, fallback) { var v = getIcueProperty(name); return v === undefined ? fallback : v; }
function clampRange(v, min, max, d) { v = Number(v); if (!Number.isFinite(v)) return d; return Math.max(min, Math.min(max, v)); }

function applyStyles() {
  var root = document.documentElement;
  var tc = prop('textColor', '#ffffff'), ac = prop('accentColor', '#f5a524'), bg = prop('backgroundColor', '#000000');
  root.style.setProperty('--text-color', typeof tc === 'string' ? tc : '#ffffff');
  root.style.setProperty('--accent-color', typeof ac === 'string' ? ac : '#f5a524');
  root.style.setProperty('--bg-color', typeof bg === 'string' ? bg : '#000000');
  root.style.setProperty('--bg-opacity', clampRange(prop('transparency', 100), 0, 100, 100) / 100);
  document.body.classList.toggle('no-meters', prop('showMeters', true) === false);
}

function onIcueDataUpdated() { updateLang(); applyStyles(); render(); }
var started = false;
function onIcueInitialized() { onIcueDataUpdated(); if (!started) { started = true; connect(); } }

// ---------------------------------------------------------------- bridge
function connect() {
  try { ws = new WebSocket(BRIDGE_URL); } catch (e) { setTimeout(connect, 3000); return; }
  ws.onopen = function () {
    connected = true;
    var icueLang = (typeof iCUE !== 'undefined' && iCUE && iCUE.iCUELanguage) || '';
    send({ cmd: 'hello', lang: LANG, nav: (navigator.languages || [navigator.language]).join(','), icue: icueLang });
    render();
  };
  ws.onmessage = function (ev) {
    var msg;
    try { msg = JSON.parse(ev.data); } catch (e) { return; }
    if (msg && msg.type === 'lang') { if (setWindowsLanguage(msg.lang)) render(); }
    else if (msg && msg.type === 'state') { state = msg.data; render(); }
  };
  ws.onclose = function () { var was = connected; connected = false; ws = null; if (was) render(); setTimeout(connect, 3000); };
  ws.onerror = function () {};
}
function send(obj) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); }

// ---------------------------------------------------------------- helpers
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
}
var GENERIC_OUT = /^(altavoces|speakers|salida|output|digital audio|realtek)/i;
function shortDevice(name) {
  if (!name) return '';
  var m = /^(.*?)\s*\((.*)\)\s*$/.exec(name);
  if (!m) return name;
  var outer = m[1].trim(), inner = m[2].trim();
  if (/auricular|headphone|headset|cascos/i.test(outer)) return outer;
  return GENERIC_OUT.test(outer) ? inner.replace(/\s+(High Definition )?Audio( Device)?$/i, ' Audio') : outer;
}
function deviceName(id) {
  if (!state) return '';
  for (var i = 0; i < state.devices.length; i++) if (state.devices[i].id === id) return state.devices[i].name;
  return '';
}
function initials(name) {
  return String(name || '?').split(/\s+/).map(function (w) { return w.charAt(0); }).join('').slice(0, 2).toUpperCase();
}

// ---------------------------------------------------------------- hidden apps
// Apps hidden from the widget, by app key (exe name). Stored per widget instance.
function hiddenKey() { return 'mixeredge:hidden:' + (getIcueProperty('uniqueId') || 'browser'); }
var hidden = (function () {
  try { var v = JSON.parse(localStorage.getItem(hiddenKey()) || '{}'); return v && typeof v === 'object' ? v : {}; }
  catch (e) { return {}; }
})();   // key -> display name
function saveHidden() { try { localStorage.setItem(hiddenKey(), JSON.stringify(hidden)); } catch (e) { /* ignore */ } }
function hideApp(key, name) { hidden[key] = name || key; saveHidden(); render(); }
function showApp(key) { delete hidden[key]; saveHidden(); render(); }

// ---------------------------------------------------------------- rendering
var stripEls = {};

function visibleChannels() {
  if (!state) return [];
  var list = [{ key: 'master', name: L('General', 'Master'), vol: state.master.vol, mute: state.master.mute, peak: state.master.peak, dev: state.master.device, master: true, active: true }];
  var apps = state.apps.filter(function (a) {
    if (hidden[a.key]) return false;
    if (a.key === 'system' && prop('showSystemSounds', true) === false) return false;
    if (prop('hideIdle', false) === true && !a.active && a.key !== 'system') return false;
    return true;
  }).map(function (a) {
    // the bridge names it in Spanish; translate it here
    return a.key === 'system' ? Object.assign({}, a, { name: L('Sonidos del sistema', 'System sounds') }) : a;
  });
  // apps the user placed by hand keep that order; the rest go after them:
  // apps that are playing first, system sounds last, otherwise keep Windows' order
  var pos = {};
  order.forEach(function (k, i) { pos[k] = i; });
  apps.sort(function (a, b) {
    var pa = pos[a.key], pb = pos[b.key];
    if (pa !== undefined || pb !== undefined) {
      if (pa === undefined) return 1;
      if (pb === undefined) return -1;
      return pa - pb;
    }
    if ((a.key === 'system') !== (b.key === 'system')) return a.key === 'system' ? 1 : -1;
    if (a.active !== b.active) return a.active ? -1 : 1;
    return 0;
  });
  return list.concat(apps);
}

// ---------------------------------------------------------------- manual order
function orderKey() { return 'mixeredge:order:' + (getIcueProperty('uniqueId') || 'browser'); }
var order = (function () {
  try { var v = JSON.parse(localStorage.getItem(orderKey()) || '[]'); return Array.isArray(v) ? v : []; }
  catch (e) { return []; }
})();   // app keys, left to right
function saveOrder() { try { localStorage.setItem(orderKey(), JSON.stringify(order)); } catch (e) { /* ignore */ } }

// Move `key` so it sits where `targetKey` is now. Apps not on screen keep their saved slot.
function moveApp(key, targetKey) {
  var shown = visibleChannels().filter(function (c) { return !c.master; }).map(function (c) { return c.key; });
  var full = order.filter(function (k) { return shown.indexOf(k) < 0; });   // remembered, not playing now
  var from = shown.indexOf(key), to = shown.indexOf(targetKey);
  if (from < 0 || to < 0 || from === to) return false;
  shown.splice(from, 1);
  shown.splice(to, 0, key);
  order = shown.concat(full);
  return true;
}

// Grab an app by its icon or name and slide it left or right (mouse or finger).
var drag = null;   // { key, el, startX, grabX, lifted, timer, x }
var LONG_PRESS_MS = 350;

// Only the press is caught on the app's head. Moving and releasing are followed on the whole
// window: the strip is moved around the page while dragging, which drops pointer capture, and
// the button can be released over another strip or outside the widget.
function attachMover(head, key) {
  head.addEventListener('pointerdown', function (ev) {
    if (key === 'master' || drag) return;
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    try { head.setPointerCapture(ev.pointerId); } catch (e) { /* synthetic pointer */ }
    drag = { key: key, id: ev.pointerId, el: head.parentNode, startX: ev.clientX, x: ev.clientX, lifted: false };
    // a press-and-hold lifts it in place; moving sideways lifts it straight away
    drag.timer = setTimeout(liftDrag, LONG_PRESS_MS);
  });
}
function liftDrag() {
  if (!drag || drag.lifted) return;
  clearTimeout(drag.timer);
  drag.lifted = true;
  drag.grabX = drag.startX - drag.el.getBoundingClientRect().left;
  drag.el.classList.add('lifted');
  document.body.classList.add('reordering');
}
function moveDrag(ev) {
  if (!drag || ev.pointerId !== drag.id) return;
  // the button was released outside the widget: we never got the pointerup
  if (ev.pointerType === 'mouse' && ev.buttons === 0) { endDrag(); return; }
  drag.x = ev.clientX;
  var box = $('strips');
  if (!drag.lifted) {
    if (Math.abs(ev.clientX - drag.startX) < 6) return;
    liftDrag();
  }
  // swap with the strip whose middle we just crossed
  var strips = Array.prototype.filter.call(box.querySelectorAll('.strip'), function (s) { return !s.classList.contains('master') && s !== drag.el; });
  for (var i = 0; i < strips.length; i++) {
    var r = strips[i].getBoundingClientRect();
    var mid = r.left + r.width / 2;
    var myLeft = drag.el.getBoundingClientRect().left - currentShift(drag.el);
    if ((r.left > myLeft && ev.clientX > mid) || (r.left < myLeft && ev.clientX < mid)) {
      if (moveApp(drag.key, strips[i].dataset.key)) { render(); break; }
    }
  }
  // keep the row scrolling when the finger reaches an edge
  var b = box.getBoundingClientRect();
  if (ev.clientX < b.left + b.width * 0.08) box.scrollLeft -= 12;
  else if (ev.clientX > b.right - b.width * 0.08) box.scrollLeft += 12;
  followFinger();
}
function endDrag(ev) {
  if (!drag || (ev && ev.pointerId !== undefined && ev.pointerId !== drag.id)) return;
  clearTimeout(drag.timer);
  if (drag.lifted) {
    saveOrder();
    drag.el.classList.remove('lifted');
    drag.el.style.transform = '';
    document.body.classList.remove('reordering');
  }
  drag = null;
  render();
}
window.addEventListener('pointermove', moveDrag);
window.addEventListener('pointerup', endDrag);
window.addEventListener('pointercancel', endDrag);
window.addEventListener('blur', function () { endDrag(); });
document.addEventListener('mouseleave', function () { endDrag(); });
function currentShift(el) {
  var m = /translateX\((-?[0-9.]+)px\)/.exec(el.style.transform || '');
  return m ? Number(m[1]) : 0;
}
function followFinger() {
  if (!drag || !drag.lifted) return;
  var el = drag.el;
  var natural = el.getBoundingClientRect().left - currentShift(el);
  el.style.transform = 'translateX(' + (drag.x - drag.grabX - natural).toFixed(1) + 'px)';
}

function buildStrip(ch) {
  var el = document.createElement('div');
  el.className = 'strip' + (ch.master ? ' master' : '');
  el.dataset.key = ch.key;
  el.innerHTML =
    '<div class="strip-head"><span class="app-icon"></span><span class="app-name"></span></div>' +
    '<div class="fader"><div class="track"><div class="fill"></div><div class="meter"></div><div class="knob"></div></div></div>' +
    '<div class="pct"></div>' +
    '<div class="btns"><button class="mute-btn" type="button"></button><button class="dev-btn" type="button"></button></div>';
  var track = el.querySelector('.track');
  attachFader(track, ch.key);
  attachMover(el.querySelector('.strip-head'), ch.key);
  el.querySelector('.mute-btn').addEventListener('click', function () {
    var c = findChannel(ch.key);
    if (c) send({ cmd: 'mute', key: ch.key, m: !c.mute });
  });
  el.querySelector('.dev-btn').addEventListener('click', function () { openDevices(ch.key); });
  return el;
}

function findChannel(key) {
  var all = visibleChannels();
  for (var i = 0; i < all.length; i++) if (all[i].key === key) return all[i];
  return null;
}

function render() {
  var msg = $('message');
  if (!connected || !state || !state.ready) {
    msg.hidden = false;
    msg.innerHTML = !connected
      ? L('No encuentro el puente MixerEdge', 'MixerEdge bridge not found') + '<small>' + L('Arráncalo en el PC', 'Start it on the PC') + ' (bridge\\start-hidden.vbs)</small>'
      : L('Leyendo el mezclador de Windows…', 'Reading the Windows mixer…');
    document.body.classList.add('offline');
    return;
  }
  msg.hidden = true;
  document.body.classList.remove('offline');

  var box = $('strips');
  var channels = visibleChannels();
  var seen = {};
  channels.forEach(function (ch, idx) {
    seen[ch.key] = true;
    var el = stripEls[ch.key] || (stripEls[ch.key] = buildStrip(ch));
    var vol = dragging[ch.key] !== undefined ? dragging[ch.key] : ch.vol;
    var pct = Math.round(vol * 100);

    var icon = el.querySelector('.app-icon');
    var iconKey = ch.master ? 'master' : (ch.icon || 'ini:' + ch.name);
    if (icon.dataset.k !== iconKey) {
      icon.dataset.k = iconKey;
      icon.innerHTML = ch.master ? ICON_SPEAKER
        : ch.icon ? '<img alt="" src="' + escapeHtml(HTTP_BASE + ch.icon) + '" />'
        : ch.key === 'system' ? ICON_VOL : '<b>' + escapeHtml(initials(ch.name)) + '</b>';
    }
    el.querySelector('.app-name').textContent = ch.name;
    el.querySelector('.fill').style.height = pct + '%';
    el.querySelector('.knob').style.bottom = pct + '%';
    el.querySelector('.meter').style.height = (ch.mute ? 0 : Math.min(100, Math.round(ch.peak * 100))) + '%';
    el.querySelector('.pct').textContent = pct + '';
    el.classList.toggle('muted', !!ch.mute);
    el.classList.toggle('idle', !ch.master && !ch.active);
    var mb = el.querySelector('.mute-btn');
    var mIcon = ch.mute ? ICON_MUTED : ICON_VOL;
    if (mb.dataset.m !== String(!!ch.mute)) { mb.dataset.m = String(!!ch.mute); mb.innerHTML = mIcon; }

    var db = el.querySelector('.dev-btn');
    var routed = !ch.master && !!ch.dev;
    var label = ch.master ? shortDevice(deviceName(ch.dev)) : routed ? shortDevice(deviceName(ch.dev)) : L('Auto', 'Default');
    var html = ICON_OUT + '<span>' + escapeHtml(label || L('Auto', 'Default')) + '</span>';
    if (db.dataset.h !== html) { db.dataset.h = html; db.innerHTML = html; }
    db.classList.toggle('routed', routed);
    db.disabled = !!ch.master;            // apps always open their options (output + hide)

    if (box.children[idx] !== el) box.insertBefore(el, box.children[idx] || null);
  });
  Object.keys(stripEls).forEach(function (k) { if (!seen[k]) { stripEls[k].remove(); delete stripEls[k]; } });

  // "N ocultas" tile at the end of the row
  var nHidden = Object.keys(hidden).length;
  var tile = $('hiddenTile');
  tile.hidden = nHidden === 0;
  tile.querySelector('.hidden-count').textContent = nHidden + (LANG === 'es' ? (nHidden === 1 ? ' oculta' : ' ocultas') : ' hidden');
  if (box.lastElementChild !== tile) box.appendChild(tile);
  followFinger();

  renderDevices();
  renderHidden();
}

// ---------------------------------------------------------------- fader (touch / mouse)
function attachFader(track, key) {
  var lastSent = 0, timer = null, active = false;
  function valueAt(ev) {
    var r = track.getBoundingClientRect();
    var v = 1 - (ev.clientY - r.top) / r.height;
    return Math.round(Math.max(0, Math.min(1, v)) * 100) / 100;
  }
  function push(v, force) {
    clearTimeout(timer);
    var now = Date.now();
    if (force || now - lastSent > 70) { lastSent = now; send({ cmd: 'vol', key: key, v: v }); }
    else timer = setTimeout(function () { push(v, true); }, 70);
  }
  track.addEventListener('pointerdown', function (ev) {
    active = true;
    track.setPointerCapture(ev.pointerId);
    dragging[key] = valueAt(ev);
    push(dragging[key]);
    render();
  });
  track.addEventListener('pointermove', function (ev) {
    if (!active) return;
    dragging[key] = valueAt(ev);
    push(dragging[key]);
    render();
  });
  function end() {
    if (!active) return;
    active = false;
    push(dragging[key], true);
    // keep the local value briefly so the fader does not jump back before Windows confirms
    var v = dragging[key];
    setTimeout(function () { if (dragging[key] === v) { delete dragging[key]; render(); } }, 600);
  }
  track.addEventListener('pointerup', end);
  track.addEventListener('pointercancel', end);
}

// ---------------------------------------------------------------- output device picker
var devKey = null;

function openDevices(key) {
  if (key === 'master') return;
  devKey = key;
  $('devSheet').hidden = false;
  renderDevices();
}
function closeDevices() { devKey = null; $('devSheet').hidden = true; }

function renderDevices() {
  if (!devKey || !state) return;
  var ch = findChannel(devKey);
  if (!ch) { closeDevices(); return; }
  $('devApp').textContent = ch.name;
  var img = $('devIcon');
  if (ch.icon) { img.src = HTTP_BASE + ch.icon; img.hidden = false; } else img.hidden = true;
  var routable = ch.key !== 'system' && ch.routable !== false;
  var options = !routable ? [] : [{ id: '', name: L('Predeterminado de Windows', 'Windows default'), sub: deviceName(state.master.device) }]
    .concat(state.devices.map(function (d) { return { id: d.id, name: d.name, sub: '' }; }));
  var html = options.map(function (o) {
    return '<button type="button" class="dev-opt' + ((ch.dev || '') === o.id ? ' current' : '') + '" data-id="' + escapeHtml(o.id) + '">' +
      ICON_OUT + '<span class="dev-name">' + escapeHtml(o.name) + (o.sub ? '<small>' + escapeHtml(o.sub) + '</small>' : '') + '</span></button>';
  }).join('');
  if (!routable) html = '<div class="dev-note">' + (ch.chromeApp
    ? L('Las apps de Chrome suenan por la misma salida que Google Chrome. Cámbiala en la fila de Google Chrome.', 'Chrome apps play through the same output as Google Chrome. Change it on the Google Chrome row.')
    : L('Esta app no permite elegir otra salida de audio.', 'This app can\'t use a different audio output.')) + '</div>';
  var list = $('devList');
  if (list.dataset.h !== html) {
    list.dataset.h = html;
    list.innerHTML = html;
    Array.prototype.forEach.call(list.querySelectorAll('.dev-opt'), function (b) {
      b.addEventListener('click', function () {
        send({ cmd: 'dev', key: devKey, d: b.dataset.id });
        setTimeout(closeDevices, 250);
      });
    });
  }
}

$('devClose').addEventListener('click', closeDevices);
$('devSheet').addEventListener('click', function (ev) { if (ev.target === $('devSheet')) closeDevices(); });
$('btnHide').addEventListener('click', function () {
  var ch = devKey && findChannel(devKey);
  if (ch) hideApp(ch.key, ch.name);
  closeDevices();
});

// ---------------------------------------------------------------- hidden apps list
function openHidden() { $('hidSheet').hidden = false; renderHidden(); }
function closeHidden() { $('hidSheet').hidden = true; }

function renderHidden() {
  if ($('hidSheet').hidden) return;
  var keys = Object.keys(hidden);
  if (!keys.length) { closeHidden(); return; }
  var html = keys.map(function (k) {
    var app = state && state.apps.filter(function (a) { return a.key === k; })[0];
    var icon = app && app.icon ? '<img alt="" src="' + escapeHtml(HTTP_BASE + app.icon) + '" />' : '<b>' + escapeHtml(initials(hidden[k])) + '</b>';
    return '<div class="hid-row"><span class="app-icon">' + icon + '</span><span class="dev-name">' + escapeHtml(hidden[k]) +
      (app ? '' : '<small>' + L('no está sonando ahora', 'not playing right now') + '</small>') + '</span>' +
      '<button type="button" class="show-btn" data-key="' + escapeHtml(k) + '">' + L('Mostrar', 'Show') + '</button></div>';
  }).join('');
  var list = $('hidList');
  if (list.dataset.h !== html) {
    list.dataset.h = html;
    list.innerHTML = html;
    Array.prototype.forEach.call(list.querySelectorAll('.show-btn'), function (b) {
      b.addEventListener('click', function () { showApp(b.dataset.key); });
    });
  }
}

$('hiddenTile').addEventListener('click', openHidden);
$('hidClose').addEventListener('click', closeHidden);
$('hidSheet').addEventListener('click', function (ev) { if (ev.target === $('hidSheet')) closeHidden(); });
$('btnShowAll').addEventListener('click', function () { hidden = {}; saveHidden(); closeHidden(); render(); });

// ---------------------------------------------------------------- boot
var bootAttempts = 0;
function bootCheck() {
  if (typeof iCUE_initialized !== 'undefined' && iCUE_initialized) { onIcueInitialized(); return; }
  if (bootAttempts < 15) { bootAttempts++; setTimeout(bootCheck, 100); return; }
  onIcueInitialized();   // plain browser (development)
}
translatePage();
applyStyles();
bootCheck();
