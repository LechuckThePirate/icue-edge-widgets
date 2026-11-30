// MixerEdge bridge: per-app volume, mute and output device for the MixerEdge
// iCUE widget. Talks to the Windows mixer through mixer.ps1 / mixer.cs and serves
// ws://127.0.0.1:47825 plus the app icons at http://127.0.0.1:47825/icon/<file>.
// The "MixerEdge Chrome Apps" extension also connects here (hello with role "chrome")
// and adds the Chrome apps that run in their own window as separate rows.
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createWsServer } from './ws-server.mjs';
import { sendWindowsLanguage } from './windows-lang.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.MIXER_EDGE_PORT) || 47825;
const DATA_DIR = path.join(process.env.APPDATA || path.join(os.homedir(), '.config'), 'MixerEdge');
const ICON_DIR = path.join(DATA_DIR, 'icons');
const LOG_FILE = path.join(DATA_DIR, 'bridge.log');
const DEMO = process.argv.includes('--demo');

fs.mkdirSync(ICON_DIR, { recursive: true });
fs.writeFileSync(LOG_FILE, '');
function log(...args) {
  const line = `[${new Date().toLocaleTimeString()}] ${args.join(' ')}`;
  console.log(line);
  try { fs.appendFileSync(LOG_FILE, line + '\n'); } catch { /* ignore */ }
}

// ---------------------------------------------------------------- state
let state = { ready: false, master: { vol: 0, mute: false, peak: 0, device: '' }, devices: [], apps: [] };
const clients = new Set();
let lastSent = '';
function broadcast(force) {
  const msg = JSON.stringify({ type: 'state', data: state });
  if (!force && msg === lastSent) return;
  lastSent = msg;
  for (const c of clients) c.send(msg);
}

// Friendlier names for devices like "Altavoces (Realtek(R) Audio)".
function prettyDevice(name) {
  return String(name || '')
    .replace(/^\d+\s*-\s*/, '')
    .replace(/\(R\)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

let helperApps = [];

function applyHelper(d) {
  helperApps = (d.apps || []).map((a) => ({ ...a, icon: a.icon ? `/icon/${encodeURIComponent(a.icon)}` : '' }));
  state = {
    ready: true,
    master: d.master || state.master,
    devices: (d.devices || [])
      .filter((x) => !/steam streaming/i.test(x.name))
      .map((x) => ({ id: x.id, name: prettyDevice(x.name) })),
    apps: composeApps(),
  };
  takeOverChromeSession();
  broadcast();
}

// ---------------------------------------------------------------- Chrome apps
// Windows sees one audio session for all of Chrome. The extension reports the Chrome
// apps open in their own window and sets their volume inside the page; they are shown
// right after "Google Chrome". There is no level per app, so every Chrome row that is
// making sound shows Chrome's overall level.
let chromeClient = null;
let chromeApps = [];          // [{ key, name, audible, vol, mute, icon }]
let chromeOtherAudible = false;
const iconVersions = {};      // key -> bumped whenever the extension sends a new icon
// Volume of Chrome's normal tabs, applied in the pages by the extension. While the
// extension is connected the "Google Chrome" row controls this and Chrome's Windows
// session stays at 100 %, so the row no longer turns the Chrome apps down as well.
let chromeTabs = null;        // { vol, mute } or null (extension absent or too old)
let lastTakeOver = 0;

const tabsControlled = () => !!(chromeClient && chromeTabs);

function takeOverChromeSession() {
  if (!tabsControlled() || Date.now() - lastTakeOver < 1000) return;
  const c = helperApps.find((a) => a.key === 'chrome.exe');
  if (!c || (c.vol >= 0.995 && !c.mute)) return;
  // Chrome's Windows volume was changed (in Windows' own mixer, or before the extension
  // was there): it becomes the tabs volume, and the session goes back to 100 %.
  lastTakeOver = Date.now();
  if (c.vol < 0.995) chromeTabs.vol = Math.round(c.vol * 100) / 100;
  if (c.mute) chromeTabs.mute = true;
  chromeClient.send(JSON.stringify({ cmd: 'vol', key: 'chrome.exe', v: chromeTabs.vol, keepMute: true }));
  chromeClient.send(JSON.stringify({ cmd: 'mute', key: 'chrome.exe', m: chromeTabs.mute }));
  sendToHelper({ cmd: 'vol', key: 'chrome.exe', v: 1 });
  sendToHelper({ cmd: 'mute', key: 'chrome.exe', m: false });
  log(`Volumen de Chrome pasado a las pestañas: ${Math.round(chromeTabs.vol * 100)} %${chromeTabs.mute ? ' (silenciado)' : ''}`);
}

// Without the extension, Chrome's tabs go back to being controlled by Windows.
function releaseChromeSession() {
  if (!chromeTabs) return;
  sendToHelper({ cmd: 'vol', key: 'chrome.exe', v: chromeTabs.vol });
  sendToHelper({ cmd: 'mute', key: 'chrome.exe', m: chromeTabs.mute });
  chromeTabs = null;
}

function iconFile(key) {
  return 'chromeapp-' + crypto.createHash('sha1').update(key).digest('hex').slice(0, 16) + '.png';
}

function onChromeApps(msg) {
  const list = Array.isArray(msg.apps) ? msg.apps : [];
  chromeOtherAudible = !!msg.otherAudible;
  if (msg.chrome && typeof msg.chrome === 'object') {
    chromeTabs = { vol: Math.max(0, Math.min(1, Number(msg.chrome.vol))), mute: !!msg.chrome.mute };
    if (!Number.isFinite(chromeTabs.vol)) chromeTabs.vol = 1;
  }
  chromeApps = list.filter((a) => a && /^chromeapp:https?:\/\//.test(String(a.key))).map((a) => {
    const key = String(a.key);
    const file = iconFile(key);
    // the extension sends each icon once per connection; a new one gets a new URL
    if (typeof a.icon === 'string' && a.icon.length < 500000) {
      try {
        fs.writeFileSync(path.join(ICON_DIR, file), Buffer.from(a.icon, 'base64'));
        iconVersions[key] = (iconVersions[key] || 0) + 1;
      } catch { /* ignore */ }
    }
    const hasIcon = !!iconVersions[key] || fs.existsSync(path.join(ICON_DIR, file));
    return {
      key,
      name: String(a.name || key.replace(/^chromeapp:https?:\/\//, '')).slice(0, 60),
      audible: !!a.audible,
      vol: Math.max(0, Math.min(1, Number(a.vol) || 0)),
      mute: !!a.mute,
      icon: hasIcon ? `/icon/${file}?v=${iconVersions[key] || 0}` : '',
    };
  });
  takeOverChromeSession();
  state.apps = composeApps();
  broadcast();
}

function composeApps() {
  if (!chromeApps.length && !tabsControlled()) return helperApps;
  const chrome = helperApps.find((a) => a.key === 'chrome.exe');
  // Windows measures all of Chrome as one, so every Chrome row that is playing (an app,
  // or the normal tabs) shows that same level; rows that are silent or muted stay empty.
  const sharedPeak = chrome ? chrome.peak : 0;
  // The Chrome row shows the tabs' own volume; its meter only moves when a normal tab
  // is playing.
  const base = !tabsControlled() ? helperApps : helperApps.map((a) => (a.key !== 'chrome.exe' ? a : {
    ...a,
    vol: chromeTabs.vol,
    mute: chromeTabs.mute,
    peak: chromeOtherAudible && !chromeTabs.mute ? a.peak : 0,
    active: chromeOtherAudible,
  }));
  const rows = chromeApps.map((a) => ({
    key: a.key,
    name: a.name,
    vol: a.vol,
    mute: a.mute,
    peak: a.audible && !a.mute ? sharedPeak : 0,
    active: a.audible,
    icon: a.icon,
    dev: chrome ? chrome.dev : '',
    routable: false,
    chromeApp: true,
  }));
  const out = base.slice();
  const at = out.findIndex((a) => a.key === 'chrome.exe');
  out.splice(at < 0 ? out.length : at + 1, 0, ...rows);
  return out;
}

function chromeTabsCommand(msg) {
  if (msg.cmd === 'vol') {
    const v = Math.max(0, Math.min(1, Number(msg.v)));
    if (!Number.isFinite(v)) return;
    chromeTabs.vol = v;
    chromeTabs.mute = false;
    chromeClient.send(JSON.stringify({ cmd: 'vol', key: 'chrome.exe', v }));
  } else {
    chromeTabs.mute = !!msg.m;
    chromeClient.send(JSON.stringify({ cmd: 'mute', key: 'chrome.exe', m: chromeTabs.mute }));
  }
  state.apps = composeApps();
  broadcast();
}

function chromeCommand(msg, key) {
  const a = chromeApps.find((x) => x.key === key);
  if (!a || !chromeClient) return;
  if (msg.cmd === 'vol') {
    const v = Math.max(0, Math.min(1, Number(msg.v)));
    if (!Number.isFinite(v)) return;
    a.vol = v;
    a.mute = false;
    chromeClient.send(JSON.stringify({ cmd: 'vol', key, v }));
  } else if (msg.cmd === 'mute') {
    a.mute = !!msg.m;
    chromeClient.send(JSON.stringify({ cmd: 'mute', key, m: a.mute }));
  } else {
    return;
  }
  state.apps = composeApps();
  broadcast();
}

// ---------------------------------------------------------------- helper process
let helper = null;
let restarts = 0;

function startHelper() {
  const script = path.join(HERE, 'mixer.ps1');
  helper = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-IconDir', ICON_DIR], {
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const rl = readline.createInterface({ input: helper.stdout });
  rl.on('line', (line) => {
    if (!line.startsWith('{')) return;
    try { applyHelper(JSON.parse(line)); restarts = 0; } catch (e) { log('JSON no válido del helper:', e.message); }
  });
  helper.stderr.on('data', (b) => log('Helper:', String(b).trim().slice(0, 300)));
  helper.on('exit', (code) => {
    log(`El helper de audio terminó (código ${code}).`);
    helper = null;
    state.ready = false;
    broadcast(true);
    setTimeout(startHelper, Math.min(60000, 2000 * 2 ** restarts++));
  });
  log('Helper de audio arrancado.');
}

function sendToHelper(obj) {
  if (helper && helper.stdin.writable) helper.stdin.write(JSON.stringify(obj) + '\n');
}

// ---------------------------------------------------------------- widget commands
function handleCommand(msg) {
  // the widget reports which language it picked, to make that easy to check in the log
  if (msg.cmd === 'hello') {
    const s = (v) => String(v ?? '').slice(0, 40);
    return log(`Idioma del widget: ${s(msg.lang)} (navegador: ${s(msg.nav)}, iCUE: ${s(msg.icue)})`);
  }
  const key = String(msg.key || '');
  if (!key) return;
  if (DEMO) return demoCommand(msg, key);
  if (key.startsWith('chromeapp:')) return chromeCommand(msg, key);
  if (key === 'chrome.exe' && tabsControlled() && (msg.cmd === 'vol' || msg.cmd === 'mute')) return chromeTabsCommand(msg);
  if (msg.cmd === 'vol') {
    const v = Math.max(0, Math.min(1, Number(msg.v)));
    if (Number.isFinite(v)) sendToHelper({ cmd: 'vol', key, v });
  } else if (msg.cmd === 'mute') {
    sendToHelper({ cmd: 'mute', key, m: !!msg.m });
  } else if (msg.cmd === 'dev') {
    const d = String(msg.d || '');
    if (d && !state.devices.some((x) => x.id === d)) return;
    sendToHelper({ cmd: 'dev', key, d });
    log(`Salida de ${key} -> ${d ? (state.devices.find((x) => x.id === d)?.name || d) : 'predeterminada'}`);
  }
}

// ---------------------------------------------------------------- demo
// --lang=en shows the demo's sample data in English (default: Spanish).
const DEMO_EN = process.argv.includes('--lang=en');
const D = (es, en) => (DEMO_EN ? en : es);

function startDemo() {
  const devices = [
    { id: 'd1', name: D('Altavoces (Realtek Audio)', 'Speakers (Realtek Audio)') },
    { id: 'd2', name: D('Auriculares (USB Audio)', 'Headphones (USB Audio)') },
    { id: 'd3', name: 'LG HDR WFHD (AMD High Definition Audio Device)' },
  ];
  const apps = [
    { key: 'ytmusic.exe', name: 'YouTube Music', vol: 0.6, dev: 'd2' },
    { key: 'wow.exe', name: 'World of Warcraft', vol: 0.8, dev: '' },
    { key: 'discord.exe', name: 'Discord', vol: 1, dev: '' },
    { key: 'chrome.exe', name: 'Google Chrome', vol: 0.45, dev: '' },
    { key: 'spotify.exe', name: 'Spotify', vol: 0.7, dev: '' },
    { key: 'system', name: D('Sonidos del sistema', 'System sounds'), vol: 1, dev: '' },
  ].map((a) => ({ ...a, mute: false, peak: 0, active: true, icon: '', routable: a.key !== 'system' }));
  state = { ready: true, master: { vol: 0.35, mute: false, peak: 0, device: 'd1' }, devices, apps };
  setInterval(() => {
    const t = Date.now() / 400;
    state.apps.forEach((a, i) => { a.peak = a.mute ? 0 : Math.max(0, Math.sin(t + i * 1.7) * 0.5 + 0.35 + Math.random() * 0.2) * (i < 4 ? 1 : 0); });
    state.master.peak = Math.max(...state.apps.map((a) => a.peak)) * state.master.vol;
    broadcast();
  }, 150);
}

function demoCommand(msg, key) {
  const target = key === 'master' ? state.master : state.apps.find((a) => a.key === key);
  if (!target) return;
  if (msg.cmd === 'vol') target.vol = Math.max(0, Math.min(1, Number(msg.v)));
  else if (msg.cmd === 'mute') target.mute = !!msg.m;
  else if (msg.cmd === 'dev' && key !== 'master') target.dev = String(msg.d || '');
  broadcast();
}

// ---------------------------------------------------------------- server
const server = createWsServer({
  port: PORT,
  log,
  onHttp(req, res) {
    const m = /^\/icon\/([A-Za-z0-9._-]+\.png)$/.exec(decodeURIComponent(req.url.split('?')[0]));
    if (!m) return false;
    fs.readFile(path.join(ICON_DIR, m[1]), (err, data) => {
      if (err) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'max-age=3600', 'Access-Control-Allow-Origin': '*' });
      res.end(data);
    });
    return true;
  },
  onConnection(client) {
    clients.add(client);
    client.send(JSON.stringify({ type: 'state', data: state }));
    sendWindowsLanguage(client);
    client.on('message', (text) => {
      let msg;
      try { msg = JSON.parse(text); } catch { return; }
      if (!msg) return;
      if (msg.type === 'hello' && msg.role === 'chrome') {
        clients.delete(client);
        if (chromeClient && chromeClient !== client) chromeClient.close();
        chromeClient = client;
        log(`Extensión MixerEdge Chrome Apps conectada (v${String(msg.version || '?').slice(0, 20)})`);
        return;
      }
      if (client === chromeClient) {
        if (msg.type === 'chromeApps') onChromeApps(msg);
        return;
      }
      if (typeof msg.cmd === 'string') handleCommand(msg);
    });
    client.on('close', () => {
      clients.delete(client);
      if (client === chromeClient) {
        chromeClient = null;
        chromeApps = [];
        releaseChromeSession();
        state.apps = composeApps();
        broadcast();
        log('Extensión MixerEdge Chrome Apps desconectada');
      }
    });
  },
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') { log(`El puerto ${PORT} ya está en uso. ¿Hay otro puente MixerEdge abierto?`); process.exit(1); }
  log('Error del servidor:', e.message);
});
server.on('listening', () => {
  log(`Puente MixerEdge escuchando en ws://127.0.0.1:${PORT}`);
  if (DEMO) { log('Modo demo.'); startDemo(); return; }
  startHelper();
});

process.on('exit', () => { if (helper) helper.kill(); });
process.on('SIGINT', () => process.exit(0));
