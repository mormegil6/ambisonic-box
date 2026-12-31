// Plays the player's audio feed (hoast360/dependencies/SegmentAudioFeed.js)
// through a simulated browser and checks what comes out of the speakers
// against the stream decoded in one continuous pass. See README.md.
//
//   node tests/player-audio/run.mjs                   every scenario
//   node tests/player-audio/run.mjs late              scenarios whose name contains "late"
//   node tests/player-audio/run.mjs --rev 8f9a085     the feed as of a hoast360 commit
//   node tests/player-audio/run.mjs --feed DIR        the feed from a directory (a patched copy)
//   node tests/player-audio/run.mjs --wav DIR         also write what was heard
//   node tests/player-audio/run.mjs NAME --log        print everything the feed logged, with context time
//   node tests/player-audio/run.mjs --strict          an expected failure that passes fails the run
//   PA_COUNTERS=1 node tests/player-audio/run.mjs     also how many segments each scenario placed by their containers
//
// Exit status: 0 every scenario passed, 1 one or more failed, 2 a setup fault.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Clock, SimAudioContext, SimElement, SimDocument, makeFetch, makeLiveServer, makePeriodServer, installGlobals } from './sim.mjs';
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
// live fixtures: one length for every live scenario, so they share one build.
// A run after a restart starts at its own point of the signal, so the sound
// of one run is never the sound of another at the same media time.
const LIVE_FIRST_RUN_S = 90, LIVE_SECOND_RUN_S = 40, LIVE_RESTART_OFFSETS_S = [7.3, 13.1];
// live.restartAtS: one restart (a number) or several (an array)
const restartsOf = (L) => (L.restartAtS == null ? [] : [].concat(L.restartAtS));
// A scenario that takes longer than this in real time fails: a feed that
// re-arms a timer for the moment it is already at never lets the simulated
// clock move. The slowest scenarios take about 3 s.
const WALL_LIMIT_S = 60;

function args() {
    const a = process.argv.slice(2), o = { filter: null, rev: null, feed: null, wav: null, verbose: false, log: false, strict: false };
    for (let i = 0; i < a.length; i++) {
        if (a[i] === '--rev') o.rev = a[++i];
        else if (a[i] === '--feed') o.feed = path.resolve(a[++i]);
        else if (a[i] === '--wav') o.wav = a[++i];
        else if (a[i] === '-v' || a[i] === '--verbose') o.verbose = true;
        else if (a[i] === '--log') o.log = true;
        else if (a[i] === '--strict') o.strict = true;
        else if (a[i].startsWith('-')) { console.error('unknown option ' + a[i]); process.exit(2); }
        // A plain substring, not a RegExp: a pattern built from an argument
        // is what CodeQL's js/regex-injection rule flags, and no scenario
        // name needs more than a substring to pick it.
        else o.filter = a[i];
    }
    return o;
}

// The feed's source: the working tree, a directory, or the files as of a hoast360 commit.
function feedDir(o) {
    if (o.feed) return o.feed;
    if (!o.rev) return path.join(PLAYER, 'dependencies');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'player-audio-feed-'));
    fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}\n');
    // EmptyEditProbe.js is newer than the other two (hoast360 8367963); a
    // revision without it does not import it either
    for (const f of ['SegmentAudioFeed.js', 'EmptyEditProbe.js', 'WasmOpusBackend.js']) {
        let body;
        try { body = execFileSync('git', ['-C', PLAYER, 'show', o.rev + ':dependencies/' + f], { stdio: ['ignore', 'pipe', 'ignore'] }); }
        catch (e) { if (f === 'EmptyEditProbe.js') continue; throw new Error('hoast360 ' + o.rev + ' has no dependencies/' + f); }
        fs.writeFileSync(path.join(dir, f), body);
    }
    return dir;
}

// ---- fixtures --------------------------------------------------------------

// The clips a scenario plays: one, or for a live scenario one per encoder run.
function fixtureSpecs(sc) {
    const signal = sc.signal || 'tones';
    if (!sc.live) return [{ addressing: sc.addressing || 'timeline', signal, secs: sc.secs || 40, offset: 0 }];
    const specs = [{ addressing: 'timeline', signal, secs: LIVE_FIRST_RUN_S, offset: 0 }];
    restartsOf(sc.live).forEach((at, k) =>
        specs.push({ addressing: 'timeline', signal, secs: LIVE_SECOND_RUN_S, offset: LIVE_RESTART_OFFSETS_S[k] }));
    return specs;
}

// Fixtures are built once per version of make-fixture.sh and kept.
async function fixture(spec, lib) {
    const script = path.join(HERE, 'make-fixture.sh');
    const hash = crypto.createHash('sha256').update(fs.readFileSync(script)).digest('hex').slice(0, 12);
    const name = spec.addressing + '-' + spec.signal + '-' + spec.secs + 's' + (spec.offset ? '-from' + spec.offset + 's' : '');
    const dir = path.join(os.tmpdir(), 'ambisonic-box-player-audio', hash, name);
    if (!fs.existsSync(dir)) {
        // Built in a folder of its own and renamed into place whole: two runs
        // at once (two worktrees, two agents) share this folder, and one
        // reading a clip while the other is still writing it read a
        // truncated clip and judged against it.
        console.log('building the ' + name + ' fixture in ' + dir);
        const tmp = dir + '.building-' + process.pid;
        execFileSync(script, [tmp, spec.addressing, String(spec.secs), spec.signal, String(spec.offset)], { stdio: 'inherit' });
        try { fs.renameSync(tmp, dir); }
        catch (e) { fs.rmSync(tmp, { recursive: true, force: true }); if (!fs.existsSync(dir)) throw e; }
    }
    const files = new Map();
    for (const f of fs.readdirSync(dir)) files.set(f, fs.readFileSync(path.join(dir, f)));
    const segNames = [...files.keys()].filter(f => /^chunk-stream1-\d+\.m4s$/.test(f)).sort();
    // segment start times from the manifest, for scenario plans and holes
    const mpd = files.get('manifest.mpd').toString();
    const audio = mpd.slice(mpd.indexOf('contentType="audio"'));
    const ts = +/timescale="(\d+)"/.exec(audio)[1];
    const pto = +((/presentationTimeOffset="(\d+)"/.exec(audio.slice(0, audio.indexOf('</SegmentTemplate>'))) || [0, 0])[1]) / ts;
    const segs = [];
    const timeline = /<SegmentTimeline>([\s\S]*?)<\/SegmentTimeline>/.exec(audio);
    if (timeline) {
        let t = 0, n = 1;
        for (const m of timeline[1].matchAll(/<S\s([^>]*)\/>/g)) {
            const at = /\bt="(\d+)"/.exec(m[1]); if (at) t = +at[1];
            const d = +/\bd="(\d+)"/.exec(m[1])[1];
            const r = +((/\br="(\d+)"/.exec(m[1]) || [0, 0])[1]);
            for (let k = 0; k <= r; k++) { segs.push({ n: n++, t: t / ts - pto, d: d / ts }); t += d; }
        }
    } else {
        const d = +/duration="(\d+)"/.exec(audio)[1] / ts;
        segNames.forEach((f, i) => segs.push({ n: i + 1, t: i * d, d }));
    }
    if (segs.length !== segNames.length) throw new Error('manifest lists ' + segs.length + ' audio segments, the fixture holds ' + segNames.length);
    const ref = decodeReference(dir, 'init-stream1.m4s', segNames, CHS);
    const dops = parseDops(files.get('init-stream1.m4s'));
    const lead = await referenceLead(files, segNames, ref, lib, dops);
    // ffmpeg's decoder drops the Opus pre-skip and nothing else at the start,
    // so the lead must equal dOps PreSkip. If it does not, the reference is
    // not the decode this harness assumes and every placement built on it
    // would be off by the difference: stop rather than judge against it.
    if (lead !== dops.preSkip)
        throw new Error('the reference leads the raw decode by ' + lead + ' samples, where dOps PreSkip is ' + dops.preSkip);
    const last = segs[segs.length - 1];
    const total = Math.ceil((last.t + last.d) * SR) + SR;
    const place = {
        manifest: manifestPlacement(files, segNames, segs, lead, total),
        container: containerPlacement(files, segNames, pto, lead, total),
    };
    const fx = { dir, name, spec, files, segs, ref, place, lead, dops, mpd, pto };
    // segment n with every packet damaged so that libopus refuses it after
    // the backend has counted it: see refusedCopy
    fx.refused = (n) => refusedCopy(files.get('chunk-stream1-' + String(n).padStart(5, '0') + '.m4s'));
    fx.crossCheck = crossCheck(place);
    if (spec.signal === 'bursts') fx.thud = await thudCheck(files, segNames, lib, dops);
    return fx;
}

// ---- where each reference sample belongs -------------------------------------
//
// pOfMedia[j] is the reference sample (an index into the continuous decode)
// that belongs at media sample j, or -1 where none does. Two placements are
// worked out, from different evidence, and the judge uses one of them:
//
// container (the default): where the file itself puts each sample. Every
// segment carries its decode time (tfdt) and its samples' durations (trun or
// tfhd); the audio init's edit list says how decode time becomes presentation
// time. The Opus encapsulation in ISO BMFF (opus-codec.org, "Encapsulation of
// Opus in ISO Base Media File Format") requires an edit list in section 4.4
// ("the Edit Box and the Edit List Box shall be present"), and its example
// there sets media_time to "the number of the priming samples"; section 4.3.2
// calls the dOps PreSkip field "informative only". So this is the placement
// the packager declared, worked out with the harness's own box reader; it
// shares nothing with the feed's own rule.
//
// manifest: the feed's own rule (tail-anchoring): each segment's decoded
// samples end where the manifest says the segment ends. Kept for scenarios
// that pin the feed's present behaviour on a path where the two disagree
// (ffmpeg's @duration grid, see crossCheck), so that faults other than that
// disagreement still show there.
//
// Both map an encoded sample to the reference through the reference's lead,
// measured, not assumed (referenceLead).

function manifestPlacement(files, segNames, segs, lead, total) {
    const enc = segNames.map(f => mediaTiming(files.get(f)).samples);
    const p = new Int32Array(total).fill(-1);
    let before = 0;   // encoded samples before segment k
    segs.forEach((s, k) => {
        const endS = before + enc[k];             // encoded index just past the segment
        const a = Math.round(s.t * SR), b = Math.round((s.t + s.d) * SR);
        for (let j = Math.max(0, a); j < b && j < total; j++) {
            const e = endS - (b - j);             // tail-anchored
            const q = e - lead;
            if (e >= before && q >= 0) p[j] = q;
        }
        before = endS;
    });
    return p;
}

function containerPlacement(files, segNames, pto, lead, total) {
    const init = initTiming(files.get('init-stream1.m4s'));
    // the edit list: empty edits delay presentation (movie timescale), the
    // first media edit's media_time is where presentation starts (media timescale)
    let emptyTicks = 0, mediaTime = 0;
    for (const e of init.edits) {
        if (e.mediaTime === -1) emptyTicks += e.duration * init.trackTs / init.movieTs;
        else { mediaTime = e.mediaTime; break; }
    }
    const p = new Int32Array(total).fill(-1);
    let before = 0;   // encoded samples before this segment, at 48 kHz
    for (const f of segNames) {
        const m = mediaTiming(files.get(f));
        if (m.tfdt === null) throw new Error(f + ' has no tfdt');
        const pt0 = Math.round(((m.tfdt - mediaTime + emptyTicks) / init.trackTs - pto) * SR);
        const n = Math.round(m.ticks * SR / init.trackTs);
        for (let i = 0; i < n; i++) {
            const j = pt0 + i, q = before + i - lead;
            if (j >= 0 && j < total && q >= 0) p[j] = q;
        }
        before += n;
    }
    return p;
}

// Where the two placements disagree. They agree on every sample for ffmpeg's
// SegmentTimeline (its timeline is in presentation time) and disagree by the
// 312-sample pre-skip for its @duration grid, which starts segment k at
// exactly (k - 1) times the duration while the container starts it that much
// earlier.
// A short stretch at the very end differs on every ffmpeg clip: the last
// segment is shorter than its one packet, and the manifest's tail-anchoring
// fills it with the packet's last samples, which are the encoder's end
// padding, where the container places the packet's first ones.
function crossCheck(place) {
    const a = place.manifest, b = place.container;
    let n = 0, differ = 0, first = -1, lastJ = -1;
    const shifts = new Map();
    for (let j = 0; j < a.length; j++) {
        if (a[j] < 0 || b[j] < 0) continue;
        n++;
        if (a[j] !== b[j]) {
            differ++; if (first < 0) first = j; lastJ = j;
            const d = a[j] - b[j]; shifts.set(d, (shifts.get(d) || 0) + 1);
        }
    }
    if (!differ) return 'the manifest and the container place every sample alike';
    const top = [...shifts.entries()].sort((x, y) => y[1] - x[1])[0];
    return 'the manifest and the container disagree on ' + differ + ' of ' + n + ' samples (media '
        + (first / SR).toFixed(4) + ' to ' + ((lastJ + 1) / SR).toFixed(4) + ' s), where the manifest mostly puts the content '
        + Math.abs(top[0]) + ' samples ' + (top[0] < 0 ? 'later' : 'earlier');
}

// THE REFERENCE'S LEAD: how many encoded samples come before its sample 0.
// ffmpeg drops the Opus pre-skip, so this should be the dOps PreSkip, but it
// is measured rather than assumed: the first segments are decoded with
// nothing dropped and the reference is found in that decode. The caller
// stops when the two differ.
async function referenceLead(files, segNames, ref, lib, dops) {
    const raw = await rawDecode(files, segNames.slice(0, 3), lib, dops, 0);
    // a stretch of the reference with sound in it on every compared channel
    let from = 0;
    while (from < ref[0].length && !CHS.every((_, c) => Math.abs(ref[c][from]) > 0.01)) from++;
    const W = 4800;
    if (from + W + 9600 > raw[0].length) throw new Error('no sound in the first segments to measure the reference lead on');
    let best = null;
    for (let L = 0; L <= 4800; L++) {
        let err = 0;
        for (let c = 0; c < CHS.length && !(best && err >= best.err); c++)
            for (let i = from; i < from + W; i++) {
                const d = Math.abs(ref[c][i] - raw[c][i + L]);
                if (d > err) { err = d; if (best && err >= best.err) break; }
            }
        if (!best || err < best.err) best = { L, err };
    }
    if (best.err > 2e-3) throw new Error('the reference matches no offset of the raw decode (best ' + best.err.toExponential(1) + ')');
    return best.L;
}

// Decode segments in one pass with a fresh libopus decoder (the WASM build the
// player ships, not the feed's code), dropping `skip` samples. Packets and the
// decoder layout come from the harness's own box reader.
async function rawDecode(files, names, lib, dops, skip) {
    const dec = new lib.OpusDecoder({ preSkip: skip, channels: dops.ch, streamCount: dops.streams,
        coupledStreamCount: dops.coupled, channelMappingTable: dops.map });
    await dec.ready;
    try {
        let pk = [];
        for (const f of names) pk = pk.concat(segmentPackets(files.get(f)));
        return (await dec.decodeFrames(pk)).channelData;
    } finally { dec.free(); }
}

// THE BURSTS CLIP MUST THUD WHEN DECODED COLD, or the scenarios built on it
// test nothing. Segments 2 to 4 are each decoded alone and after their
// predecessor; over the first 40 ms the loudest channel of the cold decode
// must be at least four times the loudest of the warm one.
async function thudCheck(files, segNames, lib, dops) {
    const rows = [];
    for (let k = 1; k <= 3; k++) {
        const cold = await rawDecode(files, [segNames[k]], lib, dops, 0);
        const pair = await rawDecode(files, [segNames[k - 1], segNames[k]], lib, dops, 0);
        const off = pair[0].length - cold[0].length;
        let c40 = 0, w40 = 0;
        for (let c = 0; c < cold.length; c++)
            for (let i = 0; i < 0.040 * SR; i++) {
                c40 = Math.max(c40, Math.abs(cold[c][i]));
                w40 = Math.max(w40, Math.abs(pair[c][off + i]));
            }
        rows.push({ seg: k + 1, cold: c40, warm: w40 });
    }
    const weakest = Math.min(...rows.map(r => r.cold / r.warm));
    if (!(weakest >= 4)) throw new Error('the bursts fixture no longer thuds when decoded cold ('
        + rows.map(r => 'segment ' + r.seg + ' ' + r.cold.toFixed(3) + '/' + r.warm.toFixed(3)).join(', ') + ')');
    return 'decoded cold, the first 40 ms peak at ' + rows.map(r => r.cold.toFixed(2) + ' against ' + r.warm.toFixed(2)).join(', ')
        + ' warm (segments ' + rows.map(r => r.seg).join(', ') + ')';
}

// ---- the container's own boxes, read here rather than through the player's
// demuxer so the two cannot share a mistake --------------------------------

function boxes(buf, o, end, fn) {
    while (o + 8 <= end) {
        let sz = buf.readUInt32BE(o), h = 8;
        if (sz === 1) { sz = Number(buf.readBigUInt64BE(o + 8)); h = 16; }
        if (sz < h || o + sz > end) return;
        fn(buf.toString('latin1', o + 4, o + 8), o + h, o + sz);
        o += sz;
    }
}

// mvhd and mdhd timescales and the edit list of an init segment
function initTiming(buf) {
    const r = { movieTs: null, trackTs: null, edits: [] };
    const ts = (s) => buf.readUInt32BE(s + (buf[s] === 1 ? 20 : 12));
    boxes(buf, 0, buf.length, (t, s, e) => {
        if (t !== 'moov') return;
        boxes(buf, s, e, (t2, s2, e2) => {
            if (t2 === 'mvhd') r.movieTs = ts(s2);
            if (t2 !== 'trak') return;
            boxes(buf, s2, e2, (t3, s3, e3) => {
                if (t3 === 'edts') boxes(buf, s3, e3, (t4, s4) => {
                    if (t4 !== 'elst') return;
                    const v = buf[s4], n = buf.readUInt32BE(s4 + 4);
                    let q = s4 + 8;
                    for (let i = 0; i < n; i++) {
                        if (v === 1) { r.edits.push({ duration: Number(buf.readBigUInt64BE(q)), mediaTime: Number(buf.readBigInt64BE(q + 8)) }); q += 20; }
                        else { r.edits.push({ duration: buf.readUInt32BE(q), mediaTime: buf.readInt32BE(q + 4) }); q += 12; }
                    }
                });
                if (t3 === 'mdia') boxes(buf, s3, e3, (t4, s4) => { if (t4 === 'mdhd') r.trackTs = ts(s4); });
            });
        });
    });
    if (!r.movieTs || !r.trackTs) throw new Error('init segment without mvhd or mdhd');
    return r;
}

// decode time (tfdt) and total sample duration of one fMP4 media segment, in
// the track timescale, and the same total as 48 kHz samples
function mediaTiming(buf) {
    let ticks = 0, tfdt = null;
    boxes(buf, 0, buf.length, (t, s, e) => {
        if (t !== 'moof') return;
        boxes(buf, s, e, (t2, s2, e2) => {
            if (t2 !== 'traf') return;
            let defDur = null;
            boxes(buf, s2, e2, (t3, s3) => {
                if (t3 === 'tfhd') {
                    const f = buf.readUInt32BE(s3) & 0xffffff;
                    let q = s3 + 8;
                    if (f & 1) q += 8; if (f & 2) q += 4;
                    if (f & 8) defDur = buf.readUInt32BE(q);
                }
                if (t3 === 'tfdt' && tfdt === null)
                    tfdt = buf[s3] === 1 ? Number(buf.readBigUInt64BE(s3 + 4)) : buf.readUInt32BE(s3 + 4);
                if (t3 === 'trun') {
                    const f = buf.readUInt32BE(s3) & 0xffffff, n = buf.readUInt32BE(s3 + 4);
                    let q = s3 + 8;
                    if (f & 1) q += 4; if (f & 4) q += 4;
                    for (let i = 0; i < n; i++) {
                        let d = defDur;
                        if (f & 0x100) { d = buf.readUInt32BE(q); q += 4; }
                        if (f & 0x200) q += 4; if (f & 0x400) q += 4; if (f & 0x800) q += 4;
                        if (d == null) throw new Error('fixture segment without sample durations');
                        ticks += d;
                    }
                }
            });
        });
    });
    return { tfdt, ticks, samples: ticks };   // the fixtures' audio timescale is 48000
}

// The Opus Specific Box (dOps) of an init segment, found by walking
// moov/trak/mdia/minf/stbl/stsd to the 'Opus' sample entry. Field layout from
// the Opus encapsulation in ISO BMFF, section 4.3.2 (all big-endian); the
// decoder layout of a family 0 stream is RFC 7845 section 5.1.1.1's implicit one.
function parseDops(buf) {
    let r = null;
    const into = (s, e, path, fn) => boxes(buf, s, e, (t, s2, e2) => {
        if (t === path[0]) { if (path.length === 1) fn(s2, e2); else into(s2, e2, path.slice(1), fn); }
    });
    into(0, buf.length, ['moov', 'trak', 'mdia', 'minf', 'stbl', 'stsd'], (s, e) => {
        // stsd is a full box (4) with an entry count (4); an audio sample
        // entry's own fields take 28 bytes before its child boxes
        boxes(buf, s + 8, e, (t, s2, e2) => {
            if (t !== 'Opus') return;
            boxes(buf, s2 + 28, e2, (t3, d) => {
                if (t3 !== 'dOps') return;
                const ch = buf[d + 1], family = buf[d + 10];
                r = family === 0
                    ? { ch, preSkip: buf.readUInt16BE(d + 2), streams: 1, coupled: ch === 2 ? 1 : 0, map: ch === 2 ? [0, 1] : [0] }
                    : { ch, preSkip: buf.readUInt16BE(d + 2), streams: buf[d + 11], coupled: buf[d + 12],
                        map: [...buf.subarray(d + 13, d + 13 + ch)] };
            });
        });
    });
    if (!r) throw new Error('init segment without an Opus sample entry and its dOps box');
    return r;
}

// A copy of a media segment whose every Opus packet libopus refuses, while
// its first byte, the first stream's TOC, is kept: the packets still count
// (RFC 6716 section 3.1, which the player's backend reads before decoding),
// and the decoder refuses them only when it decodes them, as it refuses a
// payload damaged in transit. Every byte after the first is zeroed, so each
// further stream's packet reads as TOC 0 (config 0: SILK narrowband, 10 ms,
// RFC 6716 Table 2) with an empty frame, against the first stream's 20 ms,
// and libopus refuses a multistream packet whose streams differ in duration
// (opus_multistream_packet_validate). Checked on the fixture: the backend
// rejects such a segment with every packet listed as refused.
function refusedCopy(buf) {
    const out = Buffer.from(buf);
    const offs = [];
    segmentPackets(buf, offs);
    for (const [at, size] of offs) out.fill(0, at + 1, at + size);
    return { bytes: new Uint8Array(out), ms: 40 };
}

// The Opus packets of one fMP4 media segment, in order: each traf's trun gives
// the sample sizes (or tfhd its default size) and the data offset, counted
// from the start of the moof (default-base-is-moof, or no base_data_offset,
// ISO/IEC 14496-12 8.8.7; only the cases ffmpeg and Shaka write are handled).
// offs, if given, receives each packet's [offset, size] in buf.
function segmentPackets(buf, offs) {
    const out = [];
    boxes(buf, 0, buf.length, (t, s, e) => {
        if (t !== 'moof') return;
        const moofStart = s - 8;
        boxes(buf, s, e, (t2, s2, e2) => {
            if (t2 !== 'traf') return;
            let base = moofStart, defSize = null, runEnd = null;
            boxes(buf, s2, e2, (t3, s3) => {
                if (t3 === 'tfhd') {
                    const f = buf.readUInt32BE(s3) & 0xffffff;
                    let q = s3 + 8;
                    if (f & 1) { base = Number(buf.readBigUInt64BE(q)); q += 8; }
                    if (f & 2) q += 4; if (f & 8) q += 4;
                    if (f & 0x10) defSize = buf.readUInt32BE(q);
                }
                if (t3 === 'trun') {
                    const f = buf.readUInt32BE(s3) & 0xffffff, n = buf.readUInt32BE(s3 + 4);
                    // without a data offset a run continues where the last one ended
                    let q = s3 + 8, at = runEnd != null ? runEnd : base;
                    if (f & 1) { at = base + buf.readInt32BE(q); q += 4; }
                    if (f & 4) q += 4;
                    for (let i = 0; i < n; i++) {
                        let size = defSize;
                        if (f & 0x100) q += 4;
                        if (f & 0x200) { size = buf.readUInt32BE(q); q += 4; }
                        if (f & 0x400) q += 4; if (f & 0x800) q += 4;
                        if (size == null || at + size > buf.length) throw new Error('trun sample outside the segment');
                        out.push(new Uint8Array(buf.subarray(at, at + size)));
                        if (offs) offs.push([at, size]);
                        at += size;
                    }
                    runEnd = at;
                }
            });
        });
    });
    if (!out.length) throw new Error('segment without Opus packets');
    return out;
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
// Each request carries the segment's presentation time (startTime) and its
// media time (mediaStartTime: startTime plus the presentationTimeOffset), as
// dash.js 4.7.4's FragmentRequest does.
// Its requests count in attempts with the feed's own (a download of a damaged
// segment again is the feed's), and are logged with them.
function dashAudioLoader(clock, el, fx, plan, mp, attempts, log) {
    let next = 0, busy = false, gen = 0;
    const AHEAD_S = 20;
    function load() {
        if (busy || next >= fx.segs.length) return;
        const s = fx.segs[next];
        if (s.t > el.currentTime + AHEAD_S) return;
        busy = true;
        const g = gen;
        const name = 'chunk-stream1-' + String(s.n).padStart(5, '0') + '.m4s';
        const n = (attempts.get(name) || 0) + 1;
        attempts.set(name, n);
        const p = plan(name, n, 'http://fixture/' + name) || { ms: 30 };
        log.push({ atMs: clock.now, path: name, query: '', attempt: n, plan: p, by: 'dash.js' });
        if (p.hang) return;
        clock.setTimeout(() => {
            busy = false;
            if (g !== gen) { load(); return; }
            const body = p.bytes || fx.files.get(name);
            mp.emit('fragmentLoadingCompleted', {
                request: { mediaType: 'audio', type: 'MediaSegment', startTime: s.t, duration: s.d, representationId: '1', url: 'http://fixture/' + name,
                           mediaStartTime: s.t + fx.pto },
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

// dash.js loading the audio of a live stream on the Chromium route: the
// segments its manifest lists from the playhead on, up to AHEAD_S past it,
// in order. The manifest is the last one dash.js has read and applied
// (appliedAt(): the clock ms of that read, from dashManifestRefresh), so
// after an encoder restart it goes on loading the old run's segments until
// it applies a manifest of the new run; without dashManifestRefresh, what
// the origin lists now. An old run's segment comes from the origin while
// the new run has not written over its name. Each request carries
// availabilityStartTime as dash.js 4.7.4 sets it on a FragmentRequest (a
// Date: the run's availabilityStartTime plus the segment's end, for an
// availabilityTimeOffset of 0, _calcAvailabilityTimeFromPresentationTime),
// and its media time (mediaStartTime: the same as startTime here, as the
// runs carry no presentationTimeOffset and one Period that starts at 0).
// A new run brings that run's init; its segments start at zero, so nothing
// more is loaded until the picture seeks there. initFor(k, bytes): the init
// run k delivers (another one stands for a restart whose init differs), or
// null for none: dash.js appending the init it holds in its cache.
function liveDashAudioLoader(clock, el, live, plan, mp, attempts, log, initFor, appliedAt) {
    const AHEAD_S = 20;
    let run = -1, upTo = null, busy = false, gen = 0;
    function load() {
        const at = appliedAt ? appliedAt() : clock.now;
        if (at === null) return;
        const L = live.listed('1', at);
        if (!L) return;
        if (L.run !== run) {
            run = L.run;
            const init = initFor(run, live.get('init-stream1.m4s'));
            if (init) mp.emit('fragmentLoadingCompleted', {
                request: { mediaType: 'audio', type: 'InitializationSegment', representationId: '1' },
                response: init.buffer.slice(init.byteOffset, init.byteOffset + init.byteLength),
            });
        }
        if (busy) return;
        if (upTo === null) upTo = el.currentTime;
        const s = L.segs.find((x) => x.t + x.d > upTo + 1e-6);
        if (!s || s.t > el.currentTime + AHEAD_S) return;
        busy = true;
        const g = gen;
        const name = 'chunk-stream1-' + String(s.n).padStart(5, '0') + '.m4s';
        const n = (attempts.get(name) || 0) + 1;
        attempts.set(name, n);
        const p = plan(name, n, 'http://fixture/' + name) || { ms: 30 };
        log.push({ atMs: clock.now, path: name, query: '', attempt: n, plan: p, by: 'dash.js', run: L.run });
        const ast = new Date(Date.parse(L.ast) + (s.t + s.d) * 1000);
        const body = live.get(name);
        clock.setTimeout(() => {
            busy = false;
            if (g !== gen) { load(); return; }
            if (body) {
                mp.emit('fragmentLoadingCompleted', {
                    request: { mediaType: 'audio', type: 'MediaSegment', startTime: s.t, duration: s.d, representationId: '1',
                               url: 'http://fixture/' + name, availabilityStartTime: ast, mediaStartTime: s.t },
                    response: body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength),
                });
                upTo = s.t + s.d;
            }
            load();
        }, p.ms);
    }
    clock.setInterval(load, 100);
    el.addEventListener('seeked', () => { gen++; busy = false; upTo = el.currentTime; load(); });
}

// dash.js loading the audio of a live show of several Periods on the
// Chromium route (makePeriodServer): the segments the origin lists, across
// the Periods in presentation order, from the playhead on, up to AHEAD_S
// past it. Each Period brings its own init, loaded before its first segment,
// as dash.js loads each Period's init when it starts its stream. A request
// carries the segment's presentation time (startTime: the Period's start
// plus the segment's time in its run, as dash.js 4.7.4's
// FragmentRequest.startTime is), its media time (mediaStartTime: the
// segment's time in its run, the runs carrying no presentationTimeOffset)
// and the Period it belongs to (mediaInfo.streamInfo: id and start).
function periodDashAudioLoader(clock, el, live, plan, mp, attempts, log) {
    const AHEAD_S = 20;
    let upTo = null, busy = false, gen = 0, initRun = -1;
    function emit(type, req, body) {
        mp.emit('fragmentLoadingCompleted', { request: Object.assign({ mediaType: 'audio', type, representationId: '1' }, req),
            response: body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) });
    }
    function load() {
        if (busy) return;
        if (upTo === null) upTo = el.currentTime;
        const all = live.listedAll('1');
        const s = all.find((x) => x.t + x.d > upTo + 1e-6);
        if (!s || s.t > el.currentTime + AHEAD_S) return;
        const streamInfo = { id: 'p' + s.run, start: live.periodStarts[s.run] };
        if (s.run !== initRun) {
            initRun = s.run;
            const init = live.get('p' + s.run + '-init-stream1.m4s');
            if (init) emit('InitializationSegment', { mediaInfo: { streamInfo }, url: 'http://fixture/p' + s.run + '-init-stream1.m4s' }, init);
        }
        busy = true;
        const g = gen;
        const n = (attempts.get(s.name) || 0) + 1;
        attempts.set(s.name, n);
        const p = plan(s.name, n, 'http://fixture/' + s.name) || { ms: 30 };
        log.push({ atMs: clock.now, path: s.name, query: '', attempt: n, plan: p, by: 'dash.js', run: s.run });
        const body = live.get(s.name);
        const ast = new Date(Date.parse(live.ast) + (s.t + s.d) * 1000);
        clock.setTimeout(() => {
            busy = false;
            if (g !== gen) { load(); return; }
            if (body) {
                emit('MediaSegment', { startTime: s.t, duration: s.d, url: 'http://fixture/' + s.name, availabilityStartTime: ast,
                                       mediaStartTime: s.t - streamInfo.start, mediaInfo: { streamInfo } }, body);
                upTo = s.t + s.d;
            }
            load();
        }, p.ms);
    }
    clock.setInterval(load, 100);
    el.addEventListener('seeked', () => { gen++; busy = false; upTo = el.currentTime; load(); });
}

// dash.js's refresh of a live manifest (live.dashMpd: { everyS, fromS,
// applyMs }): it reads the manifest once as the feed is attached (its load
// before playback), then every everyS seconds from context second fromS,
// and each time fires 'manifestLoaded' with the parsed manifest, in which
// availabilityStartTime is a Date, as dash.js 4.7.4's ManifestModel does.
// Only what the feed reads of it is given: type and availabilityStartTime.
// Its streams take the manifest applyMs later (0 by default): dash.js 4.7.4
// fires the event, then synchronises its clock and only after that
// (STREAMS_COMPOSED) loads by the new manifest. Its requests do not pass the
// scenario's plan and are not counted in the origin's mpdLog, which stays
// the feed's own reads. Returns the log of what it fired, { atMs, ast, run },
// and the clock ms of the read its streams have taken (appliedAt).
function dashManifestRefresh(clock, live, mp, opt) {
    const log = [];
    let applied = null;
    const read = () => {
        const ast = live.astAt(clock.now);
        if (ast === null) return;
        const at = clock.now;
        log.push({ atMs: at, ast, run: live.runAt(at) });
        mp.emit('manifestLoaded', { type: 'manifestLoaded', data: { type: 'dynamic', availabilityStartTime: new Date(ast) } });
        if (opt.applyMs) clock.setTimeout(() => { applied = at; }, opt.applyMs);
        else applied = at;
    };
    read();
    clock.setTimeout(() => { read(); clock.setInterval(read, opt.everyS * 1000); }, (opt.fromS || 0) * 1000);
    return { log, appliedAt: () => applied };
}

// The init bytes with mvhd's creation_time changed: an encoder that writes
// the moment it started into its init writes another one on each start.
function initWrittenLater(bytes) {
    const b = Buffer.from(bytes);
    const at = b.indexOf('mvhd');
    if (at < 0) throw new Error('no mvhd in the init');
    b.writeUInt32BE((b.readUInt32BE(at + 8) + 1) >>> 0, at + 8);   // version 0: creation_time after version and flags
    return b;
}

// A later Period's files: its inits written at its own start, as GPAC
// writes each run's (their mvhd creation times differ, measured on the
// local stack 2026-12-21: no two runs' inits had the same bytes).
function periodFiles(files, k) {
    const out = new Map(files);
    for (const [name, bytes] of files) {
        if (!/^init-/.test(name)) continue;
        let b = bytes;
        for (let j = 0; j < k; j++) b = initWrittenLater(b);
        out.set(name, b);
    }
    return out;
}

async function runScenario(sc, fxs, Feed, Backend, lib, opts) {
    const fx = fxs[0];
    const clock = new Clock();
    clock.wallLimitMs = WALL_LIMIT_S * 1000;
    if (sc.mainThread) {
        clock.lateMs = sc.mainThread.lateMs || 0;
        clock.busy = (sc.mainThread.tasks || []).map(([at, dur]) => [at * 1000, (at + dur) * 1000]);
    }
    const doc = new SimDocument('http://fixture/');
    const restore = installGlobals(clock, doc);
    const fetchLog = [];
    const attempts = new Map();
    const plan = sc.plan ? sc.plan(fx) : () => null;
    const L = sc.live || null;
    // live.periods: the runs are Periods of one manifest (makePeriodServer),
    // as earshot's GPAC packager writes them; live.gapS: how long before the
    // next run each run ends (one number, or one per run)
    const runStarts = L ? fxs.map((f, i) => (i === 0 ? -L.onAirS * 1000 : restartsOf(L)[i - 1] * 1000)) : [];
    const gapOf = (k) => (L && L.gapS != null ? [].concat(L.gapS)[Math.min(k, [].concat(L.gapS).length - 1)] : 0);
    const live = !L ? null : L.periods
        ? makePeriodServer(clock, fxs.map((f, i) => ({ fromMs: runStarts[i],
            untilMs: i + 1 < fxs.length ? runStarts[i + 1] - gapOf(i) * 1000 : (L.endAtS != null ? L.endAtS * 1000 : null),
            files: i > 0 ? periodFiles(f.files, i) : f.files, mpd: f.mpd })), { ended: L.endedAtS != null ? L.endedAtS * 1000 : null, openEnd: !!L.openEnd })
        : makeLiveServer(clock, fxs.map((f, i) => ({ fromMs: runStarts[i], files: f.files, mpd: f.mpd })),
            { windowSegs: L.windowSegs || 100, stale: L.stale || {}, ast: L.ast || (() => null), fixedAst: !!L.fixedAst, noPub: !!L.noPub });
    globalThis.fetch = makeFetch(clock, live || fx.files, (p, n, u) => plan(p, n, u) || { ms: sc.fetchMs || 40 }, fetchLog, attempts);
    const quiet = console.log, warn = console.warn, dbg = console.debug, err = console.error;
    const feedLog = [];
    const stamp = () => (clock.now / 1000).toFixed(3) + ' ';
    console.log = (...a) => feedLog.push(stamp() + a.join(' '));
    console.warn = (...a) => feedLog.push(stamp() + 'WARN ' + a.join(' '));
    console.debug = () => { };
    // the decoder library reports every packet libopus refuses here
    console.error = (...a) => feedLog.push(stamp() + 'ERROR ' + a.join(' '));
    let feed = null;
    let degradedAt = null;
    // what the feed told the page: each hand-over to the element path
    // (onDegrade) and back (onRecover), with the context span of its fade,
    // and every status it reported (onStatus), with the context second
    const handovers = [], recoveries = [], statusLog = [];
    try {
        const ctx = new SimAudioContext(clock, SR);
        if (opts.log) ctx.trace = (line) => feedLog.push(stamp() + 'sim: ' + line);
        // sc.fallback 'element': the page's element path is modelled as the
        // page wires it when it captures the element into the audio graph
        // (hoast360.js, _elementGate): the element's own sound, which is
        // the stream's sound in time with the picture, through a gain the
        // page ramps up at each hand-over and down at each return, over the
        // span the feed gives. judge.mjs adds it to what the feed played, so
        // a return placed wrongly is heard as doubled ('loud') or as a gap
        // ('silent'). What it does not model: the Chromium skew of the
        // element's own sound, and the page's default path, which mutes and
        // unmutes the element outside the graph.
        const gate = sc.fallback === 'element' ? ctx.createGain().gain : null;
        if (gate) gate.setValueAtTime(0, 0);
        const el = L ? new SimElement(clock, Infinity, false)
            : new SimElement(clock, sc.duration || fx.segs[fx.segs.length - 1].t + fx.segs[fx.segs.length - 1].d, !!sc.loop);
        if (sc.clockRate) el.rate = sc.clockRate;
        // the presented-frame clock: requestVideoFrameCallback on the element and
        // getOutputTimestamp on the context (sim.mjs, SimElement.frames)
        if (sc.frames) el.frames(sc.frames);
        if (sc.frames || sc.pictureLeadMs !== undefined) ctx.enableOutputTimestamp();
        if (L) el._pos = L.onAirS - L.delayS;
        else if (sc.startAt) el._pos = sc.startAt;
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
        // Every decode the feed asks for: which segment (by its bytes; null
        // for bytes no fixture file has, such as garbage), what it was given
        // (sig, a hash of every byte in; on the WASM route also curSig, a
        // hash of the segment's own bytes alone), when it was asked for and
        // when it failed, whether the failure was one the scenario injected
        // into a decoder given good bytes (fault), and, on the WASM route,
        // what the backend said failed (damaged: the bytes; predecessor: the
        // predecessor's bytes, not the segment's). Read by the check below
        // and by scenarios' own checks.
        const decodeLog = [];
        const segNo = (bytes) => {
            const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
            for (const [f, v] of (live ? new Map() : fx.files)) {
                const m = /^chunk-stream1-(\d+)\.m4s$/.exec(f);
                if (m && v.length === b.length && Buffer.compare(v, b) === 0) return +m[1];
            }
            return null;
        };
        const sigOf = (...parts) => {
            const h = crypto.createHash('sha1');
            for (const p of parts) { h.update(p ? Buffer.from(p.buffer, p.byteOffset, p.byteLength) : Buffer.alloc(0)); h.update('|'); }
            return h.digest('hex');
        };
        const logged = (rec, p) => {
            decodeLog.push(rec);
            return p.then(v => { rec.doneAtMs = clock.now; return v; }, e => {
                rec.failedAtMs = clock.now;
                rec.damaged = !!(e && e.damaged); rec.predecessor = !!(e && e.predecessor);
                throw e;
            });
        };
        let backend = null;
        if (sc.native) {
            // the segment a decodeAudioData file ends with (the chunk decoded;
            // a predecessor, if any, is in front of it), or null
            const tailSeg = (b) => {
                const buf = Buffer.from(b.buffer, b.byteOffset, b.byteLength);
                for (const [f, v] of (live ? new Map() : fx.files)) {
                    const m = /^chunk-stream1-(\d+)\.m4s$/.exec(f);
                    if (m && v.length <= buf.length && Buffer.compare(v, buf.subarray(buf.length - v.length)) === 0) return +m[1];
                }
                return null;
            };
            const nativeTries = new Map();
            ctx.decodeAudioDataImpl = (ab) => {
                const b = new Uint8Array(ab);
                // sc.decodeHang(n, attempt) on this route: the platform's
                // decodeAudioData never settles on that decode of segment n.
                // Not tracked by the clock (it would wait for it for ever)
                // and not charged to the serial decoder: whatever the
                // platform does with it, the feed's own bound
                // (NATIVE_DECODE_TIMEOUT_MS) has to end the wait.
                if (sc.decodeHang) {
                    const n = tailSeg(b);
                    if (n != null) {
                        const a = (nativeTries.get(n) || 0) + 1;
                        nativeTries.set(n, a);
                        if (sc.decodeHang(n, a))
                            return logged({ atMs: clock.now, seg: n, sig: sigOf(b), fault: true }, new Promise(() => { }));
                    }
                }
                // a stand-in for decodeAudioData: a fresh decoder over the whole file
                // (the harness's own reader, so the platform's decode shares
                // no code with the feed's WASM path). Data it cannot decode
                // rejects as the Web Audio API has decodeAudioData reject
                // when "can decode" is false: "a DOMException whose name is
                // EncodingError".
                const real = (async () => {
                    const buf = Buffer.from(b.buffer, b.byteOffset, b.byteLength);
                    let cfg, packets;
                    try { cfg = parseDops(buf); packets = segmentPackets(buf); }
                    catch (e) { throw new DOMException('cannot decode: ' + e.message, 'EncodingError'); }
                    const dec = new lib.OpusDecoder({ preSkip: cfg.preSkip, channels: cfg.ch, streamCount: cfg.streams,
                        coupledStreamCount: cfg.coupled, channelMappingTable: cfg.map });
                    await dec.ready;
                    try {
                        const r = await dec.decodeFrames(packets);
                        if (!r.channelData.length || !r.channelData[0].length) throw new DOMException('no audio decoded', 'EncodingError');
                        // sc.decodeShort(n): seconds this decode stops short
                        // of its end when the file ends with segment n, as a
                        // decodeAudioData that reads up to damage in the
                        // last segment and returns what it has, without
                        // failing
                        const cut = sc.decodeShort ? Math.round((sc.decodeShort(tailSeg(b)) || 0) * r.sampleRate) : 0;
                        // sc.decodeTrimsMore: samples every decode trims
                        // from its front beyond the pre-skip, as a platform
                        // that applies both the dOps pre-skip and the edit
                        // list would
                        const front = Math.min(sc.decodeTrimsMore || 0, r.channelData[0].length - 1);
                        const len = Math.max(1, r.channelData[0].length - cut - front);
                        const out = ctx.createBuffer(r.channelData.length, len, r.sampleRate);
                        r.channelData.forEach((d, c) => out.copyToChannel(d.subarray(front, front + len), c, 0));
                        return out;
                    } finally { dec.free(); }
                })();
                return logged({ atMs: clock.now, seg: null, sig: sigOf(b), fault: false }, later(real, decodeMs));
            };
        } else {
            const inner = new Backend.WasmOpusBackend();
            // A failed decode is charged for the packets the backend handed
            // to the library before it gave up (_run), as a share of one
            // segment's decode: a segment that does not parse, or a packet
            // whose TOC cannot be read, fails before any is decoded and costs
            // a device next to nothing; a pre-roll on a damaged predecessor
            // fails after its 21 packets; a segment whose packets are all
            // refused, after all of them. A decode that succeeds is charged
            // as before (decodeMs, 1.6 times that with a predecessor).
            // Counted per call: the backend runs one call at a time (its
            // queue).
            let packetsRun = 0;
            // set while a decode hangs (sc.decodeHang): the simulated clock
            // waits for every tracked promise before it moves, and the hang
            // ends only when it has moved (the backend's timeout), so no
            // decode is tracked meanwhile; the ones queued behind the hang
            // decode for real once it is over
            let hanging = false;
            const hangBytes = new Set();   // the segment bytes whose decode is to hang
            if (typeof inner._run === 'function' && typeof inner._decodePcm === 'function') {
                const run0 = inner._run.bind(inner), pcm0 = inner._decodePcm.bind(inner);
                inner._run = function (packets, ...rest) { packetsRun += packets.length; return run0(packets, ...rest); };
                // sc.decodeHang(n, attempt): on that decode of segment n the
                // library's decodeFrames never answers, as a decoder worker
                // that has died does not; the backend's own bound
                // (DECODE_TIMEOUT_MS) has to end the wait.
                inner._decodePcm = async function (...a) {
                    const hangThis = hangBytes.delete(a[2]);
                    if (hangThis) {
                        inner._decoder = async function (cfg) {
                            delete inner._decoder;
                            const d = await inner._decoder(cfg);
                            const df = d.decodeFrames;
                            d.decodeFrames = function () { d.decodeFrames = df; return new Promise(() => { }); };
                            return d;
                        };
                    }
                    const w0 = packetsRun;
                    try { return await pcm0(...a); }
                    catch (e) { if (e && typeof e === 'object') e.harnessPackets = packetsRun - w0; throw e; }
                    finally { if (hangThis) hanging = false; }
                };
            }
            // charged when the decode settles, in the order the backend's
            // queue settles them, so a failure's cost can depend on how far
            // it got
            const laterBy = (real, costOf) => {
                if (!hanging) clock.track(real);
                const t0 = clock.now;
                return new Promise((res, rej) => {
                    const fin = (ok, v) => {
                        const start = Math.max(t0, busyUntil);
                        busyUntil = start + costOf(ok, v);
                        clock.setTimeout(() => (ok ? res(v) : rej(v)), busyUntil - clock.now);
                    };
                    real.then(v => fin(true, v), e => fin(false, e));
                });
            };
            // sc.decodeFault(n, attempt, atS): the decoder itself fails on
            // that decode of segment n, asked for at context second atS, its
            // bytes being good (an abstract fault,
            // standing for a decoder that will not build or a worker that
            // dies). The backend is left as a real failure leaves it:
            // _decodePcm forgets which segment the decoder state follows
            // after any failed decode, so the next decode in order pre-rolls
            // on its predecessor again instead of carrying on. The failure
            // takes its turn in the backend's queue, as a real decode does.
            const tries = new Map();
            backend = {
                decode: (c, init, prev, cur, o) => {
                    const n = segNo(cur), a = (tries.get(n) || 0) + 1;
                    tries.set(n, a);
                    const rec = { atMs: clock.now, seg: n, prevSeg: prev ? segNo(prev) : null, sig: sigOf(init, prev, cur), curSig: sigOf(cur), fault: false };
                    if (sc.decodeHang && n != null && sc.decodeHang(n, a)) { hanging = true; hangBytes.add(cur); rec.fault = true; }
                    if (sc.decodeFault && n != null && sc.decodeFault(n, a, clock.now / 1000)) {
                        rec.fault = true;
                        const run = inner._queue.then(() => {
                            inner._last = null;
                            throw new Error('simulated decoder failure on good bytes');
                        });
                        inner._queue = run.then(() => {}, () => {});
                        return logged(rec, later(run, decodeMs));
                    }
                    const full = decodeMs * (prev ? 1.6 : 1);
                    let curPackets = 0;
                    try { curPackets = segmentPackets(Buffer.from(cur.buffer, cur.byteOffset, cur.byteLength)).length; } catch (e) { /* garbage */ }
                    const failCost = (v) => (v && typeof v.harnessPackets === 'number' && curPackets
                        ? Math.max(1, Math.min(full, decodeMs * v.harnessPackets / curPackets))
                        : v && v.harnessPackets === 0 ? 1 : full);
                    return logged(rec, laterBy(inner.decode(c, init, prev, cur, o),
                        (ok, v) => (ok ? full : failCost(v))));
                },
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
            audioDelayS: (sc.audioDelayMs || 0) / 1000,
            graphLatencyS: (sc.graphLatencyMs || 0) / 1000,
            pictureLeadS: () => sc.pictureLeadMs === undefined ? null : sc.pictureLeadMs / 1000,
            onReady: () => feed.connectTo(ctx.destination),
            onDegrade: (reason, h) => {
                if (degradedAt === null) degradedAt = clock.now / 1000;
                handovers.push({ at: clock.now / 1000, reason, h: h || null });
                if (gate && h) { gate.setValueAtTime(0, h.atCtx); gate.linearRampToValueAtTime(1, h.atCtx + h.fadeS); }
                feedLog.push(stamp() + 'DEGRADED ' + reason + (h ? ' (element path from ' + h.atCtx.toFixed(3) + ' s)' : ''));
            },
            onRecover: (h) => {
                recoveries.push({ at: clock.now / 1000, h });
                if (gate) { gate.setValueAtTime(1, h.atCtx); gate.linearRampToValueAtTime(0, h.atCtx + h.fadeS); }
                feedLog.push(stamp() + 'RECOVERED (feed from ' + h.atCtx.toFixed(3) + ' s)');
            },
            onStatus: (st) => { statusLog.push(Object.assign({ at: clock.now / 1000 }, st)); feedLog.push(stamp() + 'STATUS ' + st.state + ', breaker ' + st.breaker + (st.reason ? ' (' + st.reason + ')' : '')); },
        });
        if (opts.log) {
            // name the caller of every flush, so a cut in the sound can be traced
            const flush = feed._flush;
            feed._flush = function (fadeS, atCtx) {
                const who = (new Error().stack.split('\n')[2] || '').trim().replace(/\(.*\//, '(');
                feedLog.push(stamp() + 'sim: flush(' + fadeS + (atCtx != null ? ', at ' + (+atCtx).toFixed(4) : '') + ') from ' + who);
                return flush.apply(this, arguments);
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
        // Every pump that is not the feed's own timer tick (an event, or a
        // wake the feed armed at a deadline, _wakeIn), at its context
        // second: the timer holds the function bound at construction, so it
        // does not pass through here. Given to scenarios' checks.
        const pumpLog = [];
        const pump0 = feed._pump;
        feed._pump = function () { pumpLog.push(clock.now / 1000); return pump0.apply(this, arguments); };
        feed.attach(mp);
        const dashMpd = L && L.dashMpd ? dashManifestRefresh(clock, live, mp, L.dashMpd) : null;
        // what the 360 view asks the feed for at each drawing: the media time
        // of the picture that belongs to the sound heard now
        const dueLog = [];
        if (sc.pictureLeadMs !== undefined) clock.setInterval(() => {
            if (!el.paused && !el.seeking) dueLog.push({ at: clock.now / 1000, due: feed.pictureDueAt(clock.now), el: el.currentTime });
        }, 16);
        // every anchor a run was given: at which context second, and whether on
        // the frame clock
        const anchorLog = [];
        const startNode0 = feed._startNode; let anchorSeen = null;
        feed._startNode = function () {
            if (feed.anchor && feed.anchor !== anchorSeen) { anchorSeen = feed.anchor; anchorLog.push({ at: clock.now / 1000, exact: feed.anchor.exact }); }
            return startNode0.apply(this, arguments);
        };
        // every change of the feed's epoch, at its context second
        const epochLog = [];
        let epochSeen = feed.epoch;
        clock.setInterval(() => { if (feed.epoch !== epochSeen) { epochSeen = feed.epoch; epochLog.push({ at: clock.now / 1000, epoch: epochSeen }); } }, 5);
        if (sc.native && live && L.periods) periodDashAudioLoader(clock, el, live, (p, n, u) => plan(p, n, u) || { ms: sc.fetchMs || 40 }, mp, attempts, fetchLog);
        else if (sc.native && live) liveDashAudioLoader(clock, el, live, (p, n, u) => plan(p, n, u) || { ms: sc.fetchMs || 40 }, mp, attempts, fetchLog,
            (k, bytes) => (k > 0 && L.cachedInit ? null : k > 0 && L.newInit ? initWrittenLater(bytes) : bytes), dashMpd ? dashMpd.appliedAt : null);
        else if (sc.native) dashAudioLoader(clock, el, fx, (p, n, u) => plan(p, n, u) || { ms: sc.fetchMs || 40 }, mp, attempts, fetchLog);
        const playAt = (sc.playAt != null ? sc.playAt : 0.5) * 1000;
        clock.setTimeout(() => el.play(), playAt);
        // sc.restartGuard: from the play on, the feed believes an encoder
        // restart has just happened, as after a real one (_strike drops
        // strikes for 10 s then). Set on the feed's own field, as nothing
        // else in this model can arm it on the VOD clip.
        if (sc.restartGuard) clock.setTimeout(() => { feed._lastEpochBumpAt = clock.now; }, playAt);
        for (const a of sc.actions || []) {
            // actions fire at a media time on the element's clock
            let fired = false;
            const id = clock.setInterval(() => {
                if (fired || el.paused || el.seeking) return;
                if (el.currentTime >= a.at) {
                    fired = true; clock.clear(id);
                    if (a.seek != null) el.seek(a.seek, a.settleMs);
                    if (a.pauseFor != null) { el.pause(); clock.setTimeout(() => el.play(), a.pauseFor * 1000); }
                    if (a.stallFor != null) el.stall(a.stallFor * 1000);
                }
            }, 5);
        }
        // How the picture reaches the restarted encoder's timeline is
        // dash.js's and the page's business, which the sim does not
        // model; the scenario says which way it goes (see scenarios.mjs).
        const after = L ? [].concat(L.rejoinAfterS || 0) : [];
        if (L && L.periods) {
            // dash.js plays from one Period into the next by itself; where a
            // run ended before the next began it waits at the end of the
            // Period (the picture holds still) and then moves to the next
            // Period's start, as dash.js 4.7.4 and 5.3.0 did on the local
            // stack (2026-12-21): modelled as a seek that
            // settles after the gap
            const ends = live.periodStarts.map((st, k) => {
                const segs = live.listedAll('1', Infinity).filter((x) => x.run === k);
                return segs.length ? segs[segs.length - 1].t + segs[segs.length - 1].d : st;
            });
            live.periodStarts.forEach((st, k) => {
                if (k === 0) return;
                const gap = st - ends[k - 1];
                if (gap <= 0.001) return;
                let done = false;
                const id = clock.setInterval(() => {
                    if (done || el.paused || el.seeking) return;
                    if (el.currentTime >= ends[k - 1]) { done = true; clock.clear(id); el.seek(st, gap * 1000); }
                }, 5);
            });
        } else if (L) restartsOf(L).forEach((at, k) => {
            clock.setTimeout(() => {
                if (L.rejoin === 'jump') el.jumpTo(L.rejoinTo || 0, k + 1);
                else el.seek(L.rejoinTo || 0, 20, k + 1);
                if (L.reanchor) feed.reanchor();
                if (L.videoInit) {
                    const v = fxs[k + 1].files.get('init-stream0.m4s');
                    mp.emit('fragmentLoadingCompleted', {
                        request: { mediaType: 'video', type: 'InitializationSegment', representationId: '0' },
                        response: v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength),
                    });
                }
            }, (at + after[Math.min(k, after.length - 1)]) * 1000);
        });
        const endMs = sc.runS * 1000;
        await clock.runUntil(endMs);
        const counters = feed.stats().counters;
        if (process.env.PA_COUNTERS) process.stderr.write('  counters ' + sc.name + ' container ' + counters.placedByContainer + ' far ' + counters.containerFar + '\n');
        const out = ctx.render(sc.runS, CHS);
        let verdict;
        if (sc.degradeWithinS != null) {
            // nothing can be decoded: the test is the hand-over, not the sound
            const since = degradedAt === null ? null : degradedAt - playAt / 1000;
            const ok = since !== null && since <= sc.degradeWithinS;
            verdict = { pass: ok, problems: ok ? [] : [since === null ? 'the feed never handed over to the element audio'
                : 'the feed handed over ' + since.toFixed(2) + ' s after the play, later than ' + sc.degradeWithinS + ' s'],
                expected: out, summary: since === null ? 'never handed over' : 'handed over ' + since.toFixed(2) + ' s after the play' };
        } else verdict = judge({ sc, fx: L ? { runs: fxs, periodStarts: L.periods ? live.periodStarts : null,
                periodEnds: L.periods ? live.periodStarts.map((st, k) => { const g = live.listedAll('1', Infinity).filter((x) => x.run === k); return g.length ? g[g.length - 1].t + g[g.length - 1].d : st; }) : null } : fx,
            el, out, sr: SR, playAtMs: playAt, endMs,
            fallback: gate ? { gate, silent: sc.fallbackSilent ? sc.fallbackSilent(fx) : [] } : null });
        if (process.env.PA_LAGTRACE && verdict.lagTrace) fs.writeFileSync(process.env.PA_LAGTRACE + '-' + sc.name + '.json', JSON.stringify(verdict.lagTrace));
        // NEVER DECODE AGAIN WHAT HAS FAILED TO DECODE. A decoder given the
        // same bytes fails the same way, so once a decode has failed (on its
        // bytes, not by a fault the scenario injected into a decoder given
        // good bytes), asking for the same input again is wasted decoder
        // time: on a slow device, a later first sound (the review of weak
        // point 3 measured 26.5 s against 12.3 s). Checked in every scenario.
        // Two rules. The same input is never decoded again after it failed
        // (sig: every byte given). That is all the decodeAudioData route can
        // be held to, since a pair's failure does not say which half could
        // not be read. And on the WASM route, whose backend says which bytes
        // failed, a segment whose own bytes failed (damaged, not the
        // predecessor's) is never given to the decoder again as the segment
        // decoded, whatever is in front of it or whether anything is
        // (curSig): a predecessor replaced meanwhile does not make the
        // segment's own bytes decodable.
        const again = [];
        for (const f of decodeLog) {
            if (f.failedAtMs == null || f.fault) continue;
            const n = decodeLog.filter(d => d !== f && d.sig === f.sig && d.atMs >= f.failedAtMs).length;
            if (n && !again.some(x => x.sig === f.sig)) again.push({ sig: f.sig, seg: f.seg, n, own: false });
        }
        for (const f of decodeLog) {
            if (f.failedAtMs == null || f.fault || !f.curSig || !f.damaged || f.predecessor) continue;
            const n = decodeLog.filter(d => d !== f && d.curSig === f.curSig && d.atMs >= f.failedAtMs).length;
            // reported once, not again under the first rule's sig
            if (n && !again.some(x => x.sig === f.curSig || x.sig === f.sig))
                again.push({ sig: f.curSig, seg: f.seg, n, own: true });
        }
        const checkProblems = again.map(x => (x.own
            ? 'decoded a segment again from its own bytes after they had failed to decode, '
            : 'decoded the same bytes again after they had failed to decode, ')
            + x.n + ' time' + (x.n > 1 ? 's' : '') + (x.seg != null ? ' (segment ' + x.seg + ')' : ''));
        // The feed keeps one record per segment whose phase may change only
        // along its table of legal changes (PHASES in SegmentAudioFeed.js);
        // it refuses any other and counts it. Checked in every scenario: a
        // refused change means the feed's bookkeeping has gone where its
        // design says it cannot. (A feed from before the records has no
        // such counter.)
        if (counters && counters.badPhase)
            checkProblems.push('refused ' + counters.badPhase + ' change' + (counters.badPhase > 1 ? 's' : '')
                + ' of a segment record\'s phase (see PHASES in the feed)');
        // and what each phase requires of the record's other fields
        // (_recordFault in the feed), checked after every pump
        if (counters && counters.badRecord)
            checkProblems.push(counters.badRecord + ' breach' + (counters.badRecord > 1 ? 'es' : '')
                + ' of what a segment record\'s phase requires (see _recordFault in the feed)');
        // what the run must also have done, beyond the sound (live window slides and the like)
        if (sc.check) checkProblems.push(...(sc.check({ counters, dueLog, anchorLog, fetchLog, decodeLog, mpdLog: live ? live.mpdLog : [],
            handovers, recoveries, statusLog, degradedAt, pumpLog, timeline: el.timeline,
            epochLog, dashMpdLog: dashMpd ? dashMpd.log : [], lagTrace: verdict.lagTrace || [], sr: SR }) || []));
        if (checkProblems.length) {
            verdict.problems.push(...checkProblems);
            if (verdict.kinds) verdict.kinds.push(...checkProblems.map(() => ({ label: 'check', ms: 0 })));
            verdict.pass = false;
            verdict.summary += '; ' + checkProblems.length + ' check' + (checkProblems.length > 1 ? 's' : '') + ' failed';
        }
        if (opts.wav) writeWav(path.join(opts.wav, sc.name + '.wav'), [out[0], verdict.expected[0]], SR);
        return { verdict, counters, feedLog, fetchLog };
    } finally {
        if (feed) { try { feed.destroy(); } catch (e) { /* torn down */ } }
        console.log = quiet; console.warn = warn; console.debug = dbg; console.error = err;
        delete globalThis.fetch;
        restore();
    }
}

// what an expected failure waits for: a numbered weak point of the review, or
// a defect a scenario found after it ('new')
function xfailWhat(x) { return typeof x.wp === 'number' ? 'weak point ' + x.wp : 'the defect it found'; }

// AN EXPECTED FAILURE MAY NOT GROW. Every scenario marked xfail or open
// carries a bound (scenarios.mjs): the kinds of problem its failure may
// have, and for each the number of runs (n), the longest run in ms (ms) and,
// for 'loud', how far over the loud threshold the loudest window went (over),
// as measured when the mark was set; and cleanBeforeS, the context second
// before which nothing may be wrong at all. Anything else, more, longer or
// louder is a new failure: the code got worse. For example, on hoast360
// a3962cb the cold-start fade switched off turned bursts-never-arrives from
// two 10 ms loud windows into 70 ms.
// Returns why the failure is beyond its bound, or null.
function beyondExpected(b, v) {
    if (!v.kinds) return null;
    const seen = new Map();
    for (const k of v.kinds) {
        if (b.cleanBeforeS != null && k.at != null && k.at < b.cleanBeforeS)
            return 'a ' + k.label + ' problem at context ' + k.at.toFixed(3) + ' s, before ' + b.cleanBeforeS + ' s, where nothing may be wrong';
        const lim = b.kinds[k.label];
        if (!lim) return 'a ' + k.label + ' problem';
        seen.set(k.label, (seen.get(k.label) || 0) + 1);
        if (k.ms > lim.ms + 0.5) return k.label + ' for ' + k.ms.toFixed(0) + ' ms, where at most ' + lim.ms + ' ms was measured';
        if (lim.over != null && k.over > lim.over) return k.label + ' at ' + k.over.toFixed(2) + ' times the loud threshold, where at most ' + lim.over + ' was measured';
    }
    for (const [label, n] of seen)
        if (n > b.kinds[label].n) return n + ' ' + label + ' problems, where ' + b.kinds[label].n + ' were measured';
    return null;
}

// a failure's problems summed up per kind, as a bound is written
function measured(kinds) {
    const m = new Map();
    for (const k of kinds) {
        const x = m.get(k.label) || { n: 0, ms: 0, over: 0, at: Infinity };
        x.n++; x.ms = Math.max(x.ms, k.ms); x.over = Math.max(x.over, k.over || 0);
        if (k.at != null) x.at = Math.min(x.at, k.at);
        m.set(k.label, x);
    }
    return [...m].map(([l, x]) => l + ' { n: ' + x.n + ', ms: ' + Math.round(x.ms)
        + (l === 'loud' ? ', over: ' + (Math.ceil(x.over * 100) / 100).toFixed(2) : '') + ' } from ' + (x.at === Infinity ? '?' : x.at.toFixed(3) + ' s')).join(', ');
}

// A bound must say how many runs of each kind and how long, and for 'loud'
// how loud: a bound that leaves any of them open lets that part grow unseen.
function checkBound(sc) {
    if (!sc.xfail && !sc.open) return;
    const b = sc.bound;
    const bad = (why) => { throw new Error('scenario ' + sc.name + ': ' + why); };
    if (!b || !b.kinds) bad('marked ' + (sc.xfail ? 'xfail' : 'open') + ' without a bound');
    for (const [label, lim] of Object.entries(b.kinds)) {
        if (!(lim.n >= 1) || !(lim.ms >= 0)) bad('the bound for ' + label + ' needs n and ms');
        if (label === 'loud' && !(lim.over > 0)) bad('the bound for loud needs over');
    }
}

async function main() {
    const o = args();
    for (const tool of ['ffmpeg']) {
        try { execFileSync(tool, ['-version'], { stdio: 'ignore' }); }
        catch (e) { console.error(tool + ' is required'); process.exit(2); }
    }
    const dir = feedDir(o);
    const Feed = (await import(pathToFileURL(path.join(dir, 'SegmentAudioFeed.js')).href)).default;
    const Backend = await import(pathToFileURL(path.join(dir, 'WasmOpusBackend.js')).href);
    const lib = loadDecoderLib();
    // revisions before the decoder file was renamed (hoast360 8367963 and
    // earlier) look for it under this name instead
    if (!globalThis.OpusDecoderLib) globalThis.OpusDecoderLib = lib;
    if (o.wav) fs.mkdirSync(o.wav, { recursive: true });
    const fixtures = new Map();
    const chosen = SCENARIOS.filter(s => !o.filter || s.name.includes(o.filter));
    if (!chosen.length) { console.error('no scenario matches'); process.exit(2); }
    for (const sc of SCENARIOS) checkBound(sc);
    let failed = 0, open = 0, xfail = 0;
    const xpass = [];
    console.log('feed: ' + (o.feed ? o.feed : o.rev ? 'hoast360@' + o.rev : 'working tree') + ', ' + chosen.length + ' scenarios\n');
    for (const sc of chosen) {
        const fxs = [];
        for (const spec of fixtureSpecs(sc)) {
            const key = JSON.stringify(spec);
            if (!fixtures.has(key)) {
                const f = await fixture(spec, lib);
                fixtures.set(key, f);
                console.log('fixture ' + f.name + ': ' + f.crossCheck + (f.thud ? '; ' + f.thud : ''));
            }
            fxs.push(fixtures.get(key));
        }
        const t0 = Date.now();
        let r;
        try { r = await runScenario(sc, fxs, Feed, Backend, lib, o); }
        catch (e) {
            // the feed threw, or the simulation never finished: a failure of
            // this scenario, not of the test
            r = { verdict: { pass: false, problems: [String(e && e.message || e)], kinds: null, summary: 'did not finish' },
                  counters: null, feedLog: [] };
        }
        const v = r.verdict;
        let label;
        const beyond = (sc.xfail || sc.open) && !v.pass ? (v.kinds ? beyondExpected(sc.bound, v) : 'it did not finish') : null;
        if (v.pass && sc.xfail) { label = 'XPASS'; xpass.push(sc); }
        else if (v.pass) label = 'PASS ';
        else if (sc.xfail && !beyond) { label = 'XFAIL'; xfail++; }
        else if (beyond) { label = 'FAIL '; failed++; v.problems.unshift('worse than its expected failure: ' + beyond); }
        else if (sc.open) { label = 'OPEN '; open++; }
        else { label = 'FAIL '; failed++; }
        console.log(label + ' ' + sc.name.padEnd(28) + ' ' + v.summary
            + '  [' + ((Date.now() - t0) / 1000).toFixed(1) + ' s]');
        if (!v.pass || o.verbose || label === 'XPASS') {
            console.log('     ' + sc.what);
            if (sc.open) console.log('     open: ' + sc.open);
            if (sc.xfail) console.log('     expected to fail until ' + xfailWhat(sc.xfail) + ' is fixed: ' + sc.xfail.why);
            for (const p of v.problems.slice(0, 8)) console.log('     - ' + p);
            if (v.problems.length > 8) console.log('     - ... ' + (v.problems.length - 8) + ' more');
            if (v.kinds && v.kinds.length) console.log('     measured (the form a bound takes): ' + measured(v.kinds));
            const c = r.counters;
            if (c) console.log('     feed: decodes ' + c.decodes + ', holes ' + c.holes + ', resyncs ' + c.resyncs
                + ', steps ' + c.steps + ', crossfades ' + c.xfades + ', faded joins ' + c.fadedJoins
                + (c.epochBumps ? ', epoch bumps ' + c.epochBumps : '') + (c.overlaps ? ', overlaps ' + c.overlaps : ''));
            const notable = r.feedLog.filter(l => /WARN|DEGRADED|RECOVERED|clock jumped|overlap/.test(l));
            for (const l of (o.log ? r.feedLog : notable.slice(0, 4))) console.log('     log: ' + (o.log ? l : l.slice(0, 160)));
        }
    }
    const passed = chosen.length - failed - open - xfail;
    console.log('\n' + passed + ' of ' + chosen.length + ' passed'
        + (xfail ? ', ' + xfail + ' expected to fail (a known defect, not counted as failed)' : '')
        + (open ? ', ' + open + ' open (not decided, not counted as failed)' : ''));
    if (xpass.length) console.log(xpass.length + ' expected to fail but passed, so a weak point may be fixed: '
        + xpass.map(s => s.name + ' (' + xfailWhat(s.xfail) + ')').join(', ')
        + '. Check, then drop its xfail mark in scenarios.mjs' + (o.strict ? '' : ' (--strict counts these as failures)'));
    if (o.rev && !o.feed) fs.rmSync(dir, { recursive: true, force: true });
    process.exit(failed || (o.strict && xpass.length) ? 1 : 0);
}

main().catch(e => { console.error(e && e.stack || e); process.exit(2); });
