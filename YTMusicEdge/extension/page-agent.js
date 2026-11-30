// YTMusicEdge page agent. Runs inside music.youtube.com (MAIN world) so it can use the
// web app's own player, queue store and InnerTube API with the signed-in session.
// It talks to content.js (isolated world) with window.postMessage; content.js relays
// to the extension service worker, which relays to the local YTMusicEdge bridge.
(() => {
  if (window.__ytmusicEdgeAgent) return;
  window.__ytmusicEdgeAgent = true;

  const FROM_AGENT = 'ytmusicedge-agent';
  const FROM_CONTENT = 'ytmusicedge-content';
  const MAX_LIST = 200;
  const MAX_CARDS = 30;

  const post = (msg) => window.postMessage({ source: FROM_AGENT, msg }, location.origin);

  // ------------------------------------------------------------ page objects
  const $player = () => document.getElementById('movie_player');
  const $bar = () => document.querySelector('ytmusic-player-bar');
  const $app = () => document.querySelector('ytmusic-app');
  const store = () => {
    const q = document.querySelector('ytmusic-player-queue');
    return q && typeof q.getState === 'function' && typeof q.dispatch === 'function' ? q : null;
  };

  // ------------------------------------------------------------ InnerTube helpers
  const text = (t) => {
    if (!t) return '';
    if (t.simpleText != null) return String(t.simpleText);
    return Array.isArray(t.runs) ? t.runs.map((r) => r.text || '').join('') : '';
  };

  // Keys never worth descending into: menus hold "go to artist", "start radio"... endpoints
  // that would be mistaken for the item's own action.
  const SKIP = new Set(['menu', 'menuRenderer', 'trackingParams', 'clickTrackingParams', 'loggingContext', 'subscribeButton',
    'badges', 'accessibility', 'accessibilityData', 'responseContext', 'frameworkUpdates', 'contextMenu',
    'loggingDirectives', 'shareEntityEndpoint']);

  function find(o, pred, depth = 0) {
    if (!o || typeof o !== 'object' || depth > 14) return null;
    if (Array.isArray(o)) {
      for (const x of o) { const r = find(x, pred, depth + 1); if (r) return r; }
      return null;
    }
    for (const k of Object.keys(o)) {
      if (SKIP.has(k)) continue;
      const hit = pred(k, o[k]);
      if (hit) return hit;
      const r = find(o[k], pred, depth + 1);
      if (r) return r;
    }
    return null;
  }

  const defined = (o) => {
    const out = {};
    for (const k of Object.keys(o)) if (o[k] !== undefined && o[k] !== null && o[k] !== '') out[k] = o[k];
    return out;
  };

  // Picks a thumbnail of about `size` px and asks Google's image server for that size.
  function thumbOf(o, size = 226) {
    const list = find(o, (k, v) => (k === 'thumbnails' && Array.isArray(v) && v.length ? v : null));
    if (!list) return '';
    const sorted = list.filter((t) => t && t.url).sort((a, b) => (a.width || 0) - (b.width || 0));
    if (!sorted.length) return '';
    const pick = sorted.find((t) => (t.width || 0) >= size) || sorted[sorted.length - 1];
    let url = pick.url;
    if (url.startsWith('//')) url = 'https:' + url;
    if (/googleusercontent\.com|ggpht\.com/.test(url)) url = url.replace(/=w\d+-h\d+[^&?#]*/, `=w${size}-h${size}-l90-rj`);
    return url;
  }

  function kindOf(pageType) {
    if (/ARTIST|USER_CHANNEL/.test(pageType)) return 'artist';
    if (/ALBUM|AUDIOBOOK/.test(pageType)) return 'album';
    if (/PLAYLIST|PODCAST_SHOW/.test(pageType)) return 'playlist';
    if (/EPISODE|NON_MUSIC_AUDIO_TRACK/.test(pageType)) return 'episode';
    return 'page';
  }

  function browseOf(ep) {
    const b = ep && ep.browseEndpoint;
    if (!b || !b.browseId) return null;
    const cfg = b.browseEndpointContextSupportedConfigs && b.browseEndpointContextSupportedConfigs.browseEndpointContextMusicConfig;
    return defined({ browseId: b.browseId, params: b.params, kind: kindOf((cfg && cfg.pageType) || '') });
  }

  function cleanPlay(ep) {
    if (!ep) return null;
    if (ep.watchEndpoint) {
      const w = ep.watchEndpoint;
      if (!w.videoId && !w.playlistId) return null;
      return { watchEndpoint: defined({ videoId: w.videoId, playlistId: w.playlistId, params: w.params, index: w.index, playerParams: w.playerParams }) };
    }
    if (ep.watchPlaylistEndpoint) {
      const w = ep.watchPlaylistEndpoint;
      return w.playlistId ? { watchPlaylistEndpoint: defined({ playlistId: w.playlistId, params: w.params }) } : null;
    }
    return null;
  }

  const playOf = (o) => cleanPlay(find(o, (k, v) =>
    ((k === 'watchEndpoint' || k === 'watchPlaylistEndpoint') && v && typeof v === 'object' ? { [k]: v } : null)));

  function linksOf(runs) {
    const out = [];
    for (const r of runs || []) {
      const b = browseOf(r.navigationEndpoint);
      if (b && (b.kind === 'artist' || b.kind === 'album') && !out.some((x) => x.browseId === b.browseId)) out.push(Object.assign({ label: r.text }, b));
    }
    return out;
  }

  function item(key, r) {
    if (!r) return null;
    let it = null;
    if (key === 'musicResponsiveListItemRenderer') {
      const cols = (r.flexColumns || []).map((c) => (c.musicResponsiveListItemFlexColumnRenderer || {}).text);
      const fixed = (r.fixedColumns || []).map((c) => text((c.musicResponsiveListItemFixedColumnRenderer || {}).text)).filter(Boolean);
      const vid = r.playlistItemData && r.playlistItemData.videoId;
      const titleRun = cols[0] && cols[0].runs && cols[0].runs[0];
      it = {
        title: text(cols[0]),
        subtitle: cols.slice(1).map(text).filter(Boolean).join(' • '),
        length: fixed[0] || '',
        thumb: thumbOf(r.thumbnail, 120),
        browse: browseOf(r.navigationEndpoint) || browseOf(titleRun && titleRun.navigationEndpoint),
        play: playOf(r.overlay) || playOf(cols[0]) || (vid ? { watchEndpoint: { videoId: vid } } : null),
        videoId: vid || '',
        links: linksOf(cols.slice(1).flatMap((c) => (c && c.runs) || [])),
      };
    } else if (key === 'musicTwoRowItemRenderer') {
      const nav = r.navigationEndpoint || {};
      it = {
        title: text(r.title),
        subtitle: text(r.subtitle),
        thumb: thumbOf(r.thumbnailRenderer, 226),
        browse: browseOf(nav),
        play: cleanPlay(nav) || playOf(r.thumbnailOverlay),
        links: linksOf(r.subtitle && r.subtitle.runs),
      };
    } else if (key === 'musicCardShelfRenderer') {
      const run = r.title && r.title.runs && r.title.runs[0];
      it = {
        title: text(r.title),
        subtitle: text(r.subtitle),
        thumb: thumbOf(r.thumbnail, 226),
        browse: browseOf(run && run.navigationEndpoint) || browseOf(r.onTap),
        play: cleanPlay(r.onTap) || playOf(r.thumbnailOverlay) || playOf(r.buttons),
        links: linksOf(r.subtitle && r.subtitle.runs),
      };
    } else if (key === 'musicMultiRowListItemRenderer') {
      it = {
        title: text(r.title),
        subtitle: text(r.subtitle),
        thumb: thumbOf(r.thumbnail, 120),
        browse: browseOf(r.onTap),
        play: cleanPlay(r.onTap) || playOf(r.overlay),
        links: [],
      };
    } else if (key === 'playlistPanelVideoRenderer') {
      it = {
        title: text(r.title),
        subtitle: text(r.shortBylineText),
        length: text(r.lengthText),
        thumb: thumbOf(r.thumbnail, 120),
        browse: null,
        play: cleanPlay(r.navigationEndpoint),
        videoId: r.videoId || '',
        links: linksOf(r.longBylineText && r.longBylineText.runs),
      };
    }
    if (!it || !it.title || (!it.browse && !it.play)) return null;
    // YouTube Music's own "Shuffle play" and "Start mix / radio" from the item's menu.
    it.shuffle = menuPlay(r, 'MUSIC_SHUFFLE');
    it.radio = menuPlay(r, 'MIX');
    // Songs and videos only play; artists, albums and playlists open a page.
    it.kind = it.browse ? it.browse.kind : 'song';
    const w = it.play && it.play.watchEndpoint;
    if (it.kind === 'song' && !it.videoId && w && w.videoId) it.videoId = w.videoId;
    const pl = it.play && ((it.play.watchPlaylistEndpoint && it.play.watchPlaylistEndpoint.playlistId) || (w && w.playlistId));
    if (pl && it.kind !== 'song') it.playlistId = pl;
    return defined(it);
  }

  const ITEM_KEYS = ['musicResponsiveListItemRenderer', 'musicTwoRowItemRenderer', 'musicMultiRowListItemRenderer', 'playlistPanelVideoRenderer'];
  function itemsOf(list, max) {
    const out = [];
    for (const c of list || []) {
      const k = c && ITEM_KEYS.find((x) => c[x]);
      const it = k ? item(k, c[k]) : null;
      if (it) out.push(it);
      if (out.length >= max) break;
    }
    return out;
  }

  function actionOf(ep) {
    if (!ep) return null;
    if (ep.searchEndpoint) return { search: defined({ query: ep.searchEndpoint.query, params: ep.searchEndpoint.params }) };
    const b = browseOf(ep);
    return b ? { browse: b } : null;
  }

  // "Load more" tokens come in two shapes: nextContinuationData (older shelves and the
  // home feed) and a trailing continuationItemRenderer (playlists).
  function contOf(v) {
    const n = v && Array.isArray(v.continuations) && v.continuations[0] && v.continuations[0].nextContinuationData;
    if (n && n.continuation) return { token: n.continuation, style: 'next' };
    const list = v && (v.contents || v.items);
    const last = Array.isArray(list) && list[list.length - 1];
    const cir = last && last.continuationItemRenderer;
    const cmd = cir && cir.continuationEndpoint && cir.continuationEndpoint.continuationCommand;
    return cmd && cmd.token ? { token: cmd.token, style: 'command' } : null;
  }

  function chipsOf(chips) {
    const out = [];
    for (const c of chips || []) {
      const r = c.chipCloudChipRenderer;
      if (!r) continue;
      const action = actionOf(r.navigationEndpoint) || actionOf(r.onDeselectedCommand);
      const label = text(r.text);
      if (label && action) out.push({ label, selected: !!r.isSelected, action });
    }
    return out;
  }

  function header(k, v) {
    const round = k === 'musicImmersiveHeaderRenderer' || k === 'musicVisualHeaderRenderer';
    return defined({
      title: text(v.title),
      subtitle: [text(v.straplineTextOne), text(v.subtitle), text(v.secondSubtitle)].filter(Boolean).join(' • '),
      thumb: thumbOf(v.thumbnail, 400) || thumbOf(v.foregroundThumbnail, 400) || thumbOf(v, 400),
      round,
      play: playOf(v.buttons) || playOf(v.playButton) || playOf(v.startRadioButton) || playOf(v),
      shuffle: menuPlay(v, 'MUSIC_SHUFFLE'),
      radio: menuPlay(v, 'MIX'),
    });
  }

  // A play action from an item's or header's own menu, picked by its icon
  // (MUSIC_SHUFFLE = "Shuffle play", MIX = "Start mix" / "Start radio").
  function menuPlay(r, iconType) {
    const menu = r && ((r.menu && r.menu.menuRenderer) || findKey(r, 'menuRenderer'));
    for (const i of (menu && menu.items) || []) {
      const m = i.menuNavigationItemRenderer;
      if (m && m.icon && m.icon.iconType === iconType) return cleanPlay(m.navigationEndpoint);
    }
    return null;
  }

  function parsePage(json) {
    const page = { header: null, sections: [], chips: [] };
    // Search results now come as a titled empty shelf followed by one item per section:
    // loose items are gathered into a section named after that shelf.
    let pendingTitle = '';
    const add = (title, layout, list, moreEp) => {
      const items = itemsOf(list, layout === 'list' ? MAX_LIST : MAX_CARDS);
      if (items.length) page.sections.push(defined({ title, layout, items, more: actionOf(moreEp) }));
      else if (title) pendingTitle = title;
    };
    const setCont = (c) => { if (c && !page.continuation) page.continuation = c; };
    const addLoose = (k, v) => {
      const it = item(k, v);
      if (!it) return;
      let sec = page.sections[page.sections.length - 1];
      if (!sec || !sec.loose) {
        sec = { title: pendingTitle, layout: k === 'musicTwoRowItemRenderer' ? 'grid' : 'list', items: [], loose: true };
        page.sections.push(sec);
        pendingTitle = '';
      }
      if (sec.items.length < MAX_LIST) sec.items.push(it);
    };
    const walk = (o, depth) => {
      if (!o || typeof o !== 'object' || depth > 24) return;
      if (Array.isArray(o)) { o.forEach((x) => walk(x, depth + 1)); return; }
      for (const k of Object.keys(o)) {
        if (SKIP.has(k)) continue;
        const v = o[k];
        if (k === 'tabs' && Array.isArray(v)) {
          const t = v.find((x) => x.tabRenderer && x.tabRenderer.selected && x.tabRenderer.content) || v.find((x) => x.tabRenderer && x.tabRenderer.content);
          if (t) walk(t, depth + 1);
          continue;
        }
        switch (k) {
          case 'musicShelfRenderer':
          case 'musicPlaylistShelfRenderer':
            add(text(v.title), 'list', v.contents, v.bottomEndpoint);
            setCont(contOf(v));
            continue;
          case 'musicCarouselShelfRenderer': {
            const h = (v.header && (v.header.musicCarouselShelfBasicHeaderRenderer || v.header.musicCarouselShelfHeaderRenderer)) || {};
            const moreBtn = h.moreContentButton && h.moreContentButton.buttonRenderer;
            const titleRun = h.title && h.title.runs && h.title.runs[0];
            add(text(h.title), 'cards', v.contents, (moreBtn && moreBtn.navigationEndpoint) || (titleRun && titleRun.navigationEndpoint));
            continue;
          }
          case 'gridRenderer':
            add(text(v.header && v.header.gridHeaderRenderer && v.header.gridHeaderRenderer.title), 'grid', v.items);
            setCont(contOf(v));
            continue;
          case 'continuationItemRenderer': {
            const cmd = v.continuationEndpoint && v.continuationEndpoint.continuationCommand;
            if (cmd && cmd.token) setCont({ token: cmd.token, style: 'command' });
            continue;
          }
          case 'continuations':
            setCont(contOf(o));
            continue;
          case 'musicCardShelfRenderer': {
            const top = item(k, v);
            const items = (top ? [Object.assign(top, { top: true })] : []).concat(itemsOf(v.contents, 10));
            if (items.length) page.sections.push({ title: '', layout: 'list', items });
            continue;
          }
          case 'musicResponsiveListItemRenderer':
          case 'musicTwoRowItemRenderer':
          case 'musicMultiRowListItemRenderer':
            addLoose(k, v);
            continue;
          case 'chipCloudRenderer':
            if (!page.chips.length) page.chips = chipsOf(v.chips);
            continue;
          case 'musicImmersiveHeaderRenderer':
          case 'musicVisualHeaderRenderer':
          case 'musicResponsiveHeaderRenderer':
          case 'musicDetailHeaderRenderer':
            if (!page.header) page.header = header(k, v);
            continue;
          default:
            walk(v, depth + 1);
        }
      }
    };
    walk(json && json.header, 0);
    walk(json && json.contents, 0);
    walk(json && json.continuationContents, 0);
    walk(json && json.onResponseReceivedActions, 0);
    for (const s of page.sections) delete s.loose;
    // Album and playlist play buttons are entity-key commands now; playing the first
    // track with the list's playlistId does the same thing.
    const first = page.sections[0] && page.sections[0].layout === 'list' && page.sections[0].items[0];
    const firstPlay = first && first.play && first.play.watchEndpoint && first.play.watchEndpoint.playlistId ? first.play : null;
    if (page.header && page.header.round !== true && firstPlay) page.header.play = firstPlay;
    page.title = (page.header && page.header.title) || '';
    return page;
  }

  async function authHeader() {
    const m = document.cookie.match(/(?:^|; )(?:__Secure-3PAPISID|SAPISID)=([^;]+)/);
    if (!m) return '';
    const ts = Math.floor(Date.now() / 1000);
    const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(`${ts} ${m[1]} ${location.origin}`));
    const hex = Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
    return `SAPISIDHASH ${ts}_${hex}`;
  }

  async function api(endpoint, body, query) {
    const cfg = window.ytcfg;
    if (!cfg || typeof cfg.get !== 'function') throw new Error('YouTube Music is still loading');
    const headers = {
      'Content-Type': 'application/json',
      'X-Goog-AuthUser': String(cfg.get('SESSION_INDEX') || 0),
      'X-Origin': location.origin,
      'X-Youtube-Client-Name': String(cfg.get('INNERTUBE_CONTEXT_CLIENT_NAME') || 67),
      'X-Youtube-Client-Version': String(cfg.get('INNERTUBE_CLIENT_VERSION') || ''),
    };
    const auth = await authHeader();
    if (auth) headers.Authorization = auth;
    const visitor = cfg.get('VISITOR_DATA');
    if (visitor) headers['X-Goog-Visitor-Id'] = visitor;
    const qs = new URLSearchParams(Object.assign({}, query || {}, { prettyPrint: 'false' }));
    const res = await fetch(`/youtubei/v1/${endpoint}?${qs}`, {
      method: 'POST',
      credentials: 'include',
      headers,
      body: JSON.stringify(Object.assign({ context: cfg.get('INNERTUBE_CONTEXT') }, body)),
    });
    if (!res.ok) throw new Error(`YouTube Music answered HTTP ${res.status}`);
    return res.json();
  }

  // ------------------------------------------------------------ player state
  const queueRenderer = (it) => (it && (it.playlistPanelVideoRenderer ||
    (it.playlistPanelVideoWrapperRenderer && it.playlistPanelVideoWrapperRenderer.primaryRenderer &&
      it.playlistPanelVideoWrapperRenderer.primaryRenderer.playlistPanelVideoRenderer))) || null;

  function artOf(md) {
    const list = (md && md.artwork) || [];
    let best = '';
    let bestW = -1;
    for (const a of list) {
      const w = parseInt(String(a.sizes || '').split('x')[0], 10) || 0;
      if (w > bestW) { best = a.src; bestW = w; }
    }
    return best;
  }

  function readState() {
    const p = $player();
    const s = store();
    const q = s ? s.getState().queue : null;
    const vd = p && p.getVideoData ? p.getVideoData() || {} : {};
    const md = navigator.mediaSession && navigator.mediaSession.metadata;
    const ps = p && p.getPlayerState ? p.getPlayerState() : -1;
    const likeEl = $bar() && $bar().querySelector('ytmusic-like-button-renderer');
    let track = null;
    if (vd.video_id) {
      let art = artOf(md);
      if (!art && q) art = thumbOf(queueRenderer(q.items[q.selectedItemIndex]), 544);
      track = {
        videoId: vd.video_id,
        title: (md && md.title) || vd.title || '',
        artist: (md && md.artist) || vd.author || '',
        album: (md && md.album) || '',
        art,
      };
    }
    return {
      track,
      playing: ps === 1 || ps === 3,
      buffering: ps === 3,
      position: p && p.getCurrentTime ? Number(p.getCurrentTime()) || 0 : 0,
      duration: p && p.getDuration ? Number(p.getDuration()) || 0 : 0,
      volume: p && p.getVolume ? p.getVolume() : 100,
      muted: !!(p && p.isMuted && p.isMuted()),
      like: (likeEl && likeEl.getAttribute('like-status')) || 'INDIFFERENT',
      repeat: (q && q.repeatMode) || 'NONE',
      shuffle: !!(q && q.shuffleEnabled),
      canEditQueue: !!s,
    };
  }

  function readQueue() {
    const s = store();
    if (!s) return { items: [], selected: -1 };
    const q = s.getState().queue;
    const items = [];
    (q.items || []).forEach((it, i) => {
      const r = queueRenderer(it);
      if (!r) return;
      items.push({ i, videoId: r.videoId || '', title: text(r.title), artist: text(r.shortBylineText), length: text(r.lengthText), thumb: thumbOf(r.thumbnail, 120) });
    });
    return { items, selected: typeof q.selectedItemIndex === 'number' ? q.selectedItemIndex : -1 };
  }

  let lastStateKey = '';
  let lastPosAt = 0;
  let lastPos = 0;
  let lastPlaying = false;
  let lastQueueKey = '';

  function pushState(force) {
    const st = readState();
    const key = JSON.stringify(Object.assign({}, st, { position: 0 }));
    const now = Date.now();
    const expected = lastPos + (lastPlaying ? (now - lastPosAt) / 1000 : 0);
    const jumped = Math.abs(st.position - expected) > 1.5;
    if (force || key !== lastStateKey || jumped || now - lastPosAt > 5000) {
      lastStateKey = key;
      lastPos = st.position;
      lastPosAt = now;
      lastPlaying = st.playing && !st.buffering;
      post({ type: 'state', data: st });
    }
  }

  function pushQueue(force) {
    const q = readQueue();
    const key = q.selected + '|' + q.items.map((x) => x.videoId).join(',');
    if (force || key !== lastQueueKey) {
      lastQueueKey = key;
      post({ type: 'queue', data: q });
    }
  }

  // ------------------------------------------------------------ actions
  function clickBar(selector) {
    const bar = $bar();
    const el = bar && bar.querySelector(selector);
    if (!el) return false;
    el.click();
    return true;
  }

  function navigate(endpoint) {
    const ep = cleanPlay(endpoint);
    if (!ep) throw new Error('Nothing to play');
    const app = $app();
    if (!app) throw new Error('YouTube Music is still loading');
    app.dispatchEvent(new CustomEvent('yt-navigate', { detail: { endpoint: ep }, bubbles: true, composed: true }));
  }

  // ------------------------------------------------------------ lyrics
  // The web client only gets plain lyrics. The same request made as YouTube Music's
  // Android app also returns synced lyrics (a start time per line), so that is tried
  // first, with the plain lyrics as the fallback.
  const ANDROID_MUSIC = { name: 'ANDROID_MUSIC', id: '21', version: '7.27.52' };
  const lyricsCache = new Map();   // videoId -> result

  function findKey(o, key, depth = 0) {
    if (!o || typeof o !== 'object' || depth > 40) return null;
    for (const k of Object.keys(o)) {
      if (k === key) return o[k];
      const r = findKey(o[k], key, depth + 1);
      if (r) return r;
    }
    return null;
  }

  async function timedLyrics(browseId) {
    const ctx = JSON.parse(JSON.stringify(window.ytcfg.get('INNERTUBE_CONTEXT')));
    Object.assign(ctx.client, { clientName: ANDROID_MUSIC.name, clientVersion: ANDROID_MUSIC.version, osName: 'Android', osVersion: '14', androidSdkVersion: 34 });
    delete ctx.client.browserName;
    delete ctx.client.browserVersion;
    const res = await fetch('/youtubei/v1/browse?prettyPrint=false', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', 'X-Youtube-Client-Name': ANDROID_MUSIC.id, 'X-Youtube-Client-Version': ANDROID_MUSIC.version },
      body: JSON.stringify({ context: ctx, browseId }),
    });
    if (!res.ok) return null;
    const json = await res.json();
    const model = findKey(json, 'timedLyricsModel');
    const data = model && model.lyricsData;
    const raw = data && data.timedLyricsData;
    if (!Array.isArray(raw) || !raw.length) return null;
    const lines = raw.map((l) => ({
      t: Number(l.cueRange && l.cueRange.startTimeMilliseconds) || 0,
      text: String(l.lyricLine || ''),
    })).sort((a, b) => a.t - b.t);
    return { lines, source: String(data.sourceMessage || '').trim() };
  }

  async function getLyrics(videoId) {
    const next = await api('next', { videoId, isAudioOnly: true });
    const tabs = findKey(next, 'tabs') || [];
    let browseId = '';
    for (const t of tabs) {
      const r = t.tabRenderer || {};
      const be = r.endpoint && r.endpoint.browseEndpoint;
      if (be && /^MPLY/.test(be.browseId || '')) { browseId = r.unselectable ? '' : be.browseId; break; }
    }
    if (!browseId) return { status: 'none', videoId };
    try {
      const timed = await timedLyrics(browseId);
      if (timed) return { status: 'ok', videoId, synced: true, lines: timed.lines, source: timed.source };
    } catch { /* fall back to plain lyrics */ }
    const plain = await api('browse', { browseId });
    const shelf = findKey(plain, 'musicDescriptionShelfRenderer');
    const body = shelf && text(shelf.description);
    if (!body) return { status: 'none', videoId };
    return { status: 'ok', videoId, synced: false, text: body, source: text(shelf.footer) };
  }

  const commands = {
    playPause() {
      if (clickBar('#play-pause-button')) return;
      const p = $player();
      if (p) (p.getPlayerState() === 1 ? p.pauseVideo() : p.playVideo());
    },
    next() { if (!clickBar('.next-button')) { const p = $player(); if (p) p.nextVideo(); } },
    prev() { if (!clickBar('.previous-button')) { const p = $player(); if (p) p.previousVideo(); } },
    seek({ position }) {
      const p = $player();
      if (p && Number.isFinite(Number(position))) p.seekTo(Math.max(0, Number(position)), true);
    },
    volume({ value }) {
      const p = $player();
      const v = Math.max(0, Math.min(100, Math.round(Number(value))));
      if (!p || !Number.isFinite(v)) return;
      p.setVolume(v);
      if (v > 0 && p.isMuted && p.isMuted()) p.unMute();
    },
    like() { clickBar('ytmusic-like-button-renderer #button-shape-like button'); },
    dislike() { clickBar('ytmusic-like-button-renderer #button-shape-dislike button'); },
    shuffle() { clickBar('.shuffle'); },
    repeat() { clickBar('.repeat'); },
    play({ endpoint }) { navigate(endpoint); },
    playIndex({ index }) {
      const s = store();
      const r = s && queueRenderer(s.getState().queue.items[index]);
      if (!r) throw new Error('That song is no longer in the queue');
      navigate(r.navigationEndpoint);
    },
    removeIndex({ index }) {
      const s = store();
      if (!s) throw new Error('Queue not available');
      const q = s.getState().queue;
      if (index === q.selectedItemIndex) throw new Error('Cannot remove the song that is playing');
      if (index >= 0 && index < q.items.length) s.dispatch({ type: 'REMOVE_ITEM', payload: index });
    },
    async enqueue({ videoId, playlistId, next }) {
      const s = store();
      if (!s) throw new Error('Queue not available');
      const res = await api('music/get_queue', videoId ? { videoIds: [videoId] } : { playlistId });
      const items = (res.queueDatas || []).map((d) => d.content).filter(Boolean);
      if (!items.length) throw new Error('Nothing to add');
      const q = s.getState().queue;
      if (!q.items.length) {
        const r = queueRenderer(items[0]);
        if (r) navigate(r.navigationEndpoint);
        return { added: 0 };
      }
      s.dispatch({
        type: 'ADD_ITEMS',
        payload: {
          nextQueueItemId: q.nextQueueItemId,
          index: next ? q.selectedItemIndex + 1 : q.items.length,
          items,
          shuffleEnabled: false,
          shouldAssignIds: true,
        },
      });
      return { added: items.length };
    },
    async browse({ browseId, params }) {
      if (!browseId) throw new Error('browseId missing');
      return parsePage(await api('browse', defined({ browseId, params })));
    },
    // Next page of a browse or search result (endpoint: 'browse' or 'search').
    async more({ token, style, endpoint }) {
      if (!token) throw new Error('token missing');
      const ep = endpoint === 'search' ? 'search' : 'browse';
      const json = style === 'next'
        ? await api(ep, {}, { ctoken: token, continuation: token, type: 'next' })
        : await api(ep, { continuation: token });
      return parsePage(json);
    },
    async search({ query, params }) {
      const q = String(query || '').trim();
      if (!q) throw new Error('Empty search');
      const page = parsePage(await api('search', defined({ query: q, params })));
      page.title = q;
      return page;
    },
    async lyrics({ videoId }) {
      const id = String(videoId || '');
      if (!/^[\w-]{6,20}$/.test(id)) throw new Error('videoId missing');
      if (lyricsCache.has(id)) return lyricsCache.get(id);
      const result = await getLyrics(id);
      lyricsCache.set(id, result);
      if (lyricsCache.size > 30) lyricsCache.delete(lyricsCache.keys().next().value);
      return result;
    },
    async suggest({ query }) {
      const q = String(query || '').trim();
      if (!q) return [];
      const res = await api('music/get_search_suggestions', { input: q });
      const out = [];
      find(res.contents, (k, v) => {
        if (k === 'searchSuggestionRenderer') { const t = text(v.suggestion); if (t && !out.includes(t)) out.push(t); }
        return out.length >= 8 ? true : null;
      });
      return out;
    },
  };

  async function handle(msg) {
    if (!msg) return;
    if (msg.type === 'resync') { pushState(true); pushQueue(true); return; }
    const fn = commands[msg.cmd];
    if (!fn) {
      if (msg.id != null) post({ type: 'reply', id: msg.id, error: `Unknown command: ${msg.cmd}` });
      return;
    }
    try {
      const data = await fn(msg);
      if (msg.id != null) post({ type: 'reply', id: msg.id, data: data === undefined ? null : data });
    } catch (e) {
      if (msg.id != null) post({ type: 'reply', id: msg.id, error: String((e && e.message) || e) });
    }
    setTimeout(() => { pushState(); pushQueue(); }, 150);
  }

  window.addEventListener('message', (ev) => {
    if (ev.source !== window || !ev.data || ev.data.source !== FROM_CONTENT) return;
    handle(ev.data.msg);
  });

  setInterval(() => { try { pushState(); } catch { /* page still loading */ } }, 500);
  setInterval(() => { try { pushQueue(); } catch { /* page still loading */ } }, 1000);
  post({ type: 'hello' });

  // Exposed for debugging from DevTools.
  window.__ytmusicEdge = { parsePage, api, readState, readQueue, commands };
})();
