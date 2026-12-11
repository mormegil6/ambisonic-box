// What happens to the network, the decoder and the viewer in each run, and
// what the player is allowed to lose because of it.
//
// Fields: name, what (one line, printed on failure), runS (context seconds to
// simulate), playAt (s, default 0.5), native (the Chromium route: dash.js
// loads the audio in order and the platform decodes it; default is the
// Safari route: the feed fetches the audio itself and decodes it in WASM),
// addressing ('timeline' default, or 'duration'), fetchMs (default 40),
// decodeMs (one segment's decode, default 150; a pair costs 1.6 times that),
// plan(fx) -> (path, attempt, url) -> { ms } | { status, ms } | { bytes, ms } | { hang },
// holes(fx) -> [[fromMediaS, toMediaS], ...] spans that cannot be played,
// actions [{ at: mediaS, seek: toMediaS } | { at, pauseFor: s } | { at,
// stallFor: s } (the element waits for data, not paused, sim.mjs stall)],
// loop + duration (element loops over the first `duration` seconds),
// startAt (media time the picture starts from), and limits on how long the
// sound may take to come back: startLimitS, seekLimitS (1.5 s), wrapLimitS (0.5 s).
// A hole may carry a third number, the context second after which it no
// longer applies (a segment damaged on its first fetch only). degradeWithinS:
// the decoder cannot decode anything, so instead of judging the sound the run
// checks that the feed hands over to the element's own audio within that
// many seconds of the play. coldAfterHole: in the 0.3 s after each hole only
// silence and then a fade-in of the right sound are allowed (judge.mjs),
// because the segment after a hole may have to be decoded cold, and none of
// a cold decode's unconverged output may be heard, faded or not; every
// scenario with a hole sets it. coldFrom(fx): media seconds where a segment
// is decoded cold with nothing lost before it, judged the same way from
// that point on, and right up to it. open: a question not decided yet;
// the scenario runs and its verdict is printed, but it does not fail the
// suite. xfail: { wp, why }: the scenario exposes a known defect and is
// expected to fail until it is fixed. wp is the defect's number in the list
// of the player's known weak points, or 'new' for one a scenario found; why
// says what it is. A marked scenario that passes is reported so the mark can
// be dropped. bound (required with xfail or open): what the failure may
// consist of, as measured when the mark was set, { kinds: { kind: { n, ms,
// over } }, cleanBeforeS }: per kind of problem the number of runs, the
// longest run in ms and, for 'loud', how far over the loud threshold its
// loudest window went; cleanBeforeS, a context second before which nothing
// may be wrong. A failure beyond its bound fails the suite (run.mjs,
// beyondExpected). The bounds below were measured on hoast360 14a0ccc,
// except where a scenario says otherwise.
// signal: 'tones' (default) or 'bursts', the clip that thuds when a segment
// is decoded cold (make-fixture.sh). placement: 'container' (default) or
// 'manifest', where the reference puts each sample (run.mjs). mainThread:
// { lateMs, tasks: [[atS, durS], ...] }, a slow main thread: every timer and
// callback runs lateMs late, and nothing runs inside a long task (context
// seconds). live: a live stream instead of the VOD clip, { onAirS (how long
// the encoder has run when the page opens), delayS (how far behind the edge
// the picture starts), windowSegs, and for an encoder restart restartAtS,
// rejoinAfterS, rejoin ('seek' with events or 'jump' without), rejoinTo
// (media time on the new timeline), reanchor (the page calls
// feed.reanchor(), as its in-place recovery does), videoInit (dash.js
// delivers the new run's video init) }. check({ counters, fetchLog, mpdLog })
// returns problems beyond the sound, also given decodeLog (every decode
// asked for, run.mjs), and what the feed told the page: handovers (each
// onDegrade, { at, reason, h: { atCtx, fadeS } }), recoveries (each
// onRecover, { at, h }), statusLog (each onStatus, the status with its
// context second at), degradedAt, pumpLog (the context second of every
// pump that is not the feed's timer tick, run.mjs) and timeline (the
// element's, sim.mjs). decodeFault(n, attempt, atS): the WASM
// decoder itself fails on that decode of segment n, asked for at context
// second atS, its bytes being good, and is left as a real failure leaves it
// (Safari route only). fallback: 'element' adds the page's element path to
// what is judged, as the page wires it when it captures the element into
// the audio graph: the stream's sound in time with the picture, faded in at
// each hand-over and out at each return over the span the feed gives
// (run.mjs, judge.mjs); fallbackSilent(fx) lists media spans where the
// element has nothing to play either. decodeHang(n, attempt): the decoder
// never answers on that decode (on the Safari route the decoder library, on
// the Chromium route decodeAudioData). decodeShort(n): seconds every
// decodeAudioData decode ending with segment n stops short of its end;
// decodeTrimsMore: samples every decodeAudioData decode trims from its
// front beyond the pre-skip (Chromium route). restartGuard:
// the feed believes an encoder restart has just happened when the picture
// starts. A plan is also given the request's URL, query included, and may
// add response headers: { ...garbage(), headers: { age: '120' } }.

const segOf = (p) => { const m = /^chunk-stream1-(\d+)\.m4s$/.exec(p); return m ? +m[1] : null; };
const span = (fx, n) => { const s = fx.segs[n - 1]; return [s.t, s.t + s.d]; };
const only = (map) => () => (p, attempt, url) => { const n = segOf(p); return n != null && map[n] ? map[n](attempt, url) : null; };
// the requests for audio segment n, in order (fetchLog: run.mjs and sim.mjs)
const fetchesOf = (fetchLog, n) => fetchLog.filter(f => segOf(f.path) === n);
// what a download of a damaged segment again must have looked like: how many
// requests for segment n in all, and which of them went past a shared cache
// (a query of its own, see SegmentAudioFeed.js _refetch)
const refetchCheck = (n, count, bustAt) => ({ fetchLog }) => {
    const f = fetchesOf(fetchLog, n);
    const p = [];
    if (f.length !== count) p.push('segment ' + n + ' was requested ' + f.length + ' times, where ' + count + ' was expected');
    f.forEach((x, i) => {
        const busted = /[?&]refetch=/.test(x.query || '');
        if (busted !== bustAt.includes(i + 1))
            p.push('request ' + (i + 1) + ' for segment ' + n + (busted ? ' went past the cache (' + x.query + ')' : ' did not go past the cache'));
    });
    return p;
};

// a segment's bytes replaced by garbage that no demuxer can read, the same
// bytes on every request (garbageOf: different for each segment, as damage
// to different segments is; run.mjs checks that bytes which failed are never
// decoded again, and two segments with the same garbage would look like one)
const garbage = () => ({ bytes: new Uint8Array(4000).map((_, i) => (i * 37 + 11) & 255), ms: 40 });
const garbageOf = (n) => ({ bytes: new Uint8Array(4000).map((_, i) => (i * 37 + 11 + n * 101) & 255), ms: 40 });
const allGarbage = () => (p) => (segOf(p) != null ? garbageOf(segOf(p)) : null);

// THE WAY BACK FROM THE ELEMENT'S AUDIO, checked beyond the sound: how often
// the feed handed the sound over to the element path and took it back, that
// it told the page so in order (status 'fallback', then 'recovering', then
// 'feed'; or, with no hand-over, state 'feed' throughout while the breaker
// opened and closed again), and how many probes it made. bounded: while the
// sound is handed over the feed does nothing but probe, one segment at a
// time, at a pace that never quickens: no more audio segments are
// downloaded than there are probes, and no more than two decodes per probe
// (a probe whose pair decode fails behind a predecessor that may be the
// damaged one decodes its chunk once more alone), counted from a second
// after the hand-over, for what was already on its way; and probes come
// PROBE_FIRST_S (2 s) or more apart, each wait at least as long as the one
// before up to PROBE_MAX_S (30 s).
const HANDOVER_FADE_S = 0.05;                 // SegmentAudioFeed.js
// Where the feed takes the sound back (media seconds), as measured on this
// harness: in outage-then-back the damage ends at 30 s and the probe that
// finds it gone comes at the pace of the backoff, the feed's sound starting
// again at media 36.82 s; in decoder-broken-long the sound in hand runs out
// and is handed over at media 15.94 s, and the feed starts again at media
// 23.70 s; in outage-at-start the feed starts again at media 16.08 s, and in
// outage-loop-wrap at media 2.68 s of the second pass. Each start is a 50 ms
// fade in, judged in the settle after the hole (coldAfterHole).
// These are REGRESSION BOUNDS, measured on this implementation (hoast360
// 816dc0f and the review fixes after it), not requirements: they catch a
// return that comes later than it does now, and say nothing about whether
// the present one is timely, which the probe pacing decides (2 s doubling
// to 30 s, a choice; see PROBE_FIRST_S in SegmentAudioFeed.js).
const OUTAGE_BACK_BY_S = 36.82;
const DECODER_LOST_FROM_S = 15.94, DECODER_BACK_BY_S = 23.70;
const AT_START_BACK_BY_S = 16.08, LOOP_WRAP_BACK_BY_S = 2.68;
const outageCheck = (want) => ({ handovers, recoveries, statusLog, fetchLog, decodeLog, degradedAt }) => {
    const p = [];
    if (handovers.length !== want.handovers) p.push('the feed handed the sound over ' + handovers.length + ' times, where ' + want.handovers + ' was expected');
    if (recoveries.length !== want.recoveries) p.push('the feed took the sound back ' + recoveries.length + ' times, where ' + want.recoveries + ' was expected');
    const told = statusLog.map(s => s.state + '/' + s.breaker);
    const seq = (list, order) => { let i = 0; for (const x of list) if (x === order[i]) i++; return i >= order.length; };
    const states = statusLog.map(s => s.state);
    if (want.recoveries && !seq(states, ['fallback', 'recovering', 'feed']))
        p.push('the page was not told fallback, recovering, feed in that order (told: ' + told.join(', ') + ')');
    if (!want.handovers && (states.some(s => s !== 'feed') || !seq(statusLog.map(s => s.breaker), ['open', 'probing', 'closed'])))
        p.push('the page was not told the breaker opened and closed with the sound on the feed throughout (told: ' + told.join(', ') + ')');
    const probes = statusLog.filter(s => s.breaker === 'probing').map(s => s.at);
    if (probes.length < want.minProbes || probes.length > want.maxProbes)
        p.push(probes.length + ' probes, where ' + want.minProbes + ' to ' + want.maxProbes + ' were expected');
    if (want.bounded && degradedAt !== null) {
        const from = (degradedAt + 1) * 1000;
        const after = probes.filter(t => t * 1000 >= from).length;
        const segs = fetchLog.filter(f => f.atMs >= from && segOf(f.path) != null).length;
        const decs = decodeLog.filter(d => d.atMs >= from).length;
        if (segs > after) p.push(segs + ' audio segments downloaded while handed over, for ' + after + ' probes');
        if (decs > 2 * after) p.push(decs + ' decodes while handed over, for ' + after + ' probes');
        for (let k = 1; k < probes.length; k++) {
            const gap = probes[k] - probes[k - 1];
            const before = k > 1 ? probes[k - 1] - probes[k - 2] : 0;
            if (gap < 2 - 0.01 || gap < Math.min(before, 30) - 0.01)
                p.push('probe ' + (k + 1) + ' came ' + gap.toFixed(2) + ' s after the one before, where the wait before was ' + before.toFixed(2) + ' s');
        }
    }
    return p;
};

// a fixed pseudo-random sequence, so a failure can be run again exactly
function lcg(seed) { let s = seed >>> 0; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296); }

// long tasks of durS every everyS seconds from fromS to toS (context seconds)
const longTasks = (fromS, toS, everyS, durS) => {
    const out = [];
    for (let t = fromS; t < toS; t += everyS) out.push([t, durS]);
    return out;
};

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
        coldAfterHole: true,
        holes: (fx) => [span(fx, 5)],
    },
    {
        name: 'lost-then-late',
        what: 'segment 5 never answers and segment 6 arrives 2 s before it plays: only segment 5 may be lost',
        runS: 20,
        plan: (fx) => only({ 5: () => ({ hang: true }), 6: () => ({ ms: (fx.segs[5].t + 0.5 - 2) * 1000 }) })(),
        coldAfterHole: true,
        holes: (fx) => [span(fx, 5)],
    },
    {
        // Downloaded once more (a decoder given the same bytes fails the
        // same way) and given up when the same bytes come back from the
        // origin: a second download would bring them again.
        name: 'damaged-segment',
        what: 'segment 5 arrives as garbage every time: its 2 s are lost, and nothing else may be',
        runS: 20,
        plan: only({ 5: garbage }),
        coldAfterHole: true,
        holes: (fx) => [span(fx, 5)],
        check: refetchCheck(5, 2, []),
    },
    {
        name: 'slow-decode',
        what: 'a slow device (one decode takes 0.6 s) and segment 6 arriving 1.2 s before it plays',
        runS: 20,
        startLimitS: 5,
        decodeMs: 600,
        plan: (fx) => only({ 6: () => ({ ms: (fx.segs[5].t + 0.5 - 1.2 - 0.6) * 1000 }) })(),
        coldAfterHole: true,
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
        // The wrap here comes at context 16.5 s, on one of the feed's
        // 500 ms pump ticks, where the wrap is detected (_watchClock): this
        // shows the sound comes back round, not how soon a wrap between
        // ticks is noticed. That is loop-wrap-between-ticks.
        name: 'loop-wrap',
        what: 'a 16 s clip that loops: the sound must come back round with the picture',
        runS: 23,
        loop: true, duration: 16,
    },
    {
        // A wrap between two pump ticks used to be noticed only at the next
        // tick, up to 500 ms late, and the new pass's sound was rebuilt that
        // much late: here the wrap comes at context 16.3 s, was seen at
        // 16.5 s, and media 0.30 to 0.43 s of the new pass was lost. The
        // feed now wakes at the clip's end to look for the wrap (weak point
        // 5, _wrapDeadline). Found in the review of weak point 4, where a
        // return used to move the pump's phase off the existing loop
        // scenarios' ticks.
        name: 'loop-wrap-between-ticks',
        what: 'a 15.8 s clip that loops, its wrap between two pump ticks: the sound must come back round with the picture',
        runS: 20,
        loop: true, duration: 15.8,
    },
    {
        // The wake at a looping clip's end (_wrapDeadline) is armed from the
        // time left to the end, so while the element waits for data just
        // before its end, not paused, its clock still, the time left stays
        // tiny and the wake used to be armed again at every pass: the pump
        // ran at 20 to 90 Hz instead of its 2 Hz tick for as long as the
        // element waited (review of weak point 5, 188 extra pumps in a 3 s
        // wait 5 ms before the end). The check counts the pumps that are not
        // the timer's tick (run.mjs, pumpLog) while the element waits, from
        // 0.1 s after its 'waiting' event: the feed has nothing to do then
        // that cannot wait for the tick, so at most one a second is
        // allowed. The sound must stop while the picture holds still and
        // come back with it.
        name: 'loop-stall-before-wrap',
        what: 'a 16 s clip that loops, the element waits for data for 3 s just before its end: the pump keeps to its tick, the sound comes back round',
        runS: 23,
        loop: true, duration: 16,
        actions: [{ at: 15.97, stallFor: 3 }],
        check: ({ pumpLog, timeline }) => {
            const i = timeline.findIndex(s => s.reason === 'stall');
            if (i < 1) return ['the element never waited'];
            const from = timeline[i - 1].toMs / 1000 + 0.1, to = timeline[i].fromMs / 1000;
            const n = pumpLog.filter(t => t >= from && t < to).length;
            const most = Math.floor(to - from);
            return n > most ? [n + ' pumps besides the tick while the element waited ' + (to - from).toFixed(1) + ' s, where at most ' + most + ' are allowed'] : [];
        },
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
        // judged by the manifest's placement, which the feed follows: the
        // container places this path 312 samples earlier (see
        // duration-container-time), and this keeps every other fault visible
        name: 'duration-addressing',
        what: 'the same stream addressed by @duration instead of a SegmentTimeline',
        runS: 20,
        addressing: 'duration',
        placement: 'manifest',
    },
    {
        name: 'duration-loop-wrap',
        what: 'a looping @duration clip',
        runS: 23,
        addressing: 'duration',
        placement: 'manifest',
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
        // The audio init segment cannot be read (WASM route): no chunk of
        // the stream can be decoded, and downloading the chunks again does
        // not help. The backend reports it as an unreadable init (err.init),
        // the feed gives each chunk up at its first decode, and the strikes
        // hand the sound over to the element. Before, each chunk was decoded
        // twice, the init being taken for a decoder fault.
        name: 'damaged-init',
        what: 'the audio init segment is garbage: the feed must hand over to the element audio, without downloading segments again',
        runS: 20,
        plan: () => (p) => (p === 'init-stream1.m4s' ? garbage() : null),
        degradeWithinS: 12,
        check: ({ fetchLog, decodeLog }) => {
            const p = [];
            const again = fetchLog.filter(f => segOf(f.path) != null && /[?&]refetch=/.test(f.query || '')).length;
            const counts = new Map();
            for (const f of fetchLog) { const n = segOf(f.path); if (n != null) counts.set(n, (counts.get(n) || 0) + 1); }
            const twice = [...counts.values()].filter(c => c > 1).length;
            if (again || twice) p.push(twice + ' segments were downloaded more than once');
            const segs = new Map();
            for (const d of decodeLog) if (d.seg != null) segs.set(d.seg, (segs.get(d.seg) || 0) + 1);
            const re = [...segs.values()].filter(c => c > 1).length;
            if (re) p.push(re + ' segments were decoded more than once with an init that cannot be read');
            return p;
        },
    },
    {
        // Garbage on the first two requests, so the download again brings
        // the same bytes and the segment is given up on the first pass; the
        // pass after the wrap fetches it again and must play it.
        name: 'damaged-once-loop',
        what: 'segment 4 is garbage on its first two fetches, 16 s loop: lost on the first pass only',
        runS: 36,
        loop: true, duration: 16,
        plan: () => only({ 4: (a) => (a <= 2 ? garbage() : { ms: 40 }) })(),
        coldAfterHole: true,
        holes: (fx) => [[...span(fx, 4), 16.5]],
    },
    {
        // As damaged-once-loop: garbage twice, so it is lost the first time.
        name: 'damaged-once-seek-back',
        what: 'segment 5 is garbage on its first two fetches, then a seek from 13 s back to 5 s: it plays the second time',
        runS: 22,
        actions: [{ at: 13, seek: 5 }],
        plan: () => only({ 5: (a) => (a <= 2 ? garbage() : { ms: 40 }) })(),
        coldAfterHole: true,
        holes: (fx) => [[...span(fx, 5), 12]],
    },
    {
        name: 'chromium-damaged-seek-back',
        what: 'the Chromium route, segment 5 garbage, seek from 12 s back to 6 s',
        runS: 22,
        native: true,
        actions: [{ at: 12, seek: 6 }],
        plan: only({ 5: garbage }),
        coldAfterHole: true,
        holes: (fx) => [span(fx, 5)],
    },
    {
        name: 'two-damaged',
        what: 'segments 5 and 6 are garbage: only their 4 s are lost',
        runS: 20,
        plan: only({ 5: garbage, 6: garbage }),
        coldAfterHole: true,
        holes: (fx) => [[fx.segs[4].t, fx.segs[5].t + fx.segs[5].d]],
    },
    {
        name: 'two-lost',
        what: 'segments 5 and 6 never answer: only their 4 s are lost',
        runS: 20,
        plan: only({ 5: () => ({ hang: true }), 6: () => ({ hang: true }) }),
        coldAfterHole: true,
        holes: (fx) => [[fx.segs[4].t, fx.segs[5].t + fx.segs[5].d]],
    },
    {
        name: 'lost-then-too-late',
        what: 'segment 5 never answers and segment 6 arrives after it was due: segment 7 must play',
        runS: 20,
        plan: (fx) => only({ 5: () => ({ hang: true }), 6: () => ({ ms: (fx.segs[5].t + 0.5 + 0.5) * 1000 }) })(),
        coldAfterHole: true,
        holes: (fx) => [[fx.segs[4].t, fx.segs[5].t + fx.segs[5].d]],
    },
    {
        name: 'lost-then-retry',
        what: 'segment 5 never answers, segment 6 fails once (503 after 3 s) and then arrives',
        runS: 20,
        plan: () => only({ 5: () => ({ hang: true }), 6: (a) => (a === 1 ? { status: 503, ms: 3000 } : { ms: 200 }) })(),
        coldAfterHole: true,
        holes: (fx) => [span(fx, 5)],
    },
    {
        name: 'lost-seek-back',
        what: 'segment 5 never answers; a seek from 11 s back to 3 s',
        runS: 22,
        actions: [{ at: 11, seek: 3 }],
        plan: only({ 5: () => ({ hang: true }) }),
        coldAfterHole: true,
        holes: (fx) => [span(fx, 5)],
    },
    {
        // OPEN: the start rule (3.5 s decoded in a row) holds the sound back
        // for 12 s on a device this slow, because its lead grows only 0.25 s
        // a second; starting with one chunk's decode time in hand would play
        // from about 6 s with nothing lost. Which rule to keep is not decided.
        name: 'slow-decode-late',
        open: 'the start rule on a slow device: not decided',
        bound: { kinds: { 'late start': { n: 1, ms: 3720 }, silent: { n: 7, ms: 540 }, wrong: { n: 1, ms: 10 }, quiet: { n: 1, ms: 10 } } },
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
    // ---- added for weak point 6 (2026-12-11) ----
    {
        name: 'bursts-baseline',
        what: 'the bursts clip (every segment starts on an onset after silence), nothing in the way',
        runS: 20,
        signal: 'bursts',
    },
    {
        // Segment 6 starts on an onset after silence and is decoded cold. On
        // this clip a cold decode differs from the warm one by more than the
        // judge's tolerance for the first 150 to 160 ms (run.mjs prints how
        // much louder its first 40 ms are at every build), so the judge allows
        // silence and then a fade-in of the right sound there, and nothing
        // else. Measured with --feed on patched copies of the feed: an 80 ms
        // fade over the cold output with nothing silenced (hoast360 a3962cb)
        // is loud in two 10 ms windows; 80 ms silenced and an 80 ms fade
        // (14a0ccc) is quiet and wrong for 40 ms from 100 ms in; no silence
        // and a 200 ms fade, quiet for 130 ms; nothing silenced and no fade,
        // loud for 70 ms. Silencing 200 ms, the measured discard of
        // WasmOpusBackend.js COLD_DISCARD_SMP, and fading in over 10 ms
        // passes, on both routes.
        name: 'bursts-never-arrives',
        what: 'bursts clip, segment 5 never answers: segment 6 is decoded cold and starts on an onset',
        runS: 20,
        signal: 'bursts',
        coldAfterHole: true,
        plan: only({ 5: () => ({ hang: true }) }),
        holes: (fx) => [span(fx, 5)],
    },
    {
        name: 'bursts-damaged',
        what: 'bursts clip, segment 5 is garbage: segment 6 is decoded cold and starts on an onset',
        runS: 20,
        signal: 'bursts',
        coldAfterHole: true,
        plan: only({ 5: garbage }),
        holes: (fx) => [span(fx, 5)],
    },
    {
        name: 'bursts-chromium-damaged',
        what: 'bursts clip on the Chromium route, segment 5 is garbage',
        runS: 20,
        signal: 'bursts',
        native: true,
        coldAfterHole: true,
        plan: only({ 5: garbage }),
        holes: (fx) => [span(fx, 5)],
    },
    {
        // decodeAudioData can decode a file up to damage in its last segment
        // and return what it has without failing. Every decode that ends with
        // segment 5 here stops 0.8 s short. A pair decode short like that
        // must not be taken: tail-anchored, it plays the end of segment 4 in
        // segment 5's slot. The feed then decodes segment 5 alone (cold, so
        // its front is silenced and faded in after the first span), places
        // what that returns by its front, and leaves the missing tail
        // silent. Before the check counted the containers' samples, a pair
        // up to half a segment short was taken (review of the fixes,
        // 2026-12-10, "the short-pair check accepts up to half a segment
        // missing").
        name: 'chromium-pair-stops-short',
        what: 'Chromium route, every decode ending with segment 5 stops 0.8 s short: only its last 0.8 s and a cold front may be lost',
        runS: 20,
        native: true,
        coldAfterHole: true,
        decodeShort: (n) => (n === 5 ? 0.8 : 0),
        holes: (fx) => [[fx.segs[4].t + fx.segs[4].d - 0.8, fx.segs[4].t + fx.segs[4].d]],
        // segment 5 is decoded cold, and nothing before it is lost
        coldFrom: (fx) => [fx.segs[4].t],
    },
    {
        // A decodeAudioData that applies both the dOps pre-skip and the
        // edit list's media_time trims 312 samples more from the front of
        // every decode than one that applies either. Placement does not
        // care: a pair is placed by its tail. But the check that a pair
        // decode holds all its samples (_fewestDecodedSmp) was exact to one
        // sample, so every pair was refused and every chunk decoded alone,
        // cold, its front silenced (review of weak point 5, 2026-12-11:
        // Chrome 157 returns exactly one sample over that floor). Nothing
        // is lost here, and nothing may be.
        name: 'chromium-decoder-trims-twice',
        what: 'Chromium route, every decode trims 312 samples more at its front than the pre-skip: no sound may be lost',
        runS: 16,
        native: true,
        decodeTrimsMore: 312,
    },
    {
        // The same short decode with no predecessor in front of it (segment
        // 4 is garbage): what it returns is segment 5's front and belongs
        // there. It used to be placed late by the whole shortfall, taken for
        // a pre-skip lost at the front (review of the fixes, 2026-12-10, "a
        // cold decode cut short at its tail is placed late").
        name: 'chromium-cold-decode-stops-short',
        what: 'Chromium route, segment 4 is garbage and every decode ending with segment 5 stops 0.8 s short: only those may be lost',
        runS: 20,
        native: true,
        coldAfterHole: true,
        plan: only({ 4: garbage }),
        decodeShort: (n) => (n === 5 ? 0.8 : 0),
        holes: (fx) => [span(fx, 4), [fx.segs[4].t + fx.segs[4].d - 0.8, fx.segs[4].t + fx.segs[4].d]],
    },
    {
        // Nothing is lost here, so nothing may be decoded cold where it is
        // heard: the segment before the target is to be had, and the target's
        // segment must be decoded with it in front, the backend pre-rolling
        // on its last packets (RFC 7845 section 4.6, pre-roll before a seek
        // target; the feed fetches the segment before any target within
        // 0.5 s of a segment's start). Here the segment before answers first,
        // as every request here completes in the order it was issued; the
        // scenarios after this one answer it later or never. Segment 16 starts at
        // 29.9935 s (the first segment is 312 samples of pre-skip short of
        // 2 s), so 30.01 s is 16.5 ms into it, inside the 210 ms a cold decode
        // silences and fades in. The seek is from beyond the decode horizon,
        // so nothing there is decoded yet, and the picture takes 1 s to
        // settle, as a seek waiting for video does, so the audio is ready
        // when the picture moves on from the target. The sound after a seek
        // is judged leniently, so the check reads the feed's own count of
        // cold chunks started inside that front. Measured on a copy of the
        // feed that fetches and decodes nothing behind the playhead: the
        // check fails, and the sound is loud, wrong and quiet after the
        // target. With a 0.2 to 0.7 s settle that copy passes too, because
        // the sound then starts after the cold front has gone by.
        name: 'bursts-seek-to-segment-start',
        what: 'bursts clip, seek from 3 s to 16.5 ms after a segment starts, 1 s to settle: that segment is decoded with the one before it in front',
        runS: 9,
        signal: 'bursts',
        actions: [{ at: 3, seek: 30.01, settleMs: 1000 }],
        check: ({ counters }) => (counters.coldFronts ? ['a cold chunk was played from inside its discarded front ' + counters.coldFronts + ' time(s)'] : []),
    },
    {
        // The same seek, with the segment before the target answering after
        // it (840 ms against 40 ms; found by the review of weak point 2).
        // Requests do not complete in the order they were issued on a real
        // network, and the target landing first must not be played from
        // inside its cold decode's discarded front while its predecessor is
        // on the way. Here the picture moves on 0.5 s after the target
        // lands, and the start waits until the front has gone past it.
        // Measured on hoast360 523ed31: the target started 96.5 ms in, inside
        // the front, and the sound ran about 70 ms ahead of the picture
        // (loud, wrong and shifted windows for seconds after), because the
        // run was anchored 70 ms before the held picture moved on.
        name: 'bursts-seek-slow-predecessor',
        what: 'bursts clip, the same seek, the segment before the target answering 800 ms after it: the target still waits for it',
        runS: 9,
        signal: 'bursts',
        plan: only({ 15: () => ({ ms: 840 }) }),
        actions: [{ at: 3, seek: 30.01, settleMs: 1000 }],
        check: ({ counters }) => (counters.coldFronts ? ['a cold chunk was played from inside its discarded front ' + counters.coldFronts + ' time(s)'] : []),
    },
    {
        // The same, with the picture held 1.6 s by the seek, so the segment
        // before the target lands while the picture still waits. The start
        // is held until the target can be decoded warm or the picture has
        // moved past its discarded front, whichever comes first (in this
        // model the second: the feed counts a picture held 0.9 s as a stall
        // and decodes nothing more until it moves). Measured on hoast360
        // 523ed31: played twice from inside a discarded front, and sound
        // while the picture was stopped (110 and 40 ms).
        name: 'bursts-seek-slow-predecessor-long-settle',
        what: 'bursts clip, the same seek held 1.6 s, the segment before the target landing during the hold: no discarded front is played',
        runS: 9,
        signal: 'bursts',
        plan: only({ 15: () => ({ ms: 840 }) }),
        actions: [{ at: 3, seek: 30.01, settleMs: 1600 }],
        check: ({ counters }) => (counters.coldFronts ? ['a cold chunk was played from inside its discarded front ' + counters.coldFronts + ' time(s)'] : []),
    },
    {
        // The same seek with the segment before the target never answering:
        // the wait for it is bounded, so the sound still comes back within
        // the seek limit, from the target decoded cold. Measured on hoast360
        // 523ed31: the same faults as with the slow predecessor.
        name: 'bursts-seek-lost-predecessor',
        what: 'bursts clip, the same seek, the segment before the target never answering: the sound comes back without it',
        runS: 9,
        signal: 'bursts',
        plan: only({ 15: () => ({ hang: true }) }),
        actions: [{ at: 3, seek: 30.01, settleMs: 1000 }],
    },
    {
        // The first decode of segment 6 fails in the decoder, not in the
        // bytes (an abstract decoder fault, see run.mjs). Segment 5 is good,
        // so the retry must decode segment 6 after it again, pre-rolling on
        // it as the backend does after any failure: tried alone, as any failed
        // decode with a predecessor once was, it would start cold and lose
        // its front where nothing is lost. Measured on a copy of the feed
        // that still retries every such failure alone: silent for 200 ms
        // where segment 6 starts, then a fade, and the check fails.
        name: 'bursts-decoder-hiccup',
        what: 'bursts clip, the decoder fails once on segment 6 with good bytes: it is decoded again after segment 5, and nothing is lost',
        runS: 16,
        signal: 'bursts',
        decodeFault: (n, attempt) => n === 6 && attempt === 1,
        check: ({ counters }) => (counters.coldFronts ? ['a cold chunk was played from inside its discarded front ' + counters.coldFronts + ' time(s)'] : []),
    },
    // ---- added for weak point 3 (2026-12-11): damaged audio is downloaded
    // again, never decoded again from the same bytes (SegmentAudioFeed.js
    // _refetch). run.mjs checks in every scenario that bytes which failed to
    // decode are never decoded again. ----
    {
        name: 'damaged-once-refetched',
        what: 'segment 6 is garbage on its first fetch only: downloaded again at once, it plays whole',
        runS: 20,
        plan: () => only({ 6: (a) => (a === 1 ? garbage() : { ms: 40 }) })(),
        check: refetchCheck(6, 2, []),
    },
    {
        // dash.js loads the audio on this route, and the feed downloads the
        // damaged segment again itself, from the URL dash.js's request
        // carries.
        name: 'chromium-damaged-once-refetched',
        what: 'the Chromium route, segment 6 garbage when dash.js loads it: the feed downloads it again and it plays whole',
        runS: 20,
        native: true,
        plan: () => only({ 6: (a) => (a === 1 ? garbage() : { ms: 40 }) })(),
        check: refetchCheck(6, 2, []),
    },
    {
        // A damaged copy out of a shared cache (the response carries Age,
        // RFC 9111 sections 4 and 5.1): the same URL may bring the same
        // stored copy, so the download again goes past the cache with a
        // query of its own, and the origin's good copy plays.
        name: 'cached-damaged-once',
        what: 'segment 6 comes damaged out of a CDN cache (Age header) and good from the origin: the download again goes past the cache',
        runS: 20,
        plan: () => only({ 6: (a, url) => (/[?&]refetch=/.test(url) ? { ms: 40 } : { ...garbage(), headers: { age: '120' } }) })(),
        check: refetchCheck(6, 2, [2]),
    },
    {
        // The same, with the origin's copy damaged too: one download past
        // the cache brings the same bytes, and the segment is given up.
        name: 'cached-damaged-always',
        what: 'segment 6 is damaged in the CDN cache and at the origin: one download past the cache, then given up',
        runS: 20,
        plan: () => only({ 6: (a, url) => (/[?&]refetch=/.test(url) ? garbage() : { ...garbage(), headers: { age: '120' } }) })(),
        coldAfterHole: true,
        holes: (fx) => [span(fx, 6)],
        check: refetchCheck(6, 2, [2]),
    },
    {
        // Different garbage on every request (a path that corrupts each
        // transfer anew): new bytes each time, so each is decoded, and the
        // downloads stop at the bound (REFETCH_MAX, 2 after the first).
        name: 'damaged-differently-each-time',
        what: 'segment 5 is different garbage on every fetch: at most two downloads after the first, then a hole',
        runS: 20,
        plan: () => only({ 5: (a) => garbageOf(50 + a) })(),
        coldAfterHole: true,
        holes: (fx) => [span(fx, 5)],
        check: refetchCheck(5, 3, []),
    },
    {
        // Damage that parses: every packet of segment 5 is refused by
        // libopus only when it is decoded (run.mjs refusedCopy), as a
        // payload damaged in transit is. Segment 6, queued behind it with
        // it as its predecessor, is decoded without it (the backend does not
        // pre-roll on bytes that have failed).
        name: 'refused-packets',
        what: 'every packet of segment 5 is refused by the decoder: its 2 s are lost, and nothing else may be',
        runS: 20,
        plan: (fx) => only({ 5: () => fx.refused(5) })(),
        coldAfterHole: true,
        holes: (fx) => [span(fx, 5)],
        check: refetchCheck(5, 2, []),
    },
    {
        // THE REVIEW'S SLOW DEVICE (weak point 3): one decode takes 1 s, and
        // segment 5 is damaged near the start. The review measured first
        // sound 26.5 s after the play with garbage there, against 12.3 s
        // with nothing damaged, as three decodes of the same bytes held a
        // decoder that barely outpaces playback. In this harness a segment
        // that does not parse costs no decoder time (run.mjs), so the
        // damage here is refused packets, which cost a whole decode (the
        // harness charged a whole decode for any failure when the review
        // was made, and with that charge hoast360 6a11973 gives 24.52 s
        // here, close to the review). On hoast360 6a11973: first sound
        // 12.54 s, and segment 5's bytes decoded again after they failed.
        // Now 7.01 s (the start rule starts the run before a chunk that has
        // failed for good). Nothing damaged on this device: 12.32 s, so the
        // limit is that.
        name: 'damaged-slow-device',
        what: 'a slow device (decode 1 s), every packet of segment 5 refused: the sound starts no later than with nothing damaged, and only segment 5 is lost',
        runS: 24,
        decodeMs: 1000,
        startLimitS: 12.4,
        plan: (fx) => only({ 5: () => fx.refused(5) })(),
        coldAfterHole: true,
        holes: (fx) => [span(fx, 5)],
    },
    {
        // The same with the damage gone on the download again. On hoast360
        // 6a11973: first sound 12.54 s, the same bytes decoded again after
        // they failed. Now 10.20 s and nothing lost. Two changes were needed besides the
        // download: the backend does not pre-roll a chunk on a predecessor
        // whose bytes have failed (without it: first sound 18.33 s), and
        // before a run starts no chunk is decoded that will have ended
        // before its decode can land (without it: the run goes silent four
        // times, 1.1 s in all, as the decoder spends its time on chunks the
        // playhead has passed).
        name: 'damaged-once-slow-device',
        what: 'a slow device (decode 1 s), segment 5 refused on its first fetch only: downloaded again, nothing is lost and the start is no later',
        runS: 24,
        decodeMs: 1000,
        startLimitS: 12.4,
        plan: (fx) => only({ 5: (a) => (a === 1 ? fx.refused(5) : { ms: 40 }) })(),
    },
    {
        // A slightly faster device (decode 0.7 s) where the damage lands
        // once a run is playing. While segment 5 is downloaded again, the
        // two decode slots went to segments 6 and 7, and segment 5's decode
        // came after its place: lost in part (silent 160 ms and 180 ms, a
        // wrong 10 ms). The chunk being downloaded keeps a slot now
        // (SegmentAudioFeed.js _ensureDecoded).
        name: 'damaged-once-slow-device-playing',
        what: 'a slow device (decode 0.7 s), segment 5 refused on its first fetch only, with the sound already playing: downloaded again, nothing is lost',
        runS: 26,
        decodeMs: 700,
        startLimitS: 4.2,
        plan: (fx) => only({ 5: (a) => (a === 1 ? fx.refused(5) : { ms: 40 }) })(),
    },
    {
        // The Chromium route on a slow device (decodeAudioData 0.6 s per
        // pair): segment 5 garbage when dash.js loads it, downloaded again
        // by the feed.
        name: 'chromium-damaged-once-slow-device',
        what: 'the Chromium route, decode 0.6 s, segment 5 garbage on its first fetch only: downloaded again, nothing is lost and the start is no later',
        runS: 24,
        native: true,
        decodeMs: 600,
        startLimitS: 1.9,
        plan: () => only({ 5: (a) => (a === 1 ? garbage() : { ms: 40 }) })(),
    },
    {
        // The same at 1 s per decode, where the decoder barely outpaces
        // playback. decodeAudioData decodes a pair, the chunk with its
        // predecessor in front, and its failure does not say which of the
        // two was damaged: segment 6's pair, queued behind segment 5's,
        // fails too and is decoded again alone, and with one decoder at
        // 1 s a decode the decoder spends again is a decode a later
        // chunk misses. About 1.2 s is lost around segment 5. The bound was
        // measured on the hoast360 working tree that adds the download
        // again (weak point 3, 2026-12-11).
        name: 'chromium-damaged-once-slower-device',
        what: 'the Chromium route, decode 1 s, segment 5 garbage on its first fetch only',
        runS: 24,
        native: true,
        decodeMs: 1000,
        startLimitS: 4.1,
        plan: () => only({ 5: (a) => (a === 1 ? garbage() : { ms: 40 }) })(),
        xfail: { wp: 3, why: 'decodeAudioData does not say which chunk of a pair was damaged, so a slow decoder spends decodes on the successor too' },
        bound: { kinds: { quiet: { n: 3, ms: 10 }, silent: { n: 3, ms: 490 } } },
    },
    {
        // For 10 s after an encoder restart strikes are not counted
        // (_strike). A chunk given up stays given up through that guard;
        // it was decoded again on every pump instead, about 25 failed
        // decodes of one segment in the review's trace (weak point 3).
        // The guard is armed by hand here (run.mjs, restartGuard).
        name: 'restart-guard-damaged',
        what: 'segment 3 is garbage just after an encoder restart: it is downloaded once more and given up, not decoded again and again',
        runS: 16,
        restartGuard: true,
        plan: only({ 3: garbage }),
        coldAfterHole: true,
        holes: (fx) => [span(fx, 3)],
        check: ({ counters, fetchLog }) => [
            ...(counters.decodeFails > 1 ? [counters.decodeFails + ' failed decodes, where one was expected'] : []),
            ...refetchCheck(3, 2, [])({ fetchLog })],
    },
    {
        // The same guard with the decoder failing on segment 3's good bytes
        // every time: decoded once more (it may be the decoder's passing
        // fault), then given up.
        name: 'restart-guard-decoder-fault',
        what: 'the decoder fails on segment 3 every time, just after an encoder restart: two decodes, then a hole',
        runS: 16,
        restartGuard: true,
        decodeFault: (n) => n === 3,
        coldAfterHole: true,
        holes: (fx) => [span(fx, 3)],
        check: ({ decodeLog }) => {
            const n = decodeLog.filter(d => d.seg === 3).length;
            return n > 2 ? ['segment 3 was decoded ' + n + ' times, where two were expected'] : [];
        },
    },
    {
        // A decoder worker that dies never answers. The backend bounds each
        // decode (DECODE_TIMEOUT_MS, 10 s), drops the decoder and builds a
        // new one; the feed decodes the segment once more, but by then its
        // place has passed, so segment 6 is lost and the rest plays. On
        // hoast360 6a11973 the sound stops at segment 6 and never comes
        // back.
        name: 'decoder-hangs',
        what: 'the decoder never answers on segment 6: the backend gives it up after 10 s, and only segment 6 is lost',
        runS: 34,
        decodeHang: (n, a) => n === 6 && a === 1,
        holes: (fx) => [span(fx, 6)],
        coldAfterHole: true,
    },
    {
        // The same on the Chromium route: decodeAudioData never settles on
        // segment 6's decode. Nothing bounded that call, so the chunk stayed
        // a first decode in flight for ever, the junction waited for it
        // (_decodePendingAt), and the rest of the stream was silent (review
        // of weak point 3: silent from media 14 s to the end on hoast360
        // 6a11973 and 0cb7b35). The feed bounds it now
        // (NATIVE_DECODE_TIMEOUT_MS, 10 s) and takes the timeout as a
        // decoder fault: segment 6 is lost, the rest plays.
        name: 'chromium-decoder-hangs',
        what: 'the Chromium route, decodeAudioData never answers on segment 6: the feed gives it up after 10 s, and only segment 6 is lost',
        runS: 34,
        native: true,
        decodeHang: (n, a) => n === 6 && a === 1,
        holes: (fx) => [span(fx, 6)],
        coldAfterHole: true,
    },
    {
        // Two adjacent segments damaged on their first fetch only, as
        // refused packets (they parse, so segment 6's decode reaches the
        // decoder). Segment 6, decoded without segment 5's failed bytes,
        // fails on its own bytes after segment 5 has been downloaded again.
        // That failure is segment 6's own, and its bytes are downloaded
        // again; they were decoded a second time instead, because segment
        // 5's bytes had been replaced meanwhile and the feed took the
        // failure for one it could not attribute (review of weak point 3,
        // on hoast360 0cb7b35). run.mjs's check catches that decode.
        name: 'two-damaged-once-adjacent',
        what: 'segments 5 and 6 are refused on their first fetch only: each is downloaded again once, nothing is lost, and neither is decoded again from bytes that failed',
        runS: 22,
        plan: (fx) => only({ 5: (a) => (a === 1 ? fx.refused(5) : { ms: 40 }), 6: (a) => (a === 1 ? fx.refused(6) : { ms: 40 }) })(),
        check: ({ fetchLog }) => [...refetchCheck(5, 2, [])({ fetchLog }), ...refetchCheck(6, 2, [])({ fetchLog })],
    },
    {
        // The same on a slow device (decode 0.7 s), where the wasted decode
        // of segment 6's failed bytes cost sound: quiet 10 ms and silent
        // 50 ms at media 12.5 s on hoast360 0cb7b35 (review of weak point 3).
        name: 'two-damaged-once-adjacent-slow-device',
        what: 'a slow device (decode 0.7 s), segments 5 and 6 refused on their first fetch only: nothing is lost',
        runS: 26,
        decodeMs: 700,
        startLimitS: 4.2,
        plan: (fx) => only({ 5: (a) => (a === 1 ? fx.refused(5) : { ms: 40 }), 6: (a) => (a === 1 ? fx.refused(6) : { ms: 40 }) })(),
        check: ({ fetchLog }) => [...refetchCheck(5, 2, [])({ fetchLog }), ...refetchCheck(6, 2, [])({ fetchLog })],
    },
    {
        // Segments 3 and 4 refused on their first fetch, before the start,
        // on a device decoding in 0.7 s. Segment 5, asked for with segment
        // 4's failed bytes in front, is decoded without them at once
        // (prevUsed false) and stored cold. Segment 4's new bytes land in
        // time, but segment 5 is then too close to playing for a warm
        // decode again while no start is near (_ensureDecoded), the decoder
        // goes on to segments 6 and 7, and the warm decode is asked only as
        // the start comes, too late: the start plays segment 5's cold front.
        // On hoast360 0cb7b35 the sound was clean (start 8.20 s), but only
        // because segment 4's failed bytes were decoded a second time, which
        // delayed segment 5's first decode until segment 4's new bytes were
        // in. A backend that refuses at once instead of decoding the
        // successor cold fixes this case and breaks two others (notes,
        // scratch/weak-points/3-retry.md), so it is left marked. Bound
        // measured on hoast360 e6eb177.
        name: 'two-damaged-once-before-start-slow-device',
        what: 'a slow device (decode 0.7 s), segments 3 and 4 refused on their first fetch only, before the sound starts',
        runS: 26,
        decodeMs: 700,
        startLimitS: 8.3,
        plan: (fx) => only({ 3: (a) => (a === 1 ? fx.refused(3) : { ms: 40 }), 4: (a) => (a === 1 ? fx.refused(4) : { ms: 40 }) })(),
        check: ({ fetchLog }) => [...refetchCheck(3, 2, [])({ fetchLog }), ...refetchCheck(4, 2, [])({ fetchLog })],
        xfail: { wp: 3, why: 'a successor decoded cold at once behind a predecessor whose bytes failed is not decoded warm again before a start that plays its front' },
        bound: { kinds: { silent: { n: 1, ms: 60 }, quiet: { n: 1, ms: 10 }, wrong: { n: 1, ms: 10 } } },
    },
    {
        // The feed places each segment by the manifest (tail-anchoring); the
        // @duration grid starts segment k at exactly (k - 1) x 2 s, while the
        // container (tfdt and the edit list) starts it 312 samples (6.5 ms)
        // earlier. The test's reference used to share the feed's rule and
        // could not see this.
        name: 'duration-container-time',
        what: 'the @duration clip judged by where its own container puts each sample',
        runS: 20,
        addressing: 'duration',
        xfail: { wp: 6, why: 'the feed places audio by the manifest grid, 6.5 ms later than the container does' },
        bound: { kinds: { silent: { n: 13, ms: 10 }, shifted: { n: 87, ms: 490 } } },
    },
    // The three contention scenarios catch a start rule cut far too short:
    // with MIN_START_AHEAD_S at 0.3 s each of them runs dry at the end of
    // the first segment, at 1.2 s and at the shipped 3.5 s all three pass
    // (measured on hoast360 14a0ccc copies). In this model contention only
    // breaks a start when decodes are slow as well; long tasks or late
    // callbacks with a fast decode passed even at 0.3 s. None of them can
    // tell 1.2 s from 3.5 s, the question of the 2026-08-26 sweep.
    {
        name: 'main-thread-long-tasks',
        what: 'a busy main thread: 0.7 s long tasks every second, on a device whose decode takes 0.5 s',
        runS: 20,
        startLimitS: 4.5,
        decodeMs: 500,
        mainThread: { tasks: longTasks(0.5, 20, 1, 0.7) },
    },
    {
        name: 'main-thread-late',
        what: 'every timer, fetch and decode callback runs 600 ms late, on a device whose decode takes 0.4 s',
        runS: 20,
        startLimitS: 4.5,
        decodeMs: 400,
        mainThread: { lateMs: 600 },
    },
    {
        name: 'slow-device-busy',
        what: 'a slow device (decode 0.6 s) whose main thread runs 400 ms long tasks every second',
        runS: 22,
        startLimitS: 6,
        decodeMs: 600,
        mainThread: { tasks: longTasks(0.5, 22, 1, 0.4) },
    },
    {
        name: 'live-join-and-slide',
        what: 'a live stream joined 30 s behind the edge; the 20-segment window slides under it for 40 s',
        runS: 40,
        live: { onAirS: 40, delayS: 30, windowSegs: 20 },
        check: ({ counters, mpdLog }) => {
            const p = [];
            if (counters.epochBumps) p.push('the window slid and the feed took it for a restart (' + counters.epochBumps + ' epoch bumps)');
            const starts = new Set(mpdLog.map(m => m.audioStart));
            if (starts.size < 3) p.push('the manifest was read with ' + starts.size + ' window start(s); the slide was not exercised');
            return p;
        },
    },
    {
        // Three causes, each confirmed on a patched copy (all three together
        // make it pass): a video init clears the manifest snapshot before the
        // re-read, so the rebase test never sees the old one and the epoch
        // does not change; chunks of the old run at the same media times are
        // still decoded and scheduled, and make the junction jump a false
        // hole; and the manifest is re-read at most every 5 s although it
        // declares minimumUpdatePeriod PT2S, which is too slow for a picture
        // 6 s behind the new edge.
        name: 'live-restart-seek',
        what: 'the encoder restarts at 15 s; 6 s later the picture seeks to the new timeline and dash.js loads its video init',
        runS: 32,
        live: { onAirS: 40, delayS: 30, windowSegs: 20, restartAtS: 15, rejoinAfterS: 6, rejoin: 'seek', rejoinTo: 0, videoInit: true },
        xfail: { wp: 'new', why: 'no epoch change on a restart, old-run chunks played on the new timeline, manifest re-read too rarely' },
        bound: { kinds: { quiet: { n: 6, ms: 230 }, silent: { n: 8, ms: 540 }, wrong: { n: 7, ms: 70 }, shifted: { n: 25, ms: 40 }, loud: { n: 4, ms: 170, over: 15.03 } }, cleanBeforeS: 21 },
    },
    {
        name: 'live-restart-reanchor',
        what: 'the encoder restarts at 15 s; 6 s later the source is re-attached in place (no seek events, the page calls reanchor)',
        runS: 32,
        live: { onAirS: 40, delayS: 30, windowSegs: 20, restartAtS: 15, rejoinAfterS: 6, rejoin: 'jump', rejoinTo: 0, reanchor: true, videoInit: true },
        xfail: { wp: 'new', why: 'as live-restart-seek, and a further 0.6 s of wrong or missing sound just after the jump' },
        bound: { kinds: { silent: { n: 10, ms: 540 }, wrong: { n: 8, ms: 70 }, quiet: { n: 6, ms: 230 }, shifted: { n: 25, ms: 40 }, loud: { n: 4, ms: 170, over: 15.03 } }, cleanBeforeS: 21 },
    },
    {
        // Whether dash.js delivers a new video init after an encoder restart
        // is not known here. Without one the feed keeps the old run's
        // snapshot and re-reads the manifest only when the playhead nears
        // that snapshot's end, which a playhead moved back to 0 never does.
        name: 'live-restart-no-init',
        open: 'whether the feed must notice a restart without a video init: depends on dash.js',
        bound: { kinds: { 'late start': { n: 1, ms: 7060 }, silent: { n: 13, ms: 540 }, loud: { n: 4, ms: 170, over: 15.03 }, wrong: { n: 6, ms: 70 }, shifted: { n: 21, ms: 40 }, quiet: { n: 3, ms: 230 } }, cleanBeforeS: 21 },
        what: 'the encoder restarts at 15 s; 6 s later the picture seeks to the new timeline, with no new video init',
        runS: 32,
        live: { onAirS: 40, delayS: 30, windowSegs: 20, restartAtS: 15, rejoinAfterS: 6, rejoin: 'seek', rejoinTo: 0 },
    },
    // ---- the way back from the element's audio (weak point 4) ----
    {
        // Three segments given up in a row open the breaker, while the
        // sound before them is still scheduled; the first probe decodes a
        // segment ahead of the playhead, so the feed goes on with nothing
        // handed over, and the damaged span is a hole like any other.
        name: 'outage-inside-buffer',
        what: 'segments 6 to 9 (10 to 18 s) are damaged at the origin: the feed stops, probes while its sound plays on, and goes on with only the damaged span lost',
        runS: 30,
        plan: () => only({ 6: () => garbageOf(6), 7: () => garbageOf(7), 8: () => garbageOf(8), 9: () => garbageOf(9) })(),
        coldAfterHole: true,
        holes: (fx) => [[span(fx, 6)[0], span(fx, 9)[1]]],
        check: outageCheck({ handovers: 0, recoveries: 0, minProbes: 1, maxProbes: 2 }),
    },
    {
        // Longer than the sound in hand: the sound goes to the element
        // path at the end of what was scheduled before the damage (on this
        // route silent, as on Safari), the probes fail while the damage
        // lasts, and the first one after it brings the sound back.
        name: 'outage-then-back',
        what: 'segments 6 to 15 (10 to 30 s) are damaged at the origin: the feed hands over where its sound runs out, probes, and takes the sound back',
        runS: 40,
        plan: () => (p) => { const n = segOf(p); return n != null && n >= 6 && n <= 15 ? garbageOf(n) : null; },
        coldAfterHole: true,
        holes: (fx) => [[span(fx, 6)[0] - HANDOVER_FADE_S, OUTAGE_BACK_BY_S]],
        check: outageCheck({ handovers: 1, recoveries: 1, minProbes: 3, maxProbes: 5 }),
    },
    {
        // As outage-then-back, on the Chromium route with the page's element
        // path in the audio graph (fallback 'element'): the element plays the
        // stream itself, except the damaged span it cannot play either. Both
        // hand-overs must be exact: a gap shows as 'silent', doubled sound
        // as 'loud', a fade at the wrong place as 'quiet' or 'wrong'. So the
        // only span allowed to differ is the damaged one.
        name: 'chromium-outage-then-back',
        what: 'the Chromium route, segments 6 to 15 damaged at the origin, the element path in the graph: no gap and no doubled sound at either hand-over',
        runS: 40,
        native: true,
        fallback: 'element',
        fallbackSilent: (fx) => [[span(fx, 6)[0], span(fx, 15)[1]]],
        plan: () => (p) => { const n = segOf(p); return n != null && n >= 6 && n <= 15 ? garbageOf(n) : null; },
        holes: (fx) => [[span(fx, 6)[0], span(fx, 15)[1]]],
        check: outageCheck({ handovers: 1, recoveries: 1, minProbes: 3, maxProbes: 5 }),
    },
    {
        name: 'chromium-outage-permanent',
        what: 'the Chromium route, every segment from 6 (10 s) on damaged, the element path in the graph: the feed stays handed over and probes at a falling pace',
        runS: 100,
        native: true,
        fallback: 'element',
        fallbackSilent: (fx) => [[span(fx, 6)[0], 1e9]],
        plan: () => (p) => (segOf(p) != null && segOf(p) >= 6 ? garbageOf(segOf(p)) : null),
        holes: (fx) => [[span(fx, 6)[0], 1e9]],
        check: outageCheck({ handovers: 1, recoveries: 0, minProbes: 3, maxProbes: 8, bounded: true }),
    },
    {
        name: 'outage-permanent',
        what: 'every segment from 6 (10 s) on is damaged at the origin: the sound before it plays whole, then the feed stays handed over and probes at a falling pace',
        runS: 100,
        plan: () => (p) => (segOf(p) != null && segOf(p) >= 6 ? garbageOf(segOf(p)) : null),
        coldAfterHole: true,
        holes: (fx) => [[span(fx, 6)[0] - HANDOVER_FADE_S, 1e9]],
        check: outageCheck({ handovers: 1, recoveries: 0, minProbes: 3, maxProbes: 7, bounded: true }),
    },
    {
        // The decoder itself fails (bytes good) for 8 s, as a decoder
        // worker that dies and is rebuilt late would. The chunks it gives up
        // lie ahead of the sound in hand; a probe decodes before that runs
        // out, so nothing is handed over, the given-up chunks are decoded
        // again, and nothing at all is lost.
        name: 'decoder-broken-then-back',
        what: 'the decoder fails on good bytes for every decode asked for between 4 s and 12 s: no sound may be lost',
        runS: 40,
        decodeFault: (n, a, atS) => atS > 4 && atS < 12,
        check: outageCheck({ handovers: 0, recoveries: 0, minProbes: 1, maxProbes: 2 }),
    },
    {
        // As decoder-broken-then-back on a slower device (each decode
        // 250 ms): the probe that finds the decoder back comes 0.77 s before
        // the first gap the junction jumped over, with the chunk at the gap
        // decoded already. The chain is cut back to the gap and the gap
        // filled (_cutChainAtGap). The cut needs the junction's hole margin
        // in hand (HOLE_WAIT_SLACK_S); with the margin of 0.85 s it had
        // before the pump woke at deadlines (hoast360 40d0c90), the gap
        // stayed: media 16.0 to 20.0 s silent (review of weak point 5,
        // which found no scenario between the two margins).
        name: 'decoder-back-just-before-gap',
        what: 'decodes take 250 ms, the decoder fails on good bytes for every decode asked for between 4 s and 12 s: no sound may be lost',
        runS: 30,
        decodeMs: 250,
        decodeFault: (n, a, atS) => atS > 4 && atS < 12,
        check: outageCheck({ handovers: 0, recoveries: 0, minProbes: 1, maxProbes: 2 }),
    },
    {
        // As decoder-broken-then-back, for longer than the sound in hand.
        name: 'decoder-broken-long',
        what: 'the decoder fails on good bytes for every decode asked for between 4 s and 20 s: the feed hands over and takes the sound back',
        runS: 40,
        decodeFault: (n, a, atS) => atS > 4 && atS < 20,
        coldAfterHole: true,
        holes: () => [[DECODER_LOST_FROM_S, DECODER_BACK_BY_S]],
        check: outageCheck({ handovers: 1, recoveries: 1, minProbes: 2, maxProbes: 4 }),
    },
    {
        // The damage lies inside the decode horizon of the first start, so
        // the breaker opens in the lead between the run's start and its
        // first node. Segments 1 and 2 are good and decoded: they must
        // play whole, the hand-over coming where they end. It used to come
        // at once, because the lead before the first node was taken for a
        // gap in the chain, and media 1 to 4 s was silent (review of weak
        // point 4).
        name: 'outage-at-start',
        what: 'segments 3 to 8 (4 to 16 s) are damaged and the breaker opens before the first node plays: segments 1 and 2 play whole',
        runS: 30,
        plan: () => (p) => { const n = segOf(p); return n != null && n >= 3 && n <= 8 ? garbageOf(n) : null; },
        coldAfterHole: true,
        holes: (fx) => [[span(fx, 3)[0] - HANDOVER_FADE_S, AT_START_BACK_BY_S]],
        check: outageCheck({ handovers: 1, recoveries: 1, minProbes: 2, maxProbes: 4 }),
    },
    {
        // A loop wrap while the sound is handed over. The feed must notice
        // it then: the fetch keys of the pass before are cleared, so that
        // the feed back after the wrap asks for the segments it already
        // fetched once. It used to miss the wrap (the clock was watched
        // only while the feed ran), and the second pass was silent from
        // the first segment it had not fetched on its return until the
        // next wrap, while the feed reported 'feed' (review of weak point
        // 4). Segment 2 is damaged on its first three downloads, segments
        // 3 to 6 on their first two, so the first pass hands over, the
        // probes fail until the wrap, and the second pass comes good. The
        // wrap falls inside the hand-over, where this route is silent, so
        // the second pass's first sound is the return (wrapLimitS); the run
        // ends before the next wrap.
        name: 'outage-loop-wrap',
        what: 'a 12 s loop, damage in the first pass, the wrap while the sound is handed over: after the return the second pass plays whole',
        runS: 23.5, loop: true, duration: 12,
        wrapLimitS: LOOP_WRAP_BACK_BY_S,
        plan: () => (p, a) => {
            const n = segOf(p);
            const bad = { 2: 3, 3: 2, 4: 3, 5: 2, 6: 2 }[n];
            return bad && a <= bad ? garbageOf(n) : null;
        },
        coldAfterHole: true,
        holes: (fx) => [[span(fx, 2)[0] - HANDOVER_FADE_S, 12, 12.5]],
        check: outageCheck({ handovers: 1, recoveries: 1, minProbes: 3, maxProbes: 3 }),
    },
    {
        // The Chromium route, damage up to the segment just before a
        // probe's target. dash.js loads audio while the sound is handed
        // over, so the target's predecessor is in hand, never decoded, and
        // damaged: the pair decode fails. The probe must then decode its
        // own segment alone, which is good, and bring the feed back. It
        // used to fail the probe, and the sound stayed on the element path
        // for another 30 s (review of weak point 4).
        name: 'chromium-outage-ends-before-probe',
        what: 'the Chromium route, segments 6 to 18 damaged, the probe after the damage behind a damaged predecessor: the feed comes back',
        runS: 42,
        native: true,
        fallback: 'element',
        fallbackSilent: (fx) => [[span(fx, 6)[0], span(fx, 18)[1]]],
        plan: () => (p) => { const n = segOf(p); return n != null && n >= 6 && n <= 18 ? garbageOf(n) : null; },
        holes: (fx) => [[span(fx, 6)[0], span(fx, 18)[1]]],
        check: outageCheck({ handovers: 1, recoveries: 1, minProbes: 4, maxProbes: 4 }),
    },
    {
        // A seek while the breaker holds: the sound in hand belonged to the
        // place left, so it ends with the seek and the hand-over comes at
        // once; a probe then brings the feed back at the new place.
        name: 'outage-seek-during-hold',
        what: 'segments 6 to 9 damaged; a seek from 3 s back to 0.5 s while the breaker is open and the sound in hand plays',
        runS: 30,
        actions: [{ at: 3, seek: 0.5 }],
        plan: () => only({ 6: () => garbageOf(6), 7: () => garbageOf(7), 8: () => garbageOf(8), 9: () => garbageOf(9) })(),
        coldAfterHole: true,
        holes: (fx) => [[span(fx, 6)[0], span(fx, 9)[1]]],
    },
    {
        // A pause while the breaker holds, the same.
        name: 'outage-pause-during-hold',
        what: 'segments 6 to 9 damaged; a pause at 3 s for 1 s while the breaker is open',
        runS: 30,
        actions: [{ at: 3, pauseFor: 1 }],
        plan: () => only({ 6: () => garbageOf(6), 7: () => garbageOf(7), 8: () => garbageOf(8), 9: () => garbageOf(9) })(),
        coldAfterHole: true,
        holes: (fx) => [[span(fx, 6)[0], span(fx, 9)[1]]],
    },
];
