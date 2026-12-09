// What happens to the network, the decoder and the viewer in each run, and
// what the player is allowed to lose because of it.
//
// Fields: name, what (one line, printed on failure), runS (context seconds to
// simulate), playAt (s, default 0.5), native (the Chromium route: dash.js
// loads the audio in order and the platform decodes it; default is the
// Safari route: the feed fetches the audio itself and decodes it in WASM),
// addressing ('timeline' default, or 'duration'), fetchMs (default 40),
// decodeMs (one segment's decode, default 150; a pair costs 1.6 times that),
// plan(fx) -> (path, attempt) -> { ms } | { status, ms } | { bytes, ms } | { hang },
// holes(fx) -> [[fromMediaS, toMediaS], ...] spans that cannot be played,
// actions [{ at: mediaS, seek: toMediaS } | { at, pauseFor: s }],
// loop + duration (element loops over the first `duration` seconds),
// startAt (media time the picture starts from), and limits on how long the
// sound may take to come back: startLimitS, seekLimitS (1.5 s), wrapLimitS (0.5 s).
// A hole may carry a third number, the context second after which it no
// longer applies (a segment damaged on its first fetch only). degradeWithinS:
// the decoder cannot decode anything, so instead of judging the sound the run
// checks that the feed hands over to the element's own audio within that
// many seconds of the play. open: a question not decided yet; the scenario
// runs and its verdict is printed, but it does not fail the suite.

const segOf = (p) => { const m = /^chunk-stream1-(\d+)\.m4s$/.exec(p); return m ? +m[1] : null; };
const span = (fx, n) => { const s = fx.segs[n - 1]; return [s.t, s.t + s.d]; };
const only = (map) => () => (p, attempt) => { const n = segOf(p); return n != null && map[n] ? map[n](attempt) : null; };

// a segment's bytes replaced by garbage that no demuxer can read
const garbage = () => ({ bytes: new Uint8Array(4000).map((_, i) => (i * 37 + 11) & 255), ms: 40 });
const allGarbage = () => (p) => (segOf(p) != null ? garbage() : null);

// a fixed pseudo-random sequence, so a failure can be run again exactly
function lcg(seed) { let s = seed >>> 0; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296); }

export const SCENARIOS = [
    {
        name: 'baseline',
        what: 'a fast network and nothing in the way: every sample must be the stream\'s own',
        runS: 20,
    },
    {
        name: 'late-in-time',
        what: 'segment 5 (8 s) arrives 6 s after it was asked for, 2 s before it plays',
        runS: 20,
        plan: only({ 5: () => ({ ms: 6000 }) }),
    },
    {
        name: 'two-late-in-time',
        what: 'segments 4 and 5 both arrive late, each still before it plays',
        runS: 20,
        plan: only({ 4: () => ({ ms: 5000 }), 5: () => ({ ms: 6500 }) }),
    },
    {
        name: 'retry-in-time',
        what: 'segment 6 fails once (503) and arrives on the retry, before it plays',
        runS: 20,
        plan: only({ 6: (a) => (a === 1 ? { status: 503, ms: 300 } : { ms: 200 }) }),
    },
    {
        name: 'never-arrives',
        what: 'segment 5 never answers: its 2 s are lost, and nothing else may be',
        runS: 20,
        plan: only({ 5: () => ({ hang: true }) }),
        holes: (fx) => [span(fx, 5)],
    },
    {
        name: 'lost-then-late',
        what: 'segment 5 never answers and segment 6 arrives 2 s before it plays: only segment 5 may be lost',
        runS: 20,
        plan: (fx) => only({ 5: () => ({ hang: true }), 6: () => ({ ms: (fx.segs[5].t + 0.5 - 2) * 1000 }) })(),
        holes: (fx) => [span(fx, 5)],
    },
    {
        name: 'damaged-segment',
        what: 'segment 5 arrives as garbage every time: its 2 s are lost, and nothing else may be',
        runS: 20,
        plan: only({ 5: garbage }),
        holes: (fx) => [span(fx, 5)],
    },
    {
        name: 'slow-decode',
        what: 'a slow device (one decode takes 0.6 s) and segment 6 arriving 1.2 s before it plays',
        runS: 20,
        startLimitS: 5,
        decodeMs: 600,
        plan: (fx) => only({ 6: () => ({ ms: (fx.segs[5].t + 0.5 - 1.2 - 0.6) * 1000 }) })(),
        holes: (fx) => [span(fx, 6)],
    },
    {
        // The feed starts the sound only with 3.5 s decoded in a row (or
        // nothing more on its way), because a start that runs dry at once and
        // re-anchors is audible as a drop, measured in real browsers. So a
        // late second segment delays the start until it arrives, and then
        // nothing may be missing.
        name: 'late-second-segment',
        what: 'segment 2 arrives 5 s after it was asked for: the sound starts when it is in, and nothing after that is lost',
        runS: 14,
        startLimitS: 4.5,
        plan: only({ 2: () => ({ ms: 5000 }) }),
    },
    {
        name: 'seek-away-and-back',
        what: 'seek from 5 s to 15 s, then from 19 s back to 3 s',
        runS: 18,
        actions: [{ at: 5, seek: 15 }, { at: 19, seek: 3 }],
    },
    {
        name: 'pause-and-resume',
        what: 'pause at 6 s for 2 s, then play on',
        runS: 16,
        actions: [{ at: 6, pauseFor: 2 }],
    },
    {
        name: 'loop-wrap',
        what: 'a 16 s clip that loops: the sound must come back round with the picture',
        runS: 23,
        loop: true, duration: 16,
    },
    {
        name: 'join-mid-stream',
        what: 'the picture starts at 9 s, as a live join does',
        runS: 13,
        startAt: 9,
    },
    {
        name: 'jittery-network',
        what: 'every request takes between 0.05 and 2.5 s (fixed seed)',
        runS: 24,
        startLimitS: 4.5,
        plan: () => { const r = lcg(7); const cache = new Map(); return (p) => { if (!cache.has(p)) cache.set(p, { ms: 50 + r() * 2450 }); return cache.get(p); }; },
    },
    {
        name: 'duration-addressing',
        what: 'the same stream addressed by @duration instead of a SegmentTimeline',
        runS: 20,
        addressing: 'duration',
    },
    {
        name: 'duration-loop-wrap',
        what: 'a looping @duration clip',
        runS: 23,
        addressing: 'duration',
        loop: true, duration: 16,
    },
    {
        name: 'chromium-baseline',
        what: 'the Chromium route: dash.js loads the audio in order, the platform decodes',
        runS: 20,
        native: true,
    },
    {
        name: 'chromium-seek',
        what: 'the Chromium route, seeking from 5 s to 15 s and from 19 s back to 3 s',
        runS: 18,
        native: true,
        actions: [{ at: 5, seek: 15 }, { at: 19, seek: 3 }],
    },
    // ---- added after the independent review of 2026-12-09 ----
    {
        name: 'broken-decoder',
        what: 'every segment is garbage: the feed must hand over to the element audio',
        runS: 20,
        plan: allGarbage,
        degradeWithinS: 12,
    },
    {
        name: 'broken-decoder-short-loop',
        what: 'every segment is garbage on a 12 s loop: the feed must still hand over',
        runS: 40,
        loop: true, duration: 12,
        plan: allGarbage,
        degradeWithinS: 12,
    },
    {
        name: 'damaged-once-loop',
        what: 'segment 4 is garbage on its first fetch only, 16 s loop: lost on the first pass only',
        runS: 36,
        loop: true, duration: 16,
        plan: () => only({ 4: (a) => (a === 1 ? garbage() : { ms: 40 }) })(),
        holes: (fx) => [[...span(fx, 4), 16.5]],
    },
    {
        name: 'damaged-once-seek-back',
        what: 'segment 5 is garbage on its first fetch only, then a seek from 13 s back to 5 s: it plays the second time',
        runS: 22,
        actions: [{ at: 13, seek: 5 }],
        plan: () => only({ 5: (a) => (a === 1 ? garbage() : { ms: 40 }) })(),
        holes: (fx) => [[...span(fx, 5), 12]],
    },
    {
        name: 'chromium-damaged-seek-back',
        what: 'the Chromium route, segment 5 garbage, seek from 12 s back to 6 s',
        runS: 22,
        native: true,
        actions: [{ at: 12, seek: 6 }],
        plan: only({ 5: garbage }),
        holes: (fx) => [span(fx, 5)],
    },
    {
        name: 'two-damaged',
        what: 'segments 5 and 6 are garbage: only their 4 s are lost',
        runS: 20,
        plan: only({ 5: garbage, 6: garbage }),
        holes: (fx) => [[fx.segs[4].t, fx.segs[5].t + fx.segs[5].d]],
    },
    {
        name: 'two-lost',
        what: 'segments 5 and 6 never answer: only their 4 s are lost',
        runS: 20,
        plan: only({ 5: () => ({ hang: true }), 6: () => ({ hang: true }) }),
        holes: (fx) => [[fx.segs[4].t, fx.segs[5].t + fx.segs[5].d]],
    },
    {
        name: 'lost-then-too-late',
        what: 'segment 5 never answers and segment 6 arrives after it was due: segment 7 must play',
        runS: 20,
        plan: (fx) => only({ 5: () => ({ hang: true }), 6: () => ({ ms: (fx.segs[5].t + 0.5 + 0.5) * 1000 }) })(),
        holes: (fx) => [[fx.segs[4].t, fx.segs[5].t + fx.segs[5].d]],
    },
    {
        name: 'lost-then-retry',
        what: 'segment 5 never answers, segment 6 fails once (503 after 3 s) and then arrives',
        runS: 20,
        plan: () => only({ 5: () => ({ hang: true }), 6: (a) => (a === 1 ? { status: 503, ms: 3000 } : { ms: 200 }) })(),
        holes: (fx) => [span(fx, 5)],
    },
    {
        name: 'lost-seek-back',
        what: 'segment 5 never answers; a seek from 11 s back to 3 s',
        runS: 22,
        actions: [{ at: 11, seek: 3 }],
        plan: only({ 5: () => ({ hang: true }) }),
        holes: (fx) => [span(fx, 5)],
    },
    {
        // OPEN: the start rule (3.5 s decoded in a row) holds the sound back
        // for 12 s on a device this slow, because its lead grows only 0.25 s
        // a second; starting with one chunk's decode time in hand would play
        // from about 6 s with nothing lost. Which rule to keep is not decided.
        name: 'slow-decode-late',
        open: 'the start rule on a slow device: not decided',
        what: 'one decode takes 1 s and segment 6 arrives 2.5 s before it plays',
        runS: 22,
        decodeMs: 1000,
        startLimitS: 8,
        plan: (fx) => only({ 6: () => ({ ms: (fx.segs[5].t + 0.5 - 2.5) * 1000 }) })(),
    },
    {
        name: 'pause-while-late',
        what: 'segment 6 arrives 1 s before it plays, after a 3 s pause at 6 s',
        runS: 22,
        actions: [{ at: 6, pauseFor: 3 }],
        plan: (fx) => only({ 6: () => ({ ms: (fx.segs[5].t + 0.5 + 3 - 1) * 1000 }) })(),
    },
    {
        name: 'play-to-end',
        what: 'play through the end of the clip',
        runS: 12,
        startAt: 31,
    },
];
