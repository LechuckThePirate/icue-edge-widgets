// DiscordEdge bridge: connects to the local Discord client (RPC over IPC) and
// exposes a tiny WebSocket API on 127.0.0.1 for the iCUE Xeneon Edge widget.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { DiscordIpc } from './discord-ipc.mjs';
import { createWsServer } from './ws-server.mjs';
import { sendWindowsLanguage } from './windows-lang.mjs';
import { launchDiscord } from './launch.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(process.env.APPDATA || path.join(os.homedir(), '.config'), 'DiscordEdge');
const TOKEN_FILE = path.join(DATA_DIR, 'token.json');
const LOG_FILE = path.join(DATA_DIR, 'bridge.log');
const SCOPES = ['rpc', 'rpc.voice.read', 'rpc.voice.write', 'rpc.notifications.read', 'identify'];
const MAX_NOTIFICATIONS = 20;
const RETRY_MS = 5000;

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.writeFileSync(LOG_FILE, '');

function log(...args) {
  const line = `[${new Date().toLocaleTimeString()}] ${args.join(' ')}`;
  console.log(line);
  try { fs.appendFileSync(LOG_FILE, line + '\n'); } catch { /* ignore */ }
}

// ---------------------------------------------------------------- config
function loadConfig() {
  const file = path.join(HERE, 'config.json');
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* missing */ }
  return {
    clientId: String(cfg.clientId || process.env.DISCORD_EDGE_CLIENT_ID || '').trim(),
    clientSecret: String(cfg.clientSecret || process.env.DISCORD_EDGE_CLIENT_SECRET || '').trim(),
    redirectUri: String(cfg.redirectUri || 'http://localhost').trim(),
    port: Number(process.env.DISCORD_EDGE_PORT) || Number(cfg.port) || 47823,
  };
}
const config = loadConfig();

// ---------------------------------------------------------------- state
const state = {
  status: 'starting',      // starting | no-config | discord-off | authorizing | ready | error
  message: '',
  user: null,              // { id, name, avatar }
  voice: { mute: false, deaf: false },
  channel: null,           // { id, name, guildName }
  members: [],             // see toMember()
  notifications: [],       // { id, title, body, icon, channelId, ts }
};

const clients = new Set();
let broadcastTimer = null;
function broadcast() {
  if (broadcastTimer) return;
  broadcastTimer = setTimeout(() => {
    broadcastTimer = null;
    const msg = JSON.stringify({ type: 'state', data: state });
    for (const c of clients) c.send(msg);
  }, 30);
}

function setStatus(status, message = '') {
  state.status = status;
  state.message = message;
  if (status !== 'ready') {
    state.channel = null;
    state.members = [];
  }
  broadcast();
}

function avatarUrl(user) {
  if (!user) return '';
  if (user.avatar) return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=128`;
  let idx = 0;
  try { idx = Number((BigInt(user.id) >> 22n) % 6n); } catch { /* ignore */ }
  return `https://cdn.discordapp.com/embed/avatars/${idx}.png`;
}

function toMember(vs) {
  const u = vs.user || {};
  const v = vs.voice_state || {};
  return {
    id: u.id,
    name: vs.nick || u.global_name || u.username || '???',
    avatar: avatarUrl(u),
    selfMute: !!v.self_mute,
    selfDeaf: !!v.self_deaf,
    serverMute: !!v.mute || !!v.suppress,
    serverDeaf: !!v.deaf,
    volume: typeof vs.volume === 'number' ? Math.round(vs.volume) : 100,
    localMute: !!vs.mute,
    speaking: false,
    isMe: state.user ? u.id === state.user.id : false,
  };
}

function upsertMember(vs) {
  const m = toMember(vs);
  if (!m.id) return;
  const i = state.members.findIndex((x) => x.id === m.id);
  if (i >= 0) state.members[i] = { ...m, speaking: state.members[i].speaking };
  else state.members.push(m);
  broadcast();
}

// ---------------------------------------------------------------- tokens
function loadToken() {
  try { return JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8')); } catch { return null; }
}
function saveToken(tok) {
  const data = {
    access_token: tok.access_token,
    refresh_token: tok.refresh_token,
    expires_at: Date.now() + (Number(tok.expires_in) || 604800) * 1000,
  };
  fs.writeFileSync(TOKEN_FILE, JSON.stringify(data, null, 2));
  return data;
}
function deleteToken() {
  try { fs.unlinkSync(TOKEN_FILE); } catch { /* ignore */ }
}

async function oauthToken(params) {
  const body = new URLSearchParams({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    ...params,
  });
  const res = await fetch('https://discord.com/api/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`OAuth ${res.status}: ${json.error_description || json.error || 'error'}`);
  return json;
}

async function authorize(ipc) {
  setStatus('authorizing', 'Acepta la autorización en la ventana de Discord');
  log('Solicitando autorización en Discord...');
  const { code } = await ipc.request(
    'AUTHORIZE',
    { client_id: config.clientId, scopes: SCOPES },
    undefined,
    5 * 60 * 1000,
  );
  const tok = await oauthToken({ grant_type: 'authorization_code', code, redirect_uri: config.redirectUri });
  return saveToken(tok);
}

async function getValidToken(ipc) {
  let tok = loadToken();
  if (tok && tok.expires_at - Date.now() < 24 * 3600 * 1000 && tok.refresh_token) {
    try {
      log('Renovando token...');
      tok = saveToken(await oauthToken({ grant_type: 'refresh_token', refresh_token: tok.refresh_token }));
    } catch (e) {
      log('No se pudo renovar el token:', e.message);
      tok = null;
    }
  }
  return tok || authorize(ipc);
}

// ---------------------------------------------------------------- discord session
let ipc = null;
let channelSubs = null; // channel id we have per-channel subscriptions for

async function subscribeChannel(channelId) {
  if (channelSubs && channelSubs !== channelId) {
    const old = channelSubs;
    for (const evt of ['VOICE_STATE_CREATE', 'VOICE_STATE_UPDATE', 'VOICE_STATE_DELETE', 'SPEAKING_START', 'SPEAKING_STOP']) {
      ipc.unsubscribe(evt, { channel_id: old }).catch(() => {});
    }
  }
  channelSubs = channelId;
  if (!channelId) return;
  for (const evt of ['VOICE_STATE_CREATE', 'VOICE_STATE_UPDATE', 'VOICE_STATE_DELETE', 'SPEAKING_START', 'SPEAKING_STOP']) {
    await ipc.subscribe(evt, { channel_id: channelId }).catch((e) => log(`SUBSCRIBE ${evt} falló:`, e.message));
  }
}

async function applyChannel(channel) {
  if (!channel || !channel.id) {
    state.channel = null;
    state.members = [];
    await subscribeChannel(null);
    broadcast();
    return;
  }
  let guildName = '';
  if (channel.guild_id) {
    try { guildName = (await ipc.request('GET_GUILD', { guild_id: channel.guild_id })).name || ''; } catch { /* ignore */ }
  }
  state.channel = { id: channel.id, name: channel.name || 'Llamada', guildName, guildId: channel.guild_id || '' };
  state.members = (channel.voice_states || []).map(toMember);
  broadcast();
  await subscribeChannel(channel.id);
}

function applyVoiceSettings(s) {
  if (!s) return;
  state.voice = { mute: !!s.mute, deaf: !!s.deaf };
  broadcast();
}

function wireEvents() {
  ipc.on('VOICE_SETTINGS_UPDATE', applyVoiceSettings);
  ipc.on('VOICE_CHANNEL_SELECT', async (d) => {
    try {
      if (!d || !d.channel_id) return applyChannel(null);
      const ch = await ipc.request('GET_CHANNEL', { channel_id: d.channel_id });
      await applyChannel(ch);
    } catch (e) { log('VOICE_CHANNEL_SELECT:', e.message); }
  });
  ipc.on('VOICE_STATE_CREATE', upsertMember);
  ipc.on('VOICE_STATE_UPDATE', upsertMember);
  ipc.on('VOICE_STATE_DELETE', (vs) => {
    const id = vs?.user?.id;
    state.members = state.members.filter((m) => m.id !== id);
    broadcast();
  });
  const setSpeaking = (on) => (d) => {
    const m = state.members.find((x) => x.id === d?.user_id);
    if (m && m.speaking !== on) { m.speaking = on; broadcast(); }
  };
  ipc.on('SPEAKING_START', setSpeaking(true));
  ipc.on('SPEAKING_STOP', setSpeaking(false));
  ipc.on('NOTIFICATION_CREATE', (n) => {
    if (!n) return;
    state.notifications.unshift({
      id: n.message?.id || String(Date.now()),
      title: n.title || '',
      body: n.body || n.message?.content || '',
      icon: n.icon_url || '',
      channelId: n.channel_id || '',
      ts: Date.now(),
    });
    state.notifications.length = Math.min(state.notifications.length, MAX_NOTIFICATIONS);
    broadcast();
  });
  ipc.on('disconnected', (why) => {
    log('Desconectado de Discord:', why);
    ipc = null;
    channelSubs = null;
    setStatus('discord-off', 'Discord no está abierto');
    scheduleConnect();
  });
}

async function connectOnce() {
  ipc = new DiscordIpc(config.clientId);
  try {
    await ipc.connect();
  } catch (e) {
    ipc = null;
    if (state.status !== 'discord-off') log('Discord no disponible:', e.message);
    setStatus('discord-off', 'Discord no está abierto');
    return false;
  }
  log('Conectado a Discord.');
  wireEvents();

  let tok = await getValidToken(ipc);
  let auth;
  try {
    auth = await ipc.request('AUTHENTICATE', { access_token: tok.access_token });
  } catch (e) {
    log('Token rechazado, se vuelve a autorizar:', e.message);
    deleteToken();
    tok = await authorize(ipc);
    auth = await ipc.request('AUTHENTICATE', { access_token: tok.access_token });
  }
  const u = auth.user;
  state.user = { id: u.id, name: u.global_name || u.username, avatar: avatarUrl(u) };
  log(`Autenticado como ${state.user.name}.`);

  for (const evt of ['VOICE_SETTINGS_UPDATE', 'VOICE_CHANNEL_SELECT', 'NOTIFICATION_CREATE']) {
    await ipc.subscribe(evt).catch((e) => log(`SUBSCRIBE ${evt} falló:`, e.message));
  }
  applyVoiceSettings(await ipc.request('GET_VOICE_SETTINGS'));
  setStatus('ready');
  await applyChannel(await ipc.request('GET_SELECTED_VOICE_CHANNEL'));
  return true;
}

let connectTimer = null;
function scheduleConnect(delay = RETRY_MS) {
  if (connectTimer) return;
  connectTimer = setTimeout(async () => {
    connectTimer = null;
    try {
      const ok = await connectOnce();
      if (!ok) scheduleConnect();
    } catch (e) {
      log('Error:', e.message);
      setStatus('error', e.message);
      if (ipc) { const i = ipc; ipc = null; i.removeAllListeners('disconnected'); i.close(); }
      scheduleConnect(RETRY_MS * 3);
    }
  }, delay);
}

// ---------------------------------------------------------------- channel picker
const VOICE_TYPES = new Set([2, 13]); // GUILD_VOICE, GUILD_STAGE_VOICE

function memberLite(vs) {
  const u = vs.user || {};
  return { id: u.id, name: vs.nick || u.global_name || u.username || '???', avatar: avatarUrl(u) };
}

async function listGuilds() {
  const { guilds = [] } = await ipc.request('GET_GUILDS');
  return guilds.map((g) => ({ id: g.id, name: g.name, icon: g.icon_url || '' }));
}

async function listVoiceChannels(guildId) {
  const { channels = [] } = await ipc.request('GET_CHANNELS', { guild_id: guildId });
  const voice = channels.filter((c) => VOICE_TYPES.has(c.type)).slice(0, 40);
  // GET_CHANNELS only returns id/name/type; GET_CHANNEL adds who is inside.
  const full = await Promise.all(voice.map((c) =>
    ipc.request('GET_CHANNEL', { channel_id: c.id }).catch(() => null)));
  return voice.map((c, i) => ({
    id: c.id,
    name: c.name,
    stage: c.type === 13,
    position: full[i]?.position ?? i,
    members: (full[i]?.voice_states || []).map(memberLite),
  })).sort((a, b) => a.position - b.position);
}

// ---------------------------------------------------------------- widget commands
async function handleCommand(msg, client) {
  const reply = (obj) => client && client.send(JSON.stringify(obj));
  if (msg.cmd === 'clearNotifications') {
    state.notifications = [];
    return broadcast();
  }
  if (msg.cmd === 'dismissNotification') {
    state.notifications = state.notifications.filter((n) => n.id !== msg.id);
    return broadcast();
  }
  // Opening Discord is the bridge's own job: there is no RPC connection to ask yet.
  if (msg.cmd === 'launch') {
    try { await launchDiscord(log); } catch (e) { log('No se pudo abrir Discord:', e.message); }
    return;
  }
  if (DEMO) return demoCommand(msg, reply);
  if (!ipc || state.status !== 'ready') return;

  switch (msg.cmd) {
    case 'listGuilds':
      reply({ type: 'guilds', data: await listGuilds() });
      break;
    case 'listChannels': {
      const guildId = String(msg.guildId || '');
      if (!guildId) return;
      try {
        reply({ type: 'channels', guildId, data: await listVoiceChannels(guildId) });
      } catch (e) {
        reply({ type: 'channels', guildId, data: [], error: e.message });
      }
      break;
    }
    case 'joinChannel': {
      const channelId = String(msg.channelId || '');
      if (!channelId || (state.channel && state.channel.id === channelId)) return;
      try {
        await ipc.request('SELECT_VOICE_CHANNEL', { channel_id: channelId, force: true });
      } catch (e) {
        reply({ type: 'error', cmd: 'joinChannel', message: e.message });
        throw e;
      }
      break;
    }
    case 'leaveChannel':
      await ipc.request('SELECT_VOICE_CHANNEL', { channel_id: null });
      break;
    case 'toggleMute':
      applyVoiceSettings(await ipc.request('SET_VOICE_SETTINGS', { mute: !state.voice.mute }));
      break;
    case 'toggleDeaf':
      applyVoiceSettings(await ipc.request('SET_VOICE_SETTINGS', { deaf: !state.voice.deaf }));
      break;
    case 'setUserVolume': {
      const m = state.members.find((x) => x.id === msg.userId);
      const volume = Math.max(0, Math.min(200, Math.round(Number(msg.volume))));
      if (!m || m.isMe || !Number.isFinite(volume)) return;
      m.volume = volume;
      broadcast();
      await ipc.request('SET_USER_VOICE_SETTINGS', { user_id: m.id, volume });
      break;
    }
    case 'toggleUserMute': {
      const m = state.members.find((x) => x.id === msg.userId);
      if (!m || m.isMe) return;
      m.localMute = !m.localMute;
      broadcast();
      await ipc.request('SET_USER_VOICE_SETTINGS', { user_id: m.id, mute: m.localMute });
      break;
    }
    default:
      log('Comando desconocido:', String(msg.cmd));
  }
}

// ---------------------------------------------------------------- demo mode
// `node bridge.mjs --demo` fakes a voice channel so the widget can be tested
// without Discord or a Discord application.
const DEMO = process.argv.some((a) => a === '--demo' || a.startsWith('--demo='));

// Invented avatars for the demo: initials on a colour, drawn as an inline SVG
// (no downloads, no real people).
const DEMO_COLORS = ['#e5484d', '#f76b15', '#ffb224', '#46a758', '#12a594', '#0090ff', '#6e56cf', '#d6409f', '#8d8d86'];
function demoAvatar(name, n = 0) {
  const words = String(name).replace(/[^\p{L}\p{N} ]/gu, '').split(/\s+/).filter(Boolean);
  const ini = (words.length > 1 ? words[0][0] + words[1][0] : (words[0] || '?').slice(0, 2)).toUpperCase();
  let h = n;
  for (const c of String(name)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const bg = DEMO_COLORS[h % DEMO_COLORS.length];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" fill="${bg}"/>` +
    `<circle cx="104" cy="22" r="58" fill="#fff" opacity=".12"/>` +
    `<text x="64" y="64" dy=".35em" text-anchor="middle" font-family="Segoe UI,Arial,sans-serif" font-size="52" font-weight="700" fill="#fff">${ini}</text></svg>`;
  return 'data:image/svg+xml,' + encodeURIComponent(svg);
}

// --lang=en shows the demo's sample data in English (default: Spanish).
const DEMO_EN = process.argv.includes('--lang=en');
const D = (es, en) => (DEMO_EN ? en : es);

function startDemo() {
  const fake = (id, name, extra = {}) => ({
    id, name, avatar: demoAvatar(name),
    selfMute: false, selfDeaf: false, serverMute: false, serverDeaf: false,
    volume: 100, localMute: false, speaking: false, isMe: false, ...extra,
  });
  state.user = { id: '1', name: D('Tú', 'You') };
  state.channel = { id: 'c1', name: 'General', guildName: DEMO_GUILDS[0].name, guildId: 'g1' };
  state.members = [
    fake('1', D('Tú', 'You'), { isMe: true }),
    fake('2', 'Arthas'),
    fake('3', D('Jaina Valiente', 'Jaina Proudmoore'), { volume: 140 }),
    fake('4', 'Thrall', { selfMute: true }),
    fake('5', 'Sylvanas', { localMute: true }),
    fake('6', 'Anduin'),
  ];
  // --demo=N sets how many people are in the fake channel.
  const arg = process.argv.find((a) => a.startsWith('--demo='));
  const count = arg ? Math.max(1, Math.min(60, Number(arg.split('=')[1]) || 6)) : 6;
  const extra = ['Illidan', 'Tyrande', 'Malfurion', 'Garrosh', 'Varian', 'Vol\'jin', 'Baine', 'Velen', 'Khadgar', 'Medivh',
    'Uther', 'Kael\'thas', 'Lor\'themar', 'Gelbin', 'Magni', 'Moira', 'Rexxar', 'Chen', 'Alleria', 'Turalyon'];
  for (let i = state.members.length; i < count; i++) state.members.push(fake(String(i + 1), extra[(i - 6) % extra.length] + (i >= 26 ? ' ' + i : '')));
  state.members.length = Math.min(state.members.length, count);
  setStatus('ready');
  setInterval(() => {
    for (const m of state.members) m.speaking = !m.selfMute && Math.random() < 0.15;
    broadcast();
  }, 900);
  const msgs = [
    [D('Arthas (#general, Los del WoW)', 'Arthas (#general, WoW Crew)'), D('@Tú ¿entras a la raid esta noche?', '@You joining the raid tonight?')],
    [D('Jaina Valiente', 'Jaina Proudmoore'), D('Te he pasado el enlace por privado', 'I sent you the link in a DM')],
    [D('Thrall (#bandas, Los del WoW)', 'Thrall (#raids, WoW Crew)'), D('@Tú falta un healer', '@You we need a healer')],
  ];
  let k = 0;
  setInterval(() => {
    const [title, body] = msgs[k++ % msgs.length];
    state.notifications.unshift({ id: String(Date.now()), title, body, icon: demoAvatar(title.split(' (')[0]), channelId: 'x', ts: Date.now() });
    state.notifications.length = Math.min(state.notifications.length, MAX_NOTIFICATIONS);
    broadcast();
  }, 8000);
}

const DEMO_GUILDS = [
  { id: 'g1', name: D('Los del WoW', 'WoW Crew'), icon: demoAvatar(D('Los del WoW', 'WoW Crew')) },
  { id: 'g2', name: D('La Taberna', 'The Tavern'), icon: demoAvatar(D('La Taberna', 'The Tavern')) },
  { id: 'g3', name: D('Amigos', 'Friends'), icon: '' },
];
const DEMO_CHANNELS = {
  g1: [['c1', 'General'], ['c2', D('Banda heroica', 'Heroic raid')], ['c3', D('Míticas+', 'Mythic+')], ['c4', 'AFK']],
  g2: [['c5', D('Jugando en grupo', 'Group play')], ['c6', D('Charla', 'Chat')], ['c7', 'Streaming']],
  g3: [['c8', D('Sala 1', 'Room 1')]],
};

function demoCommand(msg, reply) {
  if (msg.cmd === 'listGuilds') return reply({ type: 'guilds', data: DEMO_GUILDS });
  if (msg.cmd === 'listChannels') {
    const list = (DEMO_CHANNELS[msg.guildId] || []).map(([id, name], i) => ({
      id, name, stage: false, position: i,
      members: id === state.channel?.id
        ? state.members.slice(0, 8).map((m) => ({ id: m.id, name: m.name, avatar: m.avatar }))
        : Array.from({ length: (id.charCodeAt(1) * 7) % 4 }, (_, k) => ({ id: id + k, name: D('Usuario ', 'User ') + k, avatar: demoAvatar(D('Usuario ', 'User ') + k, id.charCodeAt(1)) })),
    }));
    return reply({ type: 'channels', guildId: msg.guildId, data: list });
  }
  if (msg.cmd === 'joinChannel') {
    for (const [gid, chans] of Object.entries(DEMO_CHANNELS)) {
      const ch = chans.find(([id]) => id === msg.channelId);
      if (ch) state.channel = { id: ch[0], name: ch[1], guildId: gid, guildName: DEMO_GUILDS.find((g) => g.id === gid).name };
    }
    return broadcast();
  }
  if (msg.cmd === 'leaveChannel') { state.channel = null; return broadcast(); }
  const m = state.members.find((x) => x.id === msg.userId);
  if (msg.cmd === 'toggleMute') state.voice.mute = !state.voice.mute;
  else if (msg.cmd === 'toggleDeaf') state.voice.deaf = !state.voice.deaf;
  else if (msg.cmd === 'setUserVolume' && m) m.volume = Math.max(0, Math.min(200, Math.round(Number(msg.volume))));
  else if (msg.cmd === 'toggleUserMute' && m) m.localMute = !m.localMute;
  broadcast();
}

// ---------------------------------------------------------------- start
const server = createWsServer({
  port: config.port,
  log,
  onConnection(client) {
    clients.add(client);
    client.send(JSON.stringify({ type: 'state', data: state }));
    sendWindowsLanguage(client);
    client.on('message', (text) => {
      let msg;
      try { msg = JSON.parse(text); } catch { return; }
      if (!msg || typeof msg.cmd !== 'string') return;
      handleCommand(msg, client).catch((e) => log(`Comando ${msg.cmd} falló:`, e.message));
    });
    client.on('close', () => clients.delete(client));
  },
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    log(`El puerto ${config.port} ya está en uso. ¿Hay otro puente abierto?`);
    process.exit(1);
  }
  log('Error del servidor:', e.message);
});

server.on('listening', () => {
  log(`Puente escuchando en ws://127.0.0.1:${config.port}`);
  if (DEMO) {
    log('Modo demo: datos de prueba, sin Discord.');
    startDemo();
    return;
  }
  if (!config.clientId || !config.clientSecret) {
    log('Falta clientId / clientSecret en bridge/config.json');
    setStatus('no-config', 'Falta configurar la app de Discord (config.json)');
    return;
  }
  scheduleConnect(0);
});

process.on('SIGINT', () => { if (ipc) ipc.close(); process.exit(0); });
