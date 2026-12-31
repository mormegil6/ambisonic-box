// Judges what the simulated speakers played against what they should have.
//
// Expected: at every context sample, the reference sample that belongs at the
// media time the picture shows at that moment (the element's logged
// timeline). The feed's contract is exactly that: audio for media time m
// reaches the speakers when the picture shows m. Which sample belongs at m is
// worked out in run.mjs, from the container's own timestamps by default
// (placement 'container') or, for a scenario that says so, from the manifest
// (placement 'manifest'). A live scenario's picture can move to a second
// encoder run; each span of the timeline says which run it shows.
//
// The output is cut into 10 ms windows. A window is right when no sample in it
// is further than TOL from the expected one, on any compared channel; TOL sits
// far above the difference between two libopus builds (measured 4e-5 on this
// fixture) and far below anything audible as a fault. A wrong window is named:
//   silent    nothing played where there should be sound
//   loud      clearly louder than the stream there (a cold-decode thud)
//   shifted   the right sound, at the wrong time (the lag is given)
//   quiet     the right place but turned down (a fade cut into real sound)
//   wrong     something else
//
// What is allowed, and only that:
//   - silence after the picture starts, restarts after a seek, or comes back
//     round at a loop, up to the scenario's limit for each, and then 0.3 s of
//     fade-in and decoder convergence once sound starts;
//   - anything but 'loud' inside the media spans a scenario declares lost
//     (a segment that never arrives cannot be played), plus 0.3 s after each;
//   - except where the scenario says the segment after a lost span is decoded
//     cold (coldAfterHole), or that a segment is decoded cold with nothing
//     lost before it (coldFrom, media seconds where such segments start;
//     a window holding that point must be right up to it): in the 0.3 s
//     after such a span or point only silence and a
//     fade-in of the right sound are allowed (fadeOf). A cold Opus decoder's
//     output differs from the warm decode for a while (measured on the bursts
//     clip: more than TOL for the first 150 to 160 ms of a segment); none of
//     that difference may reach the speakers, faded or not, because a fade
//     of it is still the wrong sound. So silencing the unconverged output and
//     then fading in passes, while a fade over it fails as 'wrong' or 'quiet';
//   - nothing else, ever. 'loud' is never allowed anywhere.
import fs from 'node:fs';

const TOL = 2e-3;
const SILENT = 1e-4;
const W_S = 0.010;
const SETTLE_S = 0.3;

export function judge({ sc, fx, el, out, sr, playAtMs, endMs, fallback }) {
    const W = Math.round(W_S * sr);
    const len = out[0].length;
    const nch = out.length;
    // the reference and placement for the run a span of the picture shows
    const runOf = (si) => (fx.runs ? fx.runs[el.timeline[si].run || 0] : fx);
    const placementOf = (R) => (sc.placement === 'manifest' ? R.place.manifest : R.place.container);

    // which media sample the picture shows at each context sample (-1: none)
    el.currentTime;   // register a loop rewind that happened before the end
    const media = new Int32Array(len).fill(-1);
    const spanOf = new Int32Array(len).fill(-1);
    el.timeline.forEach((s, i) => {
        const a = Math.max(0, Math.round(s.fromMs / 1000 * sr));
        const b = Math.min(len, Math.round(Math.min(s.toMs, endMs) / 1000 * sr));
        const m0 = Math.round(s.media0 * sr);
        // a picture whose clock runs off the context's (SimElement.rate) is
        // followed window by window: within a window the sound must be an
        // exact copy, and the copy may sit a whole number of samples away
        // from where the picture's clock puts it (sc.lagTolMs, below)
        const r1 = (s.rate || 1) - 1;
        for (let k = a; k < b; k++) {
            const j = m0 + (k - a) + (r1 ? Math.round(Math.floor((k - a) / W) * W * r1) : 0);
            if (!sc.loop && el.duration && j >= Math.round(el.duration * sr)) break;
            media[k] = j; spanOf[k] = i;
        }
    });
    // a page's sound delay (sc.audioDelayMs): the sound is the picture's
    // media that far back, so the first moments after a start or a seek
    // carry the content just before it, or silence at the clip's start. A
    // graph latency (sc.graphLatencyMs) the feed places the sound early for
    // counts the other way.
    const delaySmp = Math.round(((sc.audioDelayMs || 0) - (sc.graphLatencyMs || 0)
        + (sc.pictureLeadMs || 0)) / 1000 * sr);
    const expected = out.map(() => new Float32Array(len));
    for (let k = 0; k < len; k++) {
        const j = media[k] < 0 ? -1 : media[k] - delaySmp;
        if (j < 0) continue;
        let R = runOf(spanOf[k]), jj = j;
        if (fx.periodStarts) {
            // a show of several Periods: the picture's time is presentation
            // time; the Period it falls in says the run, and the run's own
            // media time is the time since the Period's start (nothing past
            // the end of what the run wrote)
            const P = j / sr;
            let r = 0;
            while (r + 1 < fx.periodStarts.length && fx.periodStarts[r + 1] <= P + 1e-9) r++;
            if (P >= fx.periodEnds[r] - 1e-9) continue;
            R = fx.runs[r]; jj = j - Math.round(fx.periodStarts[r] * sr);
        }
        const pOf = placementOf(R), ref = R.ref;
        const q = jj >= 0 && jj < pOf.length ? pOf[jj] : -1;
        if (q >= 0 && q < ref[0].length) for (let c = 0; c < nch; c++) expected[c][k] = ref[c][q];
    }

    // The page's element path (run.mjs, sc.fallback): the stream's own sound
    // under the gain the page ramps at each hand-over, silent inside the
    // media spans the element cannot play either (fallback.silent, such as
    // segments damaged at the origin). Added to what the feed played: what
    // reached the speakers is the sum of the two paths.
    if (fallback) {
        const silent = fallback.silent.map(h => [Math.round(h[0] * sr), Math.round(h[1] * sr)]);
        for (let k = 0; k < len; k++) {
            const j = media[k];
            if (j < 0 || silent.some(h => j >= h[0] && j < h[1])) continue;
            const g = fallback.gate.at(k / sr);
            if (g === 0) continue;
            for (let c = 0; c < nch; c++) out[c][k] += g * expected[c][k];
        }
    }

    const limitFor = (reason) => reason === 'loop' ? (sc.wrapLimitS != null ? sc.wrapLimitS : 0.5)
        : (reason === 'seek' || reason === 'rebase') ? (sc.seekLimitS != null ? sc.seekLimitS : 1.5)
        : (sc.startLimitS != null ? sc.startLimitS : 1.5);
    const cold = !!sc.coldAfterHole;
    const holes = (sc.holes ? sc.holes(fx) : []).map(h => [h[0] - 0.05, h[1] + (cold ? 0 : SETTLE_S), h[2] != null ? h[2] : Infinity]);
    const inHole = (mS, ctxS) => holes.some(h => mS >= h[0] && mS < h[1] && ctxS < h[2]);
    // the settle after a hole whose next segment starts cold, where only
    // silence and a fade-in of the right sound are allowed
    // and after each point where the scenario says a segment is decoded cold
    // with nothing lost before it (coldFrom), the same; a window that holds
    // the point must be the right sound before it and pass the same test
    // from it on (coldSplit)
    const coldPts = (sc.coldFrom ? sc.coldFrom(fx) : []).map(p => (Array.isArray(p) ? p : [p, Infinity]));
    const inColdSettle = (mS, ctxS) => (cold && holes.some(h => mS >= h[1] && mS < h[1] + SETTLE_S && ctxS < h[2]))
        || coldPts.some(p => mS >= p[0] && mS < p[0] + SETTLE_S && ctxS < p[1]);
    const coldSplit = (w0, ctxS) => {
        const p = coldPts.find(q => ctxS < q[1] && media[w0] < Math.round(q[0] * sr) && media[w0 + W - 1] >= Math.round(q[0] * sr));
        if (!p) return false;
        const pS = Math.round(p[0] * sr);
        let k = w0;
        for (; k < w0 + W && media[k] < pS; k++)
            for (let c = 0; c < nch; c++) if (Math.abs(out[c][k] - expected[c][k]) > TOL) return false;
        let quiet = true;
        for (let j = k; j < w0 + W; j++) for (let c = 0; c < nch; c++) if (Math.abs(out[c][j]) >= SILENT) quiet = false;
        return quiet || fadeOf(out, expected, k, w0 + W - k);
    };

    const problems = [];
    // for each problem, in the same order: { label, ms, at (context s), over }
    // where over, for 'loud', is the loudest window's peak as a multiple of
    // the loud threshold (1.25 x the reference's peak + 0.02)
    const kinds = [];
    const firstSound = new Map();   // span index -> seconds after it began
    let run = null;
    const flush = () => {
        if (!run) return;
        kinds.push({ label: run.label, ms: (run.b - run.a) * 1000, at: run.a, over: run.over });
        problems.push(run.label + ' ' + (run.label === 'shifted' ? '(' + run.detail + ') ' : '')
            + 'for ' + ((run.b - run.a) * 1000).toFixed(0) + ' ms at media ' + run.m.toFixed(3)
            + ' s (context ' + run.a.toFixed(3) + ' s)');
        run = null;
    };
    const note = (label, a, b, m, detail, over) => {
        if (run && run.label === label && Math.abs(run.b - a) < 1e-9 && run.detail === detail) {
            run.b = b; if (over > run.over) run.over = over; return;
        }
        flush();
        run = { label, a, b, m, detail, over: over || 0 };
    };

    let stoppedSince = null;
    const lagTrace = [];   // [context s, lag in samples] of each window sc.lagTolMs let through
    for (let w0 = 0; w0 + W <= len; w0 += W) {
        const a = w0 / sr, b = (w0 + W) / sr;
        let errMax = 0, refPeak = 0, outPeak = 0, refSs = 0, outSs = 0, running = true;
        for (let k = w0; k < w0 + W; k++) {
            if (media[k] < 0) running = false;
            for (let c = 0; c < nch; c++) {
                const o = out[c][k], e = expected[c][k];
                const d = Math.abs(o - e);
                if (d > errMax) errMax = d;
                if (Math.abs(e) > refPeak) refPeak = Math.abs(e);
                if (Math.abs(o) > outPeak) outPeak = Math.abs(o);
                refSs += e * e; outSs += o * o;
            }
        }
        if (!running) {
            // the picture is not running: the sound must be gone soon after
            if (media[w0] < 0) { if (stoppedSince === null) stoppedSince = a; } else stoppedSince = null;
            if (stoppedSince !== null && a - stoppedSince > 0.12 && outPeak > 1e-3 && a * 1000 > playAtMs)
                note('sound while the picture is stopped', a, b, -1, '');
            else flush();
            continue;
        }
        stoppedSince = null;
        const si = spanOf[w0];
        const span = el.timeline[si];
        const since = a - span.fromMs / 1000;
        const mS = media[w0] / sr;
        if (!firstSound.has(si) && outPeak >= SILENT) firstSound.set(si, since);
        if (errMax <= TOL) { flush(); continue; }

        // a scenario whose clocks disagree allows the sound that far off the
        // picture, as a whole-sample shift of an exact copy, and no further
        if (sc.lagTolMs && outPeak >= SILENT) {
            const lagT = bestLag(out[0], expected[0], w0, W, Math.round(sc.lagTolMs / 1000 * sr), true);
            if (lagT !== null && lagT.err <= TOL) {
                lagTrace.push([a, lagT.lag]);
                flush(); continue;
            }
            // a correction: the crossfade at a junction where the chain moved
            // by a few samples mixes two exact copies that far apart, so every
            // sample lies between the two (within TOL)
            const between = betweenCopies(out[0], expected[0], w0, W, Math.round(sc.lagTolMs / 1000 * sr), 16);
            if (between !== null) {
                lagTrace.push([a, between]);
                flush(); continue;
            }
        }
        let label = null, detail = '';
        if (outPeak < SILENT) label = 'silent';
        else {
            const lag = bestLag(out[0], expected[0], w0, W, Math.round(0.025 * sr));
            if (lag !== null && lag.err <= TOL) { label = 'shifted'; detail = (lag.lag > 0 ? 'late ' : 'early ') + (Math.abs(lag.lag) / sr * 1000).toFixed(1) + ' ms'; }
            else if (outPeak > loudAt(refPeak)) label = 'loud';
            else if (Math.sqrt(outSs) < 0.8 * Math.sqrt(refSs)) label = 'quiet';
            else label = 'wrong';
        }

        // allowed?
        if (label !== 'loud') {
            const lim = limitFor(span.reason);
            const fs0 = firstSound.has(si) ? firstSound.get(si) : null;
            if (label === 'silent' && fs0 === null && since <= lim) { flush(); continue; }
            if (fs0 !== null && since <= fs0 + SETTLE_S && fs0 <= lim) { flush(); continue; }
            if (inHole(mS, a)) { flush(); continue; }
            if (inColdSettle(mS, a) && (label === 'silent' || fadeOf(out, expected, w0, W))) { flush(); continue; }
            if (coldSplit(w0, a)) { flush(); continue; }
        }
        note(label, a, b, mS, detail, label === 'loud' ? outPeak / loudAt(refPeak) : 0);
    }
    flush();

    // every start, seek and loop must have produced sound within its limit
    el.timeline.forEach((s, i) => {
        if (s.fromMs >= endMs) return;
        const lim = limitFor(s.reason);
        const available = (Math.min(s.toMs, endMs) - s.fromMs) / 1000;
        if (available <= lim) return;
        const fs0 = firstSound.get(i);
        if (fs0 === undefined || fs0 > lim) {
            kinds.unshift({ label: 'late start', ms: ((fs0 === undefined ? available : fs0) - lim) * 1000, at: s.fromMs / 1000, over: 0 });
            problems.unshift('no sound within ' + lim + ' s of the ' + s.reason + ' at context ' + (s.fromMs / 1000).toFixed(2) + ' s'
                + (fs0 !== undefined ? ' (first sound after ' + fs0.toFixed(2) + ' s)' : ''));
        }
    });

    // how far the sound sat off the picture: the largest per-second median
    // of the lags let through. One window at a tone's gate edge fits nearly
    // any lag; a second's median does not move for it.
    let lagMaxMs = 0;
    const perS = new Map();
    lagTrace.forEach(([t, l]) => { const k = Math.floor(t); if (!perS.has(k)) perS.set(k, []); perS.get(k).push(Math.abs(l)); });
    perS.forEach((v) => { v.sort((x, y) => x - y); const m = v[Math.floor(v.length / 2)] / sr * 1000; if (m > lagMaxMs) lagMaxMs = m; });
    const starts = el.timeline.filter(s => s.fromMs < endMs).map((s, i) => {
        const f = firstSound.get(el.timeline.indexOf(s));
        return s.reason + ' ' + (f === undefined ? 'never' : f.toFixed(2) + ' s');
    });
    return {
        pass: problems.length === 0,
        problems,
        kinds,
        expected,
        lagMaxMs,
        lagTrace,
        summary: 'sound after ' + starts.join(', ') + (sc.lagTolMs ? ', off the picture by at most ' + lagMaxMs.toFixed(2) + ' ms' : '') + (problems.length ? '; ' + problems.length + ' problem' + (problems.length > 1 ? 's' : '') : ''),
    };
}

// the level above which a window is called loud, for a reference peak
function loudAt(refPeak) { return 1.25 * refPeak + 0.02; }

// Is window w0..w0+W the expected sound under a gain that only rises, from 0
// towards 1 (a fade-in of any shape, starting anywhere in the window), and
// nothing else? Per sample, the gain that best maps the expected sound onto
// the output on the compared channels is g*[k] = sum(o e) / sum(e e), worth
// w[k] = sum(e e); the closest non-decreasing gain curve is the weighted
// isotonic regression of g* (pool adjacent violators), clamped to 0..1. The
// window passes when no sample is further than TOL from the expected sound
// under that gain. Unconverged decoder output, faded or not, is not the
// expected sound under any gain and fails. A window with no expected sound in
// it is no fade of anything.
function fadeOf(out, exp, w0, W) {
    const gs = [], ws = [];
    let refPeak = 0;
    for (let k = w0; k < w0 + W; k++) {
        let oe = 0, ee = 0;
        for (let c = 0; c < out.length; c++) {
            const e = exp[c][k];
            oe += out[c][k] * e; ee += e * e;
            if (Math.abs(e) > refPeak) refPeak = Math.abs(e);
        }
        gs.push(ee > 0 ? oe / ee : 0); ws.push(ee);
    }
    if (refPeak < SILENT) return false;
    // pool adjacent violators: blocks of { g, w, n } with non-decreasing g
    const blocks = [];
    for (let i = 0; i < gs.length; i++) {
        let b = { g: gs[i], w: ws[i], n: 1 };
        while (blocks.length && blocks[blocks.length - 1].g > b.g) {
            const p = blocks.pop(), w = p.w + b.w;
            b = { g: w > 0 ? (p.g * p.w + b.g * b.w) / w : (p.g + b.g) / 2, w, n: p.n + b.n };
        }
        blocks.push(b);
    }
    let k = w0;
    for (const b of blocks) {
        const g = Math.min(1, Math.max(0, b.g));
        for (let i = 0; i < b.n; i++, k++)
            for (let c = 0; c < out.length; c++)
                if (Math.abs(out[c][k] - g * exp[c][k]) > TOL) return false;
    }
    return true;
}

// the lag (samples, positive: output late) that best explains window w0..w0+W
// The larger |lag| of two copies of e, lags within maxLag and at most
// maxApart samples apart, such that every sample of o in the window lies
// between them (within TOL); null if no pair does.
function betweenCopies(o, e, w0, W, maxLag, maxApart) {
    const at = (L, k) => (k - L >= 0 && k - L < e.length ? e[k - L] : 0);
    for (let L1 = -maxLag; L1 <= maxLag; L1++) {
        for (let L2 = L1 + 1; L2 <= Math.min(maxLag, L1 + maxApart); L2++) {
            let ok = true;
            for (let k = w0; k < w0 + W; k++) {
                if (k - L1 < 0 || k - L1 >= e.length || k - L2 < 0 || k - L2 >= e.length) continue;
                const a = at(L1, k), b = at(L2, k);
                if (o[k] < Math.min(a, b) - TOL || o[k] > Math.max(a, b) + TOL) { ok = false; break; }
            }
            if (ok) return Math.max(Math.abs(L1), Math.abs(L2));
        }
    }
    return null;
}

// inRange: compare only samples whose lagged reference lies inside the run,
// for the lag-tolerant judging at the run's last window, where a lag reads
// past the end of the rendered reference (taken as silence otherwise)
function bestLag(o, e, w0, W, maxLag, inRange) {
    let best = null;
    for (let L = -maxLag; L <= maxLag; L++) {
        let err = 0;
        for (let k = w0; k < w0 + W; k++) {
            const j = k - L;
            if (inRange && (j < 0 || j >= e.length)) continue;
            const ev = j >= 0 && j < e.length ? e[j] : 0;
            const d = Math.abs(o[k] - ev);
            if (d > err) { err = d; if (best && err > best.err) break; }
        }
        if (!best || err < best.err) best = { lag: L, err };
    }
    return best;
}

export function writeWav(file, chans, sr) {
    const n = chans[0].length, nc = chans.length;
    const buf = Buffer.alloc(44 + n * nc * 4);
    buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * nc * 4, 4); buf.write('WAVE', 8);
    buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(3, 20); buf.writeUInt16LE(nc, 22);
    buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * nc * 4, 28); buf.writeUInt16LE(nc * 4, 32); buf.writeUInt16LE(32, 34);
    buf.write('data', 36); buf.writeUInt32LE(n * nc * 4, 40);
    let o = 44;
    for (let i = 0; i < n; i++) for (let c = 0; c < nc; c++) { buf.writeFloatLE(chans[c][i], o); o += 4; }
    fs.writeFileSync(file, buf);
}
