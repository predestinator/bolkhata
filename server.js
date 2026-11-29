// Tiny zero-dependency server: serves the static app and (optionally) proxies speech to Wispr Flow so the
// API key stays on the server. Starts fine with no .env: the app works and the Wispr engine shows "key not set".
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8080);
const KEY = process.env.WISPR_API_KEY || '';
const WISPR_URL = process.env.WISPR_API_URL || 'https://platform-api.wisprflow.ai/api/v1/dash/api';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8' };
const PUBLIC = /^\/(index\.html|styles\.css|manifest\.webmanifest|sw\.js|icon\.svg|icons\/[\w.-]+|src\/[\w.-]+\.js|docs\/screenshots\/[\w.-]+\.png)?$/;

const send = (res, code, body, type = 'application/json') => { res.writeHead(code, { 'Content-Type': type, 'Permissions-Policy': 'microphone=(self)', 'X-Content-Type-Options': 'nosniff' }); res.end(body); };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/api/config') return send(res, 200, JSON.stringify({ server: true, wispr: !!KEY }));
  if (url.pathname === '/healthz') return send(res, 200, 'ok', 'text/plain');
  if (url.pathname === '/api/stt' && req.method === 'POST') {
    if (!KEY) return send(res, 503, JSON.stringify({ detail: 'key not set' }));
    let size = 0; const parts = [];
    for await (const c of req) { size += c.length; if (size > 26e6) return send(res, 413, JSON.stringify({ detail: 'audio too large' })); parts.push(c); }
    try {
      const r = await fetch(WISPR_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` }, body: Buffer.concat(parts) });
      const j = await r.json().catch(() => ({}));
      return send(res, r.status, JSON.stringify(r.ok ? { text: j.text || '', detected_language: j.detected_language || null } : { detail: j.detail || 'Wispr error' }));
    } catch (e) { return send(res, 502, JSON.stringify({ detail: 'Wispr unreachable' })); }
  }
  if (!PUBLIC.test(url.pathname)) return send(res, 404, 'not found', 'text/plain');
  const file = path.join(ROOT, url.pathname === '/' ? 'index.html' : url.pathname);
  fs.readFile(file, (err, buf) => (err ? send(res, 404, 'not found', 'text/plain') : send(res, 200, buf, TYPES[path.extname(file)] || 'application/octet-stream')));
});
server.listen(PORT, () => console.log(`BolKhata on http://localhost:${PORT}  (Wispr key: ${KEY ? 'set' : 'not set, browser speech fallback'})`));
