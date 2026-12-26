# YTMusicEdge

**Español** · [English](README.en.md)

Widget de iCUE para la **CORSAIR XENEON EDGE** que convierte la pantalla táctil en un pequeño cliente de YouTube Music:

- **Reproductor**: portada, título, barra de progreso que se puede arrastrar, anterior / pausa / siguiente, aleatorio, repetir, me gusta / no me gusta y volumen.
- **Inicio**: tus recomendaciones de YouTube Music (escuchar de nuevo, mixes, estados de ánimo…).
- **Buscar** con un teclado en pantalla y sugerencias: canciones, artistas, álbumes y playlists, con sus filtros.
- **Biblioteca**: tus playlists, canciones que te gustan, álbumes y artistas.
- **Páginas de artista, álbum y playlist**, con «cargar más» al llegar al final.
- **Cola**: ver lo que viene, saltar a una canción o quitarla.
- **Menú de cada elemento** (botón ⋮ o pulsación larga): reproducir, reproducir a continuación, añadir a la cola, ir al artista o al álbum.

En los tamaños M y vertical, toca la portada para encoger el reproductor a una sola fila y dejar más sitio a las listas.

```
Xeneon Edge (widget iCUE)  <-- ws://127.0.0.1:47826 -->  puente (Node.js)  <-- ws -->  extensión de Chrome  -->  YouTube Music
```

YouTube Music no tiene una API pública para controlar la reproducción. Por eso una extensión de Chrome trabaja dentro de YouTube Music, con tu sesión, y usa el mismo reproductor, la misma cola y la misma API interna que la propia web. Un puente local une la extensión con el widget. La extensión habla con el puente desde su service worker y no desde la página, porque Chrome pide permiso de «red local» cuando una web conecta con `127.0.0.1`.

Funciona con YouTube Music en una pestaña de Chrome o con la app de YouTube Music instalada desde Chrome, que es la misma web en su propia ventana. YouTube Music tiene que estar abierto: es el que suena, y el widget es el mando.

## Requisitos

- iCUE 5.54 o superior.
- Node.js 18 o superior.
- Google Chrome (o un navegador basado en Chromium 116 o superior).

## 1. Instalar la extensión de Chrome

1. Abre `chrome://extensions` y activa el **Modo de desarrollador** (arriba a la derecha).
2. Pulsa **Cargar descomprimida** y elige la carpeta `YTMusicEdge\extension`.
3. Recarga YouTube Music, o ciérralo y vuelve a abrirlo si usas la app.

## 2. Arrancar el puente

```powershell
wscript YTMusicEdge\bridge\start-hidden.vbs
```

Para que arranque solo con Windows:

```powershell
powershell -ExecutionPolicy Bypass -File YTMusicEdge\bridge\install-autostart.ps1
```

El registro está en `%APPDATA%\YTMusicEdge\bridge.log`.

## 3. Instalar el widget

```powershell
powershell -ExecutionPolicy Bypass -File YTMusicEdge\tools\package.ps1
```

En iCUE ve a **Xeneon Edge → Widgets → ⊕**, elige `YTMusicEdge\build\ytmusicedge.icuewidget`, acepta el permiso de conexión y arrástralo a la pantalla. Funciona en todos los tamaños; el M (840×696) es el más cómodo para navegar.

## Ajustes del widget

- **Pestaña inicial**: Inicio, Buscar, Biblioteca o Cola.
- **Carátula en la vista completa**: entera (con bordes desenfocados), zoom (recorta) o estirar (deforma).
- **Portada desenfocada de fondo**.
- **Idioma**, colores del texto, de acento y de fondo, y transparencia.

## Desarrollo

```powershell
node YTMusicEdge\bridge\bridge.mjs --demo
```

```powershell
node YTMusicEdge\tools\dev-server.mjs
```

Abre `http://localhost:5178/?w=840&h=696`. El modo demo se inventa artistas, álbumes y playlists, y simula el reproductor y la cola.

Con YouTube Music abierto y la extensión cargada, `window.__ytmusicEdge` en la consola de la página da acceso al analizador (`parsePage`), a la API (`api`) y a los comandos, para depurar.

La API interna de YouTube Music no es oficial: si YouTube cambia su web, puede que haya que ajustar `extension/page-agent.js`.

Este proyecto no está afiliado a Google ni a YouTube.
