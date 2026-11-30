// Demo mode for the YTMusicEdge bridge (node bridge.mjs --demo): a made-up catalog and a
// simulated player, shaped like the pages the extension sends, so the widget can be
// developed and previewed without YouTube Music. Every artist and song here is invented.

const COLORS = [
  ['#e5484d', '#7a1f3d'], ['#f76b15', '#8a2d0b'], ['#ffb224', '#a34e00'], ['#46a758', '#174d2a'],
  ['#12a594', '#0b4f4a'], ['#0090ff', '#123d7a'], ['#6e56cf', '#2c1f66'], ['#d6409f', '#651a4a'],
];

function thumb(label, n) {
  const [c1, c2] = COLORS[n % COLORS.length];
  const ini = label.split(/\s+/).filter((w) => /^[\p{L}\p{N}]/u.test(w)).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'>` +
    `<stop offset='0' stop-color='${c1}'/><stop offset='1' stop-color='${c2}'/></linearGradient></defs>` +
    `<rect width='100' height='100' fill='url(#g)'/><text x='50' y='63' font-family='Segoe UI,Arial,sans-serif' font-size='36' ` +
    `font-weight='700' fill='rgba(255,255,255,0.92)' text-anchor='middle'>${ini}</text></svg>`;
  return 'data:image/svg+xml,' + encodeURIComponent(svg);
}

const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function createDemo({ en, onState, onQueue }) {
  const L = (es, e) => (en ? e : es);

  // ------------------------------------------------------------ catalog
  const ARTISTS = ['Neon Harbor', 'Los Satélites', 'Marea Alta', 'Velvet Static', 'Kora Blue', 'Ruido Blanco', 'Lunar Drive', 'Cielo Roto'];
  const ALBUMS = [
    ['Luces de puerto', 'Low Tide'], ['Órbita', 'Señal perdida'], ['Mar de fondo', 'Resaca'], ['Static Bloom', 'Night Fade'],
    ['Blue Hours', 'Indigo'], ['Interferencias', 'Decibelios'], ['Autopista', 'Moonroof'], ['Tormenta', 'Calma chicha'],
  ];
  const SONGS = ['Faros', 'Corriente', 'Medianoche', 'Eclipse', 'Neón', 'Arena', 'Satélite', 'Vértigo', 'Ámbar', 'Niebla',
    'Horizonte', 'Cristal', 'Lluvia ácida', 'Eco', 'Brújula', 'Kilómetro cero', 'Polaris', 'Marea', 'Ceniza', 'Relámpago'];

  const artists = ARTISTS.map((name, i) => ({ id: `DEMO_ARTIST_${i}`, name, thumb: thumb(name, i), n: i }));
  const albums = [];
  const songs = [];
  artists.forEach((a, ai) => {
    ALBUMS[ai].forEach((title, bi) => {
      const al = { id: `DEMO_ALBUM_${ai}_${bi}`, title, artist: a, year: 2016 + ((ai * 3 + bi * 2) % 9), thumb: thumb(title, ai + bi * 3 + 1), songs: [] };
      for (let k = 0; k < 6; k++) {
        const s = { id: `demo_${ai}_${bi}_${k}`, title: SONGS[(ai * 5 + bi * 7 + k * 3) % SONGS.length] + (k === 5 ? ' (Live)' : ''), artist: a, album: al, dur: 150 + ((ai * 37 + bi * 23 + k * 41) % 140) };
        al.songs.push(s);
        songs.push(s);
      }
      albums.push(al);
    });
  });
  // Deterministic shuffle (mulberry32), so the demo looks the same on every run.
  const pick = (seed, n) => {
    let a = seed * 7919 + 13;
    const rnd = () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pool = songs.slice();
    for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
    return pool.slice(0, Math.min(n, pool.length));
  };
  const PL_NAMES = [L('Para correr', 'Running'), L('Domingo tranquilo', 'Slow Sunday'), L('Carretera', 'Road trip'), 'Focus', L('Favoritas 2025', 'Favorites 2025'), L('Fiesta', 'Party')];
  const playlists = [{ id: 'LM', title: L('Música que te gusta', 'Liked Music'), auto: true, songs: pick(99, 70), thumb: thumb('♥ Me gusta', 7) }]
    .concat(PL_NAMES.map((t, i) => ({ id: `DEMO_PL_${i}`, title: t, songs: pick(i + 1, 12 + i * 3), thumb: thumb(t, i + 2) })));
  const byId = (list, id) => list.find((x) => x.id === id);

  // ------------------------------------------------------------ items
  const artistLink = (a) => ({ label: a.name, browseId: a.id, kind: 'artist' });
  const songItem = (s, ctx) => ({
    kind: 'song', title: s.title, subtitle: `${s.artist.name} • ${s.album.title}`, length: fmt(s.dur), thumb: s.album.thumb,
    play: { watchEndpoint: ctx ? { videoId: s.id, playlistId: ctx } : { videoId: s.id } }, videoId: s.id,
    links: [artistLink(s.artist), { label: s.album.title, browseId: s.album.id, kind: 'album' }],
  });
  const albumItem = (a) => ({
    kind: 'album', title: a.title, subtitle: `${L('Álbum', 'Album')} • ${a.artist.name} • ${a.year}`, thumb: a.thumb,
    browse: { browseId: a.id, kind: 'album' }, play: { watchEndpoint: { videoId: a.songs[0].id, playlistId: a.id } }, playlistId: a.id,
    shuffle: { watchPlaylistEndpoint: { playlistId: a.id, params: 'shuffle' } }, radio: { watchPlaylistEndpoint: { playlistId: 'RD' + a.artist.id } },
    links: [artistLink(a.artist)],
  });
  const artistItem = (a) => ({
    kind: 'artist', title: a.name, subtitle: L('Artista', 'Artist') + ` • ${(a.n * 1.7 + 0.4).toFixed(1)}M ` + L('oyentes', 'listeners'),
    thumb: a.thumb, browse: { browseId: a.id, kind: 'artist' }, links: [],
  });
  const playlistItem = (p) => ({
    kind: 'playlist', title: p.title, subtitle: `${p.auto ? L('Lista automática', 'Auto playlist') : L('Playlist', 'Playlist')} • ${p.songs.length} ` + L('canciones', 'songs'),
    thumb: p.thumb, browse: { browseId: 'VL' + p.id, kind: 'playlist' }, play: { watchEndpoint: { videoId: p.songs[0].id, playlistId: p.id } }, playlistId: p.id, links: [],
    shuffle: { watchPlaylistEndpoint: { playlistId: p.id, params: 'shuffle' } },
  });

  // ------------------------------------------------------------ pages
  const MOODS = [L('Energía', 'Energize'), L('Relax', 'Relax'), L('Entrenar', 'Workout'), L('Concentración', 'Focus'), L('Fiesta', 'Party'), L('Dormir', 'Sleep')];
  function home() {
    return {
      title: '', header: null,
      chips: MOODS.map((m, i) => ({ label: m, selected: false, action: { browse: { browseId: `DEMO_MOOD_${i}`, kind: 'page' } } })),
      sections: [
        { title: L('Escuchar de nuevo', 'Listen again'), layout: 'cards', items: [playlistItem(playlists[0]), albumItem(albums[3]), artistItem(artists[2]), playlistItem(playlists[2]), albumItem(albums[8]), artistItem(artists[5]), albumItem(albums[12])] },
        { title: L('Selección rápida', 'Quick picks'), layout: 'list', items: pick(5, 8).map((s) => songItem(s)) },
        { title: L('Álbumes para ti', 'Albums for you'), layout: 'cards', items: albums.filter((_, i) => i % 2 === 1).map(albumItem) },
      ],
      continuation: { token: 'DEMO_HOME_2', style: 'next' },
    };
  }
  function homeMore() {
    return {
      title: '', header: null, chips: [],
      sections: [
        { title: L('Tus mixes', 'Your mixes'), layout: 'cards', items: playlists.slice(1).map(playlistItem) },
        { title: L('Artistas recomendados', 'Recommended artists'), layout: 'cards', items: artists.map(artistItem) },
      ],
    };
  }
  function artistPage(a) {
    const top = albums.filter((al) => al.artist === a).flatMap((al) => al.songs).slice(0, 5);
    return {
      title: a.name,
      header: { title: a.name, subtitle: `${(a.n * 1.7 + 0.4).toFixed(1)}M ` + L('oyentes mensuales', 'monthly listeners'), thumb: a.thumb, round: true, play: { watchEndpoint: { videoId: top[0].id, playlistId: 'RD' + a.id } } },
      chips: [],
      sections: [
        { title: L('Canciones', 'Songs'), layout: 'list', items: top.map((s) => songItem(s)) },
        { title: L('Álbumes', 'Albums'), layout: 'cards', items: albums.filter((al) => al.artist === a).map(albumItem) },
        { title: L('A los fans también les gusta', 'Fans might also like'), layout: 'cards', items: artists.filter((x) => x !== a).slice(0, 5).map(artistItem) },
      ],
    };
  }
  function albumPage(al) {
    const total = al.songs.reduce((t, s) => t + s.dur, 0);
    return {
      title: al.title,
      header: { title: al.title, subtitle: `${al.artist.name} • ${L('Álbum', 'Album')} • ${al.year} • ${al.songs.length} ${L('canciones', 'songs')} • ${Math.round(total / 60)} min`, thumb: al.thumb, play: { watchEndpoint: { videoId: al.songs[0].id, playlistId: al.id } } },
      chips: [],
      sections: [
        { title: '', layout: 'list', items: al.songs.map((s) => Object.assign(songItem(s, al.id), { subtitle: s.artist.name, thumb: '' })) },
        { title: L('Más de ', 'More by ') + al.artist.name, layout: 'cards', items: albums.filter((x) => x.artist === al.artist && x !== al).map(albumItem) },
      ],
    };
  }
  const PAGE = 40;
  function playlistPage(p, from = 0) {
    const part = p.songs.slice(from, from + PAGE).map((s) => songItem(s, p.id));
    const cont = from + PAGE < p.songs.length ? { token: `DEMO_PLMORE_${p.id}_${from + PAGE}`, style: 'command' } : undefined;
    if (from > 0) return { title: '', header: null, chips: [], sections: [{ title: '', layout: 'list', items: part }], continuation: cont };
    return {
      title: p.title,
      header: { title: p.title, subtitle: `${p.auto ? L('Lista automática', 'Auto playlist') : 'Playlist'} • ${p.songs.length} ${L('canciones', 'songs')}`, thumb: p.thumb, play: { watchEndpoint: { videoId: p.songs[0].id, playlistId: p.id } } },
      chips: [],
      sections: [{ title: '', layout: 'list', items: part }],
      continuation: cont,
    };
  }

  function browse({ browseId }) {
    if (browseId === 'FEmusic_home') return home();
    if (browseId === 'FEmusic_liked_playlists') return { title: '', header: null, chips: [], sections: [{ title: '', layout: 'grid', items: playlists.map(playlistItem) }] };
    if (browseId === 'FEmusic_liked_albums') return { title: '', header: null, chips: [], sections: [{ title: '', layout: 'grid', items: albums.filter((_, i) => i % 3 !== 2).map(albumItem) }] };
    if (browseId === 'FEmusic_library_corpus_track_artists') return { title: '', header: null, chips: [], sections: [{ title: '', layout: 'list', items: artists.map(artistItem) }] };
    if (browseId.startsWith('DEMO_MOOD_')) {
      const i = Number(browseId.slice(10));
      return { title: MOODS[i], header: null, chips: [], sections: [{ title: MOODS[i], layout: 'grid', items: playlists.slice(1).concat(playlists.slice(1)).slice(i % 3, i % 3 + 6).map(playlistItem) }] };
    }
    const a = byId(artists, browseId);
    if (a) return artistPage(a);
    const al = byId(albums, browseId);
    if (al) return albumPage(al);
    const p = byId(playlists, browseId.replace(/^VL/, ''));
    if (p) return playlistPage(p);
    throw new Error('Page not found');
  }

  function more({ token }) {
    if (token === 'DEMO_HOME_2') return homeMore();
    const m = /^DEMO_PLMORE_(.+)_(\d+)$/.exec(token || '');
    const p = m && byId(playlists, m[1]);
    if (p) return playlistPage(p, Number(m[2]));
    return { title: '', header: null, chips: [], sections: [] };
  }

  const FILTERS = [['S', L('Canciones', 'Songs')], ['A', L('Artistas', 'Artists')], ['B', L('Álbumes', 'Albums')], ['P', L('Playlists', 'Playlists')]];
  function search({ query, params }) {
    const q = norm(String(query || '').trim());
    if (!q) throw new Error('Empty search');
    const has = (s) => norm(s).includes(q);
    let fa = artists.filter((a) => has(a.name));
    let fb = albums.filter((a) => has(a.title) || has(a.artist.name));
    let fs = songs.filter((s) => has(s.title) || has(s.artist.name));
    let fp = playlists.filter((p) => has(p.title));
    if (!fa.length && !fb.length && !fs.length && !fp.length) { fa = artists.slice(0, 3); fb = albums.slice(0, 4); fs = songs.slice(0, 12); fp = playlists.slice(1, 3); }
    const chips = FILTERS.map(([p, label]) => ({ label, selected: params === p, action: { search: params === p ? { query } : { query, params: p } } }));
    const page = { title: query, header: null, chips, sections: [] };
    if (params === 'S') page.sections.push({ title: '', layout: 'list', items: fs.slice(0, 30).map((s) => songItem(s)) });
    else if (params === 'A') page.sections.push({ title: '', layout: 'list', items: fa.map(artistItem) });
    else if (params === 'B') page.sections.push({ title: '', layout: 'list', items: fb.map(albumItem) });
    else if (params === 'P') page.sections.push({ title: '', layout: 'list', items: fp.map(playlistItem) });
    else {
      const top = fa[0] ? artistItem(fa[0]) : fb[0] ? albumItem(fb[0]) : songItem(fs[0]);
      page.sections.push({ title: '', layout: 'list', items: [Object.assign(top, { top: true })].concat(fs.slice(0, 3).map((s) => songItem(s))) });
      if (fs.length > 3) page.sections.push({ title: L('Canciones', 'Songs'), layout: 'list', items: fs.slice(3, 10).map((s) => songItem(s)), more: { search: { query, params: 'S' } } });
      if (fa.length > 1) page.sections.push({ title: L('Artistas', 'Artists'), layout: 'list', items: fa.slice(1, 4).map(artistItem), more: { search: { query, params: 'A' } } });
      if (fb.length) page.sections.push({ title: L('Álbumes', 'Albums'), layout: 'cards', items: fb.slice(0, 8).map(albumItem), more: { search: { query, params: 'B' } } });
      if (fp.length) page.sections.push({ title: L('Playlists', 'Playlists'), layout: 'cards', items: fp.map(playlistItem) });
    }
    return page;
  }

  // Invented lyrics: live versions have none, the rest are synced lines spread over the song.
  const VERSES = [
    ['Luces en el puerto, sombras en el mar', 'Harbor lights are burning, shadows on the sea'],
    ['Cuento las farolas para no pensar', 'Counting every street lamp so I will not think'],
    ['La radio susurra lo que no dirás', 'The radio is whispering what you will not say'],
    ['Y el motor responde: un poco más', 'And the engine answers: just a little more'],
    ['Sube el volumen, baja la ventana', 'Turn the volume up and roll the window down'],
    ['Que la noche es corta y larga la mañana', 'The night is short, the morning will be long'],
    ['Si me pierdo, sigue la canción', 'If I get lost, just follow the song'],
    ['Estribillo en bucle, mismo corazón', 'Chorus on a loop, the same old heart'],
  ];
  function lyrics({ videoId }) {
    const s = songs.find((x) => x.id === videoId);
    if (!s || / \(Live\)$/.test(s.title)) return { status: 'none', videoId };
    const n = Math.max(6, Math.floor((s.dur - 12) / 4.5));
    const lines = [{ t: 0, text: '♪' }];
    for (let i = 0; i < n; i++) {
      const v = VERSES[(i + s.title.length) % VERSES.length];
      lines.push({ t: Math.round((8 + i * 4.5) * 1000), text: (i % 9 === 8) ? '' : (en ? v[1] : v[0]) });
    }
    return { status: 'ok', videoId, synced: true, lines, source: L('Letra de prueba', 'Sample lyrics') };
  }

  function suggest({ query }) {
    const q = norm(String(query || '').trim());
    if (!q) return [];
    const names = artists.map((a) => a.name).concat(albums.map((a) => a.title), songs.map((s) => s.title));
    return [...new Set(names.filter((n) => norm(n).startsWith(q) || norm(n).includes(' ' + q)))].slice(0, 6);
  }

  // ------------------------------------------------------------ simulated player
  let queue = pick(3, 12);
  let sel = 2;
  const st = { playing: true, position: 47, volume: 70, muted: false, like: 'INDIFFERENT', repeat: 'NONE', shuffle: false };
  const liked = new Set();

  const cur = () => queue[sel];
  function state() {
    const s = cur();
    return {
      track: s ? { videoId: s.id, title: s.title, artist: s.artist.name, album: s.album.title, art: s.album.thumb } : null,
      playing: st.playing, buffering: false, position: st.position, duration: s ? s.dur : 0,
      volume: st.volume, muted: st.muted, like: s && liked.has(s.id) ? 'LIKE' : st.like, repeat: st.repeat, shuffle: st.shuffle, canEditQueue: true,
    };
  }
  const queueData = () => ({ items: queue.map((s, i) => ({ i, videoId: s.id, title: s.title, artist: s.artist.name, length: fmt(s.dur), thumb: s.album.thumb })), selected: sel });
  const emit = () => onState(state());
  const emitQueue = () => onQueue(queueData());
  function go(i) {
    sel = Math.max(0, Math.min(queue.length - 1, i));
    st.position = 0;
    st.like = 'INDIFFERENT';
    st.playing = true;
    emit();
    emitQueue();
  }
  function next() {
    if (st.repeat === 'ONE') { st.position = 0; emit(); return; }
    if (sel < queue.length - 1) go(sel + 1);
    else if (st.repeat === 'ALL') go(0);
    else { st.playing = false; st.position = 0; emit(); }
  }

  let tick = 0;
  setInterval(() => {
    if (!st.playing || !cur()) return;
    st.position += 1;
    if (st.position >= cur().dur) { next(); return; }
    if (++tick % 5 === 0) emit();
  }, 1000);
  setTimeout(() => { emit(); emitQueue(); }, 50);

  function listFor(playlistId) {
    const al = byId(albums, playlistId);
    if (al) return al.songs.slice();
    const p = byId(playlists, playlistId);
    if (p) return p.songs.slice();
    const a = artists.find((x) => 'RD' + x.id === playlistId);
    if (a) return albums.filter((x) => x.artist === a).flatMap((x) => x.songs);
    return null;
  }

  function play({ endpoint }) {
    const w = endpoint && (endpoint.watchEndpoint || endpoint.watchPlaylistEndpoint);
    if (!w) throw new Error('Nothing to play');
    const list = w.playlistId && listFor(w.playlistId);
    if (list) {
      queue = list;
      if (w.params === 'shuffle') {
        for (let i = queue.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [queue[i], queue[j]] = [queue[j], queue[i]]; }
        st.shuffle = true;
      }
      const i = w.videoId ? queue.findIndex((s) => s.id === w.videoId) : 0;
      go(i < 0 ? 0 : i);
      return;
    }
    const s = songs.find((x) => x.id === w.videoId);
    if (!s) throw new Error('Song not found');
    queue = [s].concat(pick(s.dur, 9).filter((x) => x !== s));
    go(0);
  }

  function enqueue({ videoId, playlistId, next: playNext }) {
    const add = videoId ? songs.filter((s) => s.id === videoId) : listFor(playlistId) || [];
    if (!add.length) throw new Error('Nothing to add');
    queue.splice(playNext ? sel + 1 : queue.length, 0, ...add);
    emitQueue();
    return { added: add.length };
  }

  const commands = {
    playPause() { st.playing = !st.playing; emit(); },
    next,
    prev() { if (st.position > 3 || sel === 0) { st.position = 0; emit(); } else go(sel - 1); },
    seek({ position }) { st.position = Math.max(0, Math.min(cur().dur - 1, Number(position) || 0)); emit(); },
    volume({ value }) { st.volume = Math.max(0, Math.min(100, Math.round(Number(value) || 0))); st.muted = false; emit(); },
    like() { const id = cur().id; if (liked.has(id)) liked.delete(id); else liked.add(id); st.like = 'INDIFFERENT'; emit(); },
    dislike() { liked.delete(cur().id); st.like = st.like === 'DISLIKE' ? 'INDIFFERENT' : 'DISLIKE'; emit(); },
    shuffle() {
      st.shuffle = !st.shuffle;
      if (st.shuffle) {
        const rest = queue.slice(sel + 1);
        for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
        queue = queue.slice(0, sel + 1).concat(rest);
        emitQueue();
      }
      emit();
    },
    repeat() { st.repeat = { NONE: 'ALL', ALL: 'ONE', ONE: 'NONE' }[st.repeat]; emit(); },
    play,
    playIndex({ index }) { if (!queue[index]) throw new Error('That song is no longer in the queue'); go(index); },
    removeIndex({ index }) {
      if (index === sel) throw new Error('Cannot remove the song that is playing');
      if (!queue[index]) return;
      queue.splice(index, 1);
      if (index < sel) sel--;
      emitQueue();
    },
    enqueue,
    browse,
    more,
    search,
    suggest,
    lyrics,
  };

  return {
    command(msg) {
      const fn = commands[msg.cmd];
      if (!fn) throw new Error(`Unknown command: ${msg.cmd}`);
      // A little latency so loading states show up in the preview.
      const heavy = ['browse', 'more', 'search'].includes(msg.cmd);
      return heavy ? new Promise((res, rej) => setTimeout(() => { try { res(fn(msg)); } catch (e) { rej(e); } }, 250)) : fn(msg);
    },
  };
}
