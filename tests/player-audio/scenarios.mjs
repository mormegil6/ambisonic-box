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
// secs: the length of the clip (default 40),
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
// frames: the presented-frame clock, { fps, refreshHz, swingMs,
// swingPeriodS, foreignMs } (sim.mjs, SimElement.frames): the element
// reports its frames through requestVideoFrameCallback and the context
// gives getOutputTimestamp; without it neither exists, as in the scenarios
// written before the feed used them.
// clockRate: media seconds the picture moves per context second (sim.mjs,
// SimElement.rate), for clocks that disagree; lagTolMs: how far the sound may
// then sit off the picture, as a whole-sample shift of an exact copy or a
// crossfade between two such copies (judge.mjs), and the run prints the
// largest per-second median of that lag.
// audioDelayMs: the page's sound delay (SegmentAudioFeed audioDelayS,
// positive: the sound later); the sound must then be the picture's media that
// far back, sample for sample (judge.mjs).
// graphLatencyMs: what the graph after the feed adds (SegmentAudioFeed
// graphLatencyS, the player's limiter); the sound at the simulated speakers,
// which add nothing, must then be the picture's media that far ahead.
// signal: 'tones' (default) or 'bursts', the clip that thuds when a segment
// is decoded cold (make-fixture.sh). placement: 'container' (default) or
// 'manifest', where the reference puts each sample (run.mjs). mainThread:
// { lateMs, tasks: [[atS, durS], ...] }, a slow main thread: every timer and
// callback runs lateMs late, and nothing runs inside a long task (context
// seconds). live: a live stream instead of the VOD clip, { onAirS (how long
// the encoder has run when the page opens), delayS (how far behind the edge
// the picture starts), windowSegs, and for an encoder restart restartAtS
// (one context second, or an array of them for several restarts, each run
// starting at its own point of the signal), rejoinAfterS (after each; an
// array gives one per restart), rejoin ('seek' with events or 'jump' without), rejoinTo
// (media time on the new timeline), reanchor (the page calls
// feed.reanchor(), as its in-place recovery does), videoInit (dash.js
// delivers the new run's video init), stale ({ readNo: ageMs }: that read of the manifest answers with a copy
// written ageMs earlier), ast (readNo => another availabilityStartTime
// for that read, or null), fixedAst (every run keeps the first run's
// availabilityStartTime; by default each run's is its own, as earshot's),
// noPub (no publishTime), and dashMpd ({ everyS, fromS, applyMs }: dash.js
// refreshes the manifest every everyS seconds from context second fromS and
// fires 'manifestLoaded', and loads by it applyMs later, run.mjs), periods
// (the runs are Periods of one manifest that keeps its
// availabilityStartTime, as earshot's GPAC packager writes them,
// makePeriodServer in sim.mjs: restartAtS starts the next Period, the
// picture plays on into it, and gapS, one number or one per run, ends each
// run that long before the next, which the picture waits out at the end of
// the Period), and with periods also openEnd (in the open Period the last S
// element of every timeline has r="-1"), endAtS (when the last run stops) and endedAtS (when
// the manifest turns static) }. check({ counters, fetchLog, mpdLog })
// returns problems beyond the sound, also given decodeLog (every decode
// asked for, with doneAtMs once it has landed, run.mjs), epochLog (each
// change of the feed's epoch, { at, epoch }), dashMpdLog (each
// 'manifestLoaded' fired, { atMs, ast, run }), and what the feed told the page: handovers (each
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
// Every segment asked for was there: an open-ended timeline must not make the
// feed ask for one the origin has not written yet. The exception is the
// segment a run was writing when it stopped (stopsAt, context seconds): the
// manifest in hand goes on promising it until the next read says otherwise,
// one minimumUpdatePeriod and a pump later at most.
const openEndCheck = (...stopsAt) => ({ fetchLog }) => fetchLog
    .filter((f) => f.status === 404 && !stopsAt.some((s) => f.atMs >= s * 1000 && f.atMs < s * 1000 + 3000))
    .map((f) => 'asked for ' + f.path + ' at ' + (f.atMs / 1000).toFixed(2) + ' s, which the origin did not have');
// what a download of a damaged segment again must have looked like: how many
// requests for segment n in all, and which of them went past a shared cache
// (a query of its own, see SegmentAudioFeed.js _refetch)
// The feed placed segments where their containers put them
// (counters.placedByContainer), and never found one further from the
// manifest than half a segment (counters.containerFar).
const placedByContainer = ({ counters }) => [
    ...(counters && counters.placedByContainer > 0 ? [] : ['no segment was placed by its container']),
    ...(counters && counters.containerFar ? [counters.containerFar + ' segment(s) lay more than half a segment from the manifest'] : []),
];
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

// The live restart scenarios: how soon after the picture reaches a new run
// its sound must start. Measured at 0.08 s with the new run's opening
// decoded ahead (hoast360 working tree of 2026-12-11), against 0.51 s when it
// was decoded only after the move; the default for a seek is 1.5 s. The
// bound is the worst case of the timing, not the measured value: the new
// run's second segment is written 2 s before the picture moves (the picture
// is 6 s behind the new edge, segments are 2 s), the manifest is read every
// 2 s (PT2S), so it can be found as late as the move itself, and then a
// download (40 ms), a decode behind its predecessor (240 ms) and the start
// lead (80 ms) make 0.36 s. With the restart at 14.5 s instead of 15 s it
// measured 0.29 s.
const RESTART_SEEK_LIMIT_S = 0.4;
// The feed took each restart for one, and nothing else for one.
const epochCheck = (want) => ({ counters }) => (counters.epochBumps === want ? []
    : ['the feed counted ' + counters.epochBumps + ' encoder restart(s), not ' + want]);
// A decode was on its way when the feed first read the manifest after the
// restart at restartS (the read that shows the restart): asked for before
// that read and landing after it (decodeLog's doneAtMs, run.mjs).
const decodeAcrossReadCheck = (restartS) => ({ decodeLog, mpdLog }) => {
    const read = mpdLog.find(m => m.atMs >= restartS * 1000);
    if (!read) return ['the manifest was not read after the restart'];
    return decodeLog.some(d => d.atMs < read.atMs && d.doneAtMs != null && d.doneAtMs > read.atMs) ? []
        : ['no decode was on its way when the restart was read at ' + (read.atMs / 1000).toFixed(2) + ' s; the scenario did not test what it is for'];
};
// The manifest reads the feed sent itself (dash.js's own do not pass
// through the fetch the scenario plans), in context seconds.
const feedReads = (fetchLog) => fetchLog.filter(f => f.path === 'manifest.mpd').map(f => f.atMs / 1000);
// One read of the manifest at or after atS never answers; every other read
// is answered as usual.
const oneReadHangs = (atS) => () => { let hung = false; return (p) => (p === 'manifest.mpd' && !hung && performance.now() >= atS * 1000 ? (hung = true, { hang: true }) : null); };
// The feed counted no restart and handed nothing over.
const noRestartNoHandover = (a) => [...epochCheck(0)(a), ...(a.handovers.length ? ['the feed handed the sound over: ' + a.handovers.map(h => h.reason).join('; ')] : [])];
// Where the feed's sound comes back after live-manifest-outage-long's
// outage, media seconds, measured as OUTAGE_BACK_BY_S above (a regression
// bound): the manifest answers again at context 70 s (media 79.5 s), the
// next read on the backoff (5 s apart by then) comes at 73.3 s, and the
// sound starts at context 74.49 s (media 83.99 s).
const MANIFEST_BACK_BY_S = 84.0;
// long tasks of durS every everyS seconds from fromS to toS (context seconds)
const longTasks = (fromS, toS, everyS, durS) => {
    const out = [];
    for (let t = fromS; t < toS; t += everyS) out.push([t, durS]);
    return out;
};

// the drift scenarios: the chain must follow by fine corrections alone
function driftCheck({ counters }) {
    const p = [];
    if (!(counters.fine > 0)) p.push('no fine correction was made');
    if (counters.steps) p.push(counters.steps + ' drift step(s) of up to 5 ms were made');
    if (counters.resyncs) p.push(counters.resyncs + ' resync(s)');
    return p;
}

// the sound's distance from the picture after fromS: the largest
// per-second median of the lags the judge let through (sc.lagTolMs), at
// most maxMs
function settledLag(maxMs, fromS) {
    return ({ lagTrace, sr }) => {
        const perS = new Map();
        lagTrace.forEach(([t, l]) => { if (t < fromS) return; const k = Math.floor(t); if (!perS.has(k)) perS.set(k, []); perS.get(k).push(Math.abs(l)); });
        let worst = 0, at = null;
        perS.forEach((v, k) => { v.sort((x, y) => x - y); const m = v[Math.floor(v.length / 2)] / sr * 1000; if (m > worst) { worst = m; at = k; } });
        return worst > maxMs ? ['the sound sat ' + worst.toFixed(2) + ' ms off the picture at ' + at + ' s, after ' + fromS + ' s (at most ' + maxMs + ' ms)'] : [];
    };
}
// exact reports: nothing to correct, so no step and no resync
function driftCheckNoFine({ counters }) {
    const p = [];
    if (counters.steps) p.push(counters.steps + ' drift step(s) of up to 5 ms were made');
    if (counters.resyncs) p.push(counters.resyncs + ' resync(s)');
    return p;
}
// The picture the 360 view is told to draw is the element's own, leadMs back,
// from one second after the sound has (re)started; before that there may be none.
const pictureDueCheck = (leadMs) => ({ dueLog }) => {
    const problems = [];
    let since = null, checked = 0, worst = 0;
    dueLog.forEach((d, i) => {
        const jumped = i && Math.abs((d.el - dueLog[i - 1].el) - (d.at - dueLog[i - 1].at)) > 0.05;
        if (d.due === null || jumped) { since = d.due === null || jumped ? null : since; if (d.due === null) return; }
        if (since === null) since = d.at;
        if (d.at - since < 1) return;
        checked++;
        worst = Math.max(worst, Math.abs(d.due - (d.el - leadMs / 1000)) * 1000);
    });
    if (checked < 800) problems.push('the picture was asked for by the sound at only ' + checked + ' drawings');
    if (worst > 3) problems.push('the picture asked for is up to ' + worst.toFixed(1) + ' ms off');
    return problems;
};

export const SCENARIOS = [
    {
        name: 'baseline',
        what: 'a fast network and nothing in the way: every sample must be the stream\'s own',
        runS: 20,
    },
    // The page delays the sound for a screen that shows the picture late
    // (js/player.js, ?audioDelay=): every sample must be the stream's own,
    // that far behind (or ahead of) the picture, across a start and two seeks.
    {
        name: 'audio-delay-later',
        what: 'the page delays the sound by 40 ms; seek from 5 s to 15 s, then from 19 s back to 3 s',
        runS: 24,
        audioDelayMs: 40,
        actions: [{ at: 5, seek: 15 }, { at: 19, seek: 3 }],
    },
    // The player's safety limiter looks 6 ms ahead, so everything after the
    // feed reaches the ear 6 ms late (hoast360.js, LIMITER_LOOKAHEAD_S). The
    // feed is told (graphLatencyS) and must place the sound that much early,
    // so that after the limiter it lands on the picture: at the simulated
    // speakers, which have no limiter, it is the picture's media 6 ms ahead.
    {
        name: 'graph-latency',
        what: 'the graph after the feed adds 6 ms (the limiter); seek from 5 s to 15 s, then from 19 s back to 3 s',
        runS: 24,
        graphLatencyMs: 6,
        actions: [{ at: 5, seek: 15 }, { at: 19, seek: 3 }],
    },
    // The same on the presented-frame clock, which Chrome uses: there the
    // sound is placed by the output timestamp and not by the output latency,
    // and up to rf91 the 6 ms were missing.
    {
        name: 'graph-latency-frames',
        what: 'the same 6 ms with the frame clock: seek from 5 s to 15 s, then from 19 s back to 3 s',
        runS: 24,
        graphLatencyMs: 6,
        frames: { fps: 30, refreshHz: 60 },
        lagTolMs: 0.5,
        actions: [{ at: 5, seek: 15 }, { at: 19, seek: 3 }],
    },
    // Short seeks land on sound that is decoded already, so a run starts at
    // once: in Chrome 4 to 15 ms after 'seeking', before a frame of the new place is
    // reported. Up to rf91 it took its clock from the frames of the old place.
    {
        name: 'seek-short-frames',
        what: 'the frame clock, seeks of 5, 2 and -3 s that land on decoded sound',
        runS: 24,
        frames: { fps: 30, refreshHz: 60 },
        lagTolMs: 0.5,
        actions: [{ at: 5, seek: 10 }, { at: 14, seek: 16 }, { at: 21, seek: 18 }],
    },
    {
        name: 'picture-lead-seek-short',
        what: 'the same with the sound 120 ms behind the element for the 360 view',
        runS: 24,
        pictureLeadMs: 120,
        frames: { fps: 30, refreshHz: 60 },
        lagTolMs: 0.5,
        actions: [{ at: 5, seek: 10 }, { at: 14, seek: 16 }, { at: 21, seek: 18 }],
        check: pictureDueCheck(120),
    },
    // A pause or a stall shorter than a quarter second: the element stood, so
    // what the frames said about media against page time is over. Up to rf91 the
    // sound came back early by the length of the pause and stayed so for 14 s.
    {
        name: 'pause-short-frames',
        what: 'the frame clock, a pause of 150 ms at 14 s',
        runS: 24,
        frames: { fps: 30, refreshHz: 60 },
        lagTolMs: 0.5,
        actions: [{ at: 14, pauseFor: 0.15 }],
    },
    {
        name: 'stall-short-frames',
        what: 'the frame clock, the element out of data for 150 ms at 14 s',
        runS: 24,
        frames: { fps: 30, refreshHz: 60 },
        lagTolMs: 0.5,
        actions: [{ at: 14, stallFor: 0.15 }],
    },
    {
        name: 'picture-lead-pause-short',
        what: 'the pause of 150 ms with the sound 120 ms behind the element for the 360 view',
        runS: 24,
        pictureLeadMs: 120,
        frames: { fps: 30, refreshHz: 60 },
        lagTolMs: 0.5,
        actions: [{ at: 14, pauseFor: 0.15 }],
        check: pictureDueCheck(120),
    },
    // Two seeks 0.3 s apart, as with an arrow key pressed twice. The second
    // start waits for the frame clock afresh; up to rf91 it had only what the
    // first had left of the wait, and took the element's clock.
    {
        name: 'seek-twice-frames',
        what: 'the frame clock, a seek at 14 s and another 0.3 s later, both onto decoded sound: every run starts on the frame clock',
        runS: 24,
        frames: { fps: 30, refreshHz: 60 },
        lagTolMs: 0.5,
        actions: [{ at: 14, seek: 17 }, { at: 17.3, seek: 18.5 }],
        check: ({ anchorLog }) => (anchorLog.every((a) => a.exact) ? [] : ['a run started on the element clock at ' + anchorLog.filter((a) => !a.exact).map((a) => a.at.toFixed(2) + ' s').join(', ')]),
    },
    // The 360 view keeps the last frames and draws the one that belongs to the
    // sound, which is held a fixed time behind the element for it (FrameRing.js).
    // Chrome has the frame clock, Safari only the element's. The picture asked
    // for (pictureDueAt) is compared with the sound as well, see run.mjs.
    {
        name: 'picture-lead-frames',
        what: 'the sound 120 ms behind the element for the 360 view, on the frame clock, also after seeks at 5 and 19 s',
        runS: 24,
        pictureLeadMs: 120,
        frames: { fps: 30, refreshHz: 60 },
        lagTolMs: 0.5,
        actions: [{ at: 5, seek: 15 }, { at: 19, seek: 3 }],
        check: pictureDueCheck(120),
    },
    {
        name: 'picture-lead-element',
        what: 'the same without the frame clock, with a page delay of 40 ms and a graph latency of 9 ms on top',
        runS: 24,
        pictureLeadMs: 120,
        audioDelayMs: 40,
        graphLatencyMs: 9,
        actions: [{ at: 5, seek: 15 }, { at: 19, seek: 3 }],
        check: pictureDueCheck(120),
    },
    {
        name: 'audio-delay-earlier',
        what: 'the page plays the sound 40 ms early; seek from 5 s to 15 s, then from 19 s back to 3 s',
        runS: 24,
        audioDelayMs: -40,
        actions: [{ at: 5, seek: 15 }, { at: 19, seek: 3 }],
    },
    // The two clocks disagree: the audio context runs off the picture's clock,
    // as an iPhone's ran 17 ppm fast (measured 2026-12-12, 18.9 ms in 18 min).
    // 40 ppm here, within the 50 ppm audio clocks keep to, so that 38 s show
    // it: 1.5 ms by the end, which the 20 ms deadband alone never touched.
    // The sound may sit up to 1 ms off the
    // picture while the first corrections are still behind the 12 s of chain
    // already scheduled, and the junctions it moves at are crossfades of two
    // copies a few samples apart (judge.mjs, betweenCopies); no 5 ms step and
    // no resync may happen.
    {
        name: 'clock-fast',
        what: 'the audio context runs 40 ppm fast against the picture',
        runS: 38,
        clockRate: 1 - 40e-6,
        lagTolMs: 1,
        check: driftCheck,
    },
    {
        name: 'clock-slow',
        what: 'the audio context runs 40 ppm slow against the picture',
        runS: 38,
        clockRate: 1 + 40e-6,
        lagTolMs: 1,
        check: driftCheck,
    },
    // The clocks disagree and the chain is disturbed (found by the review of
    // hoast360 7d99928). A segment 9 s late holds the junction while the
    // pump runs on; corrections made meanwhile piled up on that one junction,
    // past the 1 ms the crossfade allows its partner, and the chunk joined
    // with a hard 56-sample gap (clock fast) or overlap (clock slow). A
    // decoder outage has the chain cut back to its gap afterwards
    // (_cutChainAtGap), which dropped the corrections made since but left
    // them in the anchor, about 1 ms for the rest of the run.
    {
        name: 'clock-fast-late-segment',
        what: 'the audio context runs 40 ppm fast, and segment 10 arrives 9 s after it was asked for',
        runS: 40,
        clockRate: 1 - 40e-6,
        lagTolMs: 1,
        plan: only({ 10: () => ({ ms: 9000 }) }),
        check: driftCheck,
    },
    {
        name: 'clock-slow-late-segment',
        what: 'the audio context runs 40 ppm slow, and segment 10 arrives 9 s after it was asked for',
        runS: 40,
        clockRate: 1 + 40e-6,
        lagTolMs: 1,
        plan: only({ 10: () => ({ ms: 9000 }) }),
        check: driftCheck,
    },
    {
        name: 'clock-fast-decoder-outage',
        what: 'the audio context runs 40 ppm fast, and the decoder fails on good bytes between 4 s and 12 s',
        runS: 40,
        clockRate: 1 - 40e-6,
        // nothing is placed through the outage, so nothing can be corrected:
        // the offset reaches 1.0 ms at 30 s before one correction per chunk
        // takes it back (measured on the fix); a lost correction would add to it
        lagTolMs: 1.5,
        decodeFault: (n, a, atS) => atS > 4 && atS < 12,
        check: (r) => [...driftCheck(r), ...outageCheck({ handovers: 0, recoveries: 0, minProbes: 1, maxProbes: 2 })(r)],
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
        // The last audio segment of a clip is often shorter than the 30 ms
        // within which the feed takes a chunk to start at the junction (6.5 ms
        // here, 7 ms from Shaka), so it matched again after it had been
        // placed. When its start plus its length rounded down, it was placed
        // again at zero length, which ended at once and ran the pump, which
        // placed it again: about 1000 audio nodes a second from the moment
        // the clip's end came within the feed's horizon. An iPhone Xs could
        // not keep up and its sound fell 0.2 s behind the picture (measured
        // with the photodiode rig, 2026-12-30). Whether the sum rounds down
        // depends on the clip's length: 30 s does it, 40 s does not.
        name: 'short-last-segment',
        what: 'a 30 s clip whose last audio segment is 6.5 ms, played to its end: that segment is placed once',
        runS: 13,
        startAt: 17, secs: 30,
        check: ({ counters }) => {
            // one node per segment played, and one for each that a correction split
            const n = counters.xfades + counters.fadedJoins;
            return n > 12 ? [n + ' audio nodes joined on for a clip of 7 segments, where at most 12 are expected'] : [];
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
        // The @duration grid starts segment k at exactly (k - 1) x 2 s, while
        // the container (tfdt and the edit list) starts it 312 samples
        // (6.5 ms) earlier. ISO/IEC 23009-1 7.2.1 lets an @duration manifest
        // be that far off; the feed places each segment where its container
        // does (_containerPlace). Placed by the grid, the sound came 6.5 ms
        // late; a scenario of its own, duration-container-time, carried that
        // as an expected failure until the feed placed by the container.
        name: 'duration-addressing',
        what: 'the same stream addressed by @duration instead of a SegmentTimeline',
        runS: 20,
        addressing: 'duration',
        check: placedByContainer,
    },
    {
        name: 'duration-loop-wrap',
        what: 'a looping @duration clip',
        runS: 23,
        addressing: 'duration',
        loop: true, duration: 16,
    },
    {
        name: 'chromium-duration-addressing',
        what: 'the @duration clip on the Chromium route, dash.js giving each segment its media time',
        runS: 20,
        native: true,
        addressing: 'duration',
        check: placedByContainer,
    },
    {
        name: 'chromium-duration-seek',
        what: 'the @duration clip on the Chromium route, seeking from 5 s to 15 s and from 19 s back to 3 s',
        runS: 18,
        native: true,
        addressing: 'duration',
        actions: [{ at: 5, seek: 15 }, { at: 19, seek: 3 }],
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
        // The start rule on a slow device (decided 2026-12-12). The rule
        // (3.5 s decoded in a row) holds the sound back for 11.7 s on a
        // device this slow, because its lead grows only 0.25 s a second, and
        // then plays it whole. A run started with one segment's measured
        // decode time in hand (plus the junction's margin) sounds from 6.1 s,
        // but segment 6 arrives at media 8.0 (2.0 s before it plays), the
        // decoder is busy, and its decode lands at media 10.6: that run is
        // silent for 1.25 s from media 10.0. The same rule made
        // damaged-once-slow-device silent for 1.55 s from media 8.0. With two
        // segments' decode time in hand the rule asks for 3.5 s again here.
        // Segment 7 is decoded before segment 6 arrives, so cold. The fixed
        // rule stays: dash.js, Shaka Player and ExoPlayer all start on a
        // fixed threshold, no standard sets one, and the earlier start
        // costs gaps the fixed rule does not have.
        name: 'slow-decode-late',
        what: 'one decode takes 1 s and segment 6 arrives about 2 s before it plays',
        runS: 22,
        decodeMs: 1000,
        startLimitS: 12.4,
        coldFrom: (fx) => [fx.segs[6].t],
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
        // The seek of the next one, in Safari's 360 view: no frame clock, and the run
        // starts 120 ms earlier in the media, so the wait for the segment
        // before has to reach that much further. Without it the sound began
        // 91 ms into a front of 210 ms that the cold decode had silenced.
        name: 'picture-lead-slow-predecessor',
        what: 'bursts clip, seek to a segment start with the segment before it 840 ms late and the sound 120 ms behind the element',
        runS: 9,
        signal: 'bursts',
        decodeMs: 15,
        pictureLeadMs: 120,
        plan: only({ 15: () => ({ ms: 840 }) }),
        actions: [{ at: 3, seek: 30.01, settleMs: 200 }],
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
        // successor cold fixes this case and breaks two others, so it is
        // left marked. Bound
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
    // An encoder restart starts the stream's timeline and numbering again
    // from zero, with a byte-identical audio init. Until the picture leaves
    // the old run it plays from its buffer, and the sound must stay the old
    // run's; once it moves, nothing of the old run may play on the new
    // timeline. Three causes made these fail until hoast360's fix: a video
    // init cleared the manifest snapshot before the re-read, so the restart
    // was never seen on that path; chunks of the old run at the same media
    // times were decoded and scheduled on the new timeline, and made the
    // junction jump a false hole; and the manifest was re-read at most every
    // 5 s although it declares minimumUpdatePeriod PT2S. The picture's move
    // to 0 follows an iPhone (Safari, the stack's own encoder restarted):
    // dash.js seeked to 0. The feed now has the new run's opening decoded
    // before the picture gets there, so its sound starts 0.08 s after the
    // seek (the 'jump' variant's first sound reads 0.00 s: the old run's
    // 20 ms fade-out after the jump counts as sound).
    {
        name: 'live-restart-seek',
        what: 'the encoder restarts at 15 s; 6 s later the picture seeks to the new timeline and dash.js loads its video init',
        runS: 32,
        seekLimitS: RESTART_SEEK_LIMIT_S,
        live: { onAirS: 40, delayS: 30, windowSegs: 20, restartAtS: 15, rejoinAfterS: 6, rejoin: 'seek', rejoinTo: 0, videoInit: true },
        check: epochCheck(1),
    },
    {
        name: 'live-restart-reanchor',
        what: 'the encoder restarts at 15 s; 6 s later the source is re-attached in place (no seek events, the page calls reanchor)',
        runS: 32,
        seekLimitS: RESTART_SEEK_LIMIT_S,
        live: { onAirS: 40, delayS: 30, windowSegs: 20, restartAtS: 15, rejoinAfterS: 6, rejoin: 'jump', rejoinTo: 0, reanchor: true, videoInit: true },
        check: epochCheck(1),
    },
    {
        // Whether dash.js delivers a new video init after an encoder restart
        // is not established, so the feed finds the restart in the manifest
        // itself: availabilityStartTime changes (earshot's does, and the
        // simulated origin's), or the timeline's numbering goes back. Here
        // availabilityStartTime stays as it was, so the timeline alone
        // shows the restart. This one found the feed silent for
        // good: the manifest read just after the restart lists no segment
        // yet, and a timeline with no entries was taken for an @duration
        // grid with no duration, which stopped every later read.
        name: 'live-restart-no-init',
        what: 'the encoder restarts at 15 s, availabilityStartTime unchanged; 6 s later the picture seeks to the new timeline, with no new video init',
        runS: 32,
        seekLimitS: RESTART_SEEK_LIMIT_S,
        live: { onAirS: 40, delayS: 30, windowSegs: 20, restartAtS: 15, rejoinAfterS: 6, rejoin: 'seek', rejoinTo: 0, fixedAst: true },
        check: epochCheck(1),
    },
    {
        // An old-run decode on its way when the manifest first shows the
        // restart: the decode of the old run's last segment starts at 14.54 s
        // and lands at 15.50 s, and the manifest read that shows the restart
        // lands at 15.23 s (decodes of 0.6 s, 0.96 s behind a predecessor,
        // and manifest responses of 0.46 s, which put that read there; the
        // check below fails if a change of timing moves it out). The decode
        // lands with the epoch changed while the picture still shows the
        // old run, so its sound is the picture's and must play; nothing of
        // the old run may play once the picture has moved. The start after
        // the move measured 0.20 s. It keeps the default bound (1.5 s): the
        // worst case of RESTART_SEEK_LIMIT_S's reckoning here, with the
        // manifest answering 0.46 s late and this device's 0.96 s decode,
        // comes to about 1.5 s.
        name: 'live-restart-mid-decode',
        what: 'as live-restart-no-init on a device whose decode takes 0.6 s, so an old-run decode is on its way when the restart is found',
        runS: 32,
        decodeMs: 600,
        // a regression bound: measured 3.96 s (hoast360 working tree of
        // 2026-12-11), the first start waiting for MIN_START_AHEAD_S of
        // sound decoded at 0.6 s a segment and 0.96 s a pair
        startLimitS: 4,
        plan: () => (p) => (p === 'manifest.mpd' ? { ms: 460 } : null),
        live: { onAirS: 40, delayS: 30, windowSegs: 20, restartAtS: 15, rejoinAfterS: 6, rejoin: 'seek', rejoinTo: 0 },
        check: (a) => [...epochCheck(1)(a), ...decodeAcrossReadCheck(15)(a)],
    },
    {
        // A second restart 4 s after the picture reached the first new run,
        // before that run's window has slid: both runs number from 1 with
        // the same times, and availabilityStartTime is left unchanged here,
        // so only the newest segment number going back shows it (with it
        // changed, as on earshot, live-restart-unslid). The picture then plays the first new run at 4 to 10 s
        // while the next one starts again from 0, so the runs the feed
        // holds share media times (the newest run's opening, fetched ahead,
        // against the chunks around the playhead). The picture reaches the
        // first new run 8 s after its restart, so that it can play that run
        // for 6 s after the second restart without passing the end of what
        // the run ever published (its last segment ends at the restart and
        // is never written, and no client could have it).
        name: 'live-restart-twice',
        what: 'the encoder restarts at 15 s and again at 27 s, before the first new run\'s window slides, availabilityStartTime unchanged; the picture seeks to each new timeline 8 s and 6 s later',
        runS: 40,
        seekLimitS: RESTART_SEEK_LIMIT_S,
        live: { onAirS: 40, delayS: 30, windowSegs: 20, restartAtS: [15, 27], rejoinAfterS: [8, 6], rejoin: 'seek', rejoinTo: 0, fixedAst: true },
        check: epochCheck(2),
    },
    {
        // The picture stays on the old run for 6 s after the feed has read
        // the restart, and meanwhile dash.js makes a 20 ms seek over a gap
        // (GapController does) at media 25, after that read. The seek is no
        // move to the new run: the old run's sound must go on until the
        // picture is there. The feed took any seek after the restart for
        // the move, dropped the old run's sound, and was silent for 4.6 s
        // in 8 runs of up to 540 ms, with 0.51 s to its first sound after
        // the real move (hoast360 working tree of 2026-12-11, before the
        // fix).
        name: 'live-restart-gap-seek',
        what: 'as live-restart-seek, and dash.js seeks 20 ms over a gap at media 25 on the old run, after the feed has read the restart',
        runS: 32,
        seekLimitS: RESTART_SEEK_LIMIT_S,
        actions: [{ at: 25, seek: 25.02 }],
        live: { onAirS: 40, delayS: 30, windowSegs: 20, restartAtS: 15, rejoinAfterS: 6, rejoin: 'seek', rejoinTo: 0, videoInit: true },
        check: epochCheck(1),
    },
    {
        // A viewer scrubs 3 s back on the old run after the feed has read
        // the restart; dash.js still holds that stretch and plays it with
        // no download.
        name: 'live-restart-scrub-back',
        what: 'as live-restart-no-init, and the viewer seeks back 3 s on the old run at media 26, after the feed has read the restart',
        runS: 32,
        seekLimitS: RESTART_SEEK_LIMIT_S,
        actions: [{ at: 26, seek: 23 }],
        live: { onAirS: 40, delayS: 30, windowSegs: 20, restartAtS: 15, rejoinAfterS: 6, rejoin: 'seek', rejoinTo: 0 },
        check: epochCheck(1),
    },
    {
        // The Chromium route: dash.js loads the audio, and refreshes the
        // manifest every 2 s, as it does on every live stream (dashMpd). The
        // new run's availabilityStartTime in a manifest dash.js has loaded
        // has the feed read the manifest, which shows the restart; the init
        // differs too (here by its creation time). The new run's chunks come
        // under a new epoch, and the picture's seek to 0 takes them.
        name: 'chromium-live-restart',
        what: 'the Chromium route; the encoder restarts at 15 s with an init that differs, and 6 s later the picture seeks to the new timeline',
        native: true,
        runS: 32,
        live: { onAirS: 40, delayS: 30, windowSegs: 20, restartAtS: 15, rejoinAfterS: 6, rejoin: 'seek', rejoinTo: 0, newInit: true, dashMpd: { everyS: 2, fromS: 1.05 } },
        check: epochCheck(1),
    },
    {
        // as chromium-live-restart with a byte-identical init, as ffmpeg
        // writes it. The init tells nothing, and the feed used to read no
        // manifest on this route: the old run's chunks it still held
        // (RING_BACK_S keeps 30 s behind the playhead) were taken for the
        // new run's at the same times, and played on the new timeline
        // (quiet, silent, loud, wrong and shifted sound from 27 s, hoast360
        // 14a0ccc and the working tree of 2026-12-11 before the fix). It now
        // learns of the restart from the manifest dash.js has loaded
        // (_onManifestLoaded).
        name: 'chromium-live-restart-same-init',
        what: 'the Chromium route; the encoder restarts at 15 s with the same init, and 6 s later the picture seeks to the new timeline',
        native: true,
        runS: 32,
        live: { onAirS: 40, delayS: 30, windowSegs: 20, restartAtS: 15, rejoinAfterS: 6, rejoin: 'seek', rejoinTo: 0, dashMpd: { everyS: 2, fromS: 1.05 } },
        check: epochCheck(1),
    },
    {
        // As chromium-live-restart-same-init, but dash.js appends the new
        // run's init from its cache (BufferController.appendInitSegmentFromCache,
        // keyed by representation id, which the restarted encoder keeps), so
        // the feed hears of no init for the new run. When the picture moved
        // to the new run the feed deleted the old run's init and had none
        // left: silent from the seek on (review of 2026-12-12). Chromium sent
        // a fresh init in every real run measured; this covers the case where
        // it does not.
        name: 'chromium-live-restart-cached-init',
        what: 'the Chromium route; the encoder restarts at 15 s, dash.js appends the init from its cache, and 6 s later the picture seeks to the new timeline',
        native: true,
        runS: 32,
        live: { onAirS: 40, delayS: 30, windowSegs: 20, restartAtS: 15, rejoinAfterS: 6, rejoin: 'seek', rejoinTo: 0, dashMpd: { everyS: 2, fromS: 1.05 }, cachedInit: true },
        check: epochCheck(1),
    },
    {
        // The real stack's window: 100 segments, so the old run's has not
        // slid at the restart, and both runs number from 1 with segment n
        // at (n - 1) * 2 s. The new run's availabilityStartTime is 15 s
        // later than the old one's, as earshot's is (ffmpeg's dash muxer
        // sets it at the run's first packet).
        name: 'live-restart-unslid',
        what: 'the real stack\'s unslid 100-segment window; the encoder restarts at 15 s with a new availabilityStartTime, and 6 s later the picture seeks to 0 on the new timeline',
        runS: 32,
        seekLimitS: RESTART_SEEK_LIMIT_S,
        live: { onAirS: 40, delayS: 30, windowSegs: 100, restartAtS: 15, rejoinAfterS: 6, rejoin: 'seek', rejoinTo: 0 },
        check: epochCheck(1),
    },
    {
        // dash.js refreshes the manifest every 2 s and tells the page
        // ('manifestLoaded'); its refresh at 15.05 s is the first to carry
        // the new run's availabilityStartTime, and the feed reads the
        // manifest at once (_onManifestLoaded), 1.2 s before its own refresh
        // was due (its last own read was sent at 14.29 s, at PT2S).
        name: 'live-restart-dash-first',
        what: 'as live-restart-unslid, with dash.js\'s manifest refresh 50 ms after the restart: the feed finds the restart from it, before its own refresh',
        runS: 32,
        seekLimitS: RESTART_SEEK_LIMIT_S,
        live: { onAirS: 40, delayS: 30, windowSegs: 100, restartAtS: 15, rejoinAfterS: 6, rejoin: 'seek', rejoinTo: 0, dashMpd: { everyS: 2, fromS: 1.05 } },
        check: (a) => {
            const p = epochCheck(1)(a);
            const firstNew = a.dashMpdLog.find(d => d.run === 1);
            const bump = a.epochLog[0];
            if (!firstNew || !bump) return [...p, 'dash.js never loaded the new run\'s manifest, or the feed never took the restart'];
            const seen = firstNew.atMs / 1000;
            const own = feedReads(a.fetchLog).filter(t => t < seen);
            const due = own.length ? own[own.length - 1] + 2 : Infinity;   // the feed's own refresh, at PT2S
            if (bump.at - seen > 0.1) p.push('the feed took the restart ' + (bump.at - seen).toFixed(3) + ' s after dash.js loaded its manifest at ' + seen.toFixed(2) + ' s');
            if (bump.at >= due) p.push('the feed took the restart at ' + bump.at.toFixed(2) + ' s, no sooner than its own refresh was due (' + due.toFixed(2) + ' s)');
            return p;
        },
    },
    {
        // The picture moves soon after dash.js has the new run's manifest:
        // 2 s after the first refresh that lists a segment of the new run,
        // landing at 0, 4.1 s behind the new run's edge. The feed has found
        // the restart from dash.js's refresh at 15.05 s and fetched the new
        // run's opening as it is written. (Landed 2.6 s behind the edge,
        // each segment is written 0.6 s before the picture plays it, less
        // than the feed's poll, download, decode and the junction's wait
        // margin, HOLE_WAIT_SLACK_S, together, and up to 80 ms go missing
        // at segment joins. dash.js itself, made to land 1 to 3 s behind the
        // edge in Chromium on the local stack, rebuffered 2 to 4 times.)
        name: 'live-restart-early-rejoin',
        what: 'as live-restart-unslid; the picture moves to 0 on the new run 4.1 s after the restart, 2 s after dash.js\'s first manifest listing a segment of it',
        runS: 40,
        seekLimitS: RESTART_SEEK_LIMIT_S,
        live: { onAirS: 40, delayS: 30, windowSegs: 100, restartAtS: 15, rejoinAfterS: 4.1, rejoin: 'seek', rejoinTo: 0, dashMpd: { everyS: 2, fromS: 1.05 } },
        check: epochCheck(1),
    },
    {
        // as live-restart-early-rejoin on the Chromium route, with the same
        // init, landing 2.6 s behind the new edge (dash.js loads each segment
        // before the picture plays it on this route)
        name: 'chromium-live-restart-early-rejoin',
        what: 'the Chromium route, the same init; the picture moves to 1.5 s on the new run 4.1 s after the restart, 2.6 s behind its edge',
        native: true,
        runS: 40,
        live: { onAirS: 40, delayS: 30, windowSegs: 100, restartAtS: 15, rejoinAfterS: 4.1, rejoin: 'seek', rejoinTo: 1.5, dashMpd: { everyS: 2, fromS: 1.05 } },
        check: epochCheck(1),
    },
    {
        // dash.js fires 'manifestLoaded' with the new run's manifest, and
        // the feed reads the manifest and takes the restart within a fetch,
        // but dash.js loads by the new manifest only after its clock sync
        // (STREAMS_COMPOSED), 400 ms here; meanwhile it loads the old run's
        // segments from the manifest it had, and a load already on its way
        // lands after the feed has taken the restart. An audio load sent
        // from 13 s until just after the restart (15.05 s) takes 2.5 s, so
        // one is (dash.js sends one every 2 s once its buffer is full,
        // AHEAD_S in run.mjs), and the picture plays the old run until that
        // segment, the last one dash.js loaded of it, is nearly over, and
        // then moves. The feed filed a dash.js chunk under the run it had
        // taken last, so that old-run chunk went to the new run: 2 s of
        // silence in the old run's playout under a picture still
        // playing it (the working tree of 2026-12-11 before the fix). It now
        // reads the run from the request's availabilityStartTime.
        name: 'chromium-live-restart-old-run-in-flight',
        what: 'the Chromium route, the same init; dash.js loads by the new manifest 400 ms after it fires it, an old-run load lands after the feed took the restart, and the picture plays the old run out through that segment, then moves to 12 s on the new run 21.4 s after the restart, as its buffer of the old run ends',
        native: true,
        plan: () => (p) => (/^chunk-stream1-/.test(p) && performance.now() >= 13000 && performance.now() < 15050 ? { ms: 2500 } : null),
        runS: 45,
        live: { onAirS: 40, delayS: 30, windowSegs: 100, restartAtS: 15, rejoinAfterS: 21.4, rejoin: 'seek', rejoinTo: 12, dashMpd: { everyS: 2, fromS: 1.05, applyMs: 400 } },
        check: (a) => {
            const p = epochCheck(1)(a);
            const bump = a.epochLog[0];
            if (!bump) return p;
            const across = a.fetchLog.some(f => f.by === 'dash.js' && f.run === 0 && f.atMs < bump.at * 1000 && f.atMs + f.plan.ms > bump.at * 1000);
            if (!across) p.push('no load of the old run by dash.js was on its way when the feed took the restart at ' + bump.at.toFixed(2) + ' s; the scenario did not test what it is for');
            return p;
        },
    },
    {
        // What dash.js 4.7.4 does (the working tree's patch keeps it):
        // after an encoder restart it plays out the old run's buffer, 8 to
        // 14 s of it (Chromium on the local stack, an iPhone), then seeks
        // onto the new run 9 to 11 s behind its edge (Chromium). The feed
        // had fetched the old run 12 s ahead of the playhead (HORIZON_S)
        // when it read the restart, then only the new run's opening, and it
        // dropped the old run's downloads still on their way: the last 0.3 s
        // of the playout was silent (the working tree of 2026-12-11 before
        // the fix; hoast360 14a0ccc played the playout whole here, and the
        // sound after the move 1.28 s late, then wrong). The
        // move lands past the new run's opening (NEW_RUN_OPENING_S), so its
        // sound waits for a download and a decode behind its predecessor,
        // as RESTART_SEEK_LIMIT_S reckons: 0.36 s.
        name: 'live-restart-late-rejoin',
        what: 'as live-restart-unslid; the picture plays the old run 14 s after the restart, then moves to 4 s on the new run, 10 s behind its edge',
        runS: 40,
        seekLimitS: RESTART_SEEK_LIMIT_S,
        live: { onAirS: 40, delayS: 30, windowSegs: 100, restartAtS: 15, rejoinAfterS: 14, rejoin: 'seek', rejoinTo: 4, dashMpd: { everyS: 2, fromS: 1.05 } },
        check: epochCheck(1),
    },
    {
        // A segment of the old run's playout arrives damaged after the feed
        // has taken the restart (dash.js's refresh at 15.05 s shows it), and
        // the picture plays it before it moves. The download again was
        // thrown away because a newer run had been read meanwhile, and the
        // damaged bytes were decoded again, a 2 s hole under the picture
        // (the working tree of 2026-12-11 before the fix). The origin still
        // serves the old run's segment under that name: the new run has
        // written about one segment by then.
        name: 'live-restart-old-run-damaged',
        what: 'as live-restart-unslid; segment 20 of the old run (media 38 to 40 s) is garbage on its first fetch, after the restart was read, and the picture plays it before it moves to 4 s on the new run 16 s after the restart',
        runS: 40,
        seekLimitS: RESTART_SEEK_LIMIT_S,
        plan: () => only({ 20: (a) => (a === 1 ? garbageOf(20) : { ms: 40 }) })(),
        live: { onAirS: 40, delayS: 30, windowSegs: 100, restartAtS: 15, rejoinAfterS: 16, rejoin: 'seek', rejoinTo: 4, dashMpd: { everyS: 2, fromS: 1.05 } },
        check: (a) => {
            const p = [...epochCheck(1)(a), ...refetchCheck(20, 2, [])(a)];
            const bump = a.epochLog[0];
            const first = fetchesOf(a.fetchLog, 20)[0];
            if (bump && first && first.atMs < bump.at * 1000)
                p.push('segment 20 was first asked for at ' + (first.atMs / 1000).toFixed(2) + ' s, before the feed took the restart at ' + bump.at.toFixed(2) + ' s; the scenario did not test what it is for');
            return p;
        },
    },
    {
        // The picture stops on the old run with its buffer intact, a pause
        // of 30 s at media 25 just after the restart, and plays on from it
        // before it moves. While it is paused the feed reads nothing, and
        // the read after the play lists the new run up to 30 s, past the
        // old playhead. Taken from the playhead, that was the move: the new
        // run's sound played under the old run's picture from 46.76 s, loud,
        // wrong and shifted (the working tree of 2026-12-11 before its
        // review).
        name: 'live-restart-pause-old-run',
        what: 'as live-restart-unslid; the viewer pauses at media 25 for 30 s just after the restart, plays on the old run, and the picture moves to 0 at 58 s',
        runS: 60,
        seekLimitS: RESTART_SEEK_LIMIT_S,
        actions: [{ at: 25, pauseFor: 30 }],
        live: { onAirS: 40, delayS: 30, windowSegs: 100, restartAtS: 15, rejoinAfterS: 43, rejoin: 'seek', rejoinTo: 0 },
        check: epochCheck(1),
    },
    {
        // A young old run, as repeated sender reconnects make: the restart
        // comes 35 s into it, with the picture at media 4, and the picture
        // waits 6 s for data on the old run before it plays on. The new
        // run's list caught up with the stopped playhead and its sound
        // played from 12.51 s, silent, wrong, loud and shifted (the working
        // tree of 2026-12-11 before its review).
        name: 'live-restart-young-stall',
        what: 'a 20-segment window; the encoder restarts at 4 s, the picture waits 6 s for data at media 6 on the old run, and moves to 0 at 20 s',
        runS: 34,
        seekLimitS: RESTART_SEEK_LIMIT_S,
        actions: [{ at: 6, stallFor: 6 }],
        live: { onAirS: 31, delayS: 30, windowSegs: 20, restartAtS: 4, rejoinAfterS: 16, rejoin: 'seek', rejoinTo: 0 },
        check: epochCheck(1),
    },
    {
        // as live-restart-young-stall with a 10 s pause instead
        name: 'live-restart-young-pause',
        what: 'a 20-segment window; the encoder restarts at 4 s, the viewer pauses 10 s at media 6 on the old run, and the picture moves to 0 at 24 s',
        runS: 34,
        seekLimitS: RESTART_SEEK_LIMIT_S,
        actions: [{ at: 6, pauseFor: 10 }],
        live: { onAirS: 31, delayS: 30, windowSegs: 20, restartAtS: 4, rejoinAfterS: 20, rejoin: 'seek', rejoinTo: 0 },
        check: epochCheck(1),
    },
    {
        // The new run's availabilityStartTime is an hour before the old
        // one's, as after the origin's clock stepped back. Taken for an
        // older manifest, every manifest of the new run was refused: no
        // restart was counted, the sound after the move came 1.21 s late,
        // and quiet, loud, wrong and shifted sound followed from 27 s (the
        // working tree of 2026-12-11 before its review).
        name: 'live-restart-clock-back',
        what: 'as live-restart-unslid, with the new run\'s availabilityStartTime an hour before the old one\'s',
        runS: 34,
        seekLimitS: RESTART_SEEK_LIMIT_S,
        live: { onAirS: 40, delayS: 30, windowSegs: 100, restartAtS: 15, rejoinAfterS: 6, rejoin: 'seek', rejoinTo: 0,
                ast: () => (performance.now() >= 15000 ? '1969-12-31T23:00:00Z' : null) },
        check: epochCheck(1),
    },
    {
        // One manifest read that never answers, and the encoder restarts
        // 5 s later. The read is given up after MPD_READ_TIMEOUT_MS (10 s)
        // and the next one shows the restart. Unbounded, it held the one
        // read's place for good: the restart was never found, the first
        // sound after the move came 8.56 s late, and loud, wrong and
        // shifted sound followed (the working tree of 2026-12-11 before its
        // review).
        name: 'live-manifest-hang-restart',
        what: 'a 20-segment window; the manifest read at 10 s never answers, the encoder restarts at 15 s, and the picture seeks to 0 at 21 s',
        runS: 34,
        seekLimitS: RESTART_SEEK_LIMIT_S,
        plan: oneReadHangs(10),
        live: { onAirS: 40, delayS: 30, windowSegs: 20, restartAtS: 15, rejoinAfterS: 6, rejoin: 'seek', rejoinTo: 0 },
        check: epochCheck(1),
    },
    // ---- a live manifest that is not a restart ----
    {
        // A cache or a second origin answers the 6th read with a copy 2.5 s
        // old, before the window has started to slide: its newest segment
        // number is lower than the last read's, which an encoder restart
        // before the slide also shows (live-restart-twice). Its publishTime
        // is older too, and it is not taken. Taken, it counted as a restart
        // and the sound went silent for good, 13 runs of up to 540 ms from
        // 22.5 s (hoast360 working tree of 2026-12-11, before the fix).
        name: 'live-stale-manifest',
        what: 'no restart; the 6th manifest read answers with a copy 2.5 s old, before the window slides',
        runS: 32,
        live: { onAirS: 40, delayS: 30, windowSegs: 100, stale: { 6: 2500 } },
        check: (a) => [...epochCheck(0)(a), ...(a.counters.staleManifests === 1 ? [] : ['the feed set aside ' + a.counters.staleManifests + ' older manifests, not 1'])],
    },
    {
        // as live-stale-manifest, with the window sliding: the copy's first
        // segment number is lower than the last read's
        name: 'live-stale-manifest-slid',
        what: 'no restart; the 2nd manifest read answers with a copy 2.5 s old, while the window slides',
        runS: 40,
        live: { onAirS: 60, delayS: 30, windowSegs: 20, stale: { 2: 2500 } },
        check: (a) => [...epochCheck(0)(a), ...(a.counters.staleManifests === 1 ? [] : ['the feed set aside ' + a.counters.staleManifests + ' older manifests, not 1'])],
    },
    {
        // availabilityStartTime written another way from the 2nd read (with
        // milliseconds), then 1 ms later from the 6th. Neither is a
        // restart. Compared as text, either counted as one and the sound
        // went silent for good, 35 runs from 14.5 s (hoast360 working tree
        // of 2026-12-11, before the fix).
        name: 'live-ast-rewritten',
        what: 'no restart; availabilityStartTime is written with milliseconds from the 2nd read, and 1 ms later from the 6th',
        runS: 32,
        live: { onAirS: 40, delayS: 30, windowSegs: 100,
                ast: (n) => (n >= 6 ? '1970-01-01T00:00:00.001Z' : n >= 2 ? '1970-01-01T00:00:00.000Z' : null) },
        check: epochCheck(0),
    },
    {
        // The manifest answers 503 for 20 s while the snapshot in hand
        // still lists 30 s ahead of the picture. The feed reads it again on
        // the backoff and keeps the sound. Paced by the last snapshot taken,
        // every pump sent a read beside the backoff, the 9 failures that
        // open the breaker piled up by 12.6 s and the sound was handed over
        // (hoast360 working tree of 2026-12-11, before the fix); hoast360
        // 14a0ccc reads only near the snapshot's end and hands over at
        // 30 s, silent for 1.7 s.
        name: 'live-manifest-outage',
        what: 'no restart; the manifest answers 503 from 10 s to 30 s',
        runS: 50,
        plan: () => (p) => (p === 'manifest.mpd' && performance.now() >= 10000 && performance.now() < 30000 ? { status: 503, ms: 40 } : null),
        live: { onAirS: 40, delayS: 30, windowSegs: 100 },
        check: (a) => [...epochCheck(0)(a), ...(a.handovers.length ? ['the feed handed the sound over: ' + a.handovers.map(h => h.reason).join('; ')] : [])],
    },
    {
        // The manifest answers with a Wi-Fi login page (status 200, HTML)
        // from 10 s to 16 s, as a captive portal or a proxy's error page
        // does. That is a failed read, retried like a 503. Read as a
        // manifest without an AdaptationSet it counted as a structural
        // fault, the breaker opened for good at 10 s and the sound never
        // came back while the picture did (iPhone, rf59, 2026-12-11).
        name: 'live-manifest-portal',
        what: 'no restart; the manifest answers with a 200 HTML page from 10 s to 16 s',
        runS: 40,
        plan: () => (p) => (p === 'manifest.mpd' && performance.now() >= 10000 && performance.now() < 16000
            ? { ms: 40, bytes: Buffer.from('<html><head><title>Log in</title></head><body><p>Log in to the Wi-Fi</p></body></html>') } : null),
        live: { onAirS: 40, delayS: 30, windowSegs: 100 },
        check: noRestartNoHandover,
    },
    {
        // as live-stale-manifest from an origin that writes no publishTime:
        // only the list tells the copy from the manifest in hand, and its
        // newest segment number going back looked like a restart. The copy
        // lists 46 s of segments, where a run started since the read before,
        // sent 2 s earlier, could have written 2 s at most, and is not taken. Taken, it was a restart
        // the picture never moved for: one epoch bump and 0.6 s of silence
        // from 10.27 s (the working tree of 2026-12-11 before its review).
        name: 'live-stale-manifest-nopub',
        what: 'no restart and no publishTime; the 6th manifest read answers with a copy 2.5 s old, before the window slides',
        runS: 40,
        live: { onAirS: 40, delayS: 30, windowSegs: 100, stale: { 6: 2500 }, noPub: true },
        check: (a) => [...epochCheck(0)(a), ...(a.counters.staleManifests === 1 ? [] : ['the feed set aside ' + a.counters.staleManifests + ' older manifests, not 1'])],
    },
    {
        // One manifest read that never answers. Unbounded, it held the one
        // read's place for good: no read after it, and the sound was silent
        // from 38.5 s, once the snapshot's list ran out (the working tree
        // of 2026-12-11 before its review; hoast360 14a0ccc cleared its flag
        // before each read). The feed gives the read up after
        // MPD_READ_TIMEOUT_MS (10 s), and reads on.
        name: 'live-manifest-hang',
        what: 'no restart; the manifest read at 10 s never answers',
        runS: 75,
        plan: oneReadHangs(10),
        live: { onAirS: 40, delayS: 30, windowSegs: 100 },
        check: (a) => {
            const p = noRestartNoHandover(a);
            const reads = feedReads(a.fetchLog);
            const hung = reads.find(t => t >= 10);
            const next = reads.find(t => t > hung);
            if (next === undefined || next > hung + 10 + 1) p.push('the read after the one that hung at ' + hung.toFixed(2) + ' s came ' + (next === undefined ? 'never' : 'at ' + next.toFixed(2) + ' s'));
            if (!reads.some(t => t > 70)) p.push('the feed stopped reading the manifest');
            return p;
        },
    },
    {
        // The manifest answers 503 for 60 s, longer than the snapshot in
        // hand lists: its list ends at media 48 s, and the sound is lost
        // from there until the manifest is back. The feed reads on the
        // backoff, keeps the sound (the element path has nothing on this
        // route) and starts again from the next good read. It used to
        // open the breaker at 38.07 s, after the refresh failures used up
        // the start's budget of 9, and the probe's pace kept the sound away
        // past 80 s (review of the working tree of 2026-12-11); and with the
        // breaker closed, the chain that had run out at media 48 s never
        // started again (SegmentAudioFeed.js, the hole search in _schedule).
        name: 'live-manifest-outage-long',
        what: 'no restart; the manifest answers 503 from 10 s to 70 s, beyond what the snapshot in hand lists',
        runS: 78,
        plan: () => (p) => (p === 'manifest.mpd' && performance.now() >= 10000 && performance.now() < 70000 ? { status: 503, ms: 40 } : null),
        live: { onAirS: 40, delayS: 30, windowSegs: 100 },
        coldAfterHole: true,
        holes: () => [[48, MANIFEST_BACK_BY_S]],
        check: noRestartNoHandover,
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
    // THE PRESENTED-FRAME CLOCK (hoast360 rf63). The feed pairs the frame
    // on the screen (requestVideoFrameCallback) with the sample at the
    // speakers (getOutputTimestamp) and holds the sound on that pair. With
    // reports that put each frame where the element clock does, the sound
    // must be exact, on both routes and across a seek.
    {
        name: 'frame-clock',
        what: 'the element reports every frame on time and the context its output timestamp; seek from 8 s to 20 s',
        runS: 30,
        frames: { fps: 30, refreshHz: 60 },
        lagTolMs: 0.5,
        actions: [{ at: 8, seek: 20 }],
        check: driftCheckNoFine,
    },
    {
        name: 'chromium-frame-clock',
        what: 'Chromium route; the element reports every frame on time and the context its output timestamp',
        runS: 24,
        native: true,
        frames: { fps: 30, refreshHz: 60 },
        lagTolMs: 0.5,
        check: driftCheckNoFine,
    },
    // Chrome lets the picture drift up to half a frame from its clock and then
    // skips a frame: on a Zenfone 9 (119.4 Hz) a 30 fps clip swings 33 ms
    // deep about every 9 s (studies/av-offset, zfl, 2026-12-15). The sound
    // must hold on the middle of the swing, not follow it: from 14 s on it
    // sits within 1.7 ms of the picture with 4 steps in all, where the
    // 9-frame median of an earlier test build, never committed, swung it 14
    // ms either way with 36 steps. The start still fails, and cannot fully
    // pass: the first frames' reports sit where the swing happens to be, up
    // to half a frame off its middle, and the window knows the middle only
    // once the picture has swung through it, about 9 s here. With the whole
    // 12 s scheduled ahead (HORIZON_S) the correction was heard only from
    // 16 s and settled at 22 s (hoast360 236f870); scheduling 2 s ahead while
    // the window is young (PF_YOUNG_HORIZON_S) brings the first correction
    // to 7 s and the settled sound to 13 s. On the Zenfone (zfh, 12 flat runs
    // each way) pairs in a run's first 12 s sat 10.9 ms from the picture on
    // average with the short schedule, 18.2 ms without it.
    {
        name: 'frame-clock-swing',
        what: 'the frame reports swing from 16.7 ms late to 16.7 ms early every 9 s, centred on the picture',
        runS: 40,
        frames: { fps: 30, refreshHz: 119.4, swingMs: 1000 / 60, swingPeriodS: 9 },
        lagTolMs: 20,
        check: settledLag(2, 14),
        xfail: { wp: 'new', why: 'a run starts on the first frames\' reports, up to half a frame off the middle of Chrome\'s swing, which the window finds only once the picture has swung through it: the sound starts up to 16.7 ms off and settles in about 13 s' },
        // bound measured with PF_YOUNG_HORIZON_S (hoast360, 2026-12-15)
        bound: { kinds: { silent: { n: 9, ms: 10 }, loud: { n: 1, ms: 10, over: 11.24 }, wrong: { n: 2, ms: 10 } }, cleanBeforeS: 1.5 },
    },
    // Safari reports the frame times on another clock under MediaSource,
    // hundreds of thousands of seconds off (WebKit 336220): the
    // feed must ignore them and keep the sound exact on the element clock.
    {
        name: 'frame-clock-foreign',
        what: 'the frame reports are 150379614 ms off performance.now(), as Safari\'s are under MediaSource',
        runS: 20,
        frames: { fps: 30, refreshHz: 60, foreignMs: -150379614 },
        actions: [{ at: 8, seek: 12 }],
    },
    {
        name: 'frame-clock-fast',
        what: 'the audio context runs 40 ppm fast against the picture, which reports every frame on time',
        runS: 38,
        clockRate: 1 - 40e-6,
        frames: { fps: 30, refreshHz: 60 },
        lagTolMs: 1.5,
        check: driftCheck,
    },
    // The same busy main threads on the frame clock: while its window is
    // young the feed schedules only 2 s ahead (PF_YOUNG_HORIZON_S), so a
    // late timer or a long task has less sound in hand to cover it.
    {
        name: 'frame-clock-long-tasks',
        what: 'frame clock; 0.7 s long tasks every second, on a device whose decode takes 0.5 s',
        runS: 20,
        startLimitS: 4.5,
        decodeMs: 500,
        frames: { fps: 30, refreshHz: 60 },
        lagTolMs: 0.5,
        mainThread: { tasks: longTasks(0.5, 20, 1, 0.7) },
    },
    {
        name: 'frame-clock-late',
        what: 'frame clock; every timer, fetch and decode callback runs 600 ms late, on a device whose decode takes 0.4 s',
        runS: 20,
        startLimitS: 4.5,
        decodeMs: 400,
        frames: { fps: 30, refreshHz: 60 },
        lagTolMs: 0.5,
        mainThread: { lateMs: 600 },
    },
    {
        name: 'frame-clock-slow-busy',
        what: 'frame clock; a slow device (decode 0.6 s) whose main thread runs 400 ms long tasks every second',
        runS: 22,
        startLimitS: 6,
        decodeMs: 600,
        frames: { fps: 30, refreshHz: 60 },
        lagTolMs: 0.5,
        mainThread: { tasks: longTasks(0.5, 22, 1, 0.4) },
    },
    // ---- a show of several Periods (earshot's GPAC packager) ----
    {
        name: 'periods-next-run',
        what: 'a show of two Periods: the second run starts at 15 s as a new Period of the same manifest, right where the first ends, and the picture plays on into it',
        runS: 40,
        live: { onAirS: 40, delayS: 10, restartAtS: 15, periods: true },
    },
    {
        name: 'periods-gap',
        what: 'a show of two Periods with 4 s between the first run\'s end and the second\'s start, which the picture waits out',
        runS: 44,
        live: { onAirS: 40, delayS: 10, restartAtS: 15, gapS: 4, periods: true },
    },
    {
        name: 'periods-three-runs',
        what: 'a show of three Periods, the second one short (8 s), each starting right where the one before ends',
        runS: 50,
        live: { onAirS: 40, delayS: 10, restartAtS: [12, 20], periods: true },
    },
    {
        name: 'periods-chromium',
        what: 'the Chromium route through a show of two Periods: dash.js loads each Period\'s init and segments, with presentation times',
        runS: 40,
        native: true,
        live: { onAirS: 40, delayS: 10, restartAtS: 15, periods: true },
    },
    {
        name: 'periods-chromium-gap',
        what: 'the Chromium route through two Periods with a 4 s gap between them',
        runS: 44,
        native: true,
        live: { onAirS: 40, delayS: 10, restartAtS: 15, gapS: 4, periods: true },
    },
    // The last S element of a live timeline with a negative @r, which
    // DASH-IF IOP 4.3 4.4.3.4 asks for: it runs to the Period's end or, in an
    // open Period, to the next update. The feed read it as no segments at
    // all, so nothing sounded, until hoast360's fix (rf77).
    {
        name: 'open-timeline',
        what: 'a live stream whose timeline ends in an S element with r="-1"',
        runS: 40,
        live: { onAirS: 40, delayS: 10, periods: true, openEnd: true },
        check: openEndCheck(),
    },
    {
        name: 'open-timeline-next-run',
        what: 'the same with a second Period starting at 15 s, which closes the first one',
        runS: 40,
        live: { onAirS: 40, delayS: 10, restartAtS: 15, periods: true, openEnd: true },
        check: openEndCheck(15),
    },
    {
        name: 'open-timeline-gap',
        what: 'the same with 4 s between the first run\'s end and the second\'s start',
        runS: 44,
        live: { onAirS: 40, delayS: 10, restartAtS: 15, gapS: 4, periods: true, openEnd: true },
        check: openEndCheck(11),
    },
];
