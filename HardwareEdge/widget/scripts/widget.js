// HardwareEdge: CPU / GPU temperature, load and fan panel for the XENEON EDGE.
// Uses the iCUE Sensors plugin (widgetbuilder.sensorsdataprovider:Sensors:1.0).

// iCUE API binding: bare assignment on purpose (see iCUE widget docs).
icueEvents = {
  onDataUpdated: onIcueDataUpdated,
  onICUEInitialized: onIcueInitialized,
};
pluginSensorsdataproviderEvents = {
  onInitialized: onPluginReady,
};

var HISTORY_LEN = 90;       // samples kept for the graphs
var SAMPLE_MS = 2000;       // one graph sample every 2 s
// Order matters: a "Fan2" slot is detected after its "Fan" slot so it can skip it.
var SLOTS = ['cpuTemp', 'cpuTempB', 'cpuTempC', 'cpuLoad', 'cpuFan', 'cpuFan2', 'gpuTemp', 'gpuHot', 'gpuLoad', 'gpuFan', 'gpuFan2'];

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

var plugin = null;
var catalog = {};           // id -> { id, type, kind, name, device, units }
var values = {};            // id -> number
var history = {};           // id -> number[]
var resolved = {};          // slot -> sensor id
var renderQueued = false;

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
}

function onIcueDataUpdated() {
  updateLang();
  applyStyles();
  resolveSlots();
  queueRender();
}

function onIcueInitialized() {
  onIcueDataUpdated();
}

// ---------------------------------------------------------------- plugin access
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
  if (pluginStarted) return;
  var p = window.plugins && window.plugins.Sensorsdataprovider;
  if (!p) return;
  startWithPlugin(p);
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
    var n = parseFloat(value);
    if (Number.isFinite(n)) values[id] = n;
    queueRender();
  });
  plugin.sensorUnitsChanged.connect(function (id, units) {
    if (catalog[id]) catalog[id].units = String(units || '');
    queueRender();
  });
  var rebuild = debounce(loadCatalog, 500);
  plugin.sensorAdded.connect(rebuild);
  plugin.sensorRemoved.connect(rebuild);
  loadCatalog();
}

function debounce(fn, ms) {
  var t = null;
  return function () { clearTimeout(t); t = setTimeout(fn, ms); };
}

function loadCatalog() {
  return call('getAllSensorIds').then(function (ids) {
    ids = Array.isArray(ids) ? ids : [];
    return Promise.all(ids.map(function (id) {
      return Promise.all([
        call('getSensorType', [id]),
        call('getSensorKind', [id]),
        call('getSensorName', [id]),
        call('getSensorDeviceName', [id]),
        call('getSensorUnits', [id]),
        call('getSensorValue', [id]),
      ]).then(function (r) {
        var n = parseFloat(r[5]);
        if (Number.isFinite(n)) values[id] = n;
        return { id: id, type: String(r[0] || ''), kind: String(r[1] || ''), name: String(r[2] || ''), device: String(r[3] || ''), units: String(r[4] || '') };
      });
    }));
  }).then(function (list) {
    catalog = {};
    list.forEach(function (s) { catalog[s.id] = s; });
    resolveSlots();
    queueRender();
  });
}

// ---------------------------------------------------------------- auto detection
var CPU_RE = /ryzen|intel|core\s*(\(tm\))?\s*i\d|core\s*ultra|xeon|threadripper|athlon|epyc|\bcpu\b|processor/i;
var GPU_RE = /radeon|geforce|rtx|gtx|nvidia|\barc\b|quadro|\bgpu\b/i;

function isCpu(s) { return CPU_RE.test(s.device) && !GPU_RE.test(s.device); }
function isGpu(s) { return GPU_RE.test(s.device) || /^gpu-/.test(s.kind); }
function isFan(s) { return s.type === 'fan' || s.type === 'pump'; }

function pick(list, scorers) {
  var best = null;
  var bestScore = -Infinity;
  list.forEach(function (s, idx) {
    var score = -idx * 0.001; // keep iCUE order as tie-breaker
    scorers.forEach(function (f) { score += f(s); });
    if (score > bestScore) { bestScore = score; best = s; }
  });
  return best ? best.id : '';
}

function gpuTemps(all) {
  return all.filter(function (s) {
    return s.type === 'temperature' && (isGpu(s) || s.kind === 'gpu-temp') && !/mem/i.test(s.name + ' ' + s.kind);
  });
}

function autoDetect(slot) {
  var all = Object.keys(catalog).map(function (k) { return catalog[k]; });
  switch (slot) {
    case 'cpuTemp':
      return pick(all.filter(function (s) { return s.type === 'temperature' && (isCpu(s) || s.kind === 'cpu-temp' || s.kind === 'package'); }), [
        function (s) { return s.kind === 'package' ? 3 : 0; },
        function (s) { return s.kind === 'cpu-temp' ? 2 : 0; },
        function (s) { return /package|tctl|tdie/i.test(s.name) ? 1 : 0; },
        function (s) { return s.kind === 'core' ? -1 : 0; },
      ]);
    case 'cpuLoad':
      return pick(all.filter(function (s) { return s.type === 'load' && isCpu(s); }), [
        function (s) { return s.kind === 'core' || /core\s*#?\d/i.test(s.name) ? -2 : 0; },
        function (s) { return /total|load$/i.test(s.name) ? 1 : 0; },
      ]);
    case 'cpuFan':
    case 'cpuFan2':
      return pick(all.filter(function (s) { return isFan(s) && !isGpu(s) && (slot === 'cpuFan' || s.id !== resolved.cpuFan); }), [
        function (s) { return /cpu/i.test(s.name) || s.kind === 'cpu-pump' ? 3 : 0; },
        function (s) { return s.type === 'pump' ? 1 : 0; },
      ]);
    case 'cpuTempB':
    case 'cpuTempC':
      // Secondary CPU temperatures (on a Ryzen 5900X: Temp #1 / Temp #2, one per CCD).
      return pick(all.filter(function (s) {
        return s.type === 'temperature' && isCpu(s) && s.id !== resolved.cpuTemp && (slot === 'cpuTempB' || s.id !== resolved.cpuTempB);
      }), [
        function (s) { return /package|tctl|tdie/i.test(s.name) ? -2 : 0; },
      ]);
    case 'gpuTemp':
      // Main GPU temperature = edge. Edge always reads lower than hotspot/junction.
      return pick(gpuTemps(all), [
        function (s) { return /edge/i.test(s.name) ? 5 : 0; },
        function (s) { return /hot\s*spot|junction/i.test(s.name) ? -5 : 0; },
        function (s) { return Number.isFinite(values[s.id]) ? -values[s.id] * 0.01 : 0; },
      ]);
    case 'gpuHot':
      return pick(gpuTemps(all).filter(function (s) { return s.id !== resolved.gpuTemp; }), [
        function (s) { return /hot\s*spot|junction/i.test(s.name) ? 5 : 0; },
        function (s) { return /edge/i.test(s.name) ? -5 : 0; },
        function (s) { return Number.isFinite(values[s.id]) ? values[s.id] * 0.01 : 0; },
      ]);
    case 'gpuLoad':
      return pick(all.filter(function (s) { return s.type === 'load' && (isGpu(s) || s.kind === 'gpu-load'); }), [
        function (s) { return s.kind === 'gpu-load' ? 2 : 0; },
        function (s) { return /memory|frame|video|bus/i.test(s.kind + ' ' + s.name) ? -2 : 0; },
      ]);
    case 'gpuFan':
    case 'gpuFan2':
      return pick(all.filter(function (s) { return isFan(s) && isGpu(s) && (slot === 'gpuFan' || s.id !== resolved.gpuFan); }), [
        function (s) { return s.type === 'fan' ? 1 : 0; },
      ]);
  }
  return '';
}

function resolveSlots() {
  SLOTS.forEach(function (slot) {
    var chosen = prop(slot + 'Sensor', '');
    resolved[slot] = (typeof chosen === 'string' && chosen && catalog[chosen]) ? chosen : autoDetect(slot);
  });
}

// ---------------------------------------------------------------- history sampling
function sampleHistory() {
  var ids = {};
  SLOTS.forEach(function (slot) { if (resolved[slot]) ids[resolved[slot]] = true; });
  extraList().forEach(function (e) { ids[e.sensorId] = true; });
  Object.keys(ids).forEach(function (id) {
    if (!Number.isFinite(values[id])) return;
    var h = history[id] || (history[id] = []);
    h.push(values[id]);
    if (h.length > HISTORY_LEN) h.shift();
  });
  queueRender();
}
setInterval(sampleHistory, SAMPLE_MS);

// ---------------------------------------------------------------- rendering
function queueRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(function () { renderQueued = false; render(); });
}

function extraList() {
  var v = prop('extraSensors', []);
  if (!Array.isArray(v)) return [];
  return v.filter(function (e) { return e && typeof e.sensorId === 'string' && e.sensorId; });
}

function shortDevice(name) {
  return String(name || '')
    .replace(/\(r\)|\(tm\)|®|™/gi, '')
    .replace(/^(amd|intel|nvidia)\s+/i, '')
    .replace(/\s+\d+-core processor$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function tempUnit(id) {
  var u = catalog[id] ? catalog[id].units : '';
  return /f/i.test(u) ? '°F' : '°C';
}

function tempLevel(t, id) {
  if (!Number.isFinite(t)) return '';
  var warn = clampRange(prop('tempWarn', 70), 0, 200, 70);
  var hot = clampRange(prop('tempHot', 85), 0, 200, 85);
  if (tempUnit(id) === '°F') { warn = warn * 9 / 5 + 32; hot = hot * 9 / 5 + 32; }
  return t >= hot ? 'hot' : t >= warn ? 'warn' : '';
}

function fmt(v, decimals) {
  return Number.isFinite(v) ? v.toFixed(decimals || 0) : '--';
}

function sparkPath(h, min, max) {
  if (!h || h.length < 2) return '';
  var span = Math.max(1, max - min);
  var step = 100 / (HISTORY_LEN - 1);
  var start = (HISTORY_LEN - h.length) * step;
  return h.map(function (v, i) {
    var x = start + i * step;
    var y = 30 - ((Math.max(min, Math.min(max, v)) - min) / span) * 28 - 1;
    return (i ? 'L' : 'M') + x.toFixed(2) + ' ' + y.toFixed(2);
  }).join(' ');
}

function ensureCard(node, label) {
  if (node.dataset.built) return;
  node.dataset.built = '1';
  node.innerHTML =
    '<div class="card-head"><span class="chip">' + label + '</span><span class="dev-name"></span></div>' +
    '<div class="card-body">' +
      '<div class="gauge-col">' +
        '<div class="gauge">' +
          '<svg viewBox="0 0 100 100" aria-hidden="true">' +
            '<circle class="gauge-track" cx="50" cy="50" r="42" pathLength="100" />' +
            '<circle class="gauge-fill" cx="50" cy="50" r="42" pathLength="100" />' +
          '</svg>' +
          '<div class="gauge-value"><span class="temp">--</span><span class="unit"></span></div>' +
        '</div>' +
        '<div class="sub-temps"></div>' +
      '</div>' +
      '<div class="stats">' +
        '<div class="stat stat-load"><div class="stat-row"><span class="stat-label" data-es="Carga" data-en="Load">' + L('Carga', 'Load') + '</span><span class="stat-val load-val">--</span></div><div class="bar"><i></i></div></div>' +
        fanRowHtml('fan1') + fanRowHtml('fan2') +
      '</div>' +
    '</div>' +
    '<svg class="spark" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true">' +
      '<path class="spark-load" d="" /><path class="spark-temp" d="" />' +
    '</svg>';
}

var FAN_ICON = '<svg class="fan-ico" viewBox="0 0 24 24"><path d="M12 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2zm.5-9C17 2 17.11 5.57 14.75 6.75c-.99.49-1.43 1.54-1.62 2.47.48.2.9.51 1.22.91 3.7-2 7.68-1.21 7.68 2.37C22 17 18.43 17.11 17.25 14.75c-.5-.99-1.56-1.43-2.49-1.62-.2.49-.51.91-.91 1.23 1.99 3.69 1.2 7.64-2.35 7.64C7 22 6.89 18.42 9.24 17.24c.98-.49 1.42-1.53 1.62-2.45-.49-.2-.92-.52-1.24-.92C5.92 15.85 2 15.07 2 11.5 2 7 5.56 6.89 6.74 9.25c.5.99 1.55 1.42 2.47 1.61.19-.48.51-.9.91-1.22C8.13 5.95 8.92 2 12.5 2z"/></svg>';

function fanRowHtml(cls) {
  return '<div class="stat stat-fan ' + cls + '"><div class="stat-row"><span class="stat-label">' + FAN_ICON +
    '<span class="fan-label">' + L('Ventilador', 'Fan') + '</span></span><span class="stat-val fan-val">--</span></div></div>';
}

function renderFan(node, cls, fanId, label) {
  var row = node.querySelector('.' + cls);
  row.hidden = !fanId;
  if (!fanId) return false;
  var f = values[fanId];
  row.querySelector('.fan-label').textContent = label;
  row.querySelector('.fan-val').innerHTML = fmt(f) + '<small> RPM</small>';
  row.classList.toggle('spinning', Number.isFinite(f) && f > 0);
  return true;
}

// subs: [{ id, label, offset }] — offset raises the warn/hot thresholds (hotspot runs hotter).
function renderSubTemps(node, subs) {
  var box = node.querySelector('.sub-temps');
  subs = subs.filter(function (s) { return s.id; });
  box.hidden = subs.length === 0 || prop('showSubTemps', true) === false;
  if (box.children.length !== subs.length) {
    box.innerHTML = subs.map(function () { return '<span class="sub"><span class="sub-label"></span><span class="sub-val"></span></span>'; }).join('');
  }
  subs.forEach(function (s, i) {
    var el = box.children[i];
    var v = values[s.id];
    var level = tempLevel(Number.isFinite(v) ? v - (s.offset || 0) : v, s.id);
    el.className = 'sub' + (level ? ' ' + level : '');
    el.querySelector('.sub-label').textContent = s.label;
    el.querySelector('.sub-val').textContent = fmt(v) + '°';
  });
}

function sensorLabel(id, fallback) {
  var n = catalog[id] ? catalog[id].name : '';
  return n ? n.replace(/\s*#\s*/, ' ') : fallback;
}

function renderCard(node, label, tempId, loadId, fanIds, subs) {
  ensureCard(node, label);
  renderSubTemps(node, subs || []);
  var fanId = fanIds[0];
  var fan2Id = fanIds[1];
  var dev = (catalog[tempId] || catalog[loadId] || catalog[fanId] || {}).device;
  node.querySelector('.dev-name').textContent = shortDevice(dev) || '';

  var t = values[tempId];
  var level = tempLevel(t, tempId);
  node.classList.toggle('warn', level === 'warn');
  node.classList.toggle('hot', level === 'hot');
  node.querySelector('.temp').textContent = tempId ? fmt(t) : '--';
  node.querySelector('.unit').textContent = tempId ? tempUnit(tempId) : '';
  var frac = Number.isFinite(t) ? Math.max(0, Math.min(1, (t - 20) / 80)) : 0;
  node.querySelector('.gauge-fill').style.strokeDasharray = (frac * 75).toFixed(2) + ' 100';

  var l = values[loadId];
  node.querySelector('.stat-load').hidden = !loadId;
  node.querySelector('.load-val').innerHTML = fmt(l) + '<small>%</small>';
  node.querySelector('.bar i').style.width = (Number.isFinite(l) ? Math.max(0, Math.min(100, l)) : 0) + '%';

  var two = !!(fanId && fan2Id);
  renderFan(node, 'fan1', fanId, two ? L('Vent. 1', 'Fan 1') : L('Ventilador', 'Fan'));
  renderFan(node, 'fan2', fan2Id, two ? L('Vent. 2', 'Fan 2') : L('Ventilador', 'Fan'));
  node.classList.toggle('two-fans', two);

  node.querySelector('.spark-temp').setAttribute('d', sparkPath(history[tempId], 20, 100));
  node.querySelector('.spark-load').setAttribute('d', sparkPath(history[loadId], 0, 100));
}

var extraEls = {};

function renderExtras() {
  var box = $('extras');
  var list = extraList();
  box.hidden = list.length === 0;
  document.body.classList.toggle('has-extras', list.length > 0);
  var seen = {};
  list.forEach(function (e, idx) {
    var key = e.sensorId;
    seen[key] = true;
    var node = extraEls[key];
    if (!node) {
      node = document.createElement('div');
      node.className = 'extra';
      node.innerHTML = '<div class="extra-name"></div><div class="extra-dev"></div><div class="extra-val"><span class="v"></span><span class="u"></span></div>';
      extraEls[key] = node;
    }
    var s = catalog[key] || { name: '?', device: '', units: '', type: '' };
    node.style.setProperty('--item-color', e.color || 'var(--accent-color)');
    node.querySelector('.extra-name').textContent = s.name;
    node.querySelector('.extra-dev').textContent = shortDevice(s.device);
    var v = values[key];
    var decimals = s.type === 'voltage' || s.type === 'current' ? 2 : (s.type === 'power' ? 1 : 0);
    node.querySelector('.v').textContent = fmt(v, decimals);
    node.querySelector('.u').textContent = s.type === 'temperature' ? tempUnit(key) : (s.units ? ' ' + s.units : '');
    if (box.children[idx] !== node) box.insertBefore(node, box.children[idx] || null);
  });
  Object.keys(extraEls).forEach(function (k) {
    if (!seen[k]) { extraEls[k].remove(); delete extraEls[k]; }
  });
}

function render() {
  var msg = $('message');
  if (!plugin) {
    msg.hidden = false;
    msg.textContent = L('Cargando sensores…', 'Loading sensors…');
    return;
  }
  var count = Object.keys(catalog).length;
  if (!count) {
    msg.hidden = false;
    msg.textContent = L('iCUE no encuentra sensores', 'iCUE found no sensors');
    return;
  }
  msg.hidden = true;
  renderCard($('cardCpu'), 'CPU', resolved.cpuTemp, resolved.cpuLoad, [resolved.cpuFan, resolved.cpuFan2], [
    { id: resolved.cpuTempB, label: sensorLabel(resolved.cpuTempB, 'Temp 1') },
    { id: resolved.cpuTempC, label: sensorLabel(resolved.cpuTempC, 'Temp 2') },
  ]);
  renderCard($('cardGpu'), 'GPU', resolved.gpuTemp, resolved.gpuLoad, [resolved.gpuFan, resolved.gpuFan2], [
    { id: resolved.gpuHot, label: 'Hotspot', offset: 15 },
  ]);
  renderExtras();
}

// ---------------------------------------------------------------- browser demo
// Outside iCUE there is no Sensors plugin: fake one so the layout can be tested.
function createMockPlugin() {
  function signal() {
    var fns = [];
    return { connect: function (f) { fns.push(f); }, emit: function () { var a = arguments; fns.forEach(function (f) { f.apply(null, a); }); } };
  }
  var sensors = [
    { id: 'cpu-t', type: 'temperature', kind: 'package', name: 'Package', device: 'AMD Ryzen 9 5900X 12-Core Processor', units: '°C', base: 62, amp: 10 },
    { id: 'cpu-t1', type: 'temperature', kind: 'default', name: 'Temp #1', device: 'AMD Ryzen 9 5900X 12-Core Processor', units: '°C', base: 64, amp: 12 },
    { id: 'cpu-t2', type: 'temperature', kind: 'default', name: 'Temp #2', device: 'AMD Ryzen 9 5900X 12-Core Processor', units: '°C', base: 58, amp: 10 },
    { id: 'cpu-l', type: 'load', kind: 'default', name: 'Load', device: 'AMD Ryzen 9 5900X 12-Core Processor', units: '%', base: 25, amp: 20 },
    { id: 'mb-f1', type: 'fan', kind: 'default', name: 'Fan #1', device: 'Micro-Star International Co., Ltd. B550', units: 'RPM', base: 1550, amp: 150 },
    { id: 'mb-f2', type: 'fan', kind: 'default', name: 'Fan #2', device: 'Micro-Star International Co., Ltd. B550', units: 'RPM', base: 1400, amp: 120 },
    { id: 'gpu-t', type: 'temperature', kind: 'gpu-temp', name: 'Temp #1', device: 'AMD Radeon RX 6750 XT', units: '°C', base: 92, amp: 8 },
    { id: 'gpu-t2', type: 'temperature', kind: 'gpu-temp', name: 'Temp #2', device: 'AMD Radeon RX 6750 XT', units: '°C', base: 72, amp: 6 },
    { id: 'gpu-l', type: 'load', kind: 'gpu-load', name: 'Load', device: 'AMD Radeon RX 6750 XT', units: '%', base: 55, amp: 40 },
    { id: 'gpu-f', type: 'fan', kind: 'default', name: 'Fan', device: 'AMD Radeon RX 6750 XT', units: 'RPM', base: 1150, amp: 300 },
    { id: 'gpu-f2', type: 'fan', kind: 'default', name: 'Fan #2', device: 'AMD Radeon RX 6750 XT', units: 'RPM', base: 1120, amp: 280 },
    { id: 'ram-l', type: 'load', kind: 'memory-load', name: 'Memory', device: 'AMD Radeon RX 6750 XT', units: '%', base: 40, amp: 5 },
  ];
  var p = { asyncResponse: signal(), sensorValueChanged: signal(), sensorUnitsChanged: signal(), sensorAdded: signal(), sensorRemoved: signal() };
  var byId = {};
  sensors.forEach(function (s) { byId[s.id] = s; s.value = s.base; });
  function reply(id, v) { setTimeout(function () { p.asyncResponse.emit(id, v); }, 5); }
  p.getAllSensorIds = function (r) { reply(r, sensors.map(function (s) { return s.id; })); };
  p.getSensorType = function (r, id) { reply(r, byId[id].type); };
  p.getSensorKind = function (r, id) { reply(r, byId[id].kind); };
  p.getSensorName = function (r, id) { reply(r, byId[id].name); };
  p.getSensorDeviceName = function (r, id) { reply(r, byId[id].device); };
  p.getSensorUnits = function (r, id) { reply(r, byId[id].units); };
  p.getSensorValue = function (r, id) { reply(r, String(byId[id].value)); };
  var t = 0;
  setInterval(function () {
    t += 0.15;
    sensors.forEach(function (s, i) {
      s.value = Math.max(0, s.base + s.amp * Math.sin(t + i) + (Math.random() - 0.5) * s.amp * 0.3);
      p.sensorValueChanged.emit(s.id, s.value.toFixed(1));
    });
  }, 1000);
  return p;
}

// ---------------------------------------------------------------- boot
// A single false read of iCUE_initialized is a race, not proof this is a browser.
var bootAttempts = 0;
function bootCheck() {
  if (typeof pluginSensorsdataprovider_initialized !== 'undefined' && pluginSensorsdataprovider_initialized) {
    onPluginReady();
  }
  if (typeof iCUE_initialized !== 'undefined' && iCUE_initialized) {
    onIcueInitialized();
    return;
  }
  if (bootAttempts < 15) { bootAttempts++; setTimeout(bootCheck, 100); return; }
  // Plain browser (development): use fake sensors.
  onIcueDataUpdated();
  startWithPlugin(createMockPlugin());
}
translatePage();
applyStyles();
bootCheck();
