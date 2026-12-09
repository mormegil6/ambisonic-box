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

const segOf = (p) => { const m = /^chunk-stream1-(\d+)\.m4s$/.exec(p); return m ? +m[1] : null; };
const span = (fx, n) => { const s = fx.segs[n - 1]; return [s.t, s.t + s.d]; };
const only = (map) => () => (p, attempt) => { const n = segOf(p); return n != null && map[n] ? map[n](attempt) : null; };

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
        plan: only({ 5: () => ({ bytes: new Uint8Array(4000).map((_, i) => (i * 37 + 11) & 255), ms: 40 }) }),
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
];
