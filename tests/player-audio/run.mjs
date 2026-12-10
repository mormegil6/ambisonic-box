// Plays the player's audio feed (hoast360/dependencies/SegmentAudioFeed.js)
// through a simulated browser and checks what comes out of the speakers
// against the stream decoded in one continuous pass. See README.md.
//
//   node tests/player-audio/run.mjs                   every scenario
//   node tests/player-audio/run.mjs late              scenarios whose name contains "late"
//   node tests/player-audio/run.mjs --rev 8f9a085     the feed as of a hoast360 commit
//   node tests/player-audio/run.mjs --wav DIR         also write what was heard
//   node tests/player-audio/run.mjs NAME --log        print everything the feed logged, with context time
//
// Exit status: 0 every scenario passed, 1 one or more failed, 2 a setup fault.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Clock, SimAudioContext, SimElement, SimDocument, makeFetch, installGlobals } from './sim.mjs';
import { decodeReference } from './reference.mjs';
import { SCENARIOS } from './scenarios.mjs';
import { judge, writeWav } from './judge.mjs';

process.removeAllListeners('warning');
process.on('warning', w => { if (w.code !== 'MODULE_TYPELESS_PACKAGE_JSON') console.warn(w); });

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
const PLAYER = path.join(REPO, 'hoast360');
const SR = 48000;
const CHS = [0, 1, 2, 3];   // channels rendered and compared

function args() {
    const a = process.argv.slice(2), o = { filter: null, rev: null, wav: null, verbose: false, log: false };
    for (let i = 0; i < a.length; i++) {
        if (a[i] === '--rev') o.rev = a[++i];
        else if (a[i] === '--wav') o.wav = a[++i];
        else if (a[i] === '-v' || a[i] === '--verbose') o.verbose = true;
        else if (a[i] === '--log') o.log = true;
        else if (a[i].startsWith('-')) { console.error('unknown option ' + a[i]); process.exit(2); }
        // A plain substring, not a RegExp: a pattern built from an argument
        // is what CodeQL's js/regex-injection rule flags, and no scenario
        // name needs more than a substring to pick it.
        else o.filter = a[i];
    }
    return o;
}

// The feed's source: the working tree, or the files as of a hoast360 commit.
function feedDir(rev) {
    if (!rev) return path.join(PLAYER, 'dependencies');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'player-audio-feed-'));
    fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}\n');
    for (const f of ['SegmentAudioFeed.js', 'EmptyEditProbe.js', 'WasmOpusBackend.js'])
        fs.writeFileSync(path.join(dir, f), execFileSync('git', ['-C', PLAYER, 'show', rev + ':dependencies/' + f]));
    return dir;
}

// Fixtures are built once per version of make-fixture.sh and kept.
function fixture(mode) {
    const script = path.join(HERE, 'make-fixture.sh');
    const hash = crypto.createHash('sha256').update(fs.readFileSync(script)).digest('hex').slice(0, 12);
    const dir = path.join(os.tmpdir(), 'ambisonic-box-player-audio', hash, mode);
    if (!fs.existsSync(path.join(dir, 'manifest.mpd'))) {
        console.log('building the ' + mode + ' fixture in ' + dir);
        execFileSync(script, [dir, mode, '40'], { stdio: 'inherit' });
    }
    const files = new Map();
    for (const f of fs.readdirSync(dir)) files.set(f, fs.readFileSync(path.join(dir, f)));
    const segNames = [...files.keys()].filter(f => /^chunk-stream1-\d+\.m4s$/.test(f)).sort();
    // segment start times from the manifest, for scenario plans and holes
    const mpd = files.get('manifest.mpd').toString();
    const audio = mpd.slice(mpd.indexOf('contentType="audio"'));
    const ts = +/timescale="(\d+)"/.exec(audio)[1];
    const segs = [];
    const timeline = /<SegmentTimeline>([\s\S]*?)<\/SegmentTimeline>/.exec(audio);
    if (timeline) {
        let t = 0, n = 1;
        for (const m of timeline[1].matchAll(/<S\s([^>]*)\/>/g)) {
            const at = /\bt="(\d+)"/.exec(m[1]); if (at) t = +at[1];
            const d = +/\bd="(\d+)"/.exec(m[1])[1];
            const r = +((/\br="(\d+)"/.exec(m[1]) || [0, 0])[1]);
            for (let k = 0; k <= r; k++) { segs.push({ n: n++, t: t / ts, d: d / ts }); t += d; }
        }
    } else {
        const d = +/duration="(\d+)"/.exec(audio)[1] / ts;
        segNames.forEach((f, i) => segs.push({ n: i + 1, t: i * d, d }));
    }
    const ref = decodeReference(dir, 'init-stream1.m4s', segNames, CHS);
    const pOfMedia = placement(files, segNames, segs);
    return { dir, mode, files, segs, ref, pOfMedia };
}

// WHERE THE MANIFEST PUTS EACH SAMPLE. Packagers disagree about how the Opus
// pre-skip enters the timeline: ffmpeg's SegmentTimeline is in presentation
// time, its @duration grid runs 6.5 ms later, Shaka's timeline (the shipped
// clips) 7.5 ms later. Every segment holds the same encoded samples either way,
// so a player can only follow the manifest, and the feed does: each segment's
// decoded samples end where the manifest says the segment ends (it calls this
// tail-anchoring). This test holds it to exactly that. How far the picture
// and the sound then sit apart in absolute terms is measured end to end by the
// lip-sync harness, not here.
//
// pOfMedia[j] is the presentation sample (an index into the reference) that
// belongs at media sample j, or -1 where the manifest places none.
function placement(files, segNames, segs) {
    const init = files.get('init-stream1.m4s');
    const at = init.indexOf(Buffer.from('dOps'));
    if (at < 0) throw new Error('no dOps in the fixture audio init');
    const preSkip = (init[at + 6] << 8) | init[at + 7];
    const enc = segNames.map(f => encodedSamples(files.get(f)));
    if (enc.length !== segs.length) throw new Error('manifest lists ' + segs.length + ' audio segments, the fixture holds ' + enc.length);
    const last = segs[segs.length - 1];
    const total = Math.ceil((last.t + last.d) * SR) + SR;
    const p = new Int32Array(total).fill(-1);
    let before = 0;   // encoded samples before segment k
    segs.forEach((s, k) => {
        const endS = before + enc[k];             // encoded index just past the segment
        const a = Math.round(s.t * SR), b = Math.round((s.t + s.d) * SR);
        for (let j = Math.max(0, a); j < b && j < total; j++) {
            const e = endS - (b - j);             // tail-anchored
            const q = e - preSkip;
            if (e >= before && q >= 0) p[j] = q;
        }
        before = endS;
    });
    return p;
}

// Encoded samples in one fMP4 media segment, from its own boxes (tfhd default
// or trun per-sample durations), read here rather than through the player's
// demuxer so the two cannot share a mistake.
function encodedSamples(buf) {
    let total = 0;
    const box = (o, end, fn) => { while (o + 8 <= end) { const sz = buf.readUInt32BE(o); const t = buf.toString('latin1', o + 4, o + 8); if (sz < 8) return; fn(t, o + 8, o + sz); o += sz; } };
    box(0, buf.length, (t, s, e) => {
        if (t !== 'moof') return;
        box(s, e, (t2, s2, e2) => {
            if (t2 !== 'traf') return;
            let defDur = null;
            box(s2, e2, (t3, s3) => {
                if (t3 === 'tfhd') {
                    const f = buf.readUInt32BE(s3) & 0xffffff;
                    let q = s3 + 8;
                    if (f & 1) q += 8; if (f & 2) q += 4;
                    if (f & 8) defDur = buf.readUInt32BE(q);
                }
                if (t3 === 'trun') {
                    const f = buf.readUInt32BE(s3) & 0xffffff, n = buf.readUInt32BE(s3 + 4);
                    let q = s3 + 8;
                    if (f & 1) q += 4; if (f & 4) q += 4;
                    for (let i = 0; i < n; i++) {
                        let d = defDur;
                        if (f & 0x100) { d = buf.readUInt32BE(q); q += 4; }
                        if (f & 0x200) q += 4; if (f & 0x400) q += 4; if (f & 0x800) q += 4;
                        if (d == null) throw new Error('fixture segment without sample durations');
                        total += d;
                    }
                }
            });
        });
    });
    return total;
}

function loadDecoderLib() {
    const dist = path.join(PLAYER, 'dist');
    const lib = fs.readdirSync(dist).find(f => /^opus-decoder\..*\.js$/.test(f));
    if (!lib) throw new Error('no opus-decoder file in hoast360/dist');
    // The bundle extends globalThis.Worker for its worker variant, which the
    // feed does not use here; node has none, so lend it a class while it loads.
    const hadWorker = 'Worker' in globalThis;
    if (!hadWorker) globalThis.Worker = class { };
    (0, eval)(fs.readFileSync(path.join(dist, lib), 'utf8'));
    if (!hadWorker) delete globalThis.Worker;
    return globalThis['opus-decoder'];
}

// dash.js as the feed sees it on Chromium: it loads the audio set itself, in
// order, one segment at a time, and announces each with fragmentLoadingCompleted.
function dashAudioLoader(clock, el, fx, plan, mp) {
    let next = 0, busy = false, gen = 0;
    const AHEAD_S = 20;
    function load() {
        if (busy || next >= fx.segs.length) return;
        const s = fx.segs[next];
        if (s.t > el.currentTime + AHEAD_S) return;
        busy = true;
        const g = gen;
        const name = 'chunk-stream1-' + String(s.n).padStart(5, '0') + '.m4s';
        const p = plan(name, 1) || { ms: 30 };
        if (p.hang) return;
        clock.setTimeout(() => {
            busy = false;
            if (g !== gen) { load(); return; }
            const body = p.bytes || fx.files.get(name);
            mp.emit('fragmentLoadingCompleted', {
                request: { mediaType: 'audio', type: 'MediaSegment', startTime: s.t, duration: s.d, representationId: '1', url: 'http://fixture/' + name },
                response: body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength),
            });
            next++;
            load();
        }, p.ms);
    }
    const init = fx.files.get('init-stream1.m4s');
    clock.setTimeout(() => {
        mp.emit('fragmentLoadingCompleted', {
            request: { mediaType: 'audio', type: 'InitializationSegment', representationId: '1' },
            response: init.buffer.slice(init.byteOffset, init.byteOffset + init.byteLength),
        });
        load();
    }, 30);
    clock.setInterval(load, 100);
    el.addEventListener('seeked', () => {
        gen++; busy = false;
        const t = el.currentTime;
        next = Math.max(0, fx.segs.findIndex(s => s.t + s.d > t));
        load();
    });
}

async function runScenario(sc, fx, Feed, Backend, lib, opts) {
    const clock = new Clock();
    const doc = new SimDocument('http://fixture/');
    const restore = installGlobals(clock, doc);
    const fetchLog = [];
    const plan = sc.plan ? sc.plan(fx) : () => null;
    globalThis.fetch = makeFetch(clock, fx.files, (p, n) => plan(p, n) || { ms: sc.fetchMs || 40 }, fetchLog);
    const quiet = console.log, warn = console.warn, dbg = console.debug;
    const feedLog = [];
    const stamp = () => (clock.now / 1000).toFixed(3) + ' ';
    console.log = (...a) => feedLog.push(stamp() + a.join(' '));
    console.warn = (...a) => feedLog.push(stamp() + 'WARN ' + a.join(' '));
    console.debug = () => { };
    let feed = null;
    let degradedAt = null;
    try {
        const ctx = new SimAudioContext(clock, SR);
        if (opts.log) ctx.trace = (line) => feedLog.push(stamp() + 'sim: ' + line);
        const el = new SimElement(clock, sc.duration || fx.segs[fx.segs.length - 1].t + fx.segs[fx.segs.length - 1].d, !!sc.loop);
        if (sc.startAt) el._pos = sc.startAt;
        // decode latency: serial, like the one decoder the browser has
        let busyUntil = 0;
        const later = (real, cost) => {
            clock.track(real);
            const start = Math.max(clock.now, busyUntil);
            const done = start + cost;
            busyUntil = done;
            return new Promise((res, rej) => real.then(
                v => clock.setTimeout(() => res(v), done - clock.now),
                e => clock.setTimeout(() => rej(e), done - clock.now)));
        };
        const decodeMs = sc.decodeMs || 150;
        let backend = null;
        if (sc.native) {
            ctx.decodeAudioDataImpl = (ab) => {
                const b = new Uint8Array(ab);
                // a stand-in for decodeAudioData: a fresh decoder over the whole file
                const real = (async () => {
                    const { parseDops, extractPackets } = Backend;
                    const cfg = parseDops(ab);
                    const dec = new lib.OpusDecoder({ preSkip: cfg.preSkip, channels: cfg.ch, streamCount: cfg.streams,
                        coupledStreamCount: cfg.coupled, channelMappingTable: cfg.map });
                    await dec.ready;
                    try {
                        const r = await dec.decodeFrames(extractPackets(b.buffer));
                        const out = ctx.createBuffer(r.channelData.length, r.channelData[0].length, r.sampleRate);
                        r.channelData.forEach((d, c) => out.copyToChannel(d, c, 0));
                        return out;
                    } finally { dec.free(); }
                })();
                return later(real, decodeMs);
            };
        } else {
            const inner = new Backend.WasmOpusBackend();
            backend = {
                decode: (c, init, prev, cur) => later(inner.decode(c, init, prev, cur), decodeMs * (prev ? 1.6 : 1)),
                destroy: () => inner.destroy(),
            };
        }
        const handlers = {};
        const mp = {
            on: (ev, fn) => { (handlers[ev] = handlers[ev] || []).push(fn); },
            off: (ev, fn) => { const l = handlers[ev] || []; const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); },
            emit: (ev, payload) => (handlers[ev] || []).slice().forEach(fn => fn(payload)),
            getSource: () => 'http://fixture/manifest.mpd',
        };
        feed = new Feed({
            context: ctx,
            getElement: () => el,
            decodeBackend: backend,
            selfFetchAudio: !sc.native,
            renderReady: true,
            onReady: () => feed.connectTo(ctx.destination),
            onDegrade: (reason) => { degradedAt = clock.now / 1000; feedLog.push(stamp() + 'DEGRADED ' + reason); },
        });
        if (opts.log) {
            // name the caller of every flush, so a cut in the sound can be traced
            const flush = feed._flush;
            feed._flush = function (fadeS) {
                const who = (new Error().stack.split('\n')[2] || '').trim().replace(/\(.*\//, '(');
                feedLog.push(stamp() + 'sim: flush(' + fadeS + ') from ' + who);
                return flush.call(this, fadeS);
            };
            console.debug = (...a) => feedLog.push(stamp() + a.join(' '));
            const decodeChunk = feed._decodeChunk;
            feed._decodeChunk = function (entry, prev) {
                feedLog.push(stamp() + 'sim: decode ' + entry.t.toFixed(4) + (prev ? ' after ' + prev.t.toFixed(4) : ' cold')
                    + ' at media ' + el.currentTime.toFixed(3));
                return decodeChunk.apply(this, arguments);
            };
            const pump = feed._pump;
            feed._pump = function () {
                const who = (new Error().stack.split('\n')[2] || '').trim().replace(/\(.*\//, '(');
                feedLog.push(stamp() + 'sim: pump in state ' + this.state + ' at media ' + el.currentTime.toFixed(4) + ' from ' + who);
                return pump.apply(this, arguments);
            };
        }
        feed.attach(mp);
        if (sc.native) dashAudioLoader(clock, el, fx, (p, n) => plan(p, n) || { ms: sc.fetchMs || 40 }, mp);
        const playAt = (sc.playAt != null ? sc.playAt : 0.5) * 1000;
        clock.setTimeout(() => el.play(), playAt);
        for (const a of sc.actions || []) {
            // actions fire at a media time on the element's clock
            let fired = false;
            const id = clock.setInterval(() => {
                if (fired || el.paused || el.seeking) return;
                if (el.currentTime >= a.at) {
                    fired = true; clock.clear(id);
                    if (a.seek != null) el.seek(a.seek, a.settleMs);
                    if (a.pauseFor != null) { el.pause(); clock.setTimeout(() => el.play(), a.pauseFor * 1000); }
                }
            }, 5);
        }
        const endMs = sc.runS * 1000;
        await clock.runUntil(endMs);
        const counters = feed.stats().counters;
        const out = ctx.render(sc.runS, CHS);
        let verdict;
        if (sc.degradeWithinS != null) {
            // nothing can be decoded: the test is the hand-over, not the sound
            const since = degradedAt === null ? null : degradedAt - playAt / 1000;
            const ok = since !== null && since <= sc.degradeWithinS;
            verdict = { pass: ok, problems: ok ? [] : [since === null ? 'the feed never handed over to the element audio'
                : 'the feed handed over ' + since.toFixed(2) + ' s after the play, later than ' + sc.degradeWithinS + ' s'],
                expected: out, summary: since === null ? 'never handed over' : 'handed over ' + since.toFixed(2) + ' s after the play' };
        } else verdict = judge({ sc, fx, el, out, sr: SR, playAtMs: playAt, endMs });
        if (opts.wav) writeWav(path.join(opts.wav, sc.name + '.wav'), [out[0], verdict.expected[0]], SR);
        return { verdict, counters, feedLog, fetchLog };
    } finally {
        if (feed) { try { feed.destroy(); } catch (e) { /* torn down */ } }
        console.log = quiet; console.warn = warn; console.debug = dbg;
        delete globalThis.fetch;
        restore();
    }
}

async function main() {
    const o = args();
    for (const tool of ['ffmpeg']) {
        try { execFileSync(tool, ['-version'], { stdio: 'ignore' }); }
        catch (e) { console.error(tool + ' is required'); process.exit(2); }
    }
    const dir = feedDir(o.rev);
    const Feed = (await import(pathToFileURL(path.join(dir, 'SegmentAudioFeed.js')).href)).default;
    const Backend = await import(pathToFileURL(path.join(dir, 'WasmOpusBackend.js')).href);
    const lib = loadDecoderLib();
    if (o.wav) fs.mkdirSync(o.wav, { recursive: true });
    const fixtures = {};
    const chosen = SCENARIOS.filter(s => !o.filter || s.name.includes(o.filter));
    if (!chosen.length) { console.error('no scenario matches'); process.exit(2); }
    let failed = 0, open = 0;
    console.log('feed: ' + (o.rev ? 'hoast360@' + o.rev : 'working tree') + ', ' + chosen.length + ' scenarios\n');
    for (const sc of chosen) {
        const mode = sc.addressing || 'timeline';
        fixtures[mode] = fixtures[mode] || fixture(mode);
        const t0 = Date.now();
        const r = await runScenario(sc, fixtures[mode], Feed, Backend, lib, o);
        const v = r.verdict;
        if (!v.pass && sc.open) open++;
        else if (!v.pass) failed++;
        console.log((v.pass ? 'PASS ' : sc.open ? 'OPEN ' : 'FAIL ') + sc.name.padEnd(28) + ' ' + v.summary
            + '  [' + ((Date.now() - t0) / 1000).toFixed(1) + ' s]');
        if (!v.pass || o.verbose) {
            console.log('     ' + sc.what);
            if (sc.open) console.log('     open: ' + sc.open);
            for (const p of v.problems.slice(0, 8)) console.log('     - ' + p);
            if (v.problems.length > 8) console.log('     - ... ' + (v.problems.length - 8) + ' more');
            const c = r.counters;
            console.log('     feed: decodes ' + c.decodes + ', holes ' + c.holes + ', resyncs ' + c.resyncs
                + ', steps ' + c.steps + ', crossfades ' + c.xfades + ', faded joins ' + c.fadedJoins
                + (c.overlaps ? ', overlaps ' + c.overlaps : ''));
            const notable = r.feedLog.filter(l => /WARN|DEGRADED|clock jumped|overlap/.test(l));
            for (const l of (o.log ? r.feedLog : notable.slice(0, 4))) console.log('     log: ' + (o.log ? l : l.slice(0, 160)));
        }
    }
    console.log('\n' + (chosen.length - failed - open) + ' of ' + chosen.length + ' passed'
        + (open ? ', ' + open + ' open (not decided, not counted as failed)' : ''));
    if (o.rev) fs.rmSync(dir, { recursive: true, force: true });
    process.exit(failed ? 1 : 0);
}

main().catch(e => { console.error(e && e.stack || e); process.exit(2); });
