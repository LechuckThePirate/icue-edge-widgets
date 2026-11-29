# DiscordEdge

**Español** · [English](README.en.md)

Widget de iCUE para la **CORSAIR XENEON EDGE** que controla Discord desde la pantalla táctil:

- **Micro** y **Sonido** (silenciar / ensordecer) con un toque.
- **Quién está hablando** en tu canal de voz: el avatar crece y se ilumina en verde.
- **Volumen por persona**: toca a alguien para subirle o bajarle el volumen (0–200 %) o silenciarlo solo para ti.
- **Cambiar de canal de voz**: elige servidor y canal desde el propio widget.
- **Menciones y DMs**: lista de las notificaciones de Discord. Toca una para quitarla o pulsa «Limpiar».

```
Xeneon Edge (widget iCUE)  <-- ws://127.0.0.1:47823 -->  puente (Node.js)  <-- RPC local -->  Discord
```

El widget no puede hablar directamente con Discord, así que un programa pequeño (`bridge/`) hace de puente. No necesita la app Stream Deck.

## Requisitos

- iCUE 5.54 o superior.
- Node.js 18 o superior.
- La app de escritorio de Discord.

Los comandos de esta guía se ejecutan desde la carpeta raíz del repositorio.

## 1. Crear tu app en Discord (una vez)

1. Entra en <https://discord.com/developers/applications> y pulsa **New Application**. Ponle un nombre, por ejemplo «DiscordEdge».
2. En **General Information**, copia el **Application ID**.
3. En **OAuth2**:
   - Pulsa **Reset Secret** y copia el **Client Secret**. No se lo pases a nadie.
   - En **Redirects**, añade `http://localhost` y guarda.

Discord solo permite el control local de voz a las apps aprobadas, pero el creador de la app siempre puede usarla. Para uso personal es suficiente.

## 2. Configurar el puente

1. Copia `bridge/config.example.json` como `bridge/config.json`.
2. Pega el Application ID en `clientId` y el Client Secret en `clientSecret`.
3. Con Discord abierto, ejecuta:

   ```powershell
   node DiscordEdge\bridge\bridge.mjs
   ```

4. Discord mostrará una ventana para **autorizar** la app. Acéptala. Solo se pide la primera vez: el token se guarda en `%APPDATA%\DiscordEdge\token.json`.
5. Cuando la consola diga «Autenticado como …», ciérrala con Ctrl+C.

### Arranque automático con Windows

```powershell
powershell -ExecutionPolicy Bypass -File DiscordEdge\bridge\install-autostart.ps1
```

El puente arrancará sin ventana cada vez que inicies sesión. Para arrancarlo ahora sin consola, haz doble clic en `bridge\start-hidden.vbs`. Para quitar el arranque automático, ejecuta el mismo script con `-Remove`. El registro del puente se guarda en `%APPDATA%\DiscordEdge\bridge.log`.

Si Discord está cerrado, el puente espera y se conecta solo cuando lo abras.

## 3. Empaquetar e instalar el widget

El `discordedge.icuewidget` ya empaquetado está en [Releases](https://github.com/LechuckThePirate/icue-edge-widgets/releases/latest). Si lo descargas de ahí, no necesitas este paso. Para empaquetarlo tú:

```powershell
powershell -ExecutionPolicy Bypass -File DiscordEdge\tools\package.ps1
```

El script usa la CLI oficial de Corsair (`icuewidget-cli`, a través de `npx`) para validar el widget y crear `build\DiscordEdge.icuewidget`.

Para instalarlo, ve a **iCUE → Xeneon Edge → Widgets → +** y arrastra el archivo `.icuewidget`, o haz doble clic en él. iCUE te pedirá aprobar dos permisos:

| Permiso | Alcance | Para qué |
|---|---|---|
| url | `127.0.0.1:47823` | Hablar con el puente local |
| url | `discordapp.com` | Cargar los avatares (`cdn.discordapp.com`) |

Después, añade el widget a la pantalla. Funciona en todos los tamaños, horizontales y verticales.

## Ajustes del widget (en iCUE)

- Mostrar menciones y DMs
- Mostrar nombres
- Mostrar canal y servidor
- Idioma: automático (el de Windows), español o inglés
- Colores de texto, acento y fondo, y transparencia del fondo

## Probar sin Discord

```powershell
node DiscordEdge\bridge\bridge.mjs --demo
```

```powershell
node DiscordEdge\tools\dev-server.mjs
```

Abre `http://localhost:5178/?w=840&h=696` (cambia `w` y `h` por el tamaño del hueco) para ver el widget con un canal de prueba. `--demo=N` fija cuántas personas hay en él.

## Seguridad

- El puente solo escucha en `127.0.0.1`, así que no es accesible desde la red.
- Rechaza las conexiones que vienen de páginas web, para que una web abierta en el navegador no pueda controlar tu Discord.
- `config.json` (con el secreto) y el token se quedan en tu PC.
