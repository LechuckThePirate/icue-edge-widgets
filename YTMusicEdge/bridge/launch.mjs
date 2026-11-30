// Opens YouTube Music when the widget asks for it: the YouTube Music app installed from
// Chrome if there is one (its Start menu shortcut), otherwise music.youtube.com in Chrome,
// otherwise in the default browser. Nothing from the widget ends up in a command line.
import { execFile, spawn } from 'node:child_process';

const URL = 'https://music.youtube.com/';
// The id Chrome gives the YouTube Music web app (derived from its address, the same everywhere).
const YTM_APP_ID = 'cinhimbnkkaeohfgghhklpknlkffjgod';

const FIND = `
$ErrorActionPreference = 'SilentlyContinue'
$sh = New-Object -ComObject WScript.Shell
$app = $null
foreach ($d in @([Environment]::GetFolderPath('Programs'), [Environment]::GetFolderPath('CommonPrograms'), [Environment]::GetFolderPath('Desktop'))) {
  if ($app -or -not $d) { continue }
  foreach ($f in Get-ChildItem -LiteralPath $d -Recurse -Filter *.lnk) {
    $s = $sh.CreateShortcut($f.FullName)
    if ($s.Arguments -match '--app-id=${YTM_APP_ID}' -or ($f.BaseName -eq 'YouTube Music' -and $s.Arguments -match '--app-id=')) { $app = $f.FullName; break }
  }
}
$chrome = $null
foreach ($k in 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe', 'HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe') {
  if (-not $chrome) { $chrome = (Get-ItemProperty -LiteralPath $k).'(default)' }
}
@{ app = $app; chrome = $chrome } | ConvertTo-Json -Compress
`;

let cache = null;
let cacheAt = 0;
let lastLaunch = 0;

function find() {
  if (cache && Date.now() - cacheAt < 60000) return Promise.resolve(cache);
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', FIND], { windowsHide: true, timeout: 20000 }, (err, out) => {
      let r = { app: null, chrome: null };
      try { r = JSON.parse(String(out).trim()) || r; } catch { /* keep defaults */ }
      cache = r;
      cacheAt = Date.now();
      resolve(r);
    });
  });
}

function run(file, args) {
  const p = spawn(file, args, { detached: true, stdio: 'ignore', windowsHide: false });
  p.on('error', () => { /* reported by the caller's fallback */ });
  p.unref();
}

// Returns how it was opened: 'app', 'chrome' or 'browser'.
export async function launchYouTubeMusic(log) {
  if (Date.now() - lastLaunch < 8000) return 'pending';
  lastLaunch = Date.now();
  const where = await find();
  if (where.app) {
    log(`Abriendo la app de YouTube Music (${where.app})`);
    run('explorer.exe', [where.app]);
    return 'app';
  }
  if (where.chrome) {
    log('Abriendo YouTube Music en Chrome');
    run(where.chrome, [URL]);
    return 'chrome';
  }
  log('Abriendo YouTube Music en el navegador predeterminado');
  run('explorer.exe', [URL]);
  return 'browser';
}
