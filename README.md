# icue-edge-widgets

**Español** · [English](README.en.md)

Widgets de iCUE para la pantalla táctil **CORSAIR XENEON EDGE**. Son widgets HTML (Widget API 1.10, iCUE 5.54 o superior). Algunos usan un pequeño puente local en Node.js para hacer lo que un widget no puede hacer solo.

| Widget | Qué muestra | Necesita |
|---|---|---|
| [**DiscordEdge**](DiscordEdge/) | Micro y sonido, quién habla, volumen por persona, cambiar de canal de voz, menciones y DMs, y un botón para abrir Discord si no está en marcha | Puente DiscordEdge + una app de Discord propia |
| [**HardwareEdge**](HardwareEdge/) | Temperatura, carga y ventiladores de CPU y GPU, hotspot y temperaturas secundarias | Nada: usa los sensores de iCUE |
| [**SystemEdge**](SystemEdge/) | RAM (uso, frecuencia, latencias y programas que más gastan) y discos (lectura, escritura y temperatura) | Puente SystemEdge |
| [**FpsEdge**](FpsEdge/) | FPS reales del juego, media, 1 % bajo y gráfica de la sesión, temperatura y carga de GPU y CPU, y una biblioteca con las horas y la media de FPS de cada juego | Puente SystemEdge (recomendado) |
| [**MixerEdge**](MixerEdge/) | Volumen y nivel por aplicación, salida de audio distinta para cada app, ocultar y reordenar apps | Puente MixerEdge |
| [**YTMusicEdge**](YTMusicEdge/) | YouTube Music: reproductor, inicio, búsqueda con teclado en pantalla, biblioteca, páginas de artista y álbum, y la cola | Puente YTMusicEdge + extensión de Chrome |

Los widgets están en **español e inglés**. Con el ajuste **Idioma** en «Automático (Windows)», que es el valor por defecto, salen en español si el idioma de pantalla de Windows es el español, y en inglés en cualquier otro caso. También puedes elegir el idioma a mano en los ajustes de cada widget. Los nombres de los ajustes siguen el idioma de iCUE. Los colores se cambian en esos mismos ajustes.

HardwareEdge no tiene puente, así que no puede preguntar a Windows: en automático usa el idioma de iCUE.

## Capturas

Capturas con los datos de prueba de cada widget, al tamaño real de un hueco de la Edge. Los avatares de Discord son inventados.

| DiscordEdge | HardwareEdge |
|---|---|
| <img src="docs/screenshots/discordedge.png" width="420" alt="DiscordEdge: canal de voz con los avatares de quien habla, botones de micro y sonido, y menciones"> | <img src="docs/screenshots/hardwareedge.png" width="420" alt="HardwareEdge: temperatura, carga y ventiladores de CPU y GPU"> |
| **SystemEdge** | **FpsEdge** |
| <img src="docs/screenshots/systemedge.png" width="420" alt="SystemEdge: uso de RAM, frecuencia, latencias, programas y discos"> | <img src="docs/screenshots/fpsedge.png" width="420" alt="FpsEdge: FPS, media, 1 % bajo y gráfica de la sesión con el corte de un Alt-Tab"> |

**DiscordEdge en tamaño S**: botones pequeños y avatares tan grandes como quepan. Quien habla crece y se ilumina en verde.

<img src="docs/screenshots/discordedge-s.png" width="840" alt="DiscordEdge en tamaño S: micro y sonido a la izquierda y catorce avatares en dos filas, con los que hablan más grandes">

**MixerEdge**

<img src="docs/screenshots/mixeredge.png" width="840" alt="MixerEdge: un deslizador de volumen por app con su nivel de sonido y su salida de audio">

## Cómo funciona

```
Xeneon Edge (widget iCUE)  <--  ws://127.0.0.1:PUERTO  -->  puente (Node.js)  -->  Discord / Windows
```

| Puente | Puerto | Para qué |
|---|---|---|
| `DiscordEdge/bridge` | 47823 | Habla con la app de escritorio de Discord por RPC local |
| `SystemEdge/bridge` | 47824 | Lee RAM, discos y procesos (PowerShell), y FPS con Intel PresentMon |
| `MixerEdge/bridge` | 47825 | Controla el mezclador de Windows (Core Audio, en C# compilado al vuelo) |
| `YTMusicEdge/bridge` | 47826 | Une el widget con la extensión de Chrome que trabaja dentro de YouTube Music |

Los puentes solo escuchan en `127.0.0.1` y rechazan las conexiones de páginas web, así que ni la red ni una web abierta en el navegador pueden usarlos.

## Requisitos

- Windows 10 u 11 y iCUE 5.54 o superior.
- [Node.js](https://nodejs.org) 18 o superior. Ningún puente necesita `npm install`, porque no tienen dependencias.

## Instalar un widget

Los `.icuewidget` ya empaquetados están en [Releases](https://github.com/LechuckThePirate/icue-edge-widgets/releases/latest). Si lo descargas de ahí, sáltate el paso 1.

No hay que compilar nada. Con solo el `.icuewidget`:

- **HardwareEdge** funciona directamente.
- **FpsEdge** funciona con los FPS de iCUE; para los FPS reales necesita el puente SystemEdge.
- **SystemEdge**, **MixerEdge** y **DiscordEdge** necesitan su puente: hay que instalar Node.js, descargar el código fuente (*Source code* en la release) y seguir [Arrancar los puentes](#arrancar-los-puentes).

1. Empaquétalo con la CLI oficial de Corsair. El script la descarga con `npx`:

   ```powershell
   powershell -ExecutionPolicy Bypass -File MixerEdge\tools\package.ps1
   ```

   Esto deja el archivo `.icuewidget` en `MixerEdge\build\`.
2. En iCUE ve a **Xeneon Edge → Widgets → +** y elige ese archivo. Acepta el permiso de conexión a `127.0.0.1`.
3. Arrastra el widget a la pantalla.

## Arrancar los puentes

Cada puente tiene `start-hidden.vbs`, que lo arranca sin ventana, e `install-autostart.ps1`, que lo deja arrancando con Windows. Para quitar el arranque automático, ejecuta el mismo script con `-Remove`.

### DiscordEdge

Necesita tu propia app de Discord (Application ID y Client Secret). Los pasos están en [DiscordEdge/README.md](DiscordEdge/README.md).

### SystemEdge (y FPS reales para FpsEdge)

```powershell
powershell -ExecutionPolicy Bypass -File SystemEdge\bridge\get-presentmon.ps1
```

```powershell
powershell -ExecutionPolicy Bypass -File SystemEdge\bridge\install-autostart.ps1 -Admin
```

- `get-presentmon.ps1` descarga [Intel PresentMon](https://github.com/GameTechDev/PresentMon) y comprueba que esté firmado por Intel.
- Con `-Admin`, el puente arranca como tarea programada con privilegios elevados, que Windows exige para dar la temperatura de los discos y para que PresentMon cuente los fotogramas. Pide confirmación de UAC una vez.

Sin PresentMon, FpsEdge usa el plugin de FPS de iCUE. Ese plugin, con FreeSync o G-Sync en ventana sin bordes, suele marcar la frecuencia del monitor en vez de los FPS del juego.

### MixerEdge

```powershell
powershell -ExecutionPolicy Bypass -File MixerEdge\bridge\install-autostart.ps1
```

Para mandar cada app a una salida de audio distinta, MixerEdge usa la misma interfaz interna de Windows que la página **Configuración → Sistema → Sonido → Mezclador de volumen**.

#### Apps de Chrome con ventana propia

Windows ve todo el sonido de Chrome como una sola app: las apps instaladas desde Chrome (YouTube Music, Outlook…) se mezclan con las pestañas en la fila «Google Chrome». Con la extensión `MixerEdge/extension` cada app de Chrome que se abre en su propia ventana sale como una fila más, con su nombre e icono, justo después de Google Chrome:

1. Abre `chrome://extensions`, activa el **Modo de desarrollador** y pulsa **Cargar descomprimida**.
2. Elige la carpeta `MixerEdge\extension`.
3. Abre la app de Chrome. Las que ya estaban abiertas aparecen al momento.

El volumen y el silencio se aplican dentro de las propias páginas: cada app de Chrome lleva el suyo y las pestañas normales llevan el de la fila «Google Chrome», mientras el volumen de Chrome en Windows se queda al 100 %. Así la fila de Chrome no baja también las apps. Hay límites: una app no puede tener una salida de audio distinta (usa la de Google Chrome), y como Windows mide Chrome entero, todas las filas de Chrome que están sonando muestran el mismo nivel, el de todo Chrome. Si cambias el volumen de Chrome en el mezclador de Windows, pasa a ser el de las pestañas. Sin la extensión, Chrome vuelve a controlarse desde Windows como siempre. La extensión pide acceso a todas las webs porque el volumen de las pestañas se aplica dentro de cada página.

### YTMusicEdge

Además del puente necesita la extensión de Chrome de `YTMusicEdge/extension`. Los pasos están en [YTMusicEdge/README.md](YTMusicEdge/README.md).

```powershell
powershell -ExecutionPolicy Bypass -File YTMusicEdge\bridge\install-autostart.ps1
```

## Desarrollo

Cada widget tiene `tools/dev-server.mjs`, que lo enseña en el navegador al tamaño de un hueco de la Edge. Los puentes de Discord, System y Mixer tienen un modo demo con datos de prueba:

```powershell
node MixerEdge\bridge\bridge.mjs --demo
```

```powershell
node MixerEdge\tools\dev-server.mjs
```

Abre `http://localhost:5178/?w=840&h=344`. Si el puente demo usa otro puerto, añade `?port=NNNN` a la URL del widget.

Añade `&lang=es` o `&lang=en` a la URL para forzar un idioma en la vista previa. Los puentes demo muestran sus datos de prueba en español; añade `--lang=en` para verlos en inglés.

La cabecera de `index.html` tiene que ser XML solo con caracteres ASCII, porque si no iCUE no la lee. Por eso los nombres de los ajustes son claves en inglés, `tr('...')`, y sus textos en cada idioma están en `translation.json`. `tools/i18n-head.mjs` pasa etiquetas en español a ese formato. Los textos del propio widget usan `L('español', 'English')` en el código y `data-en="..."` en el HTML.

## Licencia

[MIT](LICENSE). PresentMon es de Intel y tiene su propia licencia MIT; no se incluye en el repositorio.

Este proyecto no está afiliado a Corsair, Discord, Intel, Google ni YouTube.
