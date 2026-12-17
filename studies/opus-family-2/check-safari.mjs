// check.mjs in the real Safari, through safaridriver: decodeAudioData and MSE on the family-2 and family-255 clips.
//   node check-safari.mjs          (starts safaridriver on 4599 if none answers there)
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { spawn } from 'node:child_process';
const HERE = path.dirname(new URL(import.meta.url).pathname);
const CLIPS = path.join(HERE, 'clips');   // made by make-clips.sh
const BODY = "\n    const get = async n => new Uint8Array(await (await fetch(`/${clip}/${n}`)).arrayBuffer());\n    const parts = [await get('init.m4s'), await get('chunk-00001.m4s'), await get('chunk-00002.m4s'), await get('chunk-00003.m4s')];\n    const all = new Uint8Array(parts.reduce((a, x) => a + x.length, 0)); let o = 0; for (const x of parts) { all.set(x, o); o += x.length; }\n    const out = { clip };\n    // decodeAudioData\n    try {\n      const ctx = new OfflineAudioContext(2, 48000, 48000);\n      const ab = await ctx.decodeAudioData(all.buffer.slice(0));\n      out.dad = { ch: ab.numberOfChannels, s: +(ab.length / ab.sampleRate).toFixed(3) };\n      // channel order: the tone in each channel, by counting zero crossings over 1 s from 1 s in\n      const order = [];\n      for (let c = 0; c < ab.numberOfChannels; c++) {\n        const d = ab.getChannelData(c).subarray(48000, 96000); let z = 0, rms = 0;\n        for (let i = 1; i < d.length; i++) { if ((d[i - 1] < 0) !== (d[i] < 0)) z++; rms += d[i] * d[i]; }\n        order.push(Math.round(z / 2 / 100) * 100);\n        if (c === 0) out.dad.rms0 = +Math.sqrt(rms / d.length).toFixed(3);\n      }\n      out.dad.hz = order.join(',');\n      out.dad.orderOk = order.every((f, c) => f === 200 + 100 * c);\n    } catch (e) { out.dad = { err: String(e.name + ': ' + e.message).slice(0, 120) }; }\n    // MSE\n    try {\n      const type = 'audio/mp4; codecs=\"opus\"';\n      out.mse = { supported: MediaSource.isTypeSupported(type) };\n      const ms = new MediaSource(); const a = document.createElement('audio'); a.muted = true; a.src = URL.createObjectURL(ms);\n      document.body.appendChild(a);\n      await new Promise(r => ms.addEventListener('sourceopen', r, { once: true }));\n      const sb = ms.addSourceBuffer(type); let err = null;\n      a.addEventListener('error', () => { err = a.error && (a.error.code + ' ' + a.error.message); });\n      for (const x of parts) { sb.appendBuffer(x); await new Promise((r, j) => { sb.addEventListener('updateend', r, { once: true }); sb.addEventListener('error', () => j(new Error('append error')), { once: true }); }); }\n      ms.endOfStream();\n      await a.play().catch(e => { err = err || ('play: ' + e.message); });\n      await new Promise(r => setTimeout(r, 1500));\n      out.mse.buffered = a.buffered.length ? +a.buffered.end(0).toFixed(2) : 0;\n      out.mse.t = +a.currentTime.toFixed(2); out.mse.err = err;\n    } catch (e) { out.mse = Object.assign(out.mse || {}, { err: String(e.message).slice(0, 120) }); }\n    return out;\n"; // the page part of check.mjs
const DRIVER = process.env.SAFARIDRIVER || 'http://127.0.0.1:4599';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const H360 = path.join(HERE, '../../hoast360');
const LIB = { '/lib/WasmOpusBackend.js': path.join(H360, 'dependencies/WasmOpusBackend.js'),
  '/lib/opus-decoder.js': path.join(H360, 'dist', fs.readdirSync(path.join(H360, 'dist')).find(f => /^opus-decoder\..*\.js$/.test(f))) };
const srv = http.createServer((q, r) => {
  const u = new URL(q.url, 'http://x').pathname;
  if (LIB[u]) { r.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' }); return fs.createReadStream(LIB[u]).pipe(r); }
  if (u === '/wasm.html') { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); return fs.createReadStream(path.join(HERE, 'wasm.html')).pipe(r); }
  const f = path.join(CLIPS, decodeURIComponent(new URL(q.url, 'http://x').pathname));
  if (q.url === '/') { r.writeHead(200, { 'content-type': 'text/html' }); return r.end('<!doctype html><title>f2</title><p>family 2 check</p>'); }
  if (!f.startsWith(CLIPS) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': 'video/mp4', 'cache-control': 'no-store' }); fs.createReadStream(f).pipe(r);
}).listen(0, '127.0.0.1');
await new Promise(r => srv.on('listening', r));
const port = srv.address().port;
const call = async (method, p, body) => {
  const res = await fetch(DRIVER + p, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j = await res.json(); if (!res.ok) throw new Error(JSON.stringify(j.value).slice(0, 300)); return j.value;
};
let drv = null;
try { await call('GET', '/status'); } catch { drv = spawn('safaridriver', ['-p', new URL(DRIVER).port], { stdio: 'ignore' }); await sleep(2000); }
const s = await call('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'safari', 'webkit:alwaysAllowAutoplay': true } } });
const sid = s.sessionId;
try {
  await call('POST', `/session/${sid}/timeouts`, { script: 60000 });
  await call('POST', `/session/${sid}/url`, { url: `http://localhost:${port}/` });
  const ua = await call('POST', `/session/${sid}/execute/sync`, { script: 'return navigator.userAgent', args: [] });
  console.log('safari', ua.match(/Version\/[\d.]+/)?.[0], ua.match(/Mac OS X [\d_]+/)?.[0]);
  for (const clip of (process.env.CLIPS || 'f0-2,f2-16,f255-16,f2-4,f255-4').split(',')) {
    const script = 'const done = arguments[arguments.length - 1]; const clip = arguments[0]; (async () => {' + BODY + '})().then(done, e => done({ clip, fatal: String(e) }));';
    const r = await call('POST', `/session/${sid}/execute/async`, { script, args: [clip] });
    console.log(JSON.stringify(r));
  }
  await call('POST', `/session/${sid}/url`, { url: `http://localhost:${port}/wasm.html` });
  for (const clip of (process.env.CLIPS || 'f0-2,f2-16,f255-16,f2-4,f255-4').split(',')) {
    const r = await call('POST', `/session/${sid}/execute/async`, { script: 'const done = arguments[arguments.length - 1]; const go = () => window.run ? window.run(arguments[0]).then(done, e => done({ clip: arguments[0], fatal: String(e) })) : setTimeout(go, 100); go();', args: [clip] });
    console.log('wasm', JSON.stringify(r));
  }
} finally {
  await call('DELETE', `/session/${sid}`).catch(() => {}); srv.close(); if (drv) drv.kill();
}
