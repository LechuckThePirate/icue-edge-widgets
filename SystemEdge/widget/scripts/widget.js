// SystemEdge: RAM and disks panel for the XENEON EDGE.
// RAM usage, top programs and disk activity/temperature come from the local
// SystemEdge bridge (ws://127.0.0.1:47824). DRAM frequency and timings come
// from the iCUE Sensors plugin.

// iCUE API binding: bare assignment on purpose (see iCUE widget docs).
icueEvents = {
  onDataUpdated: onIcueDataUpdated,
  onICUEInitialized: onIcueInitialized,
};
pluginSensorsdataproviderEvents = {
  onInitialized: onPluginReady,
};

// ?port=NNNN in the page URL is only for development previews in a browser.
var BRIDGE_URL = 'ws://127.0.0.1:' + ((location.search.match(/[?&]port=([0-9]+)/) || [])[1] || '47824');
var RECONNECT_MS = 3000;
var HISTORY_LEN = 90;
var GB = 1024 * 1024 * 1024;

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

var state = null;
var connected = false;
var ramHistory = [];
var diskHistory = {};       // letter -> [bytes/s total]
var dram = {};              // type -> value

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
  var ac = prop('accentColor', '#f5a524');
  var bg = prop('backgroundColor', '#000000');
  root.style.setProperty('--text-color', typeof tc === 'string' ? tc : '#ffffff');
  root.style.setProperty('--accent-color', typeof ac === 'string' ? ac : '#f5a524');
  root.style.setProperty('--bg-color', typeof bg === 'string' ? bg : '#000000');
  root.style.setProperty('--bg-opacity', clampRange(prop('transparency', 100), 0, 100, 100) / 100);
  document.body.classList.toggle('no-graphs', prop('showGraphs', true) === false);
  document.body.classList.toggle('no-procs', prop('showProcs', true) === false);
  if (!canFlip()) setFlipped(false);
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

// ---------------------------------------------------------------- DRAM info (iCUE Sensors plugin)
var DRAM_TYPES = ['dram-frequency', 'cas-latency', 'ras-to-cas-delay', 'ras-precharge', 'cycle-time', 'command-rate'];
var plugin = null;
var dramIds = {};           // sensor id -> type
var nextRequestId = 1;
var pending = {};

function call(method, args) {
  return new Promise(function (resolve) {
    var id = nextRequestId++;
    var timer = setTimeout(function () { delete pending[id]; resolve(undefined); }, 5000);
    pending[id] = function (value) { clearTimeout(timer); resolve(value); };
    plugin[method].apply(plugin, [id].concat(args || []));
  });
}

var pluginStarted = false;
function onPluginReady() {
  var p = window.plugins && window.plugins.Sensorsdataprovider;
  if (p) startWithPlugin(p);
}

function startWithPlugin(p) {
  if (pluginStarted) return;
  pluginStarted = true;
  plugin = p;
  plugin.asyncResponse.connect(function (id, value) {
    var cb = pending[id];
    if (cb) { delete pending[id]; cb(value); }
  });
  plugin.sensorValueChanged.connect(function (id, value) {
    if (!dramIds[id]) return;
    var n = parseFloat(value);
    if (Number.isFinite(n)) { dram[dramIds[id]] = n; renderDram(); }
  });
  call('getAllSensorIds').then(function (ids) {
    ids = Array.isArray(ids) ? ids : [];
    return Promise.all(ids.map(function (id) {
      return call('getSensorType', [id]).then(function (type) {
        if (DRAM_TYPES.indexOf(String(type)) < 0) return;
        dramIds[id] = String(type);
        return call('getSensorValue', [id]).then(function (v) {
          var n = parseFloat(v);
          if (Number.isFinite(n)) dram[String(type)] = n;
        });
      });
    }));
  }).then(renderDram);
}

function renderDram() {
  var el = $('dramInfo');
  if (prop('showDram', true) === false || !Number.isFinite(dram['dram-frequency'])) { el.textContent = ''; return; }
  var mts = Math.round(dram['dram-frequency'] * 2 / 1) ;
  var timings = ['cas-latency', 'ras-to-cas-delay', 'ras-precharge', 'cycle-time']
    .map(function (t) { return Number.isFinite(dram[t]) ? Math.round(dram[t]) : null; })
    .filter(function (v) { return v !== null; });
  var txt = mts + ' MT/s';
  if (timings.length) txt += ' · CL' + timings.join('-');
  if (Number.isFinite(dram['command-rate'])) txt += ' ' + Math.round(dram['command-rate']) + 'T';
  el.textContent = txt;
}

// ---------------------------------------------------------------- bridge connection
var ws = null;

function connect() {
  try { ws = new WebSocket(BRIDGE_URL); } catch (e) { setTimeout(connect, RECONNECT_MS); return; }
  ws.onopen = function () { connected = true; render(); };
  ws.onmessage = function (ev) {
    var msg;
    try { msg = JSON.parse(ev.data); } catch (e) { return; }
    if (msg && msg.type === 'lang') { if (setWindowsLanguage(msg.lang)) render(); return; }
    if (!msg || msg.type !== 'state' || !msg.data) return;
    state = msg.data;
    if (state.ts) sample();
    render();
  };
  ws.onclose = function () {
    var was = connected;
    connected = false;
    ws = null;
    if (was) render();
    setTimeout(connect, RECONNECT_MS);
  };
  ws.onerror = function () { /* onclose follows */ };
}

function sample() {
  if (state.ram && state.ram.total) {
    ramHistory.push(state.ram.used / state.ram.total * 100);
    if (ramHistory.length > HISTORY_LEN) ramHistory.shift();
  }
  (state.disks || []).forEach(function (d) {
    var h = diskHistory[d.letter] || (diskHistory[d.letter] = []);
    h.push(d.read + d.write);
    if (h.length > HISTORY_LEN) h.shift();
  });
}

// ---------------------------------------------------------------- formatting
function fmtGB(bytes, decimals) {
  return (bytes / GB).toFixed(decimals === undefined ? 1 : decimals).replace('.', L(',', '.'));
}

function fmtRate(bps) {
  if (!Number.isFinite(bps) || bps < 1024) return { v: '0', u: 'KB/s' };
  if (bps < 1024 * 1024) return { v: String(Math.round(bps / 1024)), u: 'KB/s' };
  if (bps < GB) {
    var mb = bps / (1024 * 1024);
    return { v: (mb < 10 ? mb.toFixed(1) : String(Math.round(mb))).replace('.', L(',', '.')), u: 'MB/s' };
  }
  return { v: (bps / GB).toFixed(2).replace('.', L(',', '.')), u: 'GB/s' };
}

function sparkPath(h, max) {
  if (!h || h.length < 2) return '';
  var step = 100 / (HISTORY_LEN - 1);
  var start = (HISTORY_LEN - h.length) * step;
  max = Math.max(max, 1);
  return h.map(function (v, i) {
    var y = 30 - (Math.min(max, Math.max(0, v)) / max) * 28 - 1;
    return (i ? 'L' : 'M') + (start + i * step).toFixed(2) + ' ' + y.toFixed(2);
  }).join(' ');
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

// ---------------------------------------------------------------- rendering
function render() {
  var msg = $('message');
  if (!connected || !state) {
    msg.hidden = false;
    msg.innerHTML = connected ? L('Conectando…', 'Connecting…')
      : L('No encuentro el puente SystemEdge', 'SystemEdge bridge not found') + '<small>' + L('Arráncalo en el PC', 'Start it on the PC') + ' (bridge\\start-hidden.vbs)</small>';
    document.body.classList.add('offline');
    return;
  }
  msg.hidden = true;
  document.body.classList.remove('offline');
  renderRam();
  renderProcs();
  renderDisks();
  renderDram();
}

function renderRam() {
  var r = state.ram || {};
  if (!r.total) return;
  var pct = r.used / r.total * 100;
  $('ramPct').textContent = Math.round(pct);
  $('ramArc').style.strokeDasharray = (Math.max(0, Math.min(1, pct / 100)) * 75).toFixed(2) + ' 100';
  $('ramUsed').textContent = fmtGB(r.used);
  $('ramTotal').textContent = Math.round(r.total / GB);
  $('ramFree').textContent = fmtGB(r.total - r.used) + L(' GB libres', ' GB free');
  var card = document.querySelector('.ram-card');
  card.classList.toggle('warn', pct >= 80 && pct < 90);
  card.classList.toggle('hot', pct >= 90);
  $('ramSpark').setAttribute('d', sparkPath(ramHistory, 100));
}

function renderProcs() {
  var box = $('procs');
  var n = Math.round(clampRange(prop('procCount', 5), 1, 6, 5));
  var list = (state.procs || []).slice(0, n);
  var max = list.length ? list[0].bytes : 1;
  var total = (state.ram && state.ram.total) || 1;
  var html = list.map(function (p) {
    var w = Math.max(2, p.bytes / max * 100);
    return '<div class="proc">' +
      '<span class="proc-name">' + escapeHtml(p.name) + '</span>' +
      '<span class="proc-bar"><i style="width:' + w.toFixed(1) + '%"></i></span>' +
      '<span class="proc-val">' + fmtGB(p.bytes) + '<small> GB</small></span>' +
      '<span class="proc-pct">' + Math.round(p.bytes / total * 100) + '%</span>' +
    '</div>';
  }).join('');
  box.innerHTML = html;
  $('procsBack').innerHTML = html;
}

// ---------------------------------------------------------------- disks / programs flip
// In the short sizes there is no room for the top programs next to the RAM gauge, so
// tapping the disks card flips it over to show them, and tapping again flips it back.
var SMALL_MQ = window.matchMedia('(min-aspect-ratio: 3/2) and (max-height: 450px)');
function canFlip() { return SMALL_MQ.matches && prop('showProcs', true) !== false; }
function setFlipped(on) {
  var f = $('flip');
  f.classList.toggle('flipped', on);
  f.querySelector('.face-front').setAttribute('aria-hidden', on ? 'true' : 'false');
  f.querySelector('.face-back').setAttribute('aria-hidden', on ? 'false' : 'true');
}
$('flip').addEventListener('click', function () {
  if (canFlip()) setFlipped(!$('flip').classList.contains('flipped'));
});

var diskEls = {};

function renderDisks() {
  var box = $('disks');
  var disks = state.disks || [];
  var warn = clampRange(prop('diskTempWarn', 55), 0, 120, 55);
  $('diskNote').textContent = state.tempsAvailable ? '' : L('temperaturas: requiere admin', 'temperatures: needs admin');

  var seen = {};
  disks.forEach(function (d, idx) {
    seen[d.letter] = true;
    var node = diskEls[d.letter];
    if (!node) {
      node = document.createElement('div');
      node.className = 'disk';
      node.innerHTML =
        '<div class="disk-id"><span class="letter"></span><span class="disk-names"><span class="disk-label"></span><span class="disk-model"></span></span></div>' +
        '<span class="disk-temp"></span>' +
        '<div class="rate rate-r"><span class="arrow">▲</span><span class="v"></span><small class="u"></small></div>' +
        '<div class="rate rate-w"><span class="arrow">▼</span><span class="v"></span><small class="u"></small></div>' +
        '<svg class="disk-spark" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true"><path d="" /></svg>' +
        '<div class="busy"><i></i></div>';
      diskEls[d.letter] = node;
    }
    node.querySelector('.letter').textContent = d.letter + ':';
    node.querySelector('.disk-label').textContent = d.label || '';
    node.querySelector('.disk-model').textContent = d.model || '';
    var t = node.querySelector('.disk-temp');
    t.hidden = !(Number.isFinite(d.temp) && d.temp > 0);
    t.textContent = Number.isFinite(d.temp) ? Math.round(d.temp) + '°C' : '';
    t.classList.toggle('hot', Number.isFinite(d.temp) && d.temp >= warn);
    var r = fmtRate(d.read), w = fmtRate(d.write);
    node.querySelector('.rate-r .v').textContent = r.v;
    node.querySelector('.rate-r .u').textContent = ' ' + r.u;
    node.querySelector('.rate-w .v').textContent = w.v;
    node.querySelector('.rate-w .u').textContent = ' ' + w.u;
    node.classList.toggle('reading', d.read >= 1024 * 1024);
    node.classList.toggle('writing', d.write >= 1024 * 1024);
    node.querySelector('.busy i').style.width = Math.round(d.busy) + '%';
    var h = diskHistory[d.letter] || [];
    var peak = Math.max.apply(null, h.concat([1024 * 1024]));
    node.querySelector('.disk-spark path').setAttribute('d', sparkPath(h, peak));
    if (box.children[idx] !== node) box.insertBefore(node, box.children[idx] || null);
  });
  Object.keys(diskEls).forEach(function (k) {
    if (!seen[k]) { diskEls[k].remove(); delete diskEls[k]; }
  });
  document.body.dataset.disks = String(disks.length);
}

// ---------------------------------------------------------------- browser demo (DRAM sensors)
function createMockPlugin() {
  function signal() {
    var fns = [];
    return { connect: function (f) { fns.push(f); }, emit: function () { var a = arguments; fns.forEach(function (f) { f.apply(null, a); }); } };
  }
  var s = { f: ['dram-frequency', '1066.5'], cl: ['cas-latency', '15'], rcd: ['ras-to-cas-delay', '15'], rp: ['ras-precharge', '15'], ras: ['cycle-time', '36'], cr: ['command-rate', '2'] };
  var p = { asyncResponse: signal(), sensorValueChanged: signal() };
  function reply(id, v) { setTimeout(function () { p.asyncResponse.emit(id, v); }, 5); }
  p.getAllSensorIds = function (r) { reply(r, Object.keys(s)); };
  p.getSensorType = function (r, id) { reply(r, s[id][0]); };
  p.getSensorValue = function (r, id) { reply(r, s[id][1]); };
  return p;
}

// ---------------------------------------------------------------- boot
var bootAttempts = 0;
function bootCheck() {
  if (typeof pluginSensorsdataprovider_initialized !== 'undefined' && pluginSensorsdataprovider_initialized) onPluginReady();
  if (typeof iCUE_initialized !== 'undefined' && iCUE_initialized) { onIcueInitialized(); return; }
  if (bootAttempts < 15) { bootAttempts++; setTimeout(bootCheck, 100); return; }
  onIcueInitialized();                 // plain browser (development)
  startWithPlugin(createMockPlugin());
}
applyStyles();
translatePage();
bootCheck();
