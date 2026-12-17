// Renders every 16-ch WAV in in/ to bin/<name>.wav (float32 stereo) through render.html, the player's own audio chain,
// in headless Chrome. LEGACY=1 leaves out the SN3D-to-N3D gains (the player up to v1.6.x) and writes bin-legacy/.
//   node render.mjs
import fs from 'node:fs'; import path from 'node:path'; import http from 'node:http'; import { createRequire } from 'node:module';
const require = createRequire(import.meta.url); const pw = require('../../node_modules/playwright-core');
const HERE = path.dirname(new URL(import.meta.url).pathname);
const ROOT = path.resolve(HERE, '../..');   // the repository: the player's modules and filters are in hoast360/
const TYPES = { '.js': 'text/javascript', '.html': 'text/html', '.wav': 'audio/wav' };
const server = http.createServer((q, r) => {
  const u = decodeURIComponent(new URL(q.url, 'http://x').pathname), f = path.join(ROOT, u);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r);
}); const LEG = !!process.env.LEGACY, OUT = process.env.OUT || (LEG ? 'bin-legacy' : 'bin'); fs.mkdirSync(path.join(HERE, OUT), { recursive: true });
await new Promise(r => server.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${server.address().port}`;
const b = await pw.chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] }); const p = await b.newPage();
p.on('pageerror', e => console.log('pageerror', e.message)); p.on('console', m => { if (m.type() === 'error') console.log('console', m.text().slice(0, 200)); });
await p.goto(`${base}/studies/loudness/render.html`); await p.waitForFunction(() => window.render);
for (const f of fs.readdirSync(path.join(HERE, process.env.IN || 'in')).filter(f => f.endsWith('.wav')).sort()) {
  const r = await p.evaluate(([u, l]) => window.render(u, l), [`/studies/loudness/${process.env.IN || 'in'}/${f}`, LEG]);
  const data = Buffer.from(r.b64, 'base64'); const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8); h.write('fmt ', 12); h.writeUInt32LE(16, 16);
  h.writeUInt16LE(3, 20); h.writeUInt16LE(2, 22); h.writeUInt32LE(48000, 24); h.writeUInt32LE(48000 * 8, 28); h.writeUInt16LE(8, 32); h.writeUInt16LE(32, 34);
  h.write('data', 36); h.writeUInt32LE(data.length, 40);
  fs.writeFileSync(path.join(HERE, OUT, f), Buffer.concat([h, data])); console.log(f, r.n);
}
await b.close(); server.close();
