// Does the browser decode Opus channel mapping family 2 (RFC 8486, ambisonics) in fMP4, against family 255?
// For each clip (f2-16, f255-16, f2-4, f255-4): decodeAudioData on init + 3 segments (the Chromium route of the
// player), with channel c checked for its own tone (200 + 100 c Hz); and MSE: append the same to an audio
// SourceBuffer, play muted for 1.5 s, report errors and buffered time.
//   node check.mjs <chrome|canary|edge|firefox|webkit>
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const pw = require('../../node_modules/playwright-core');
const HERE = path.dirname(new URL(import.meta.url).pathname);
const CLIPS = path.join(HERE, 'clips');   // made by make-clips.sh
const which = process.argv[2] || 'chrome';
const srv = http.createServer((q, r) => {
  const f = path.join(CLIPS, decodeURIComponent(new URL(q.url, 'http://x').pathname));
  if (q.url === '/') { r.writeHead(200, { 'content-type': 'text/html' }); return r.end('<!doctype html><title>f2</title>'); }
  if (!f.startsWith(CLIPS) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': 'video/mp4' }); fs.createReadStream(f).pipe(r);
}).listen(0);
const port = srv.address().port;
let b;
const args = ['--mute-audio', '--autoplay-policy=no-user-gesture-required'];
if (which === 'firefox') b = await pw.firefox.launch({ headless: true, executablePath: process.env.FX || undefined, firefoxUserPrefs: { 'media.volume_scale': '0.0', 'media.autoplay.default': 0 } });
else if (which === 'webkit') b = await pw.webkit.launch({ headless: true });
else b = await pw.chromium.launch({ headless: true, args,
  ...(which === 'canary' ? { executablePath: '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary' }
     : which === 'edge' ? { channel: 'msedge' } : { channel: 'chrome' }) });
const p = await (await b.newContext()).newPage();
await p.goto(`http://127.0.0.1:${port}/`);
const ua = await p.evaluate(() => navigator.userAgent);
console.log(which, ua.match(/(Chrome|Firefox|Version|Edg)\/[\d.]+/g)?.join(' '));
for (const clip of ['f2-16', 'f255-16', 'f2-4', 'f255-4']) {
  const r = await p.evaluate(async clip => {
    const get = async n => new Uint8Array(await (await fetch(`/${clip}/${n}`)).arrayBuffer());
    const parts = [await get('init.m4s'), await get('chunk-00001.m4s'), await get('chunk-00002.m4s'), await get('chunk-00003.m4s')];
    const all = new Uint8Array(parts.reduce((a, x) => a + x.length, 0)); let o = 0; for (const x of parts) { all.set(x, o); o += x.length; }
    const out = { clip };
    // decodeAudioData
    try {
      const ctx = new OfflineAudioContext(2, 48000, 48000);
      const ab = await ctx.decodeAudioData(all.buffer.slice(0));
      out.dad = { ch: ab.numberOfChannels, s: +(ab.length / ab.sampleRate).toFixed(3) };
      // channel order: the tone in each channel, by counting zero crossings over 1 s from 1 s in
      const order = [];
      for (let c = 0; c < ab.numberOfChannels; c++) {
        const d = ab.getChannelData(c).subarray(48000, 96000); let z = 0, rms = 0;
        for (let i = 1; i < d.length; i++) { if ((d[i - 1] < 0) !== (d[i] < 0)) z++; rms += d[i] * d[i]; }
        order.push(Math.round(z / 2 / 100) * 100);
        if (c === 0) out.dad.rms0 = +Math.sqrt(rms / d.length).toFixed(3);
      }
      out.dad.hz = order.join(',');
      out.dad.orderOk = order.every((f, c) => f === 200 + 100 * c);
    } catch (e) { out.dad = { err: String(e.name + ': ' + e.message).slice(0, 120) }; }
    // MSE
    try {
      const type = 'audio/mp4; codecs="opus"';
      out.mse = { supported: MediaSource.isTypeSupported(type) };
      const ms = new MediaSource(); const a = document.createElement('audio'); a.muted = true; a.src = URL.createObjectURL(ms);
      document.body.appendChild(a);
      await new Promise(r => ms.addEventListener('sourceopen', r, { once: true }));
      const sb = ms.addSourceBuffer(type); let err = null;
      a.addEventListener('error', () => { err = a.error && (a.error.code + ' ' + a.error.message); });
      for (const x of parts) { sb.appendBuffer(x); await new Promise((r, j) => { sb.addEventListener('updateend', r, { once: true }); sb.addEventListener('error', () => j(new Error('append error')), { once: true }); }); }
      ms.endOfStream();
      await a.play().catch(e => { err = err || ('play: ' + e.message); });
      await new Promise(r => setTimeout(r, 1500));
      out.mse.buffered = a.buffered.length ? +a.buffered.end(0).toFixed(2) : 0;
      out.mse.t = +a.currentTime.toFixed(2); out.mse.err = err;
    } catch (e) { out.mse = Object.assign(out.mse || {}, { err: String(e.message).slice(0, 120) }); }
    return out;
  }, clip);
  console.log(JSON.stringify(r));
}
await b.close(); srv.close();
