// One run on an Android phone, timed by the photodiode rig: Chrome on the phone plays the test clip, and a Raspberry Pi
// records the phone's sound and a photodiode taped to its screen on one sound card, so the offset comes from the
// recording alone and nothing the browser reports is used.
// usage: node measure-android.mjs <tag> <nob|ctrl|trim|live|elst>
// env:   ADB_SERIAL (the phone, as `adb devices` lists it)  PI=pi-hole (ssh host)  PI_CARD=hw:3,0  PI_CH=4  DUR=40
//          DEVTOOLS_SOCKET (default chrome_devtools_remote; on some phones only chrome_devtools_remote_<Chrome pid> answers)
//          AUDIO_DELAY=<ms> opens the page with ?audioDelay=<ms> (the page delays its sound by that much)
//          QS=<a=b&c=d> adds those options to the page address (QS=legacydpr renders the 360 view at pixel ratio 1)
//          FLAT=1 shows the player's own <video> flat over the whole page and hides the WebGL sphere once playback has
//          started, as the iPhone driver's --flat does; the sound path is unchanged, so 360 against flat isolates the picture
//          FLAT_FIRST=1 does so before playback starts
//        PROXY_MODULE=/path/to/server.mjs serves another player's page instead of ours (same interface as proxy.mjs)
//        BUNDLE=/path/to/hoast360.bundle.js  BASE=https://stream.bmroz.eu
//        LIVE=1 opens the live page of BASE instead of the clip; <clip> then only names the run's source
//        PROBE=1 adds the frame probe (window.__lum), which delays the 360 view: not for timing runs
//        PI_DIR=/mnt/pihole-backup/rig (where the Pi records: its USB drive, since /tmp is RAM and filled on 2026-12-14)
// Needs: adb connected to the phone (wireless debugging, since its USB port carries the audio adapter), Chrome open on
// the phone, and the Pi's card wired as: input 1 phone right, input 2 phone left, input 3 photodiode.
import { execFileSync, spawn } from 'child_process'; import fs from 'fs'; import path from 'path';
import { createRequire } from 'module'; const { startProxy } = await import(process.env.PROXY_MODULE || './proxy.mjs');
const require = createRequire(import.meta.url); const { chromium } = require('playwright-core');
const [tag, clip] = process.argv.slice(2);
if (!tag || !clip) { console.error('usage: node measure-android.mjs <tag> <clip>'); process.exit(2); }
const dur = +(process.env.DUR || 40), PI = process.env.PI || 'pi-hole', CARD = process.env.PI_CARD || 'hw:3,0', CH = process.env.PI_CH || '4';
const serial = process.env.ADB_SERIAL ? ['-s', process.env.ADB_SERIAL] : [];
const here = path.dirname(new URL(import.meta.url).pathname), outDir = path.join(here, 'runs'); fs.mkdirSync(outDir, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const adb = (...a) => execFileSync('adb', [...serial, ...a], { encoding: 'utf8' });
const PROXY = 8770, CDP = 9222, FLAT = process.env.FLAT === '1';
// the iPhone driver's flat style (scratch/ios-wifi/measure_ios.py), so both platforms are measured the same way
const FLAT_CSS = 'canvas{display:none!important} video{display:block!important;visibility:visible!important;opacity:1!important;'
  + 'position:fixed!important;left:0!important;top:0!important;width:100vw!important;height:100vh!important;'
  + 'z-index:2147483646!important;object-fit:fill!important;transform:none!important}';

(async () => {
  const proxy = await startProxy({ port: PROXY, clip, bundle: process.env.BUNDLE || '', base: process.env.BASE, probe: process.env.PROBE === '1' });
  adb('reverse', `tcp:${PROXY}`, `tcp:${PROXY}`);              // the phone's 127.0.0.1:8770 is this Mac's proxy
  adb('forward', `tcp:${CDP}`, 'localabstract:' + (process.env.DEVTOOLS_SOCKET || 'chrome_devtools_remote'));
  const remote = `${process.env.PI_DIR || '/mnt/pihole-backup/rig'}/${tag}.wav`, secs = dur + 25;
  // A full drive cuts the recording short without a word (two 21-minute runs were lost that way): check before and after.
  const bytes = secs * 48000 * CH * 2 + 44, free = +execFileSync('ssh', [PI, `df --output=avail -B1 "$(dirname ${remote})" | tail -1`]).toString();
  if (free < bytes * 1.1) throw new Error(`${Math.round(free / 1e6)} MB free on the Pi, the recording needs ${Math.round(bytes / 1e6)} MB`);
  const rec = spawn('ssh', [PI, `arecord -q -D ${CARD} --buffer-time=2000000 -c ${CH} -r 48000 -f S16_LE -d ${secs} ${remote}`], { stdio: 'inherit' });
  const recDone = new Promise(r => rec.on('close', r));   // set up now: the recording can end before playback does
  await sleep(1500);
  // Open the page as Chrome's visible tab and find it there: the first page CDP lists can be a background tab, which
  // never paints (with several tabs open on the OnePlus 5T every sweep step went unseen).
  const url = `http://127.0.0.1:${PROXY}/${process.env.LIVE === '1' ? '?live' : 'vod/?clip=colortones'}${process.env.AUDIO_DELAY ? '&audioDelay=' + process.env.AUDIO_DELAY : ''}${process.env.QS ? '&' + process.env.QS : ''}&t=${Date.now()}`;
  adb('shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', `'${url}'`, 'com.android.chrome');
  await sleep(4000);
  const b = await chromium.connectOverCDP(`http://127.0.0.1:${CDP}`);
  const ctx = b.contexts()[0]; const p = ctx.pages().find(q => q.url() === url);
  if (!p) throw new Error('the page did not open as a Chrome tab');
  const errs = [];
  // the player's filter loader reports a failed download or decode with alert(), which Playwright dismisses unseen
  p.on('dialog', d => { errs.push('dialog: ' + d.message().slice(0, 200)); d.dismiss().catch(() => {}); });
  try {
    await p.bringToFront();
    await p.waitForFunction(() => document.querySelector('video'), null, { timeout: 30000 });
    await sleep(6000);
    // A real touch on the player gives the page its user gesture, which unmuted Web Audio needs on Android.
    const box = await p.evaluate(() => { const c = document.querySelector('canvas') || document.querySelector('video'); const r = c.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    const flat = async () => console.log('flat:', await p.evaluate(css => { const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
      const v = document.querySelector('video'), c = document.querySelector('canvas'), r = v.getBoundingClientRect();
      return JSON.stringify({ video: [r.left, r.top, r.width, r.height], canvas: c ? getComputedStyle(c).display : null }); }, FLAT_CSS));
    if (FLAT && process.env.FLAT_FIRST === '1') await flat();
    const s = await ctx.newCDPSession(p);
    await s.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [box] });
    await s.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const pl = await p.evaluate(() => Promise.race([document.querySelector('video').play().then(() => 'ok', e => 'play failed: ' + e), new Promise(r => setTimeout(() => r('play() did not settle in 5 s'), 5000))]));
    if (pl !== 'ok') errs.push(pl);
    if (FLAT && process.env.FLAT_FIRST !== '1') await flat();
    await sleep(8000);
    console.log('after 8 s:', await p.evaluate(() => { const v = document.querySelector('video'); const f = window.__hoastAudioFeed && window.__hoastAudioFeed();
      return JSON.stringify({ paused: v.paused, ct: +v.currentTime.toFixed(2), feed: f ? { state: f.state, renderReady: f.renderReady, decoded: f.decoded, outputLatencyMs: f.outputLatency, shiftMs: f.presentationShiftMs, ctxStates: f.ctxStates, scheduled: f.scheduled, aheadS: f.scheduledAheadSec } : null,
        // the player's set-up gates (hoast360.js _startSetup): the filters load only once xr is ready and the feed has decoded
        hs: (typeof hoast360 !== 'undefined') ? { xr: hoast360._xrReady, feedN: hoast360._feedN, a: hoast360.audioSetupComplete, v: hoast360.videoSetupComplete, deg: hoast360._feedDegraded, irs: hoast360._irsReady, useFeed: hoast360._useSegmentFeed, xrInit: (() => { try { return hoast360.videoPlayer.xr().initialized_; } catch (e) { return String(e); } })(), xrListeners: (() => { try { const l = hoast360.videoPlayer.xr().eventBusEl_; return l ? 'bus' : null; } catch (e) { return null; } })() } : null,
        activation: navigator.userActivation ? navigator.userActivation.hasBeenActive : null }); }));
    await sleep(dur * 1000 - 8000);
    const res = await p.evaluate(() => {
      const f = window.__hoastAudioFeed && window.__hoastAudioFeed(); const v = document.querySelector('video');
      return { lum: window.__lum || null, rv: window.__rv || null, pfLog: window.__pfLog || null, pfFrames: window.__pfFrames || null, timeOrigin: performance.timeOrigin, ct: v.currentTime, paused: v.paused, ua: navigator.userAgent,
        feed: f ? { state: f.state, N: f.N, decoded: f.decoded, drift: f.drift, outputLatencyMs: f.outputLatency, shiftMs: f.presentationShiftMs, elstEdit: f.elstEdit, engineEdit: f.engineEdit } : null,
        // everything the feed reports (its AudioContext state changes, what it has scheduled) and whether Chrome counted
        // the scripted touch as a user activation, for a run that records no sound while the feed says it is running
        feedStats: f,
        // with an instrumented bundle (scratch/offset-cause/anchor/instrument.py): its anchors, the last drift readings and
        // the anchor in force at the end, whose `exact` says whether a frame-clock bundle ran on the frame clock
        // the binaural filters (HOASTloader, /irs/): until all three are loaded the feed starts nothing (renderReady)
        rr: f ? f.renderReady : null, ring: window.__ring || null, dad: window.__dad || null, xrlog: window.__xrlog || null,
        hs: (typeof hoast360 !== 'undefined') ? { xr: hoast360._xrReady, feedN: hoast360._feedN, a: hoast360.audioSetupComplete, v: hoast360.videoSetupComplete, deg: hoast360._feedDegraded, irs: hoast360._irsReady, useFeed: hoast360._useSegmentFeed, xrInit: (() => { try { return hoast360.videoPlayer.xr().initialized_; } catch (e) { return String(e); } })(), xrListeners: (() => { try { const l = hoast360.videoPlayer.xr().eventBusEl_; return l ? 'bus' : null; } catch (e) { return null; } })() } : null,
        irs: performance.getEntriesByType('resource').filter(r => r.name.includes('/irs/')).map(r => ({ n: r.name.split('/').pop(), s: Math.round(r.startTime), end: Math.round(r.responseEnd), st: r.responseStatus, sz: r.encodedBodySize })),
        anc: window.__anc || null, drsN: (window.__drs || []).length, drsTail: (window.__drs || []).slice(-3),
        anchorEnd: window.__feedObj ? window.__feedObj.anchor : null, activation: navigator.userActivation ? { active: navigator.userActivation.isActive, hasBeenActive: navigator.userActivation.hasBeenActive } : null };
    });
    await p.evaluate(() => document.querySelector('video').pause()).catch(() => {});
    await recDone;
    execFileSync(path.join(here, 'rig/fetch.sh'), [PI, remote, path.join(outDir, tag + '.rig.wav')], { stdio: 'inherit' });
    const got = fs.statSync(path.join(outDir, tag + '.rig.wav')).size;
    if (got !== bytes) throw new Error(`the recording has ${got} bytes instead of ${bytes}`);
    const version = (res.ua.match(/Chrome\/[\d.]+/) || [''])[0];
    fs.writeFileSync(path.join(outDir, tag + '.json'), JSON.stringify({ tag, exe: 'android-chrome', version, clip, bundle: process.env.BUNDLE || 'deployed', flat: FLAT, audioDelayMs: +(process.env.AUDIO_DELAY || 0), qs: process.env.QS || '', ...res, errs }));
    console.log(tag, version, 'ct=' + res.ct.toFixed(1), JSON.stringify(res.feed), errs.length ? 'ERRS ' + errs.join(' | ') : '');
  } finally { proxy.close(); try { await b.close(); } catch {} }
})().catch(e => { console.error('FAILED', e.stack.split('\n').slice(0, 3).join(' | ')); process.exit(1); });
