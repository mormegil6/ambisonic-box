// How each browser resamples HOAST360's 44.1 kHz decoding filters to a 48 kHz context: decodeAudioData in a 48 kHz
// OfflineAudioContext, as HoastLoader does. Writes <browser>.json with every channel of every file.
//   node run.mjs <chrome|firefox|safari>      (firefox: FX=<path to Playwright's Firefox>; safari: Remote Automation on)
import fs from 'node:fs'; import path from 'node:path'; import http from 'node:http'; import { createRequire } from 'node:module'; import { spawn } from 'node:child_process';
const require = createRequire(import.meta.url); const pw = require('../../node_modules/playwright-core');
const which = process.argv[2]; const HERE = path.dirname(new URL(import.meta.url).pathname);
const ROOT = path.resolve(HERE, '../..');   // the repository: the filters are in hoast360/irs
const server = http.createServer((q, r) => {   // the filters, and an empty page to run in
  const u = decodeURIComponent(new URL(q.url, 'http://x').pathname);
  if (u === '/') { r.writeHead(200, { 'content-type': 'text/html' }); return r.end('<!doctype html><title>filters</title>'); }
  const f = path.join(ROOT, u);
  if (!u.startsWith('/hoast360/irs/') || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': 'audio/wav' }); fs.createReadStream(f).pipe(r);
});
await new Promise(r => server.listen(0, '127.0.0.1', r)); const base = `http://localhost:${server.address().port}`;
const files = fs.readdirSync(path.join(ROOT, 'hoast360/irs')).filter(f => /^hoast_o3_.*\.wav$/.test(f)).sort();
const fn = async (fs_) => { const out = {}; for (const f of fs_) {
  const ctx = new OfflineAudioContext(1, 1, 48000); const b = await ctx.decodeAudioData(await (await fetch('/hoast360/irs/' + f)).arrayBuffer());
  out[f] = { rate: b.sampleRate, ch: [...Array(b.numberOfChannels)].map((_, c) => Array.from(b.getChannelData(c))) }; } return out; };
let res;
if (which === 'safari') {
  const D = 'http://127.0.0.1:4599'; const call = async (m, p, body) => { const r = await fetch(D + p, { method: m, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); const j = await r.json(); if (!r.ok) throw new Error(JSON.stringify(j.value)); return j.value; };
  let drv; try { await call('GET', '/status'); } catch { drv = spawn('safaridriver', ['-p', '4599'], { stdio: 'ignore' }); await new Promise(r => setTimeout(r, 2000)); }
  const s = await call('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'safari' } } });
  await call('POST', `/session/${s.sessionId}/timeouts`, { script: 120000 }); await call('POST', `/session/${s.sessionId}/url`, { url: base + '/' });
  res = await call('POST', `/session/${s.sessionId}/execute/async`, { script: `const done = arguments[arguments.length - 1]; (${fn.toString()})(arguments[0]).then(done, e => done({ err: String(e) }));`, args: [files] });
  await call('DELETE', `/session/${s.sessionId}`); if (drv) drv.kill();
} else {
  const b = which === 'firefox' ? await pw.firefox.launch({ headless: true, executablePath: process.env.FX }) : await pw.chromium.launch({ channel: 'chrome', headless: true });
  const p = await b.newPage(); await p.goto(base + '/').catch(() => {}); res = await p.evaluate(fn, files); await b.close();
}
fs.writeFileSync(path.join(HERE, which + '.json'), JSON.stringify(res)); console.log(which, Object.keys(res).join(' '));
server.close();
