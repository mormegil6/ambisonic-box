// node run.mjs chrome|firefox|safari  [CFG json in env]
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module'; import { spawn } from 'node:child_process';
const require = createRequire(import.meta.url); const pw = require('../../../node_modules/playwright-core');
const HERE = path.dirname(new URL(import.meta.url).pathname); const sleep = ms => new Promise(r => setTimeout(r, ms));
const PAGE = '<!doctype html><title>lim</title><script src="/page.js"></script><p>limiter</p>';
const srv = http.createServer((q, r) => { if (q.url === '/page.js') { r.writeHead(200, { 'content-type': 'text/javascript' }); return r.end(fs.readFileSync(path.join(HERE, 'page.js'))); } r.writeHead(200, { 'content-type': 'text/html' }); r.end(PAGE); }).listen(0, '127.0.0.1');
await new Promise(r => srv.on('listening', r)); const url = `http://localhost:${srv.address().port}/`;
const CFGS = JSON.parse(process.env.CFGS || '[{"T":-1,"knee":0,"ratio":20,"attack":0.003,"release":0.1,"mc":0,"ceilCheck":0}]');
const which = process.argv[2];
if (which === 'safari') {
  const D = 'http://127.0.0.1:4599'; const call = async (m, p, b) => { const res = await fetch(D + p, { method: m, headers: { 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); const j = await res.json(); if (!res.ok) throw new Error(JSON.stringify(j.value).slice(0, 300)); return j.value; };
  let drv = null; try { await call('GET', '/status'); } catch { drv = spawn('safaridriver', ['-p', '4599'], { stdio: 'ignore' }); await sleep(2000); }
  const s = await call('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'safari' } } }); const sid = s.sessionId;
  try { await call('POST', `/session/${sid}/timeouts`, { script: 120000 }); await call('POST', `/session/${sid}/url`, { url });
    for (const c of CFGS) console.log(JSON.stringify(await call('POST', `/session/${sid}/execute/async`, { script: 'const d=arguments[arguments.length-1]; window.limTest(arguments[0]).then(d, e=>d({err:String(e)}));', args: [c] })));
  } finally { await call('DELETE', `/session/${sid}`).catch(() => {}); if (drv) drv.kill(); }
} else {
  const b = which === 'firefox' ? await pw.firefox.launch({ executablePath: process.env.FX || path.join(process.env.HOME, 'Library/Caches/ms-playwright/firefox-1572/firefox/Nightly.app/Contents/MacOS/firefox'), firefoxUserPrefs: { 'media.volume_scale': '0.0' } })
                                : await pw.chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] });
  const p = await b.newPage(); await p.goto(url);
  for (const c of CFGS) console.log(JSON.stringify(await p.evaluate(c => window.limTest(c), c)));
  await b.close();
}
srv.close();
