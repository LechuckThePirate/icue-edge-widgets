// Turns the Spanish settings labels in a widget's <head> into tr('English') keys and
// writes translation.json with the English and Spanish texts. iCUE shows the settings
// in its own language and falls back to the English key.
//
// Usage: node tools/i18n-head.mjs <WidgetFolder>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const widget = process.argv[2];
const html = path.join(ROOT, widget, 'widget', 'index.html');
const trFile = path.join(ROOT, widget, 'widget', 'translation.json');

// Spanish label -> English key (ASCII only, no apostrophes: it goes inside tr('...')).
const EN = {
  'Mostrar menciones y DMs': 'Show mentions and DMs',
  'Mostrar nombres': 'Show names',
  'Mostrar canal y servidor': 'Show channel and server',
  'Color del texto': 'Text color',
  'Color de acento': 'Accent color',
  'Color de fondo': 'Background color',
  'Transparencia del fondo': 'Background transparency',
  'Personalización': 'Personalization',
  'Necesita el puente DiscordEdge abierto en el PC (puerto 47823).': 'Needs the DiscordEdge bridge running on the PC (port 47823).',
  'Necesita el puente SystemEdge abierto en el PC (puerto 47824).': 'Needs the SystemEdge bridge running on the PC (port 47824).',
  'Necesita el puente MixerEdge abierto en el PC (puerto 47825).': 'Needs the MixerEdge bridge running on the PC (port 47825).',
  'CPU: temperatura': 'CPU: temperature',
  'CPU: temp. secundaria 1': 'CPU: secondary temp. 1',
  'CPU: temp. secundaria 2': 'CPU: secondary temp. 2',
  'CPU: carga': 'CPU: load',
  'CPU: ventilador': 'CPU: fan',
  'CPU: ventilador 2': 'CPU: fan 2',
  'GPU: temperatura': 'GPU: temperature',
  'GPU: hotspot': 'GPU: hotspot',
  'GPU: carga': 'GPU: load',
  'GPU: ventilador': 'GPU: fan',
  'GPU: ventilador 2': 'GPU: fan 2',
  'Sensores extra': 'Extra sensors',
  'Mostrar gráficas': 'Show graphs',
  'Mostrar temperaturas secundarias': 'Show secondary temperatures',
  'Aviso a partir de': 'Warning from',
  'Peligro a partir de': 'Danger from',
  'Sensores': 'Sensors',
  'Si dejas un sensor vacío, el widget elige uno automáticamente.': 'Leave a sensor empty and the widget picks one automatically.',
  'Opciones': 'Options',
  'Mostrar programas': 'Show programs',
  'Programas a mostrar': 'Programs to show',
  'Mostrar frecuencia y latencias': 'Show frequency and timings',
  'Aviso de temperatura de disco': 'Disk temperature warning',
  'FPS objetivo (Hz de tu monitor)': 'Target FPS (your monitor Hz)',
  'Segundos en la gráfica': 'Seconds in the graph',
  'Mostrar GPU y CPU': 'Show GPU and CPU',
  'Mostrar la última partida al salir del juego': 'Show the last session after leaving the game',
  'Apps que no son juegos (separadas por comas)': 'Apps that are not games (comma separated)',
  'Verde: en el objetivo o por encima. Amarillo: por encima del 75 %. Rojo: por debajo.': 'Green: at or above the target. Yellow: above 75 %. Red: below.',
  'Sensores de GPU y CPU': 'GPU and CPU sensors',
  'Mostrar sonidos del sistema': 'Show system sounds',
  'Ocultar apps sin sonido': 'Hide silent apps',
  'Mostrar nivel de sonido': 'Show sound level',
};

const decode = (x) => JSON.parse('"' + x.replace(/"/g, '\\"') + '"');
let src = fs.readFileSync(html, 'utf8');
const end = src.indexOf('</head>');
let head = src.slice(0, end);
const table = {};
const toKey = (raw) => {
  const es = decode(raw);
  const en = EN[es];
  if (!en) throw new Error(`Sin traducción: ${JSON.stringify(es)}`);
  if (/[^\x20-\x7e]|'/.test(en)) throw new Error(`Clave no ASCII o con apóstrofo: ${en}`);
  table[en] = es;
  return en;
};
head = head.replace(/data-label="'((?:[^'\\]|\\.)*)'"/g, (_, raw) => `data-label="tr('${toKey(raw)}')"`);
head = head.replace(/"(title|info)":\s*"'((?:[^'\\]|\\.)*)'"/g, (m, k, raw) =>
  decode(raw) === widget ? m : `"${k}": "tr('${toKey(raw)}')"`);
fs.writeFileSync(html, head + src.slice(end));

let old = {};
try { old = JSON.parse(fs.readFileSync(trFile, 'utf8')); } catch { /* first run */ }
const en = { ...(old.en?.translation || {}) }, es = { ...(old.es?.translation || {}) };
for (const [k, v] of Object.entries(table)) { en[k] = k; es[k] = v; }
fs.writeFileSync(trFile, JSON.stringify({ en: { translation: en }, es: { translation: es } }, null, 2) + '\n');
console.log(`${widget}: ${Object.keys(table).length} etiquetas -> translation.json (${Object.keys(en).length} claves)`);
