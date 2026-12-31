// Run tr.html on an Android phone under a single-clock system trace (Chrome track events + SurfaceFlinger frame timeline
// + graphics/audio atrace), and with TREC=1 record the photodiode rig on the same clock, so abs.py can set every flash
// and beep against what Chrome predicted. Runs on the Pi with the phone on adb (or on the Mac with ON_MAC=1).
// usage: ADB_SERIAL=<serial> [WA=1|RIG=1] [TREC=1] [MSE=1] [OLD=1] node tr.cjs <tag>
//   writes ../runs/<tag>.pftrace and <tag>.tr.json; with TREC also <tag>.rig.wav, .clock.json, .sync0.json, .sync1.json
// env: WA=1 the clip muted, Web Audio beeps aimed by getOutputTimestamp (how the player sounds); RIG=1 the clip's own
//      sound; MSE=1 the clip fed through Media Source Extensions instead of a plain src; OLD=1 for Android 10 (no frame
//      timeline, no track_event_config); PI=pi-hole (ssh host, ON_MAC only), PI_DIR=/mnt/pihole-backup/rig (where the
//      Pi records), PI_CARD=hw:3,0
// The page puts the video box at CSS 22,206 (367x184), where the sensor sat on the OnePlus 5T; move it in tr.html for
// another phone, and sweep the sensor's place first.
const { chromium } = require('playwright-core');
const { execFileSync } = require('child_process'); const http = require('http'); const fs = require('fs'); const path = require('path');
const tag = process.argv[2]; const RIG = !!process.env.RIG || !!process.env.WA; const WA = !!process.env.WA; const TREC = !!process.env.TREC; const MAC = !!process.env.ON_MAC;   // ON_MAC: driver on the Mac, rig recording on the Pi over ssh
const PI = process.env.PI || 'pi-hole', PI_DIR = process.env.PI_DIR || '/mnt/pihole-backup/rig', CARD = process.env.PI_CARD || 'hw:3,0';
const { spawn } = require('child_process'); const S = ['-s', process.env.ADB_SERIAL]; const PORT = 8774;
const RUNS = path.join(__dirname, '../runs'); fs.mkdirSync(RUNS, { recursive: true });
// the page is served from here, the clip from ../rig/www; the MSE clip is native.mp4 cut into fragments, made once
const SERVE = [__dirname, path.join(__dirname, '../rig/www')];
const FRAG = path.join(__dirname, 'native-frag.mp4');
if (process.env.MSE && !fs.existsSync(FRAG)) execFileSync('ffmpeg', ['-v', 'error', '-i', path.join(SERVE[1], 'native.mp4'), '-c', 'copy', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', FRAG]);
const types = { html: 'text/html', mp4: 'video/mp4' };
const adb = (...a) => execFileSync('adb', [...S, ...a], { encoding: 'utf8' });
const CFG = `buffers { size_kb: 262144 fill_policy: RING_BUFFER }
data_sources { config { name: "android.surfaceflinger.frametimeline" } }
data_sources { config { name: "linux.ftrace" ftrace_config { atrace_categories: "gfx" atrace_categories: "view" atrace_categories: "audio" atrace_categories: "video" atrace_apps: "com.android.chrome" atrace_apps: "audioserver" } } }
data_sources { config { name: "track_event" track_event_config { enabled_categories: "*" enabled_categories: "disabled-by-default-viz.gpu_composite_time" enabled_categories: "disabled-by-default-devtools.timeline.frame" } } }
duration_ms: ${RIG ? 62000 : 32000}
`;
// Android 10's perfetto knows neither the frame timeline nor track_event_config: Chrome's own data source instead
const CFG_OLD = `buffers { size_kb: 131072 fill_policy: RING_BUFFER }
data_sources { config { name: "linux.ftrace" ftrace_config { atrace_categories: "gfx" atrace_categories: "view" atrace_categories: "audio" atrace_apps: "com.android.chrome" } } }
data_sources { config { name: "track_event" } }
data_sources { config { name: "org.chromium.trace_event" chrome_config { trace_config: "{\\"record_mode\\":\\"record-continuously\\",\\"included_categories\\":[\\"*\\",\\"disabled-by-default-devtools.timeline.frame\\",\\"disabled-by-default-display.framedisplayed\\"]}" } } }
duration_ms: 32000
`;
// the same for TREC runs on Android 10 (2026-12-16, OnePlus): 62 s, and only the categories abs.py reads, so the ring buffer does not wrap
const CFG_OLD_TREC = `buffers { size_kb: 131072 fill_policy: RING_BUFFER }
data_sources { config { name: "linux.ftrace" ftrace_config { atrace_categories: "gfx" atrace_categories: "view" atrace_categories: "audio" atrace_apps: "com.android.chrome" } } }
data_sources { config { name: "track_event" } }
data_sources { config { name: "org.chromium.trace_event" chrome_config { trace_config: "{\\"record_mode\\":\\"record-continuously\\",\\"included_categories\\":[\\"media\\",\\"viz\\",\\"blink.user_timing\\",\\"disabled-by-default-display.framedisplayed\\"]}" } } }
duration_ms: 62000
`;
// TREC runs (overnight): only what abs.py reads, so a 60 s trace stays small
const CFG_TREC = `buffers { size_kb: 131072 fill_policy: RING_BUFFER }
data_sources { config { name: "android.surfaceflinger.frametimeline" } }
data_sources { config { name: "track_event" track_event_config { disabled_categories: "*" enabled_categories: "media" enabled_categories: "audio" enabled_categories: "viz" enabled_categories: "blink.user_timing" enabled_categories: "disabled-by-default-display.framedisplayed" } } }
duration_ms: 62000
`;
(async () => {
  const srv = http.createServer((q, r) => { const name = path.basename(new URL(q.url, 'http://x').pathname); const f = SERVE.map(d => path.join(d, name)).find(fs.existsSync);
    if (!f) { r.writeHead(404); return r.end(); }
    const buf = fs.readFileSync(f), range = q.headers.range, type = types[f.split('.').pop()] || 'application/octet-stream';
    if (range) { const [a, b] = range.replace('bytes=', '').split('-'); const s = +a, e = b ? +b : buf.length - 1;
      r.writeHead(206, { 'Content-Type': type, 'Content-Range': `bytes ${s}-${e}/${buf.length}`, 'Accept-Ranges': 'bytes', 'Content-Length': e - s + 1 }); return r.end(buf.subarray(s, e + 1)); }
    r.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store', 'Accept-Ranges': 'bytes' }); r.end(buf); }).listen(PORT, '127.0.0.1');
  adb('reverse', `tcp:${PORT}`, `tcp:${PORT}`); adb('forward', 'tcp:9222', 'localabstract:chrome_devtools_remote');
  const url = `http://127.0.0.1:${PORT}/tr.html?${WA ? 'wa=1&' : RIG ? 'sound=1&' : ''}${process.env.MSE ? 'mse=1&' : ''}t=${Date.now()}`;
  adb('shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', `'${url}'`, 'com.android.chrome');
  await new Promise(r => setTimeout(r, 4000));
  const b = await chromium.connectOverCDP('http://127.0.0.1:9222'); const ctx = b.contexts()[0];
  const p = ctx.pages().find(q => q.url() === url); if (!p) throw new Error('page not found'); await p.bringToFront(); await p.waitForTimeout(1000);
  // the config goes in on stdin: Android 10 has no /data/misc/perfetto-configs
  execFileSync('adb', [...S, 'shell', `perfetto --txt -c - -o /data/misc/perfetto-traces/${tag}.pftrace --background`], { input: process.env.OLD ? (TREC ? CFG_OLD_TREC : CFG_OLD) : TREC ? CFG_TREC : CFG });
  await p.waitForTimeout(3000);
  const s = await ctx.newCDPSession(p);
  await s.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 205, y: 300 }] }); await s.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  // TREC (driver on the Pi): the recording carries the Pi's clock (trec.py), and the Pi-phone clock offset is taken
  // just before and just after (tsync.py), so the rig's events can be put on the trace's clock
  const sync = n => { fs.writeFileSync(path.join(RUNS, `${tag}.sync${n}.json`), execFileSync('python3', [path.join(__dirname, 'tsync.py'), process.env.ADB_SERIAL, '300'], { encoding: 'utf8' }));
    // on the Mac the phone's offset is to the Mac's clock; the Pi's offset to the Mac goes alongside (abs.py chains them)
    if (MAC) fs.writeFileSync(path.join(RUNS, `${tag}.psync${n}.json`), execFileSync('python3', [path.join(__dirname, 'tsync.py'), 'ssh:' + PI, '300'], { encoding: 'utf8' })); };
  if (TREC) sync(0);
  let rec, recDone; if (RIG) { rec = TREC ? (MAC ? spawn('ssh', [PI, `PI_CARD=${CARD} python3 - ${PI_DIR}/${tag} 54 >/dev/null`], { stdio: [fs.openSync(path.join(__dirname, 'trec.py'), 'r'), 'ignore', 'inherit'] }) : spawn('python3', [path.join(__dirname, 'trec.py'), `${PI_DIR}/${tag}`, '54'], { stdio: 'ignore', env: { ...process.env, PI_CARD: CARD } }))
    : spawn('ssh', [PI, `arecord -q -D ${CARD} -c 4 -r 48000 -f S16_LE -d 54 ${PI_DIR}/${tag}.wav`]); let recEnd = null; recDone = new Promise(r => rec.on('close', c => { recEnd = c; r(c); })); await p.waitForTimeout(1500); if (recEnd !== null) throw new Error(`the rig recording ended at once, exit ${recEnd}`); }
  console.log(await p.evaluate(() => window.__start().catch(e => 'ERR ' + e)));
  await p.waitForFunction(() => window.__done, null, { timeout: RIG ? 75000 : 40000, polling: 500 });
  if (RIG) { const c = await recDone; if (c) throw new Error(`the rig recording failed, exit ${c}`);
    if (TREC && MAC) { for (const [a, b] of [['wav', 'rig.wav'], ['clock.json', 'clock.json']]) execFileSync('scp', ['-q', `${PI}:${PI_DIR}/${tag}.${a}`, path.join(RUNS, `${tag}.${b}`)]); sync(1); }
    else if (TREC) { fs.copyFileSync(`${PI_DIR}/${tag}.wav`, path.join(RUNS, tag + '.rig.wav')); fs.copyFileSync(`${PI_DIR}/${tag}.clock.json`, path.join(RUNS, tag + '.clock.json')); sync(1); }
    else execFileSync(path.join(__dirname, '../rig/fetch.sh'), [PI, `${PI_DIR}/${tag}.wav`, path.join(RUNS, tag + '.rig.wav')]); }
  // the page's rVFC marks are kept here too: Android 10's tracing drops blink.user_timing, and abs.py then places them
  // with timeOrigin (checked 2026-12-16 against the trace marks on three newer-phone runs: within 0.1 ms)
  const info = await p.evaluate(() => ({ ua: navigator.userAgent, timeOrigin: performance.timeOrigin, refresh: null,
    marks: performance.getEntriesByType('mark').map(m => m.name).filter(n => n.startsWith('rvfc|') || n.startsWith('beep|')) }));
  for (let i = 0; i < 90 && adb('shell', 'pidof perfetto || true').trim(); i++) await new Promise(r => setTimeout(r, 1000));
  await new Promise(r => setTimeout(r, 2000));
  adb('pull', `/data/misc/perfetto-traces/${tag}.pftrace`, path.join(RUNS, tag + '.pftrace'));
  fs.writeFileSync(path.join(RUNS, tag + '.tr.json'), JSON.stringify({ tag, ...info }));
  await p.close().catch(() => {});
  console.log(tag, 'done', fs.statSync(path.join(RUNS, tag + '.pftrace')).size); await b.close(); srv.close(); process.exit(0);
})().catch(e => { console.error('FAILED', e.message); process.exit(1); });
