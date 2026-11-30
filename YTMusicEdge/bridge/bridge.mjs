// YTMusicEdge bridge: relays between the YTMusicEdge widget (iCUE, Xeneon Edge) and the
// YTMusicEdge Chrome extension running inside YouTube Music. Both connect here over
// WebSocket on 127.0.0.1; the extension says hello with role "player".
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createWsServer } from './ws-server.mjs';
import { sendWindowsLanguage } from './windows-lang.mjs';
import { createDemo } from './demo.mjs';
import { launchYouTubeMusic } from './launch.mjs';

const PORT = Number(process.env.YTMUSIC_EDGE_PORT) || 47826;
const DEMO = process.argv.some((a) => a === '--demo' || a.startsWith('--demo='));
const DEMO_EN = process.argv.includes('--lang=en');
const REPLY_TIMEOUT_MS = 20000;
const PING_MS = 20000;

const DATA_DIR = path.join(process.env.APPDATA || path.join(os.homedir(), '.config'), 'YTMusicEdge');
const LOG_FILE = path.join(DATA_DIR, 'bridge.log');
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.writeFileSync(LOG_FILE, '');

function log(...args) {
  const line = `[${new Date().toLocaleTimeString()}] ${args.join(' ')}`;
  console.log(line);
  try { fs.appendFileSync(LOG_FILE, line + '\n'); } catch { /* ignore */ }
}

// ---------------------------------------------------------------- state
let player = null;          // the extension's connection
const widgets = new Set();
let lastState = null;       // last { type: 'state' } message from the player
let lastQueue = null;       // last { type: 'queue' } message from the player
const pending = new Map();  // bridge request id -> { client, id, timer }
let seq = 0;

const send = (client, obj) => { try { client.send(JSON.stringify(obj)); } catch { /* closed */ } };
function toWidgets(obj) {
  const text = JSON.stringify(obj);
  for (const w of widgets) try { w.send(text); } catch { /* closed */ }
}
const statusMsg = () => ({ type: 'status', player: DEMO || !!player, demo: DEMO });

function reply(client, id, data, error) {
  if (id == null) return;
  send(client, error ? { type: 'reply', id, error } : { type: 'reply', id, data });
}

// ---------------------------------------------------------------- player side
function fromPlayer(msg) {
  if (msg.type === 'state') { lastState = msg; toWidgets(msg); return; }
  if (msg.type === 'queue') { lastQueue = msg; toWidgets(msg); return; }
  if (msg.type === 'gone') {
    lastState = { type: 'state', data: null };
    lastQueue = { type: 'queue', data: { items: [], selected: -1 } };
    toWidgets(lastState);
    toWidgets(lastQueue);
    return;
  }
  if (msg.type === 'reply') {
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    clearTimeout(p.timer);
    reply(p.client, p.id, msg.data, msg.error);
  }
}

function dropPlayer(reason) {
  player = null;
  lastState = null;
  lastQueue = null;
  for (const [, p] of pending) { clearTimeout(p.timer); reply(p.client, p.id, null, reason); }
  pending.clear();
  toWidgets(statusMsg());
}

// ---------------------------------------------------------------- widget side
let demo = null;

function fromWidget(client, msg) {
  if (typeof msg.cmd !== 'string') return;
  // Opening YouTube Music is the bridge's own job: there is no player to ask yet.
  if (msg.cmd === 'launch') {
    launchYouTubeMusic(log).then((how) => reply(client, msg.id, { how }), (e) => reply(client, msg.id, null, String(e.message || e)));
    return;
  }
  if (DEMO) {
    Promise.resolve()
      .then(() => demo.command(msg))
      .then((data) => reply(client, msg.id, data === undefined ? null : data))
      .catch((e) => reply(client, msg.id, null, String(e.message || e)));
    return;
  }
  if (!player) { reply(client, msg.id, null, 'YouTube Music is not connected'); return; }
  const out = Object.assign({}, msg);
  if (msg.id != null) {
    const bid = ++seq;
    out.id = bid;
    pending.set(bid, {
      client,
      id: msg.id,
      timer: setTimeout(() => {
        pending.delete(bid);
        reply(client, msg.id, null, 'YouTube Music did not answer');
      }, REPLY_TIMEOUT_MS),
    });
  }
  send(player, out);
}

// ---------------------------------------------------------------- server
const server = createWsServer({
  port: PORT,
  log,
  onConnection(client) {
    widgets.add(client);
    send(client, statusMsg());
    if (lastState) send(client, lastState);
    if (lastQueue) send(client, lastQueue);
    sendWindowsLanguage(client);

    client.on('message', (text) => {
      let msg;
      try { msg = JSON.parse(text); } catch { return; }
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'hello' && msg.role === 'player') {
        widgets.delete(client);
        if (player && player !== client) player.close();
        player = client;
        log(`Extensión de YouTube Music conectada (v${msg.version || '?'})`);
        toWidgets(statusMsg());
        return;
      }
      if (client === player) fromPlayer(msg);
      else fromWidget(client, msg);
    });

    client.on('close', () => {
      widgets.delete(client);
      if (client === player) {
        log('Extensión de YouTube Music desconectada');
        dropPlayer('YouTube Music closed');
      }
    });
  },
});

setInterval(() => { if (player) send(player, { type: 'ping' }); }, PING_MS);

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    log(`El puerto ${PORT} ya está en uso. ¿Hay otro puente abierto?`);
    process.exit(1);
  }
  log('Error del servidor:', e.message);
});

server.on('listening', () => {
  log(`Puente escuchando en ws://127.0.0.1:${PORT}`);
  if (DEMO) {
    log('Modo demo: datos de prueba, sin YouTube Music.');
    demo = createDemo({
      en: DEMO_EN,
      onState: (data) => { lastState = { type: 'state', data }; toWidgets(lastState); },
      onQueue: (data) => { lastQueue = { type: 'queue', data }; toWidgets(lastQueue); },
    });
  } else {
    log('Esperando a la extensión YTMusicEdge de Chrome (abre YouTube Music).');
  }
});

process.on('SIGINT', () => process.exit(0));
