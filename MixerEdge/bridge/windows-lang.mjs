// Asks Windows once for its display language (for example "es-ES"), so the widget can
// follow it: iCUE's built-in browser only knows iCUE's own language.
import { execFile } from 'node:child_process';

let lang = '';
const waiting = [];

execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '[Globalization.CultureInfo]::CurrentUICulture.Name'],
  { windowsHide: true, timeout: 20000 }, (err, out) => {
    lang = String(out || '').trim() || Intl.DateTimeFormat().resolvedOptions().locale || 'en';
    for (const cb of waiting.splice(0)) cb(lang);
  });

// Calls back with the language as soon as it is known.
export function windowsLanguage(cb) {
  if (lang) cb(lang);
  else waiting.push(cb);
}

// Tells a newly connected widget which language Windows uses.
export function sendWindowsLanguage(client) {
  windowsLanguage((l) => { try { client.send(JSON.stringify({ type: 'lang', lang: l })); } catch { /* closed */ } });
}
