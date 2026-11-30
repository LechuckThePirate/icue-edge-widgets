# icue-edge-widgets

[Español](README.md) · **English**

iCUE widgets for the **CORSAIR XENEON EDGE** touchscreen. They are HTML widgets (Widget API 1.10, iCUE 5.54 or later). Some of them use a small local Node.js bridge to do what a widget can't do on its own.

| Widget | What it shows | Needs |
|---|---|---|
| [**DiscordEdge**](DiscordEdge/) | Mic and sound toggles, who is speaking, per-user volume, voice channel switching, mentions and DMs, and a button to open Discord if it isn't running | DiscordEdge bridge + your own Discord app |
| [**HardwareEdge**](HardwareEdge/) | CPU and GPU temperature, load and fans, GPU hotspot and secondary CPU temperatures | Nothing: it uses iCUE's sensors |
| [**SystemEdge**](SystemEdge/) | RAM (usage, frequency, timings and the programs using the most) and disks (read, write and temperature) | SystemEdge bridge |
| [**FpsEdge**](FpsEdge/) | Real game FPS, average, 1 % low and a session graph, GPU and CPU temperature and load, and a library with each game's hours played and average FPS | SystemEdge bridge (recommended) |
| [**MixerEdge**](MixerEdge/) | Per-app volume and level meter, a different audio output for each app, hide and reorder apps | MixerEdge bridge |
| [**YTMusicEdge**](YTMusicEdge/) | YouTube Music: player, home, search with an on-screen keyboard, library, artist and album pages, and the queue | YTMusicEdge bridge + Chrome extension |

The widgets are in **English and Spanish**. With the **Language** setting on "Automatic (Windows)", the default, they use Spanish when the Windows display language is Spanish and English otherwise. You can also pick the language by hand in each widget's settings. The setting names follow iCUE's language. Colours are changed in those same settings.

HardwareEdge has no bridge, so it can't ask Windows: on automatic it uses iCUE's language.

## Screenshots

Taken with each widget's sample data, at the real size of an Edge slot. The Discord avatars are made up.

| DiscordEdge | HardwareEdge |
|---|---|
| <img src="docs/screenshots/en/discordedge.png" width="420" alt="DiscordEdge: voice channel with the avatars of who is speaking, mic and sound buttons, and mentions"> | <img src="docs/screenshots/en/hardwareedge.png" width="420" alt="HardwareEdge: CPU and GPU temperature, load and fans"> |
| **SystemEdge** | **FpsEdge** |
| <img src="docs/screenshots/en/systemedge.png" width="420" alt="SystemEdge: RAM usage, frequency, timings, programs and disks"> | <img src="docs/screenshots/en/fpsedge.png" width="420" alt="FpsEdge: FPS, average, 1 % low and the session graph with an Alt-Tab cut"> |

**DiscordEdge in size S**: small buttons and avatars as big as they fit. Whoever is speaking grows and lights up green.

<img src="docs/screenshots/en/discordedge-s.png" width="840" alt="DiscordEdge in size S: mic and sound on the left and fourteen avatars in two rows, the ones speaking bigger">

**MixerEdge**

<img src="docs/screenshots/en/mixeredge.png" width="840" alt="MixerEdge: one volume slider per app with its sound level and audio output">

## How it works

```
Xeneon Edge (iCUE widget)  <--  ws://127.0.0.1:PORT  -->  bridge (Node.js)  -->  Discord / Windows
```

| Bridge | Port | What for |
|---|---|---|
| `DiscordEdge/bridge` | 47823 | Talks to the Discord desktop app over local RPC |
| `SystemEdge/bridge` | 47824 | Reads RAM, disks and processes (PowerShell), and FPS with Intel PresentMon |
| `MixerEdge/bridge` | 47825 | Controls the Windows mixer (Core Audio, in C# compiled on the fly) |
| `YTMusicEdge/bridge` | 47826 | Links the widget with the Chrome extension that works inside YouTube Music |

The bridges only listen on `127.0.0.1` and reject connections from web pages, so neither the network nor a website open in your browser can use them.

## Requirements

- Windows 10 or 11 and iCUE 5.54 or later.
- [Node.js](https://nodejs.org) 18 or later. No bridge needs `npm install`: they have no dependencies.

## Installing a widget

The packaged `.icuewidget` files are in [Releases](https://github.com/LechuckThePirate/icue-edge-widgets/releases/latest). If you download one from there, skip step 1.

Nothing needs compiling. With just the `.icuewidget`:

- **HardwareEdge** works straight away.
- **FpsEdge** works with iCUE's FPS; for real FPS it needs the SystemEdge bridge.
- **SystemEdge**, **MixerEdge** and **DiscordEdge** need their bridge: install Node.js, download the source code (*Source code* in the release) and follow [Starting the bridges](#starting-the-bridges).

1. Package it with Corsair's official CLI. The script fetches it with `npx`:

   ```powershell
   powershell -ExecutionPolicy Bypass -File MixerEdge\tools\package.ps1
   ```

   This puts the `.icuewidget` file in `MixerEdge\build\`.
2. In iCUE go to **Xeneon Edge → Widgets → +** and pick that file. Accept the permission to connect to `127.0.0.1`.
3. Drag the widget onto the screen.

## Starting the bridges

Each bridge has `start-hidden.vbs`, which starts it without a window, and `install-autostart.ps1`, which makes it start with Windows. To remove the autostart, run the same script with `-Remove`.

### DiscordEdge

It needs your own Discord app (Application ID and Client Secret). The steps are in [DiscordEdge/README.en.md](DiscordEdge/README.en.md).

### SystemEdge (and real FPS for FpsEdge)

```powershell
powershell -ExecutionPolicy Bypass -File SystemEdge\bridge\get-presentmon.ps1
```

```powershell
powershell -ExecutionPolicy Bypass -File SystemEdge\bridge\install-autostart.ps1 -Admin
```

- `get-presentmon.ps1` downloads [Intel PresentMon](https://github.com/GameTechDev/PresentMon) and checks that it is signed by Intel.
- With `-Admin`, the bridge starts as an elevated scheduled task. Windows requires that to report disk temperatures and to let PresentMon count frames. It asks for UAC confirmation once.

Without PresentMon, FpsEdge uses iCUE's FPS plugin. With FreeSync or G-Sync in a borderless window, that plugin usually reports the monitor's refresh rate instead of the game's FPS.

### MixerEdge

```powershell
powershell -ExecutionPolicy Bypass -File MixerEdge\bridge\install-autostart.ps1
```

To send each app to a different audio output, MixerEdge uses the same internal Windows interface as **Settings → System → Sound → Volume mixer**.

#### Chrome apps in their own window

Windows sees all of Chrome's sound as a single app: apps installed from Chrome (YouTube Music, Outlook…) are mixed with the tabs in the "Google Chrome" row. With the `MixerEdge/extension` extension, every Chrome app that opens in its own window shows up as one more row, with its name and icon, right after Google Chrome:

1. Open `chrome://extensions`, turn on **Developer mode** and click **Load unpacked**.
2. Pick the `MixerEdge\extension` folder.
3. Open the Chrome app. Apps that were already open show up right away.

Volume and mute are applied inside the pages themselves: each Chrome app has its own and normal tabs follow the "Google Chrome" row, while Chrome's Windows volume stays at 100 %. That way the Chrome row no longer turns the apps down too. There are limits: an app can't get a different audio output (it uses Google Chrome's), and since Windows measures Chrome as a whole, every Chrome row that is playing shows the same level, that of all of Chrome. If you change Chrome's volume in the Windows mixer, it becomes the tabs' volume. Without the extension, Chrome is controlled from Windows as before. The extension asks for access to all websites because the tabs' volume is applied inside each page.

### YTMusicEdge

Besides the bridge it needs the Chrome extension in `YTMusicEdge/extension`. The steps are in [YTMusicEdge/README.en.md](YTMusicEdge/README.en.md).

```powershell
powershell -ExecutionPolicy Bypass -File YTMusicEdge\bridge\install-autostart.ps1
```

## Development

Each widget has `tools/dev-server.mjs`, which shows it in the browser at the size of an Edge slot. The Discord, System and Mixer bridges have a demo mode with sample data:

```powershell
node MixerEdge\bridge\bridge.mjs --demo
```

```powershell
node MixerEdge\tools\dev-server.mjs
```

Open `http://localhost:5178/?w=840&h=344`. If the demo bridge runs on another port, add `?port=NNNN` to the widget URL.

Add `&lang=es` or `&lang=en` to the URL to force a language in the preview. The demo bridges show their sample data in Spanish; add `--lang=en` to see it in English.

The `<head>` of `index.html` must be XML with ASCII characters only, otherwise iCUE can't read it. That is why the setting names are English keys, `tr('...')`, with their text in each language in `translation.json`. `tools/i18n-head.mjs` converts Spanish labels into that format. The widget's own text uses `L('español', 'English')` in the code and `data-en="..."` in the HTML.

## License

[MIT](LICENSE). PresentMon belongs to Intel and has its own MIT license; it is not included in the repository.

This project is not affiliated with Corsair, Discord, Intel, Google or YouTube.
