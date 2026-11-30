// YTMusicEdge service worker. Keeps one WebSocket to the local YTMusicEdge bridge
// (ws://127.0.0.1:47826) while a YouTube Music tab or app window is open, and relays
// messages between the bridge and that tab. The connection lives here, not in the page,
// because Chrome asks for "local network" permission when a web page talks to 127.0.0.1.
const BRIDGE_URL = 'ws://127.0.0.1:47826';
const RETRY_MS = 3000;
const VERSION = chrome.runtime.getManifest().version;

const tabs = new Set();   // connected content-script ports
let active = null;        // the port whose player the widget controls
let ws = null;
let wsOpen = false;
let retryTimer = null;

function sendToBridge(msg) {
  if (wsOpen) try { ws.send(JSON.stringify(msg)); } catch { /* closing */ }
}

function setActive(port) {
  if (active === port) return;
  active = port;
  try { port.postMessage({ type: 'resync' }); } catch { /* gone */ }
}

function openBridge() {
  clearTimeout(retryTimer);
  retryTimer = null;
  if (ws || !tabs.size) return;
  let sock;
  try { sock = new WebSocket(BRIDGE_URL); } catch { scheduleRetry(); return; }
  ws = sock;
  sock.onopen = () => {
    wsOpen = true;
    sock.send(JSON.stringify({ type: 'hello', role: 'player', version: VERSION }));
    if (active) try { active.postMessage({ type: 'resync' }); } catch { /* gone */ }
  };
  sock.onmessage = (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    if (!msg || msg.type === 'ping') return;
    if (active) {
      try { active.postMessage(msg); return; } catch { /* fall through */ }
    }
    if (msg.id != null) sendToBridge({ type: 'reply', id: msg.id, error: 'YouTube Music is not open' });
  };
  sock.onclose = () => {
    if (ws === sock) { ws = null; wsOpen = false; }
    scheduleRetry();
  };
  sock.onerror = () => { /* onclose follows */ };
}

function scheduleRetry() {
  if (!retryTimer && tabs.size) retryTimer = setTimeout(openBridge, RETRY_MS);
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'ytmusicedge') return;
  tabs.add(port);
  if (!active) setActive(port);
  openBridge();

  port.onMessage.addListener((msg) => {
    if (!msg || msg.type === 'ping') return;
    // The tab that starts playing takes over, so the widget follows the music.
    if (msg.type === 'state' && msg.data && msg.data.playing && !msg.data.buffering && active !== port) setActive(port);
    if (port === active) sendToBridge(msg);
  });

  port.onDisconnect.addListener(() => {
    tabs.delete(port);
    if (active === port) {
      active = null;
      const next = Array.from(tabs).pop();
      if (next) setActive(next);
      else sendToBridge({ type: 'gone' });
    }
    if (!tabs.size && ws) { try { ws.close(); } catch { /* ignore */ } }
  });
});
