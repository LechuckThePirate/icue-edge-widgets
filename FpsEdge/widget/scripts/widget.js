// FpsEdge: FPS panel for the XENEON EDGE.
// Uses the iCUE FPS plugin (widgetbuilder.fpsdataprovider:Fps:1.0) for FPS and the
// foreground game, and the Sensors plugin for GPU/CPU load and temperature.
// iCUE only reports FPS while a 3D app (Direct3D/Vulkan/OpenGL) is in the
// foreground; outside games the widget shows a summary of the last session.

// iCUE API binding: bare assignment on purpose (see iCUE widget docs).
icueEvents = {
  onDataUpdated: onIcueDataUpdated,
  onICUEInitialized: onIcueInitialized,
};
pluginFpsdataproviderEvents = { onInitialized: onFpsPluginReady };
pluginSensorsdataproviderEvents = { onInitialized: onSensorsPluginReady };

var PAUSE_AFTER_MS = 3000;       // out of the game this long = paused (graph gets a cut)
var SESSION_END_MS = 30 * 60000; // no play for 30 min (or another game) ends the session
var MIN_SAVED_SAMPLES = 30;     // shorter sessions are not saved as "last session"
var MAX_SESSION_SAMPLES = 6 * 3600;
var SAVED_GRAPH_POINTS = 150;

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
  document.body.classList.toggle('no-sys', prop('showSystem', true) === false);
}

function onIcueDataUpdated() { updateLang(); applyStyles(); applySensorChoices(); render(); }
function onIcueInitialized() { onIcueDataUpdated(); }

// ---------------------------------------------------------------- persistence
function storageKey() {
  var id = getIcueProperty('uniqueId');
  return 'fpsedge:' + (id || 'browser');
}
function loadLastSession() {
  try {
    var data = JSON.parse(localStorage.getItem(storageKey()) || '{}');
    return data.lastSession || null;
  } catch (e) { return null; }
}
function saveLastSession(s) {
  try {
    var data = JSON.parse(localStorage.getItem(storageKey()) || '{}');
    data.lastSession = s;
    localStorage.setItem(storageKey(), JSON.stringify(data));
  } catch (e) { /* storage unavailable */ }
}

// The session in progress is also stored, so it survives iCUE reloading the
// widget (changing settings, importing another widget, restarting iCUE).
function saveCurrent() {
  try {
    var data = JSON.parse(localStorage.getItem(storageKey()) || '{}');
    data.current = session ? {
      game: session.game, icon: session.icon, start: session.start, lastSeen: session.lastSeen, cuts: session.cuts,
      samples: session.samples, timeline: session.timeline,
    } : null;
    localStorage.setItem(storageKey(), JSON.stringify(data));
  } catch (e) { /* storage unavailable */ }
}
// A stored session whose game was last seen more than SESSION_END_MS ago ended while the
// widget wasn't running (iCUE or the PC was closed): it is recorded now instead of lost.
function loadCurrent() {
  var data;
  try { data = JSON.parse(localStorage.getItem(storageKey()) || '{}'); } catch (e) { return null; }
  var c = data.current;
  if (!c || !Array.isArray(c.samples)) return null;
  if (Date.now() - c.lastSeen <= SESSION_END_MS) {
    c.paused = true;               // resumes (with a cut) when the game is back in front
    return c;
  }
  if (c.samples.length >= MIN_SAVED_SAMPLES) {
    lastSession = snapshotOf(c);
    saveLastSession(lastSession);
    recordGameSession(lastSession);
  }
  try {
    data = JSON.parse(localStorage.getItem(storageKey()) || '{}');
    data.current = null;
    localStorage.setItem(storageKey(), JSON.stringify(data));
  } catch (e) { /* storage unavailable */ }
  return null;
}

// Per-game lifetime stats (hours played, average FPS), shown in the games library.
// Keyed by the lowercased game name; a session only updates this once it ends.
var MAX_SAVED_GAMES = 60;
function loadGames() {
  try { return JSON.parse(localStorage.getItem(storageKey()) || '{}').games || {}; } catch (e) { return {}; }
}
function saveGames() {
  try {
    var data = JSON.parse(localStorage.getItem(storageKey()) || '{}');
    data.games = games;
    localStorage.setItem(storageKey(), JSON.stringify(data));
  } catch (e) { /* storage unavailable */ }
}
function gameKey(name) { return String(name || '').trim().toLowerCase(); }
function gameAvg(g) { return g.totalSeconds > 0 ? g.sumFps / g.totalSeconds : 0; }
function pruneGames() {
  var keys = Object.keys(games);
  if (keys.length <= MAX_SAVED_GAMES) return;
  keys.sort(function (a, b) { return (games[a].lastPlayed || 0) - (games[b].lastPlayed || 0); });
  while (keys.length > MAX_SAVED_GAMES) { delete games[keys.shift()]; }
}
// Returns a game's stats with one more session (a snapshot, see snapshotOf) folded in.
// g is left untouched, so this also serves to preview the session still in progress.
function foldSession(g, snap) {
  var out = g ? {
    name: g.name, icon: g.icon, totalSeconds: g.totalSeconds, sumFps: g.sumFps, sessions: g.sessions,
    bestAvg: g.bestAvg, lastPlayed: g.lastPlayed, recent: g.recent.slice(),
  } : { name: snap.game, icon: '', totalSeconds: 0, sumFps: 0, sessions: 0, bestAvg: 0, lastPlayed: 0, recent: [] };
  out.name = snap.game;
  if (snap.icon) out.icon = snap.icon;
  var secs = (snap.played || 0) / 1000;
  out.totalSeconds += secs;
  out.sumFps += (snap.avg || 0) * secs;
  out.sessions += 1;
  if (snap.avg > out.bestAvg) out.bestAvg = snap.avg;
  out.lastPlayed = snap.end;
  out.recent.push({ end: snap.end, avg: snap.avg });
  if (out.recent.length > 20) out.recent.shift();
  return out;
}
function recordGameSession(snap) {
  var key = gameKey(snap.game);
  if (!key) return;
  games[key] = foldSession(games[key], snap);
  pruneGames();
  saveGames();
}
// What the library shows: the saved stats plus the session in progress (or paused),
// which only gets saved into them when it ends.
function libraryGames() {
  var key = session && session.samples.length >= MIN_SAVED_SAMPLES ? gameKey(session.game) : '';
  if (!key) return games;
  var view = {};
  Object.keys(games).forEach(function (k) { view[k] = games[k]; });
  view[key] = foldSession(games[key], snapshotOf(session));
  return view;
}

// ---------------------------------------------------------------- FPS state
var fpsPlugin = null;
var curFps = 0;
var available = false;
var processName = '';
var lastSession = loadLastSession();
var games = loadGames();      // key -> { name, icon, totalSeconds, sumFps, sessions, bestAvg, lastPlayed, recent }
var session = loadCurrent();  // { game, icon, start, samples: [], timeline: [], lastSeen, cuts, paused }
// Upgrading from a version with no games library yet: seed it with the last session, so the
// first visit to "Games" isn't empty. Not when that snapshot is of the session still going
// on (it is saved periodically): that one gets recorded when it ends.
if (!Object.keys(games).length && lastSession && !(session && session.start === lastSession.start)) {
  recordGameSession(lastSession);
}

// ---------------------------------------------------------------- view (live vs. games library)
// "main" is the live/paused/last-session hero (as before). "library" lists every game
// played with its hours and average FPS; "detail" drills into one game. Entering an
// actual game session always forces the view back to "main".
var viewMode = 'main';         // 'main' | 'library' | 'detail'
var detailKey = '';

function onFpsPluginReady() {
  var p = window.plugins && window.plugins.Fpsdataprovider;
  if (p) startFps(p);
}

var fpsStarted = false;
function startFps(p) {
  if (fpsStarted) return;
  fpsStarted = true;
  fpsPlugin = p;
  var pending = {};
  var next = 1;
  p.asyncResponse.connect(function (id, value) { var cb = pending[id]; if (cb) { delete pending[id]; cb(value); } });
  function ask(method, cb) { var id = next++; pending[id] = cb; p[method](id); }
  // iCUE data is only used while the PresentMon measurement is not available.
  p.fpsUpdated.connect(function (fps) { if (!pmFresh()) curFps = Number(fps) || 0; });
  p.fpsAvailabilityChanged.connect(function (av) {
    if (pmFresh()) return;
    if (av && !available) startWarmup();
    available = !!av;
    render();
  });
  p.processChanged.connect(function (name) {
    if (pmFresh()) return;
    name = String(name || '');
    if (name !== processName) startWarmup();
    processName = name;
    render();
  });
  ask('getFpsAvailable', function (v) { if (pmFresh()) return; available = !!v; if (available) startWarmup(); render(); });
  ask('getCurrentFps', function (v) { if (!pmFresh()) curFps = Number(v) || 0; });
  ask('getCurrentProcess', function (v) { if (!pmFresh()) { processName = String(v || ''); render(); } });
}

// ---------------------------------------------------------------- PresentMon FPS (SystemEdge bridge)
// iCUE reports the desktop refresh rate for borderless-windowed games with
// FreeSync (e.g. 121 while the game draws 103). The SystemEdge bridge measures the
// frames the foreground app really presents with Intel PresentMon and sends them
// once per second; when that feed is alive it replaces iCUE's numbers.
// ?port=NNNN in the page URL is only for development previews in a browser.
var PM_PORT = (location.search.match(/[?&]port=([0-9]+)/) || [])[1] || '47824';
var PM_URL = 'ws://127.0.0.1:' + PM_PORT;
var PM_HTTP = 'http://127.0.0.1:' + PM_PORT;
var pm = null;              // last {pid, exe, name, fps, measuring, ts, icon}
var pmReceivedAt = 0;
var pmLastPositive = 0;
var PM_HOLD_MS = 2500;      // an empty reading shorter than this does not pause the game
var curIcon = '';           // icon URL of the current foreground game (from the bridge), or ''
function pmFresh() { return pm && pm.measuring && Date.now() - pmReceivedAt < 2500; }

function connectPm() {
  var sock;
  try { sock = new WebSocket(PM_URL); } catch (e) { setTimeout(connectPm, 5000); return; }
  sock.onmessage = function (ev) {
    var msg;
    try { msg = JSON.parse(ev.data); } catch (e) { return; }
    if (msg && msg.type === 'lang') { if (setWindowsLanguage(msg.lang)) render(); return; }
    if (!msg || msg.type !== 'fps' || !msg.data) return;
    var d = msg.data;
    pmReceivedAt = Date.now();
    pm = d;
    if (!d.measuring) return;
    var now = Date.now();
    var name = String(d.name || d.exe || '');
    var fps = Number(d.fps) || 0;
    if (name !== processName) { processName = name; pmLastPositive = 0; curIcon = ''; startWarmup(); }
    if (d.icon) curIcon = PM_HTTP + String(d.icon);
    if (fps > 0) {
      // coming back after a real pause (not a one-off empty reading): warm up again
      if (!available && now - pmLastPositive > PM_HOLD_MS) startWarmup();
      pmLastPositive = now;
      available = true;
      curFps = fps;
    } else if (now - pmLastPositive > PM_HOLD_MS) {
      available = false;                 // really stopped drawing (alt-tab, menu, minimised)
      curFps = 0;
    }
    // else: a single empty second while playing; keep the last value
  };
  sock.onclose = function () { setTimeout(connectPm, 5000); };
  sock.onerror = function () {};
}
connectPm();

// When a game window becomes active again iCUE's first readings are bogus
// (typically 1 FPS) because it has not measured enough frames yet. Readings
// during this warm-up window are ignored.
var WARMUP_MS = 3000;
var warmUntil = 0;
function startWarmup() { warmUntil = Date.now() + WARMUP_MS; }
function warming() { return Date.now() < warmUntil; }

// A reading this far below the session average (e.g. 1-2 FPS in a 80 FPS game)
// is a measurement glitch, not a real frame drop.
function isGlitch(fps) {
  if (!session || session.samples.length < 10) return fps <= 1;
  var st = statsOf(session.samples);
  return st.avg > 20 && fps <= Math.max(2, st.avg * 0.05);
}

// Apps that draw with the GPU (so iCUE reports FPS for them) but are not games:
// browsers, Electron apps, launchers... While one of them is in front the game
// session is paused instead of being replaced. Matched against iCUE's process
// name (the exe's file description), whole name or first words.
var NOT_GAMES = [
  'claude', 'google chrome', 'chrome', 'microsoft edge', 'msedge', 'firefox', 'opera', 'brave', 'vivaldi',
  'discord', 'telegram', 'whatsapp', 'microsoft teams', 'teams', 'outlook', 'spotify', 'youtube music',
  'explorador de windows', 'windows explorer', 'explorer', 'icue', 'corsair', 'steam', 'steam client webhelper',
  'battle.net', 'blizzard battle.net', 'epic games launcher', 'curseforge', 'overwolf', 'wago', 'wago app', 'zygor',
  'visual studio code', 'code', 'cursor', 'rider', 'visual studio', 'antigravity', 'windows terminal', 'terminal',
  'windows powershell', 'powershell', 'obs', 'obs studio', 'plex', 'vlc media player', 'potplayer', 'media player',
  'amd software', 'radeon software', 'nvidia', 'configuración', 'settings', 'fotos', 'photos', 'capcut', 'xbox',
];

function ignoredList() {
  var extra = String(prop('ignoreApps', '') || '').split(',').map(function (s) { return s.trim().toLowerCase(); });
  return NOT_GAMES.concat(extra.filter(Boolean));
}

function isIgnored(name) {
  var n = String(name || '').trim().toLowerCase();
  if (!n) return false;
  return ignoredList().some(function (x) { return n === x || n.indexOf(x + ' ') === 0 || n.indexOf(x + ':') === 0; });
}

function isPlaying() {
  return available && curFps > 0 && !warming() && !isGlitch(curFps) && !isIgnored(processName);
}

// Another game only replaces the current session after being in front this long,
// so briefly focusing some other 3D app does not wipe the session.
var SWITCH_AFTER_MS = 10000;
var switchCandidate = null;       // { game, since }

// A session is one game. Leaving the game (alt-tab, menus outside the game window,
// a short break) only pauses it: coming back to the same game resumes the same
// session and marks the cut in the graph with a gap (null in the timeline).
// The session ends when a different game is played or after SESSION_END_MS idle.
function tick() {
  var now = Date.now();
  var playing = isPlaying();
  if (playing && viewMode !== 'main') viewMode = 'main';   // browsing stats never hides a live game
  if (session && available && (warming() || isGlitch(curFps))) {
    session.lastSeen = now;              // still in the game: keep the session alive
  }
  if (playing && session && session.game !== (processName || L('Juego', 'Game'))) {
    var other = processName || L('Juego', 'Game');
    if (!switchCandidate || switchCandidate.game !== other) switchCandidate = { game: other, since: now };
    if (now - switchCandidate.since < SWITCH_AFTER_MS) playing = false;   // not yet: treat as away
    else endSession();
  } else if (playing) {
    switchCandidate = null;
  }
  if (playing) {
    var game = processName || L('Juego', 'Game');
    switchCandidate = null;
    if (!session) {
      session = { game: game, icon: curIcon, start: now, samples: [], timeline: [], lastSeen: now, cuts: 0 };
    } else if (session.paused) {
      session.timeline.push(null);       // mark the cut
      session.cuts++;
    }
    session.paused = false;
    session.lastSeen = now;
    if (curIcon) session.icon = curIcon;
    if (session.samples.length < MAX_SESSION_SAMPLES) {
      session.samples.push(curFps);
      session.timeline.push(curFps);
    }
    if (session.samples.length % 60 === 0) saveSnapshot();
    if (session.samples.length % 15 === 0) saveCurrent();
  } else if (session) {
    if (!session.paused && now - session.lastSeen > PAUSE_AFTER_MS) {
      session.paused = true;
      saveSnapshot();
      saveCurrent();
    }
    if (now - session.lastSeen > SESSION_END_MS) endSession();
  }
  render();
}
setInterval(tick, 1000);

function snapshotOf(s) {
  var st = statsOf(s.samples);
  return {
    game: s.game,
    icon: s.icon || '',
    start: s.start,
    end: s.lastSeen,
    played: s.samples.length * 1000,
    cuts: s.cuts,
    avg: st.avg, min: st.min, max: st.max, low: st.low,
    graph: downsample(s.timeline, SAVED_GRAPH_POINTS),
  };
}

// Keeps the last session safe even if iCUE or the PC is closed mid-session.
function saveSnapshot() {
  if (!session || session.samples.length < MIN_SAVED_SAMPLES) return;
  lastSession = snapshotOf(session);
  saveLastSession(lastSession);
}

function endSession() {
  if (!session) return;
  if (session.samples.length >= MIN_SAVED_SAMPLES) recordGameSession(snapshotOf(session));
  saveSnapshot();
  session = null;
  saveCurrent();
}

function statsOf(samples) {
  if (!samples.length) return null;
  var sorted = samples.slice().sort(function (a, b) { return a - b; });
  var sum = 0;
  for (var i = 0; i < samples.length; i++) sum += samples[i];
  return {
    avg: sum / samples.length,
    min: sorted[0],
    max: sorted[sorted.length - 1],
    // 1 % low over one-second samples: the FPS of the worst 1 % of seconds.
    low: sorted[Math.floor(sorted.length * 0.01)],
  };
}

// Averages a timeline into about n points, keeping the cuts (nulls).
function downsample(arr, n) {
  if (arr.length <= n) return arr.slice();
  var out = [];
  var step = arr.length / n;
  for (var i = 0; i < n; i++) {
    var a = Math.floor(i * step), b = Math.max(a + 1, Math.floor((i + 1) * step));
    var s = 0, c = 0, cut = false;
    for (var k = a; k < b; k++) {
      if (arr[k] === null) cut = true; else { s += arr[k]; c++; }
    }
    if (cut && out.length && out[out.length - 1] !== null) out.push(null);
    if (c) out.push(s / c);
  }
  return out;
}

// ---------------------------------------------------------------- sensors (GPU / CPU)
var sensors = { gpuLoad: '', gpuTemp: '', cpuLoad: '', cpuTemp: '' };
var sensorValues = {};
var GPU_RE = /radeon|geforce|rtx|gtx|nvidia|\barc\b|quadro|\bgpu\b/i;
var CPU_RE = /ryzen|intel|core\s*(\(tm\))?\s*i\d|core\s*ultra|xeon|threadripper|athlon|\bcpu\b|processor/i;

function onSensorsPluginReady() {
  var p = window.plugins && window.plugins.Sensorsdataprovider;
  if (p) startSensors(p);
}

var sensorsStarted = false;
function startSensors(p) {
  if (sensorsStarted) return;
  sensorsStarted = true;
  var pending = {};
  var next = 1;
  p.asyncResponse.connect(function (id, value) { var cb = pending[id]; if (cb) { delete pending[id]; cb(value); } });
  function ask(method, args) {
    return new Promise(function (resolve) {
      var id = next++;
      var t = setTimeout(function () { delete pending[id]; resolve(undefined); }, 5000);
      pending[id] = function (v) { clearTimeout(t); resolve(v); };
      p[method].apply(p, [id].concat(args || []));
    });
  }
  p.sensorValueChanged.connect(function (id, value) {
    var n = parseFloat(value);
    if (Number.isFinite(n)) sensorValues[id] = n;
  });
  ask('getAllSensorIds').then(function (ids) {
    ids = Array.isArray(ids) ? ids : [];
    return Promise.all(ids.map(function (id) {
      return Promise.all([ask('getSensorType', [id]), ask('getSensorKind', [id]), ask('getSensorName', [id]), ask('getSensorDeviceName', [id]), ask('getSensorValue', [id])])
        .then(function (r) {
          var v = parseFloat(r[4]);
          if (Number.isFinite(v)) sensorValues[id] = v;
          return { id: id, type: String(r[0] || ''), kind: String(r[1] || ''), name: String(r[2] || ''), device: String(r[3] || '') };
        });
    }));
  }).then(pickSensors);
}

function pickSensors(list) {
  function best(filter, score) {
    var b = null, bs = -Infinity;
    list.filter(filter).forEach(function (s, i) { var sc = score(s) - i * 0.001; if (sc > bs) { bs = sc; b = s; } });
    return b ? b.id : '';
  }
  var isGpu = function (s) { return GPU_RE.test(s.device) || /^gpu-/.test(s.kind); };
  var isCpu = function (s) { return CPU_RE.test(s.device) && !GPU_RE.test(s.device); };
  sensors.gpuLoad = best(function (s) { return s.type === 'load' && isGpu(s); }, function (s) {
    return (s.kind === 'gpu-load' ? 2 : 0) - (/memory|frame|video|bus/i.test(s.kind + ' ' + s.name) ? 3 : 0);
  });
  // Edge temperature: on Radeon cards the lower of the GPU temperatures (the other one is the hotspot).
  sensors.gpuTemp = best(function (s) { return s.type === 'temperature' && isGpu(s) && !/mem/i.test(s.name + s.kind); }, function (s) {
    return (/edge/i.test(s.name) ? 5 : 0) - (/hot\s*spot|junction/i.test(s.name) ? 5 : 0) - (sensorValues[s.id] || 0) * 0.01;
  });
  sensors.cpuLoad = best(function (s) { return s.type === 'load' && isCpu(s); }, function (s) {
    return /core\s*#?\d/i.test(s.name) || s.kind === 'core' ? -2 : 0;
  });
  sensors.cpuTemp = best(function (s) { return s.type === 'temperature' && (isCpu(s) || s.kind === 'package'); }, function (s) {
    return (s.kind === 'package' ? 3 : 0) + (/package|tctl|tdie/i.test(s.name) ? 1 : 0);
  });
  autoSensors = { gpuLoad: sensors.gpuLoad, gpuTemp: sensors.gpuTemp, cpuLoad: sensors.cpuLoad, cpuTemp: sensors.cpuTemp };
  knownSensors = {};
  list.forEach(function (s) { knownSensors[s.id] = true; });
  applySensorChoices();
}

// The user's choice in iCUE settings wins; an empty choice means automatic.
var autoSensors = null;
var knownSensors = {};
var SENSOR_PROPS = { gpuLoad: 'gpuLoadSensor', gpuTemp: 'gpuTempSensor', cpuLoad: 'cpuLoadSensor', cpuTemp: 'cpuTempSensor' };
function applySensorChoices() {
  if (!autoSensors) return;
  Object.keys(SENSOR_PROPS).forEach(function (k) {
    var chosen = prop(SENSOR_PROPS[k], '');
    sensors[k] = (typeof chosen === 'string' && chosen && knownSensors[chosen]) ? chosen : autoSensors[k];
  });
  render();
}

// ---------------------------------------------------------------- rendering
function fmtDuration(ms) {
  var s = Math.max(0, Math.round(ms / 1000));
  var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  if (h) return h + ' h ' + m + ' min';
  if (m) return m + ' min ' + (sec < 10 ? '0' : '') + sec + ' s';
  return sec + ' s';
}

// Compact total playtime for a game tile ("12 h", "3.5 h", "40 min"): fmtDuration's
// own format ("12 h 30 min") is too wide for the small tiles in the games library.
function fmtHoursShort(ms) {
  var h = ms / 3600000;
  if (h >= 10) return Math.round(h) + ' h';
  if (h >= 1) return (Math.round(h * 10) / 10) + ' h';
  return Math.round(ms / 60000) + ' ' + L('min', 'min');
}

function fmtAgo(ts) {
  var m = Math.round((Date.now() - ts) / 60000);
  if (m < 1) return L('ahora mismo', 'just now');
  if (m < 60) return L('hace ' + m + ' min', m + ' min ago');
  var h = Math.round(m / 60);
  if (h < 24) return L('hace ' + h + ' h', h + ' h ago');
  return L('hace ' + Math.round(h / 24) + ' d', Math.round(h / 24) + ' d ago');
}

function levelOf(fps) {
  var target = clampRange(prop('fpsTarget', 60), 1, 1000, 60);
  if (!Number.isFinite(fps) || fps <= 0) return 'none';
  if (fps >= target * 0.98) return 'good';
  if (fps >= target * 0.75) return 'warn';
  return 'bad';
}

function setText(id, v) { var e = $(id); if (e.textContent !== v) e.textContent = v; }

// series: FPS values with null where the game was left (a cut).
function drawGraph(series, slots) {
  var target = clampRange(prop('fpsTarget', 60), 1, 1000, 60);
  // a cut at the very start of the visible window carries no information
  while (series.length && series[0] === null) series = series.slice(1);
  var values = series.filter(function (v) { return v !== null; });
  var top = 1;
  values.forEach(function (v) { if (v > top) top = v; });
  top = Math.max(top * 1.12, target * 1.15);
  var y = function (v) { return 40 - (Math.max(0, v) / top) * 38 - 1; };
  var n = Math.max(slots, series.length);
  var step = 100 / Math.max(1, n - 1);
  var start = (n - series.length) * step;
  var line = '', area = '', cuts = '';
  var seg = [];
  function flush() {
    if (seg.length > 1) {
      line += seg.map(function (p, i) { return (i ? 'L' : 'M') + p[0].toFixed(2) + ' ' + p[1].toFixed(2); }).join(' ') + ' ';
      area += 'M' + seg[0][0].toFixed(2) + ' 40 ' + seg.map(function (p) { return 'L' + p[0].toFixed(2) + ' ' + p[1].toFixed(2); }).join(' ') +
        ' L' + seg[seg.length - 1][0].toFixed(2) + ' 40 Z ';
    }
    seg = [];
  }
  series.forEach(function (v, i) {
    var x = start + i * step;
    if (v === null) {
      flush();
      cuts += 'M' + x.toFixed(2) + ' 0 L' + x.toFixed(2) + ' 40 ';
    } else {
      seg.push([x, y(v)]);
    }
  });
  flush();
  $('gLine').setAttribute('d', line);
  $('gArea').setAttribute('d', area);
  $('gCuts').setAttribute('d', cuts);
  var ty = y(target).toFixed(2);
  $('gTarget').setAttribute('y1', ty);
  $('gTarget').setAttribute('y2', ty);
  var st = values.length ? statsOf(values) : null;
  var ay = st ? y(st.avg).toFixed(2) : '-10';
  $('gAvg').setAttribute('y1', ay);
  $('gAvg').setAttribute('y2', ay);
  $('gAvg').style.display = st ? '' : 'none';
  setText('gMax', Math.round(top) + '');
  var tl = $('gTargetLabel');
  tl.textContent = target + '';
  tl.style.top = (Number(ty) / 40 * 100) + '%';
}

function renderStats(st) {
  setText('sAvg', st ? Math.round(st.avg) + '' : '--');
  setText('sLow', st ? Math.round(st.low) + '' : '--');
  setText('sMin', st ? Math.round(st.min) + '' : '--');
  setText('sMax', st ? Math.round(st.max) + '' : '--');
  ['sAvg', 'sLow', 'sMin'].forEach(function (id) {
    var v = st ? (id === 'sAvg' ? st.avg : id === 'sLow' ? st.low : st.min) : NaN;
    $(id).dataset.level = levelOf(v);
  });
}

function renderSystem() {
  function val(id) { return id && Number.isFinite(sensorValues[id]) ? sensorValues[id] : NaN; }
  var gl = val(sensors.gpuLoad), gt = val(sensors.gpuTemp), cl = val(sensors.cpuLoad), ct = val(sensors.cpuTemp);
  setText('gpuLoad', Number.isFinite(gl) ? Math.round(gl) + '%' : '--');
  setText('gpuTemp', Number.isFinite(gt) ? Math.round(gt) + '°' : '');
  setText('cpuLoad', Number.isFinite(cl) ? Math.round(cl) + '%' : '--');
  setText('cpuTemp', Number.isFinite(ct) ? Math.round(ct) + '°' : '');
}

function render() {
  var body = document.body;
  body.dataset.view = viewMode;
  $('libraryView').setAttribute('aria-hidden', viewMode === 'library' ? 'false' : 'true');
  $('detailView').setAttribute('aria-hidden', viewMode === 'detail' ? 'false' : 'true');
  var playing = !!session && isPlaying();
  var paused = !!session && !playing;
  var showLast = !session && lastSession && prop('showLastSession', true) !== false;
  body.dataset.mode = playing ? 'live' : paused ? 'paused' : showLast ? 'last' : 'idle';

  if (session) {
    var level = playing ? levelOf(curFps) : 'none';
    body.dataset.level = level;
    setText('gameName', session.game);
    var sst = statsOf(session.samples);
    setText('fpsNum', playing ? String(Math.round(curFps)) : (sst ? String(Math.round(sst.avg)) : '0'));
    var played = fmtDuration(session.samples.length * 1000);
    setText('heroSub', playing ? L('En partida · ', 'Playing · ') + played
      : (available ? L('Volviendo al juego…', 'Back to the game…')
        : L('En pausa · media · ' + played + ' jugado', 'Paused · average · ' + played + ' played')));
    var keep = Math.round(clampRange(prop('graphSeconds', 120), 30, 300, 120));
    drawGraph(session.timeline.slice(-keep), keep);
    renderStats(statsOf(session.samples));
  } else if (showLast) {
    body.dataset.level = levelOf(lastSession.avg);
    setText('gameName', lastSession.game);
    setText('fpsNum', String(Math.round(lastSession.avg)));
    var lastPlayed = fmtDuration(lastSession.played || (lastSession.end - lastSession.start));
    setText('heroSub', L('Última partida · media · ' + lastPlayed + ' jugado · ', 'Last session · average · ' + lastPlayed + ' played · ') +
      fmtAgo(lastSession.end));
    drawGraph(lastSession.graph || [], (lastSession.graph || []).length);
    renderStats(lastSession);
  } else {
    body.dataset.level = 'none';
    setText('gameName', L('Abre un juego para ver los FPS', 'Open a game to see its FPS'));
    setText('fpsNum', '--');
    setText('heroSub', processName ? L('En primer plano: ', 'In front: ') + processName : '');
    drawGraph([], 60);
    renderStats(null);
  }
  renderSystem();
}

// ---------------------------------------------------------------- games library / detail
function escapeHtml(s) {
  return String(s || '').replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
// A rounded tile with the game's own icon, or its initial letter when there is none yet
// (no bridge, or the icon is still being extracted in the background).
function iconHtml(g, cls) {
  if (g.icon) return '<div class="' + cls + '"><img src="' + g.icon + '" alt="" /></div>';
  return '<div class="' + cls + '">' + escapeHtml((g.name || '?').charAt(0).toUpperCase()) + '</div>';
}
function statCard(label, val) {
  return '<div class="stat"><span class="stat-label">' + escapeHtml(label) + '</span><span class="stat-val">' + escapeHtml(val) + '</span></div>';
}
function trendHtml(recent) {
  if (!recent || recent.length < 2) return '';
  var max = 1;
  recent.forEach(function (r) { if (r.avg > max) max = r.avg; });
  var bars = recent.map(function (r) {
    var h = Math.max(4, Math.round((r.avg / max) * 100));
    return '<div class="trend-bar" data-level="' + levelOf(r.avg) + '" style="height:' + h + '%"></div>';
  }).join('');
  return '<div class="stat-label">' + L('Últimas partidas', 'Recent sessions') + '</div><div class="trend">' + bars + '</div>';
}

// Rebuilds the games grid. Called when the library is opened, not on every tick
// (live play always switches back to the main view anyway).
function renderLibrary() {
  var grid = $('gameGrid');
  var all = libraryGames();
  var keys = Object.keys(all);
  keys.sort(function (a, b) { return (all[b].lastPlayed || 0) - (all[a].lastPlayed || 0); });
  $('libraryEmpty').style.display = keys.length ? 'none' : '';
  grid.innerHTML = keys.map(function (key) {
    var g = all[key];
    return '<div class="game-tile" data-key="' + escapeHtml(key) + '">' + iconHtml(g, 'tile-icon') +
      '<span class="tile-name">' + escapeHtml(g.name) + '</span>' +
      '<span class="tile-meta">' + escapeHtml(fmtHoursShort(g.totalSeconds * 1000)) +
      ' · <span class="fps-chip" data-level="' + levelOf(gameAvg(g)) + '">' + Math.round(gameAvg(g)) + ' FPS</span></span></div>';
  }).join('');
}

function renderDetail() {
  var g = libraryGames()[detailKey];
  if (!g) { viewMode = 'library'; renderLibrary(); return; }
  setText('detailName', g.name);
  var avg = gameAvg(g);
  $('detailBody').innerHTML =
    '<div class="detail-hero">' + iconHtml(g, 'detail-icon') +
      '<div><span class="detail-fps" data-level="' + levelOf(avg) + '">' + Math.round(avg) + '</span>' +
      '<span class="fps-unit">FPS</span><div class="stat-label">' + L('de media', 'average') + '</div></div></div>' +
    '<div class="detail-stats">' +
      statCard(L('Jugado', 'Played'), fmtDuration(g.totalSeconds * 1000)) +
      statCard(L('Partidas', 'Sessions'), String(g.sessions)) +
      statCard(L('Mejor media', 'Best average'), Math.round(g.bestAvg) + ' FPS') +
      statCard(L('Última vez', 'Last played'), fmtAgo(g.lastPlayed)) +
    '</div>' + trendHtml(g.recent);
}

// ---------------------------------------------------------------- browser demo
function signal() {
  var fns = [];
  return { connect: function (f) { fns.push(f); }, emit: function () { var a = arguments; fns.forEach(function (f) { f.apply(null, a); }); } };
}
function createMockFps() {
  var p = { asyncResponse: signal(), fpsUpdated: signal(), fpsAvailabilityChanged: signal(), processChanged: signal() };
  var t = 0, on = true;
  function reply(id, v) { setTimeout(function () { p.asyncResponse.emit(id, v); }, 5); }
  p.getFpsAvailable = function (r) { reply(r, on); };
  p.getCurrentFps = function (r) { reply(r, 82); };
  p.getCurrentProcess = function (r) { reply(r, 'World of Warcraft'); };
  setInterval(function () {
    t++;
    var cycle = t % 50;                 // 30 s playing, 20 s alt-tabbed to Discord
    var nowOn = cycle < 30;
    if (nowOn !== on) {
      on = nowOn;
      p.processChanged.emit(on ? 'World of Warcraft' : 'Discord');
      p.fpsAvailabilityChanged.emit(on);
      if (on) { p.fpsUpdated.emit(1); return; }   // iCUE's bogus first reading
    }
    if (on) {
      var dip = (t % 17 === 0) ? -35 : 0;
      p.fpsUpdated.emit(Math.max(5, Math.round(78 + 14 * Math.sin(t / 6) + (Math.random() - 0.5) * 10 + dip)));
    }
  }, 1000);
  return p;
}
function createMockSensors() {
  var s = {
    gl: ['load', 'gpu-load', 'Load', 'AMD Radeon RX 6750 XT', 62], gt: ['temperature', 'gpu-temp', 'Temp #2', 'AMD Radeon RX 6750 XT', 64],
    gh: ['temperature', 'gpu-temp', 'Temp #1', 'AMD Radeon RX 6750 XT', 82], cl: ['load', 'default', 'Load', 'AMD Ryzen 9 5900X 12-Core Processor', 24],
    ct: ['temperature', 'package', 'Package', 'AMD Ryzen 9 5900X 12-Core Processor', 70],
  };
  var p = { asyncResponse: signal(), sensorValueChanged: signal() };
  function reply(id, v) { setTimeout(function () { p.asyncResponse.emit(id, v); }, 5); }
  p.getAllSensorIds = function (r) { reply(r, Object.keys(s)); };
  p.getSensorType = function (r, id) { reply(r, s[id][0]); };
  p.getSensorKind = function (r, id) { reply(r, s[id][1]); };
  p.getSensorName = function (r, id) { reply(r, s[id][2]); };
  p.getSensorDeviceName = function (r, id) { reply(r, s[id][3]); };
  p.getSensorValue = function (r, id) { reply(r, String(s[id][4])); };
  setInterval(function () {
    Object.keys(s).forEach(function (id) { p.sensorValueChanged.emit(id, String(s[id][4] + (Math.random() - 0.5) * 6)); });
  }, 1000);
  return p;
}

// ---------------------------------------------------------------- boot
var bootAttempts = 0;
function bootCheck() {
  if (typeof pluginFpsdataprovider_initialized !== 'undefined' && pluginFpsdataprovider_initialized) onFpsPluginReady();
  if (typeof pluginSensorsdataprovider_initialized !== 'undefined' && pluginSensorsdataprovider_initialized) onSensorsPluginReady();
  if (typeof iCUE_initialized !== 'undefined' && iCUE_initialized) { onIcueInitialized(); return; }
  if (bootAttempts < 15) { bootAttempts++; setTimeout(bootCheck, 100); return; }
  onIcueInitialized();                   // plain browser (development)
  startFps(createMockFps());
  startSensors(createMockSensors());
}
// ---------------------------------------------------------------- view navigation
// Delegated on document (not bound to the buttons themselves): fires correctly however
// and whenever the touch/click arrives at the element, rather than depending on each
// button already existing in the DOM at the moment this script attaches listeners.
function hasAncestorId(el, id) {
  while (el) { if (el.id === id) return true; el = el.parentElement; }
  return false;
}
function ancestorWithClass(el, cls) {
  while (el) { if (el.classList && el.classList.contains(cls)) return el; el = el.parentElement; }
  return null;
}
document.addEventListener('click', function (ev) {
  var t = ev.target;
  var tile;
  if (hasAncestorId(t, 'homeBtn')) {
    if (viewMode === 'main') { viewMode = 'library'; renderLibrary(); } else { viewMode = 'main'; }
    render();
  } else if (hasAncestorId(t, 'libraryCloseBtn')) {
    viewMode = 'main';
    render();
  } else if (hasAncestorId(t, 'backBtn')) {
    viewMode = 'library';
    renderLibrary();
    render();
  } else if ((tile = ancestorWithClass(t, 'game-tile'))) {
    detailKey = tile.dataset.key;
    viewMode = 'detail';
    renderDetail();
    render();
  }
});

applyStyles();
render();
translatePage();
bootCheck();
