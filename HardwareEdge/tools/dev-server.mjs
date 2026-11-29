// Static server to preview the widget in a browser during development.
// Usage: node tools/dev-server.mjs  ->  http://localhost:5178/?w=840&h=696
// The page at "/" frames the widget at an exact XENEON EDGE slot size.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'widget');
const PORT = Number(process.env.PORT) || 5178;
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };

const FRAME = `<!DOCTYPE html><html><body style="margin:0;background:#333;display:flex;align-items:center;justify-content:center;min-height:100vh">
<iframe id="f" src="/widget/index.html" style="border:0;background:#000"></iframe>
<script>
const p = new URLSearchParams(location.search);
const f = document.getElementById('f');
f.width = p.get('w') || 840; f.height = p.get('h') || 696;
</script></body></html>`;

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end(FRAME); }
  const rel = decodeURIComponent(url.pathname.replace(/^\/widget\//, ''));
  const file = path.resolve(ROOT, rel);
  if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
}).listen(PORT, '127.0.0.1', () => console.log(`Preview: http://localhost:${PORT}/?w=840&h=696`));
