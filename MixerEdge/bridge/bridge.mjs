// MixerEdge bridge: per-app volume, mute and output device for the MixerEdge
// iCUE widget. Talks to the Windows mixer through mixer.ps1 / mixer.cs and serves
// ws://127.0.0.1:47825 plus the app icons at http://127.0.0.1:47825/icon/<file>.
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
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

function applyHelper(d) {
  state = {
    ready: true,
    master: d.master || state.master,
    devices: (d.devices || [])
      .filter((x) => !/steam streaming/i.test(x.name))
      .map((x) => ({ id: x.id, name: prettyDevice(x.name) })),
    apps: (d.apps || []).map((a) => ({ ...a, icon: a.icon ? `/icon/${encodeURIComponent(a.icon)}` : '' })),
  };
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
      if (msg && typeof msg.cmd === 'string') handleCommand(msg);
    });
    client.on('close', () => clients.delete(client));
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
