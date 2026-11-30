// YTMusicEdge content script (isolated world). Relays messages between the page agent
// (page-agent.js, MAIN world) and the extension service worker (background.js).
(() => {
  const FROM_AGENT = 'ytmusicedge-agent';
  const FROM_CONTENT = 'ytmusicedge-content';
  let port = null;

  const toAgent = (msg) => window.postMessage({ source: FROM_CONTENT, msg }, location.origin);

  function connect() {
    // After the extension is reloaded or removed this script is orphaned: stop quietly.
    if (!chrome.runtime || !chrome.runtime.id) return;
    try {
      port = chrome.runtime.connect({ name: 'ytmusicedge' });
    } catch {
      port = null;
      return;
    }
    port.onMessage.addListener((msg) => toAgent(msg));
    port.onDisconnect.addListener(() => {
      port = null;
      setTimeout(connect, 1000);
    });
  }

  window.addEventListener('message', (ev) => {
    if (ev.source !== window || !ev.data || ev.data.source !== FROM_AGENT) return;
    if (!port) return;
    try { port.postMessage(ev.data.msg); } catch { /* reconnecting */ }
  });

  // Keeps the service worker awake while YouTube Music is open.
  setInterval(() => {
    if (port) try { port.postMessage({ type: 'ping' }); } catch { /* reconnecting */ }
  }, 20000);

  connect();
})();
