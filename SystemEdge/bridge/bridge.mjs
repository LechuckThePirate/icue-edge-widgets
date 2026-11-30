// SystemEdge bridge: RAM usage, top programs by RAM and disk activity/temperature,
// and FPS for the SystemEdge/FpsEdge iCUE widgets. Serves ws://127.0.0.1:47824
// (read-only data) plus each game's icon at http://127.0.0.1:47824/icon/<file>.
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createWsServer } from './ws-server.mjs';
import { sendWindowsLanguage } from './windows-lang.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.SYSTEM_EDGE_PORT) || 47824;
const DATA_DIR = path.join(process.env.APPDATA || path.join(os.homedir(), '.config'), 'SystemEdge');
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
const state = {
  ram: { total: os.totalmem(), used: 0 },
  procs: [],          // { name, bytes }
  disks: [],          // { letter, label, model, read, write, busy, temp }
  tempsAvailable: false,
  elevated: false,
  ts: 0,
};

const clients = new Set();
function broadcast() {
  const msg = JSON.stringify({ type: 'state', data: state });
  for (const c of clients) c.send(msg);
}

function cleanModel(m) {
  return String(m || '')
    .replace(/\s+(SCSI|ATA|USB)\s+Disk Device$/i, '')
    .replace(/\s+Disk Device$/i, '')
    .trim();
}

function prettyProc(p) {
  const desc = String(p.desc || '').trim();
  if (desc && desc.length <= 28 && !/host process|windows/i.test(desc)) return desc;
  return p.name;
}

function applyCollector(d) {
  const map = Array.isArray(d.map) ? d.map : (d.map ? [d.map] : []);
  const temps = Array.isArray(d.temps) ? d.temps : (d.temps && d.temps !== 'denied' ? [d.temps] : []);
  state.tempsAvailable = d.temps !== 'denied' && temps.length > 0;

  const byLetter = {};
  for (const m of map) {
    const letters = [...new Set(Array.isArray(m.letters) ? m.letters : [m.letters])].filter(Boolean);
    const labels = Array.isArray(m.labels) ? m.labels : [m.labels];
    const t = temps.find((x) => Number(x.disk) === Number(m.disk));
    letters.forEach((l, i) => {
      byLetter[l] = {
        model: cleanModel(m.model),
        label: String(labels[i] || '').trim(),
        temp: t && Number(t.temp) > 0 ? Number(t.temp) : null,
      };
    });
  }

  const disks = Array.isArray(d.disks) ? d.disks : (d.disks ? [d.disks] : []);
  state.disks = disks
    .map((x) => ({
      letter: x.letter,
      label: byLetter[x.letter]?.label || '',
      model: byLetter[x.letter]?.model || '',
      temp: byLetter[x.letter]?.temp ?? null,
      read: Math.max(0, Number(x.read) || 0),
      write: Math.max(0, Number(x.write) || 0),
      busy: Math.max(0, Math.min(100, Number(x.busy) || 0)),
    }))
    .sort((a, b) => a.letter.localeCompare(b.letter));

  const procs = Array.isArray(d.procs) ? d.procs : (d.procs ? [d.procs] : []);
  state.procs = procs.map((p) => ({ name: prettyProc(p), bytes: Number(p.bytes) || 0 }));
}

function tick() {
  state.ram.total = os.totalmem();
  state.ram.used = Math.max(0, os.totalmem() - os.freemem());
  state.ts = Date.now();
  broadcast();
}

// ---------------------------------------------------------------- collector process
let collector = null;
let restarts = 0;

function startCollector() {
  const script = path.join(HERE, 'collector.ps1');
  collector = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script], {
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const rl = readline.createInterface({ input: collector.stdout });
  rl.on('line', (line) => {
    line = line.trim();
    if (!line.startsWith('{')) return;
    try {
      applyCollector(JSON.parse(line));
      restarts = 0;
    } catch (e) {
      log('Línea no válida del recolector:', e.message);
    }
  });
  collector.stderr.on('data', (b) => log('Recolector:', String(b).trim().slice(0, 300)));
  collector.on('exit', (code) => {
    log(`El recolector terminó (código ${code}).`);
    collector = null;
    const delay = Math.min(60000, 2000 * 2 ** restarts++);
    setTimeout(startCollector, delay);
  });
}

function isElevated() {
  return new Promise((resolve) => {
    const p = spawn('net', ['session'], { windowsHide: true, stdio: 'ignore' });
    p.on('exit', (code) => resolve(code === 0));
    p.on('error', () => resolve(false));
  });
}

// ---------------------------------------------------------------- FPS (PresentMon)
// iCUE's FPS reading follows the desktop refresh rate for borderless-windowed games
// with FreeSync. PresentMon (Intel, open source) counts the frames each process
// actually presents. It needs administrator rights, which this bridge has.
// Every second the bridge sends {type:'fps', data:{pid, exe, name, fps, ts}} for
// the app in the foreground window.
const PRESENTMON = path.join(HERE, 'tools', 'PresentMon.exe');
const FPS_WINDOW_S = 1;       // FPS = frames presented in the last second of PresentMon time
const STALE_MS = 2500;        // no new frames for this long = the app stopped drawing
let presentmon = null;
let foreground = { pid: 0, exe: '', name: '', path: '' };
// "pid|swapchain" -> array of { t: PresentMon time in seconds, at: arrival (ms) }.
// PresentMon writes stdout in bursts, so arrival time is useless for counting:
// frames are counted with PresentMon's own per-frame timestamp.
const presents = new Map();
let pmRestarts = 0;

function startPresentMon() {
  if (!fs.existsSync(PRESENTMON)) { log('PresentMon no encontrado; FPS solo desde iCUE.'); return; }
  presentmon = spawn(PRESENTMON, [
    '--output_stdout', '--no_console_stats', '--v1_metrics',
    '--stop_existing_session', '--session_name', 'SystemEdgeFPS',
    '--no_track_input', '--no_track_gpu', '--exclude', 'dwm.exe',
  ], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let cols = null;
  const rl = readline.createInterface({ input: presentmon.stdout });
  rl.on('line', (line) => {
    const f = line.split(',');
    if (!cols) {
      if (f.includes('Application') && f.includes('ProcessID')) {
        cols = { pid: f.indexOf('ProcessID'), swap: f.indexOf('SwapChainAddress'), time: f.indexOf('TimeInSeconds') };
        log(`PresentMon midiendo FPS (columna de tiempo: ${cols.time >= 0 ? 'TimeInSeconds' : 'no encontrada'}).`);
      }
      return;
    }
    const pid = Number(f[cols.pid]);
    if (!pid) return;
    const t = cols.time >= 0 ? Number(f[cols.time]) : Date.now() / 1000;
    if (!Number.isFinite(t)) return;
    const key = pid + '|' + (cols.swap >= 0 ? f[cols.swap] : '');
    let arr = presents.get(key);
    if (!arr) presents.set(key, (arr = []));
    arr.push({ t, at: Date.now() });
    // keep ~3 s of frames per swap chain
    while (arr.length > 2 && arr[0].t < t - 3) arr.shift();
  });
  presentmon.stderr.on('data', (b) => log('PresentMon:', String(b).trim().slice(0, 200)));
  presentmon.on('exit', (code) => {
    log(`PresentMon terminó (código ${code}).`);
    presentmon = null;
    if (pmRestarts++ < 20) setTimeout(startPresentMon, 5000);
  });
}

let fgWatcher = null;
function startForegroundWatcher() {
  fgWatcher = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(HERE, 'foreground.ps1')], {
    windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  readline.createInterface({ input: fgWatcher.stdout }).on('line', (line) => {
    try {
      const d = JSON.parse(line);
      foreground = { pid: Number(d.pid) || 0, exe: d.exe || '', name: d.name || '', path: d.path || '' };
    } catch { /* ignore */ }
  });
  fgWatcher.on('exit', () => { fgWatcher = null; setTimeout(startForegroundWatcher, 3000); });
}

// ---------------------------------------------------------------- game icons
// Extracts each game's own icon (the one Windows Explorer shows for its .exe) once
// and caches it as a PNG, served at /icon/<file>. Extraction runs in the background
// (a one-shot PowerShell process); until it finishes the widget falls back to showing
// the game's initial letter.
const iconAttempted = new Set();     // exe paths already extracted or tried and failed
function iconFile(exePath) {
  return 'game-' + crypto.createHash('sha1').update(exePath.toLowerCase()).digest('hex').slice(0, 16) + '.png';
}
function ensureIcon(exePath) {
  if (!exePath) return '';
  const file = iconFile(exePath);
  const full = path.join(ICON_DIR, file);
  if (fs.existsSync(full)) return `/icon/${file}`;
  if (iconAttempted.has(exePath)) return '';
  iconAttempted.add(exePath);
  const script = path.join(HERE, 'extract-icon.ps1');
  const p = spawn('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script,
    '-ExePath', exePath, '-OutFile', full,
  ], { windowsHide: true, stdio: 'ignore' });
  p.on('error', () => iconAttempted.delete(exePath));
  return '';
}

function fpsTick() {
  const now = Date.now();
  let best = 0;
  for (const [key, arr] of presents) {
    const last = arr[arr.length - 1];
    if (!last || now - last.at > 10000) { presents.delete(key); continue; }
    if (Number(key.split('|')[0]) !== foreground.pid) continue;
    if (now - last.at > STALE_MS) continue;              // this swap chain stopped presenting
    // frames within the last second of PresentMon time on this swap chain
    let i = arr.length - 1;
    while (i > 0 && arr[i - 1].t >= last.t - FPS_WINDOW_S) i--;
    const n = arr.length - i;                            // frames in the window
    const span = last.t - arr[i].t;                      // seconds between first and last of them
    const fps = n > 1 && span > 0.25 ? (n - 1) / span : n;
    if (fps > best) best = fps;                          // busiest swap chain of the app
  }
  best = Math.round(best * 10) / 10;
  const icon = ensureIcon(foreground.path);
  const msg = JSON.stringify({
    type: 'fps',
    data: { pid: foreground.pid, exe: foreground.exe, name: foreground.name, fps: best, measuring: !!presentmon, ts: now, icon },
  });
  for (const c of clients) c.send(msg);
}

// ---------------------------------------------------------------- demo
// --lang=en shows the demo's sample data in English (default: Spanish).
const DEMO_EN = process.argv.includes('--lang=en');
const D = (es, en) => (DEMO_EN ? en : es);

function startDemo() {
  const t0 = Date.now();
  setInterval(() => {
    const s = (Date.now() - t0) / 1000;
    const wave = (a, p) => Math.max(0, a * (0.5 + 0.5 * Math.sin(s / p)) + (Math.random() - 0.5) * a * 0.2);
    applyCollector({
      disks: [
        { letter: 'C', read: wave(40e6, 3), write: wave(12e6, 5), busy: wave(30, 4) },
        { letter: 'D', read: wave(2e6, 7), write: wave(0.5e6, 9), busy: wave(5, 6) },
        { letter: 'E', read: 0, write: wave(80e6, 11), busy: wave(60, 11) },
      ],
      map: [
        { disk: 0, model: 'Samsung SSD 850 EVO 500GB', letters: ['D'], labels: [D('Nuevo vol', 'New Volume')] },
        { disk: 1, model: 'KINGSTON SA2000M81000G', letters: ['C'], labels: [''] },
        { disk: 2, model: 'Seagate Expansion SCSI Disk Device', letters: ['E'], labels: ['Seagate'] },
      ],
      temps: [{ disk: 0, temp: 34 }, { disk: 1, temp: 46 + Math.round(wave(6, 8)) }],
      procs: [
        { name: 'Wow', desc: 'World of Warcraft', bytes: 4.1e9 },
        { name: 'chrome', desc: 'Google Chrome', bytes: 2.6e9 },
        { name: 'claude', desc: 'Claude', bytes: 2.4e9 },
        { name: 'svchost', desc: '', bytes: 1.8e9 },
        { name: 'Discord', desc: 'Discord', bytes: 1.2e9 },
        { name: 'msedge', desc: 'Microsoft Edge', bytes: 0.8e9 },
      ],
    });
    tick();
  }, 2000);
}

// ---------------------------------------------------------------- start
const server = createWsServer({
  port: PORT,
  log,
  onHttp(req, res) {
    const m = /^\/icon\/([A-Za-z0-9._-]+\.png)$/.exec(decodeURIComponent(req.url.split('?')[0]));
    if (!m) return false;
    fs.readFile(path.join(ICON_DIR, m[1]), (err, data) => {
      if (err) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'max-age=86400', 'Access-Control-Allow-Origin': '*' });
      res.end(data);
    });
    return true;
  },
  onConnection(client) {
    clients.add(client);
    client.send(JSON.stringify({ type: 'state', data: state }));
    sendWindowsLanguage(client);
    client.on('close', () => clients.delete(client));
  },
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    log(`El puerto ${PORT} ya está en uso. ¿Hay otro puente SystemEdge abierto?`);
    process.exit(1);
  }
  log('Error del servidor:', e.message);
});

server.on('listening', async () => {
  log(`Puente SystemEdge escuchando en ws://127.0.0.1:${PORT}`);
  if (DEMO) { log('Modo demo.'); startDemo(); return; }
  state.elevated = await isElevated();
  log(state.elevated ? 'Con permisos de administrador: temperaturas de disco disponibles.' : 'Sin permisos de administrador: no habrá temperaturas de disco.');
  startCollector();
  if (state.elevated) {
    startForegroundWatcher();
    startPresentMon();
    setInterval(fpsTick, 1000);
  } else {
    log('Sin permisos de administrador: PresentMon no puede medir FPS.');
  }
  setInterval(tick, 2000);
  tick();
});

process.on('exit', () => {
  if (collector) collector.kill();
  if (presentmon) presentmon.kill();
  if (fgWatcher) fgWatcher.kill();
});
process.on('SIGINT', () => process.exit(0));
