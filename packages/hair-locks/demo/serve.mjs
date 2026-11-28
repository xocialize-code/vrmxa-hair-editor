#!/usr/bin/env node
// A small local server for the demo page. No dependencies. Listens on 127.0.0.1 only.
//
//   node demo/serve.mjs [--port 5179] [--vrm <path to a body .vrm>] [--shots]
//
// It serves this module's folder (the page, the source, node_modules for three), and the body
// model at /body.vrm. The body defaults to spec.vrm in a VRMXA_Specification checkout beside this
// repository; pass --vrm or set HAIR_DEMO_VRM to use another. With --shots, the page may save
// screenshots into demo/shots/ (PNG only, fixed folder).

import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, normalize, resolve, extname, sep } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const port = Number(flag('--port') || process.env.PORT || 5179);
const allowShots = args.includes('--shots');
const besideSpec = () => { // a VRMXA_Specification checkout beside this folder or beside one of its parents
  for (let d = root; dirname(d) !== d; d = dirname(d)) { const c = join(d, '..', 'VRMXA_Specification', 'assets', 'spec', 'spec.vrm'); if (existsSync(c)) return c; }
  return join(root, '..', 'VRMXA_Specification', 'assets', 'spec', 'spec.vrm');
};
const body = resolve(flag('--vrm') || process.env.HAIR_DEMO_VRM || besideSpec());

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png',
  '.glb': 'model/gltf-binary', '.vrm': 'model/gltf-binary', '.md': 'text/plain; charset=utf-8', '.map': 'application/json',
};

function send(res, status, text) {
  res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' });
  res.end(text);
}
function sendFile(res, path) {
  if (!existsSync(path) || !statSync(path).isFile()) return send(res, 404, 'not found');
  res.writeHead(200, { 'content-type': TYPES[extname(path).toLowerCase()] || 'application/octet-stream', 'content-length': statSync(path).size, 'cache-control': 'no-store' });
  createReadStream(path).pipe(res);
}

createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const path = decodeURIComponent(url.pathname);

  if (req.method === 'POST') {
    const m = /^\/shots\/([a-z0-9-]{1,40}\.png)$/.exec(path);
    if (!allowShots || !m) return send(res, 403, 'not allowed');
    const chunks = [];
    let size = 0;
    req.on('data', (c) => { size += c.length; if (size > 8 * 1024 * 1024) req.destroy(); else chunks.push(c); });
    req.on('end', () => {
      const bytes = Buffer.concat(chunks);
      if (bytes.length < 8 || bytes.readUInt32BE(0) !== 0x89504e47) return send(res, 400, 'not a PNG');
      mkdirSync(join(root, 'demo', 'shots'), { recursive: true });
      writeFileSync(join(root, 'demo', 'shots', m[1]), bytes);
      send(res, 200, `saved demo/shots/${m[1]}`);
    });
    return undefined;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'method not allowed');
  if (path === '/') { res.writeHead(302, { location: '/demo/' }); return res.end(); }
  if (path === '/body.vrm') return sendFile(res, body);

  const file = normalize(join(root, path.endsWith('/') ? `${path}index.html` : path));
  if (file !== root && !file.startsWith(root + sep)) return send(res, 403, 'outside the module');
  return sendFile(res, file);
}).listen(port, '127.0.0.1', () => {
  console.log(`hair-locks demo: http://localhost:${port}/demo/`);
  console.log(`body model: ${body}${existsSync(body) ? '' : '  (not found: the page will ask for a file)'}`);
  if (allowShots) console.log('screenshots may be saved into demo/shots/');
});
