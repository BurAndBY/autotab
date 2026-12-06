// Local UI fixture only. Never copied into the extension package.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = path.join(root, 'dist');
const types = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.wasm': 'application/wasm' };
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/evaluate' || url.pathname === '/evaluate.js') {
      const js = url.pathname.endsWith('.js');
      res.writeHead(200, { 'Content-Type': `${js ? 'text/javascript' : 'text/html'}; charset=utf-8` });
      return res.end(await readFile(path.join(root, 'tests', js ? 'evaluate.js' : 'evaluate.html')));
    }
    if (url.pathname === '/test-fixture.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
      return res.end(await readFile(path.join(root, 'tests/ui-fixture.js')));
    }
    const name = decodeURIComponent(url.pathname === '/' ? '/sidepanel.html' : url.pathname);
    const file = path.resolve(dist, `.${name}`);
    if (!file.startsWith(path.resolve(dist) + path.sep)) { res.writeHead(403); return res.end(); }
    let data = await readFile(file);
    if (name === '/sidepanel.html') data = data.toString().replace('<script type="module"', '<script src="/test-fixture.js"></script><script type="module"');
    const manifest = JSON.parse(await readFile(path.join(dist, 'manifest.json'), 'utf8'));
    res.writeHead(200, { 'Content-Type': `${types[path.extname(file)] ?? 'application/octet-stream'}${/\.html|\.css|\.js|\.mjs/.test(file) ? '; charset=utf-8' : ''}`, 'Content-Security-Policy': manifest.content_security_policy.extension_pages });
    res.end(data);
  } catch { res.writeHead(404); res.end('Not found'); }
});
server.listen(8765, '127.0.0.1', () => console.log('Autotab UI fixture: http://127.0.0.1:8765 (add ?real=1 for real WebGPU inference)'));
