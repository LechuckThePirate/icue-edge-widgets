// MixerEdge Chrome apps: lists the Chrome apps that run in their own window (installed
// web apps such as YouTube Music) and gives each one its own volume and mute in the
// MixerEdge widget. Windows only sees one audio session for all of Chrome, so volume
// is applied inside the pages (volume-agent.js): app windows get their app's volume and
// normal tabs get the "Google Chrome" row's volume, while the bridge keeps Chrome's
// Windows volume at 100 %. That way the Chrome row no longer turns the apps down too.
// Talks to the MixerEdge bridge on ws://127.0.0.1:47825.
const BRIDGE_URL = 'ws://127.0.0.1:47825';
const VERSION = chrome.runtime.getManifest().version;
const RETRY_MS = 3000;
const CHROME = 'chrome.exe';     // settings key of the normal tabs (the Google Chrome row)

let ws = null;
let wsOpen = false;
let retryTimer = null;
let scanTimer = null;
let apps = new Map();          // key -> { key, origin, url, tabs: [], audible }
let normalTabs = [];           // http(s) tabs outside app windows
let otherAudible = false;      // a normal Chrome tab is making sound
let settings = null;           // key -> { vol, mute }   (chrome.storage.local)
let meta = null;               // key -> { name, icon }  (chrome.storage.local)
const known = new Set();       // tab ids already prepared
const iconsSent = new Set();   // keys whose icon this bridge connection already has
const describing = new Set();

// ------------------------------------------------------------ storage
async function load() {
  if (settings && meta) return;
  const s = await chrome.storage.local.get(['settings', 'meta']);
  settings = s.settings || {};
  meta = s.meta || {};
}
const save = () => chrome.storage.local.set({ settings, meta });
const conf = (key) => settings[key] || { vol: 1, mute: false };
const factorOf = (key) => (conf(key).mute ? 0 : conf(key).vol);

// ------------------------------------------------------------ windows and tabs
function originOf(url) {
  try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.origin : ''; } catch { return ''; }
}

async function scan() {
  await load();
  const wins = await chrome.windows.getAll({ populate: true });
  const found = new Map();
  const normal = [];
  let other = false;
  for (const w of wins) {
    for (const t of w.tabs || []) {
      const url = t.url || t.pendingUrl || '';
      const origin = originOf(url);
      if (!origin) continue;
      if (w.type === 'app') {
        const key = 'chromeapp:' + origin;
        let a = found.get(key);
        if (!a) { a = { key, origin, url, tabs: [], audible: false }; found.set(key, a); }
        a.tabs.push(t.id);
        if (t.audible) a.audible = true;
      } else {
        normal.push(t.id);
        if (t.audible) other = true;
      }
    }
  }
  const fresh = [...found.keys()].filter((k) => !apps.has(k));
  apps = found;
  normalTabs = normal;
  otherAudible = other;
  for (const k of fresh) if (!meta[k] || !meta[k].icon) describe(apps.get(k));
  // tabs seen for the first time: apps always, normal tabs only when Chrome is not at 100 %
  for (const a of apps.values()) for (const id of a.tabs) if (!known.has(id)) { known.add(id); prepareTab(id, a.key); }
  for (const id of normalTabs) if (!known.has(id)) { known.add(id); if (factorOf(CHROME) !== 1) prepareTab(id, CHROME); }
  push();
}

function scheduleScan() {
  clearTimeout(scanTimer);
  scanTimer = setTimeout(() => { scan().catch(() => {}); }, 150);
}

function keyOfTab(tabId) {
  for (const a of apps.values()) if (a.tabs.includes(tabId)) return a.key;
  return normalTabs.includes(tabId) ? CHROME : '';
}

// Runs the volume agent before every site's own scripts, so audio created at load time
// is covered too. At 100 % it changes nothing.
async function registerAgent() {
  try {
    const existing = await chrome.scripting.getRegisteredContentScripts({ ids: ['all-tabs'] });
    if (existing.length) return;
    await chrome.scripting.registerContentScripts([{
      id: 'all-tabs', matches: ['http://*/*', 'https://*/*'], js: ['volume-agent.js'], runAt: 'document_start', world: 'MAIN', allFrames: true, persistAcrossSessions: true,
    }]);
  } catch { /* tabs still get the agent when their volume changes */ }
}

// Injects the agent into an open tab (if it is not there yet) and applies the volume.
async function prepareTab(tabId, key) {
  try {
    await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, world: 'MAIN', files: ['volume-agent.js'], injectImmediately: true });
  } catch { /* page not scriptable */ }
  setTabVolume(tabId, factorOf(key));
}

function setTabVolume(tabId, f) {
  chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    world: 'MAIN',
    injectImmediately: true,
    func: (v) => { if (window.__mixerEdgeSetVolume) window.__mixerEdgeSetVolume(v); },
    args: [f],
  }).catch(() => {});
}

function applyKey(key) {
  if (key === CHROME) { for (const id of normalTabs) prepareTab(id, CHROME); return; }
  const a = apps.get(key);
  if (a) for (const id of a.tabs) setTabVolume(id, factorOf(key));
}

// ------------------------------------------------------------ name and icon
function toBase64(buf) {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const isPng = (buf) => { const b = new Uint8Array(buf, 0, 4); return b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47; };

async function fetchPng(url) {
  try {
    const res = await fetch(url, { credentials: 'include' });
    if (!res.ok) return '';
    const buf = await res.arrayBuffer();
    return buf.byteLength < 300000 && isPng(buf) ? toBase64(buf) : '';
  } catch { return ''; }
}

// Name and icon from the app's web manifest; the favicon and host name as fallback.
async function describe(a) {
  if (describing.has(a.key)) return;
  describing.add(a.key);
  let name = '';
  let icon = '';
  try {
    const [res] = await chrome.scripting.executeScript({
      target: { tabId: a.tabs[0] },
      func: () => { const l = document.querySelector('link[rel~="manifest"]'); return { manifest: l ? l.href : '' }; },
    });
    const href = res && res.result && res.result.manifest;
    if (href) {
      const m = await (await fetch(href, { credentials: 'include' })).json();
      name = String(m.name || m.short_name || '').trim();
      const icons = (Array.isArray(m.icons) ? m.icons : [])
        .filter((i) => i && i.src && (!i.type || /png/i.test(i.type)) && !/monochrome/i.test(i.purpose || ''))
        .map((i) => ({ src: new URL(i.src, href).href, size: parseInt(String(i.sizes || '0').split(/[x ]/)[0], 10) || 0 }))
        .sort((x, y) => Math.abs(x.size - 128) - Math.abs(y.size - 128));
      for (const i of icons.slice(0, 3)) { icon = await fetchPng(i.src); if (icon) break; }
    }
  } catch { /* no manifest */ }
  if (!icon) icon = await fetchPng(chrome.runtime.getURL(`/_favicon/?pageUrl=${encodeURIComponent(a.url)}&size=64`));
  if (!name) name = new URL(a.origin).hostname.replace(/^www\./, '');
  meta[a.key] = { name, icon };
  await save();
  describing.delete(a.key);
  iconsSent.delete(a.key);
  push();
}

// ------------------------------------------------------------ bridge
function push() {
  if (!wsOpen || !settings) return;
  const list = [...apps.values()].map((a) => {
    const m = meta[a.key] || {};
    const c = conf(a.key);
    const out = { key: a.key, name: m.name || new URL(a.origin).hostname, audible: a.audible, vol: c.vol, mute: c.mute };
    if (m.icon && !iconsSent.has(a.key)) { out.icon = m.icon; iconsSent.add(a.key); }
    return out;
  });
  ws.send(JSON.stringify({ type: 'chromeApps', apps: list, otherAudible, chrome: conf(CHROME) }));
}

async function onCommand(msg) {
  await load();
  const key = String(msg.key || '');
  if (key !== CHROME && !apps.has(key)) return;
  const c = { ...conf(key) };
  if (msg.cmd === 'vol') {
    const v = Number(msg.v);
    if (!(v >= 0 && v <= 1)) return;
    c.vol = v;
    if (!msg.keepMute) c.mute = false;
  } else if (msg.cmd === 'mute') {
    c.mute = !!msg.m;
  } else {
    return;
  }
  settings[key] = c;
  applyKey(key);
  push();
  save();
}

function connect() {
  clearTimeout(retryTimer);
  retryTimer = null;
  if (ws) return;
  let sock;
  try { sock = new WebSocket(BRIDGE_URL); } catch { retryTimer = setTimeout(connect, RETRY_MS); return; }
  ws = sock;
  sock.onopen = () => {
    wsOpen = true;
    iconsSent.clear();
    sock.send(JSON.stringify({ type: 'hello', role: 'chrome', version: VERSION, tabsVolume: true }));
    scan().catch(() => {});
  };
  sock.onmessage = (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg && typeof msg.cmd === 'string') onCommand(msg).catch(() => {});
  };
  sock.onclose = () => {
    if (ws === sock) { ws = null; wsOpen = false; }
    retryTimer = setTimeout(connect, RETRY_MS);
  };
  sock.onerror = () => { /* onclose follows */ };
}

// ------------------------------------------------------------ events
chrome.windows.onCreated.addListener(scheduleScan);
chrome.windows.onRemoved.addListener(scheduleScan);
chrome.tabs.onRemoved.addListener((tabId) => { known.delete(tabId); scheduleScan(); });
chrome.tabs.onAttached.addListener(scheduleScan);
chrome.tabs.onDetached.addListener(scheduleScan);
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if ('audible' in info || info.url) scheduleScan();
  // a new document needs its volume again (normal tabs only if Chrome is not at 100 %)
  if (info.status === 'loading' || info.status === 'complete') {
    const key = keyOfTab(tabId);
    if (key && (key !== CHROME || factorOf(CHROME) !== 1)) prepareTab(tabId, key);
  }
});

// The alarm wakes the service worker if Chrome put it to sleep, so it reconnects.
chrome.alarms.create('mixeredge-keepalive', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(() => { connect(); if (wsOpen) { ws.send('{"type":"ping"}'); scheduleScan(); } });
chrome.runtime.onStartup.addListener(() => { connect(); scheduleScan(); });
chrome.runtime.onInstalled.addListener(async () => {
  // the old per-site registrations are replaced by the one for all tabs
  try {
    const old = await chrome.scripting.getRegisteredContentScripts();
    const ids = old.map((s) => s.id).filter((id) => id.startsWith('app-'));
    if (ids.length) await chrome.scripting.unregisterContentScripts({ ids });
  } catch { /* nothing to clean */ }
  registerAgent();
  connect();
  scheduleScan();
});
setInterval(() => { if (wsOpen) ws.send('{"type":"ping"}'); }, 20000);

registerAgent();
connect();
scheduleScan();
