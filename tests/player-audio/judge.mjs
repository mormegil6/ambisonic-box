// Judges what the simulated speakers played against what they should have.
//
// Expected: at every context sample, the reference sample the manifest places
// at the media time the picture shows at that moment (the element's logged
// timeline). The feed's contract is exactly that: audio for media time m
// reaches the speakers when the picture shows m.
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
//   - nothing else, ever. 'loud' is never allowed anywhere.
import fs from 'node:fs';

const TOL = 2e-3;
const SILENT = 1e-4;
const W_S = 0.010;
const SETTLE_S = 0.3;

export function judge({ sc, fx, el, out, sr, playAtMs, endMs }) {
    const W = Math.round(W_S * sr);
    const len = out[0].length;
    const nch = out.length;
    const ref = fx.ref;
    const refLen = ref[0].length;

    // which media sample the picture shows at each context sample (-1: none)
    el.currentTime;   // register a loop rewind that happened before the end
    const media = new Int32Array(len).fill(-1);
    const spanOf = new Int32Array(len).fill(-1);
    el.timeline.forEach((s, i) => {
        const a = Math.max(0, Math.round(s.fromMs / 1000 * sr));
        const b = Math.min(len, Math.round(Math.min(s.toMs, endMs) / 1000 * sr));
        const m0 = Math.round(s.media0 * sr);
        for (let k = a; k < b; k++) {
            const j = m0 + (k - a);
            if (!sc.loop && el.duration && j >= Math.round(el.duration * sr)) break;
            media[k] = j; spanOf[k] = i;
        }
    });
    const expected = out.map(() => new Float32Array(len));
    const pOf = fx.pOfMedia;
    for (let k = 0; k < len; k++) {
        const j = media[k];
        const q = j >= 0 && j < pOf.length ? pOf[j] : -1;
        if (q >= 0 && q < refLen) for (let c = 0; c < nch; c++) expected[c][k] = ref[c][q];
    }

    const limitFor = (reason) => reason === 'loop' ? (sc.wrapLimitS != null ? sc.wrapLimitS : 0.5)
        : reason === 'seek' ? (sc.seekLimitS != null ? sc.seekLimitS : 1.5)
        : (sc.startLimitS != null ? sc.startLimitS : 1.5);
    const holes = (sc.holes ? sc.holes(fx) : []).map(h => [h[0] - 0.05, h[1] + SETTLE_S, h[2] != null ? h[2] : Infinity]);
    const inHole = (mS, ctxS) => holes.some(h => mS >= h[0] && mS < h[1] && ctxS < h[2]);

    const problems = [];
    const firstSound = new Map();   // span index -> seconds after it began
    let run = null;
    const flush = () => {
        if (!run) return;
        problems.push(run.label + ' ' + (run.label === 'shifted' ? '(' + run.detail + ') ' : '')
            + 'for ' + ((run.b - run.a) * 1000).toFixed(0) + ' ms at media ' + run.m.toFixed(3)
            + ' s (context ' + run.a.toFixed(3) + ' s)');
        run = null;
    };
    const note = (label, a, b, m, detail) => {
        if (run && run.label === label && Math.abs(run.b - a) < 1e-9 && run.detail === detail) { run.b = b; return; }
        flush();
        run = { label, a, b, m, detail };
    };

    let stoppedSince = null;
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

        let label = null, detail = '';
        if (outPeak < SILENT) label = 'silent';
        else {
            const lag = bestLag(out[0], expected[0], w0, W, Math.round(0.025 * sr));
            if (lag !== null && lag.err <= TOL) { label = 'shifted'; detail = (lag.lag > 0 ? 'late ' : 'early ') + (Math.abs(lag.lag) / sr * 1000).toFixed(1) + ' ms'; }
            else if (outPeak > 1.25 * refPeak + 0.02) label = 'loud';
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
        }
        note(label, a, b, mS, detail);
    }
    flush();

    // every start, seek and loop must have produced sound within its limit
    el.timeline.forEach((s, i) => {
        if (s.fromMs >= endMs) return;
        const lim = limitFor(s.reason);
        const available = (Math.min(s.toMs, endMs) - s.fromMs) / 1000;
        if (available <= lim) return;
        const fs0 = firstSound.get(i);
        if (fs0 === undefined || fs0 > lim)
            problems.unshift('no sound within ' + lim + ' s of the ' + s.reason + ' at context ' + (s.fromMs / 1000).toFixed(2) + ' s'
                + (fs0 !== undefined ? ' (first sound after ' + fs0.toFixed(2) + ' s)' : ''));
    });

    const starts = el.timeline.filter(s => s.fromMs < endMs).map((s, i) => {
        const f = firstSound.get(el.timeline.indexOf(s));
        return s.reason + ' ' + (f === undefined ? 'never' : f.toFixed(2) + ' s');
    });
    return {
        pass: problems.length === 0,
        problems,
        expected,
        summary: 'sound after ' + starts.join(', ') + (problems.length ? '; ' + problems.length + ' problem' + (problems.length > 1 ? 's' : '') : ''),
    };
}

// the lag (samples, positive: output late) that best explains window w0..w0+W
function bestLag(o, e, w0, W, maxLag) {
    let best = null;
    for (let L = -maxLag; L <= maxLag; L++) {
        let err = 0;
        for (let k = w0; k < w0 + W; k++) {
            const j = k - L;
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
