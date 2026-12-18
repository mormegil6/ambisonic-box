// The player's start-up probe under both families: OpusProbe.js's embedded 25-channel clip is
// decoded with decodeAudioData as it ships (family 2) and with its OpusHead family byte set back
// to 255, and the two decodes are compared sample by sample. Usage: node check-probe.mjs chrome
// (also edge, webkit, firefox with FX=<path to Playwright's Firefox>).
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import { createRequire } from 'node:module';
const pw = createRequire(import.meta.url)('playwright-core');
const HERE = path.dirname(new URL(import.meta.url).pathname);
const src = fs.readFileSync(path.join(HERE, '../../hoast360/dependencies/OpusProbe.js'), 'utf8');
const clip = Buffer.from(src.match(/OPUS_25CH_B64 =\s*'([^']+)'/)[1], 'base64');
const at = clip.indexOf('OpusHead') + 18;   // magic 8, version, channels, pre-skip 2, rate 4, gain 2
if (clip.indexOf('OpusHead') < 0 || clip[at - 9] !== 25) throw new Error('unexpected probe clip');
const clips = { f2: Buffer.from(clip), f255: Buffer.from(clip) };
clips.f2[at] = 2; clips.f255[at] = 255;
const srv = http.createServer((q, r) => {
  const c = clips[q.url.slice(1)];
  if (q.url === '/') { r.writeHead(200, { 'content-type': 'text/html' }); return r.end('<!doctype html><title>probe</title>'); }
  if (!c) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': 'video/webm' }); r.end(c);
}).listen(0);
const which = process.argv[2] || 'chrome';
const b = which === 'firefox' ? await pw.firefox.launch({ headless: true, executablePath: process.env.FX, firefoxUserPrefs: { 'media.volume_scale': '0.0' } })
  : which === 'webkit' ? await pw.webkit.launch({ headless: true })
  : await pw.chromium.launch({ headless: true, args: ['--mute-audio'], channel: which === 'edge' ? 'msedge' : 'chrome' });
const p = await b.newPage(); await p.goto(`http://127.0.0.1:${srv.address().port}/`);
const res = await p.evaluate(async () => {
  const out = {}, data = {};
  for (const f of ['f255', 'f2']) {
    try {
      const buf = await new OfflineAudioContext(1, 48000, 48000).decodeAudioData(await (await fetch(f)).arrayBuffer());
      data[f] = Array.from({ length: buf.numberOfChannels }, (_, c) => buf.getChannelData(c));
      out[f] = buf.numberOfChannels + ' ch';
    } catch (e) { out[f] = e.name; }
  }
  if (data.f255 && data.f2) {
    let max = 0;
    for (let c = 0; c < data.f255.length; c++) for (let i = 0; i < data.f255[c].length; i++) max = Math.max(max, Math.abs(data.f255[c][i] - data.f2[c][i]));
    out.maxDiff = max;
  }
  return out;
});
console.log(`${which} ${b.version()}: family 255 ${res.f255}, family 2 ${res.f2}` + ('maxDiff' in res ? `, largest sample difference ${res.maxDiff}` : ''));
await b.close(); srv.close();
