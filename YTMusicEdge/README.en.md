# YTMusicEdge

[Español](README.md) · **English**

An iCUE widget for the **CORSAIR XENEON EDGE** that turns the touchscreen into a small YouTube Music client:

- **Player**: cover, title, draggable progress bar, previous / pause / next, shuffle, repeat, like / dislike and volume.
- **Home**: your YouTube Music recommendations (listen again, mixes, moods…).
- **Search** with an on-screen keyboard and suggestions: songs, artists, albums and playlists, with their filters.
- **Library**: your playlists, liked songs, albums and artists.
- **Artist, album and playlist pages**, with "load more" when you reach the end.
- **Queue**: see what is coming, jump to a song or remove it.
- **Menu on every item** (⋮ button or long press): play, play next, add to queue, go to the artist or album.

In the M and vertical sizes, tap the cover to shrink the player to a single row and leave more room for the lists.

```
Xeneon Edge (iCUE widget)  <-- ws://127.0.0.1:47826 -->  bridge (Node.js)  <-- ws -->  Chrome extension  -->  YouTube Music
```

YouTube Music has no public API to control playback. So a Chrome extension works inside YouTube Music, with your session, and uses the same player, queue and internal API as the website itself. A local bridge links the extension and the widget. The extension talks to the bridge from its service worker rather than from the page, because Chrome asks for "local network" permission when a website connects to `127.0.0.1`.

It works with YouTube Music in a Chrome tab or with the YouTube Music app installed from Chrome, which is the same website in its own window. YouTube Music has to be open: it plays the music, and the widget is the remote.

## Requirements

- iCUE 5.54 or later.
- Node.js 18 or later.
- Google Chrome (or a Chromium-based browser, version 116 or later).

## 1. Install the Chrome extension

1. Open `chrome://extensions` and turn on **Developer mode** (top right).
2. Click **Load unpacked** and pick the `YTMusicEdge\extension` folder.
3. Reload YouTube Music, or close and reopen it if you use the app.

## 2. Start the bridge

```powershell
wscript YTMusicEdge\bridge\start-hidden.vbs
```

To start it with Windows:

```powershell
powershell -ExecutionPolicy Bypass -File YTMusicEdge\bridge\install-autostart.ps1
```

The log is in `%APPDATA%\YTMusicEdge\bridge.log`.

## 3. Install the widget

```powershell
powershell -ExecutionPolicy Bypass -File YTMusicEdge\tools\package.ps1
```

In iCUE go to **Xeneon Edge → Widgets → ⊕**, pick `YTMusicEdge\build\ytmusicedge.icuewidget`, accept the connection permission and drag it onto the screen. It works in every size; M (840×696) is the most comfortable for browsing.

## Widget settings

- **Start tab**: Home, Search, Library or Queue.
- **Cover in full view**: whole (with blurred sides), zoom (crops) or stretch (distorts).
- **Blurred cover as background**.
- **Language**, text, accent and background colors, and transparency.

## Development

```powershell
node YTMusicEdge\bridge\bridge.mjs --demo
```

```powershell
node YTMusicEdge\tools\dev-server.mjs
```

Open `http://localhost:5178/?w=840&h=696`. Demo mode makes up artists, albums and playlists, and simulates the player and the queue.

With YouTube Music open and the extension loaded, `window.__ytmusicEdge` in the page console exposes the parser (`parsePage`), the API (`api`) and the commands, for debugging.

YouTube Music's internal API is not official: if YouTube changes its website, `extension/page-agent.js` may need adjusting.

This project is not affiliated with Google or YouTube.
