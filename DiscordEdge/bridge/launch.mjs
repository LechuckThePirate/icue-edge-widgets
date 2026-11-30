// Opens Discord when the widget asks for it: the official Squirrel updater (the same
// one its own Start Menu shortcut uses), or a Start Menu shortcut as a fallback for
// non-standard installs. Nothing from the widget ends up in a command line.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile, spawn } from 'node:child_process';

const UPDATE_EXE = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Discord', 'Update.exe');

const FIND_SHORTCUT = `
$ErrorActionPreference = 'SilentlyContinue'
$sh = New-Object -ComObject WScript.Shell
foreach ($d in @([Environment]::GetFolderPath('Programs'), [Environment]::GetFolderPath('CommonPrograms'), [Environment]::GetFolderPath('Desktop'))) {
  if (-not $d) { continue }
  foreach ($f in Get-ChildItem -LiteralPath $d -Recurse -Filter *.lnk) {
    if ($f.BaseName -eq 'Discord') { $f.FullName; exit }
  }
}
`;

let cache = null;
let cacheAt = 0;
let lastLaunch = 0;

function findShortcut() {
  if (cache !== null && Date.now() - cacheAt < 60000) return Promise.resolve(cache);
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', FIND_SHORTCUT], { windowsHide: true, timeout: 20000 }, (err, out) => {
      cache = String(out || '').trim() || null;
      cacheAt = Date.now();
      resolve(cache);
    });
  });
}

function run(file, args) {
  const p = spawn(file, args, { detached: true, stdio: 'ignore', windowsHide: false });
  p.on('error', () => { /* reported by the caller's fallback */ });
  p.unref();
}

// Returns how it was opened: 'updater' or 'shortcut'.
export async function launchDiscord(log) {
  if (Date.now() - lastLaunch < 8000) return 'pending';
  lastLaunch = Date.now();
  if (fs.existsSync(UPDATE_EXE)) {
    log(`Abriendo Discord (${UPDATE_EXE})`);
    run(UPDATE_EXE, ['--processStart', 'Discord.exe']);
    return 'updater';
  }
  const shortcut = await findShortcut();
  if (shortcut) {
    log(`Abriendo Discord (${shortcut})`);
    run('explorer.exe', [shortcut]);
    return 'shortcut';
  }
  throw new Error('Discord is not installed');
}
