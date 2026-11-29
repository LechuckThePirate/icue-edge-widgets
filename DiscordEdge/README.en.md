# DiscordEdge

[Español](README.md) · **English**

iCUE widget for the **CORSAIR XENEON EDGE** that controls Discord from the touchscreen:

- **Mic** and **Sound** (mute / deafen) with one tap.
- **Who is speaking** in your voice channel: their avatar grows and lights up green.
- **Per-user volume**: tap someone to turn them up or down (0–200 %) or mute them just for you.
- **Switch voice channel**: pick a server and channel from the widget itself.
- **Mentions and DMs**: a list of your Discord notifications. Tap one to dismiss it or press «Limpiar» (clear).

The widget is in English and Spanish: it follows the Windows display language, or the one you pick in its settings.

```
Xeneon Edge (iCUE widget)  <-- ws://127.0.0.1:47823 -->  bridge (Node.js)  <-- local RPC -->  Discord
```

The widget can't talk to Discord directly, so a small program (`bridge/`) acts as a bridge. It doesn't need the Stream Deck app.

## Requirements

- iCUE 5.54 or later.
- Node.js 18 or later.
- The Discord desktop app.

Run the commands in this guide from the root folder of the repository.

## 1. Create your Discord app (once)

1. Go to <https://discord.com/developers/applications> and click **New Application**. Give it a name, for example "DiscordEdge".
2. In **General Information**, copy the **Application ID**.
3. In **OAuth2**:
   - Click **Reset Secret** and copy the **Client Secret**. Don't share it with anyone.
   - Under **Redirects**, add `http://localhost` and save.

Discord only allows local voice control for approved apps, but the app's creator can always use it. That is enough for personal use.

## 2. Set up the bridge

1. Copy `bridge/config.example.json` to `bridge/config.json`.
2. Paste the Application ID into `clientId` and the Client Secret into `clientSecret`.
3. With Discord open, run:

   ```powershell
   node DiscordEdge\bridge\bridge.mjs
   ```

4. Discord shows a window asking you to **authorize** the app. Accept it. This only happens the first time: the token is saved in `%APPDATA%\DiscordEdge\token.json`.
5. When the console says «Autenticado como …» (authenticated as …), close it with Ctrl+C.

### Start with Windows

```powershell
powershell -ExecutionPolicy Bypass -File DiscordEdge\bridge\install-autostart.ps1
```

The bridge will start without a window every time you sign in. To start it now without a console, double-click `bridge\start-hidden.vbs`. To remove the autostart, run the same script with `-Remove`. The bridge's log is saved in `%APPDATA%\DiscordEdge\bridge.log`.

If Discord is closed, the bridge waits and connects on its own when you open it.

## 3. Package and install the widget

The packaged `discordedge.icuewidget` is in [Releases](https://github.com/LechuckThePirate/icue-edge-widgets/releases/latest). If you download it from there, you don't need this step. To package it yourself:

```powershell
powershell -ExecutionPolicy Bypass -File DiscordEdge\tools\package.ps1
```

The script uses Corsair's official CLI (`icuewidget-cli`, through `npx`) to validate the widget and create `build\DiscordEdge.icuewidget`.

To install it, go to **iCUE → Xeneon Edge → Widgets → +** and drag in the `.icuewidget` file, or double-click it. iCUE will ask you to approve two permissions:

| Permission | Scope | What for |
|---|---|---|
| url | `127.0.0.1:47823` | Talking to the local bridge |
| url | `discordapp.com` | Loading avatars (`cdn.discordapp.com`) |

Then add the widget to the screen. It works in every size, horizontal and vertical.

## Widget settings (in iCUE)

- Show mentions and DMs
- Show names
- Show channel and server
- Language: automatic (Windows), Spanish or English
- Text, accent and background colours, and background transparency

## Try it without Discord

```powershell
node DiscordEdge\bridge\bridge.mjs --demo
```

```powershell
node DiscordEdge\tools\dev-server.mjs
```

Open `http://localhost:5178/?w=840&h=696` (change `w` and `h` to the slot size) to see the widget with a sample channel. `--demo=N` sets how many people are in it.

## Security

- The bridge only listens on `127.0.0.1`, so it can't be reached from the network.
- It rejects connections from web pages, so a website open in your browser can't control your Discord.
- `config.json` (with the secret) and the token stay on your PC.
