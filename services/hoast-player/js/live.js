// The live page: the readiness gate over the player, the Broadcast badge,
// the start and retry buttons, and the /api/live polling behind them. Only
// init() (called by boot() in page.js on the live page) starts anything.
// showBuildVersion and fetchBuildVersionOnce serve the VOD page too.

// The player is initialised only once the manifest advertises enough
// media. dash.js is pinned to a 30 s live delay and throws
// "Cannot read properties of null (reading 'range')" on a shorter
// timeline, never recovering. Measured on a cold start: fresh segments
// at t+6 s, but playable only from ~t+43 s. So we gate on /api/live's
// `ready`, which also covers a visitor arriving while the stream is down.
var gateStarted = false, gateTimer = null, probeOk = false;
// Set when the gate is brought back after the source stopped under an
// already-running session (on-demand idling makes that routine, not
// exotic). Recovery then goes through a reload rather than straight
// back into beginPlayback: hoast360.initialize() is not re-entrant.
var gateRearmed = false;
// /api/live failures are counted in window.gateProbeFails (pollGate's
// catch) and acted on from the second one, so one dropped poll is
// tolerated; the counter is never reset, so the count is cumulative
// over the page's life rather than strictly consecutive. A rolling
// restart of telemetry produces a 502 window of a few seconds.

// The badge and dot are driven from this probe rather than the 60 s
// status file: on-demand makes the stream's state change in seconds, and
// a minute of lag would show LIVE over an idle player.
// Which stream is on air, from what the arbiter knows: p.owner is its
// owner latch, reported whether or not the guest endpoint is enabled,
// and endpoint.state 'live'/'handover' is a guest. The demo is named
// only while the loop is actually running or being started. Reading
// endpoint.state alone called every owner stream 'demo' on a box with
// guests disabled, where that state is always 'off'. A stream nobody
// can name (the last seconds of an ended session, still fresh on
// disk) gets no name rather than a guess.
// English only, like the rest of the page chrome: gnLang() exists for
// the two guest-facing panels, which address the person pushing a
// stream, and it is reachable only from flags inside those panels. A
// badge that is always visible must not depend on a toggle that is not.
// 'demo' rather than 'demo loop' so the badge stays on one line.
function sourceLabel(p) {
    var st = p.endpoint && p.endpoint.state;
    if (p.owner || st === 'owner') return 'owner';
    if (st === 'live' || st === 'handover') return 'guest';
    if (p.source_running || p.starting) return 'demo';
    return '';
}

function setBadge(p) {
    probeOk = true;
    window.__LAST_P__ = p;
    loudnessFromLive(p);        // player.js: the target, and the programme's level so far
    var starting = p.live || p.source_running || p.starting;
    // WHOSE stream this is, not just that one exists. The badge read
    // LIVE for the demo loop, a guest and an owner alike, so when the
    // loop resumed after a guest session the picture changed while the
    // page said the same thing, and a viewer could not tell whether
    // they were still watching the guest. sourceLabel() above says
    // how the three are told apart. The words themselves are decided in
    // setBroadcastBadge (shared.js), which status.js uses too.
    var who = (starting || p.ready) ? sourceLabel(p) : '';
    setBroadcastBadge(p.ready, starting, who);
    // The manifest to play comes from the probe, not a baked-in stream
    // name, so this page serves whichever stream currently owns the box.
    if (p.mpd) window.__MPD__ = p.mpd;
    setGuestCell(p.endpoint);
    // window.__LAST_P__ (set above) carries p.projection and
    // p.projection_notice; the notice box reads them from there
    renderProjNotice();
}

function schedule(ms) {
    if (gateTimer) clearInterval(gateTimer);
    gateTimer = setInterval(pollGate, ms);
}

function show(id) {
    ['gateIdle', 'gateWait', 'gateEnded', 'gateReconnect', 'gateHeld', 'gateErr'].forEach(function (k) {
        var e = document.getElementById(k); if (e) e.hidden = (k !== id);
    });
    var g = document.getElementById('gate'); if (g) g.hidden = false;
}

// A stream is on its way that the page cannot play yet, and the Start
// button would only be refused ("a guest session holds the stream"):
// 'starting' when an owner or a guest is connected and its first segments
// are not out yet (a guest back after a lost connection, for one), 'grace'
// while a guest that stopped keeps its slot for GUEST_GRACE_S in case it
// comes back. The idle screen offered Start in both (measured 2026-12-21:
// 9 s for a visitor arriving as a guest came back, and a whole grace for
// one arriving after a stop).
function heldFor(p) {
    var st = p.endpoint && p.endpoint.state;
    if (p.owner || st === 'owner' || st === 'live' || st === 'handover') return 'starting';
    if (st === 'grace') return 'grace';
    return '';
}

// The idle screen, or what to say instead while the slot is held.
function showIdle(p) {
    var held = heldFor(p);
    if (held === 'starting') { show('gateWait'); return; }
    if (held === 'grace') {
        var left = p.endpoint.remaining_s, sub = document.getElementById('gateHeldSub');
        if (sub) sub.textContent = left > 0
            ? 'If it does not, the demo loop starts in about ' + left + ' second' + (left === 1 ? '' : 's') + '.'
            : 'If it does not, the demo loop starts in a moment.';
        show('gateHeld');
        return;
    }
    show(p.on_demand ? 'gateIdle' : 'gateErr');
}

// The server's countdown drops in ~5 s steps, because the manifest grows
// one audio segment at a time. Shown raw it looks frozen, so the value is
// interpolated locally between polls and only resynced when the server's
// estimate is lower than where we have ticked to.
var waitLeft = null, waitTicker = null, waitStartedAt = 0;

function tickWait() {
    var sub = document.getElementById('gateWaitSub');
    if (!sub) return;
    if (waitLeft == null) { sub.textContent = 'This usually takes about 45 seconds.'; return; }
    waitLeft = Math.max(0, waitLeft - 1);
    sub.textContent = waitLeft > 0
        ? 'About ' + waitLeft + ' second' + (waitLeft === 1 ? '' : 's') + ' to go.'
        : 'Almost there.';
}

function startWaiting() {
    if (waitTicker) return;
    waitStartedAt = Date.now();
    waitTicker = setInterval(tickWait, 1000);
}

function stopWaiting() {
    if (waitTicker) { clearInterval(waitTicker); waitTicker = null; }
    waitLeft = null;
}

// THE END OF A SHOW. A show ends when its sender stops on purpose: earshot
// turns the manifest static (dash-end.sh), and the element plays what is
// left and fires ended. The page says so for SHOW_END_MS, then joins the next
// show in place once /api/live reports one ready (a new value in p.show), so
// the sound goes on without the tap a reload would cost; it reloads instead
// when the next show needs another ambisonic order or projection than the
// running player was built for (hoast360.switchSource). With nothing to
// follow, the idle gate comes back as for any stop (pollGate).
var SHOW_END_MS = 10000;
// the show the player plays (p.show, its availabilityStartTime), its
// projection and who sent it; showEndedAt: when it ended, null while it plays
var playedShow = null, playedProj = null, playedWho = '', showEndedAt = null, joining = false;

// The same show? p.show is the manifest's availabilityStartTime, which GPAC
// writes again for every run of a show and now and then a millisecond off
// (…53.843Z, then …53.842Z, measured 2026-12-21); two shows are always
// seconds apart.
function sameShow(a, b) {
    var x = Date.parse(a), y = Date.parse(b);
    return isFinite(x) && isFinite(y) ? Math.abs(x - y) < 2000 : a === b;
}

function playing(p) {
    playedShow = p.show || null;
    playedProj = projectionOf(p);
    playedWho = sourceLabel(p);
}

// The projection the player shows for p: no declaration is 360-2d, `360`
// is `360-2d`, and ?projection= in this page's address outranks both
// (chooseProjection in player.js).
function projectionOf(p) {
    return chooseProjection(p.projection, 'sender').value;
}

// Who is on air after the end: owner, guest, the demo loop, or nobody yet.
// 'grace': a guest that stopped still holds the slot for a quick restart,
// so nothing can be named yet, but something will follow.
function nextUp(p) {
    if (p.owner) return 'owner';
    var st = p.endpoint && p.endpoint.state;
    if (st === 'live' || st === 'handover') return 'guest';
    if (p.source_running || p.starting) return 'demo';
    if (st === 'grace') return 'grace';
    return '';
}

function showEndPanel(p) {
    var next = nextUp(p);
    var msg = document.getElementById('gateEndedMsg');
    var sub = document.getElementById('gateEndedSub');
    // the demo loop gives way to a live stream: say which ended
    if (msg) msg.textContent = playedWho === 'demo' && next && next !== 'demo'
        ? 'The demo loop has ended.' : 'The stream has ended.';
    if (sub) {
        sub.textContent = next === 'demo' ? 'The demo loop starts in a moment.'
            : next === 'owner' || next === 'guest' ? 'The live stream starts in a moment.' : '';
        sub.hidden = !sub.textContent;
    }
    show('gateEnded');
}

function onShowEnded() {
    if (!gateStarted || showEndedAt !== null) return;
    showEndedAt = Date.now();
    reconnecting = false; backAt = null;
    // The element stands still from here until the next show is joined,
    // which can take minutes (a guest's grace): no reload meanwhile.
    holdStall(true);
    showEndPanel(window.__LAST_P__ || {});
    schedule(3000);
    // and a poll at once, for who comes next
    pollGateFirst = false;
    pollGate();
}

function joinNextShow(p) {
    if (joining) return;
    joining = true;
    var mpd = p.mpd || window.__MPD__ || '/dash/hoast_demo.mpd';
    orderFromMpd(mpd).then(function (order) {
        joining = false;
        var h = window.hoast360;
        var same = h && typeof h.switchSource === 'function' && h.order === order
            && projectionOf(p) === playedProj;
        if (!same || !h.switchSource(mpd)) { location.reload(); return; }
        holdStall(false);
        loudness.order = order;
        loudnessFromLive(p);
        playing(p);
        showEndedAt = null;
        var g = document.getElementById('gate'); if (g) g.hidden = true;
        schedule(10000);
    });
}

// THE SENDER'S CONNECTION WAS LOST. The show stays open for it to come back
// (p.reconnect_s: seconds left of the owner's reconnect window or a guest's
// grace). The element plays what it has and then stands at the live edge; from
// then on the page says the stream was interrupted, and holds the player's
// stall watchdog, whose reload would cost the viewer a tap (hoast360.holdStall).
// A sender that comes back continues the same show as its next Period, after
// a gap in the show's timeline as long as it was away. dash.js 4.7.4 crosses
// that gap by itself only sometimes (measured 2026-12-21 after 75 s away: one
// page crossed 15 s after the sender's return, another stood at the end of
// the earlier Period until the show ended). So once the show is ready and the
// sender has been back REJOIN_MS, the page attaches the manifest afresh in
// place (hoast360.switchSource), which starts at the new Period; the panel
// stays until the picture moves. A sender that does not come back ends the
// show, and the end panel follows as for a stop (onShowEnded).
var REJOIN_MS = 15000;
var reconnecting = false, backAt = null, lastVt = null, lastPollAt = 0, lastMoveAt = 0;

// Has the picture played since the last poll? At least half the time between
// the polls counts: a stalled element nudged by a few hundredths of a second
// (dash.js does that at a gap) has not moved.
function elementMoved() {
    var v = document.querySelector('video');
    var t = v ? v.currentTime : null, now = Date.now();
    if (t !== null && lastVt !== null && !v.paused
            && t - lastVt >= 0.5 * (now - lastPollAt) / 1000) lastMoveAt = now;
    lastVt = t; lastPollAt = now;
    return now - lastMoveAt < 2500;
}

function holdStall(on) {
    var h = window.hoast360;
    if (h && typeof h.holdStall === 'function') h.holdStall(on);
}

// true while the page is busy with a lost connection (nothing else to decide)
function followReconnect(p) {
    var moving = elementMoved();
    if (p.reconnect_s != null) {
        if (!reconnecting) { reconnecting = true; holdStall(true); schedule(2000); }
        backAt = null;
        if (!moving) {
            var sub = document.getElementById('gateReconnectSub');
            if (sub) sub.textContent = 'Waiting for it to come back.';
            show('gateReconnect');
        }
        return true;
    }
    if (!reconnecting) return false;
    if (moving || p.show_ended) {
        // back and playing, or the show ended (the ended event brings the end
        // panel; here only the hold goes)
        reconnecting = false; backAt = null;
        holdStall(false);
        if (!p.show_ended) {
            var g = document.getElementById('gate'); if (g) g.hidden = true;
        }
        schedule(10000);
        return !!p.show_ended && showEndedAt === null;
    }
    if (backAt === null) backAt = Date.now();
    if (p.ready && Date.now() - backAt > REJOIN_MS) {
        var h = window.hoast360;
        console.warn('live: the sender is back and the picture has not moved; rejoining');
        backAt = Date.now();
        if (!h || typeof h.switchSource !== 'function'
                || !h.switchSource(p.mpd || window.__MPD__ || '/dash/hoast_demo.mpd'))
            location.reload();
    }
    return true;
}

function beginPlayback() {
    if (gateStarted) return;
    // Belt and braces for the re-armed case. Clearing gateStarted to
    // bring the gate back also re-opens every route into here - the
    // stream coming back by itself would auto-play through the
    // p.ready branch - and a second initialize() on a live instance
    // rebuilds the XR plugin and the audio graph underneath itself.
    // One reload is the only safe way back in.
    if (gateRearmed) { location.reload(); return; }
    gateStarted = true;
    stopWaiting();
    playing(window.__LAST_P__ || {});
    schedule(10000);        // keep probing, slower: the badge must stay honest
    var g = document.getElementById('gate'); if (g) g.hidden = true;
    // Whichever manifest the box is currently writing (from /api/live);
    // the literal is only the fallback for a stack without telemetry.
    var liveMpd = window.__MPD__ || "/dash/hoast_demo.mpd";
    orderFromMpd(liveMpd).then(function (order) {
        // The projection is read HERE, at the moment of starting, from
        // the newest probe: the session on air when the page loaded may
        // not be the one on air when the viewer presses play.
        var live = window.__LAST_P__ || {};
        // the order on air decides the offset from W to the headphone
        // render, so the first gain is set here, before the sound starts
        loudness.order = order;
        loudnessFromLive(live);
        hoast360.initialize(liveMpd, "/irs/", order,
                            projectionOptions(live.projection, 'sender'));
    });
}

// The badge used to be set inside pollGate, which only the live page runs,
// so the VOD page never showed a version at all. Same stack, same
// question from a visitor, so it belongs on both.
function showBuildVersion(v) {
    if (!v) return;
    var bv = document.getElementById('buildVersion');
    if (bv && bv.hidden) {
        bv.textContent = 'Ambisonic Box ' + v;
        bv.hidden = false;
    }
}

// VOD polls nothing, so it reads the answer the page asked for once at
// load (shared.js). Failure is silent on purpose: a missing badge is
// cosmetic and must not interrupt a clip that plays.
function fetchBuildVersionOnce() {
    LIVE_AT_START
        .then(function (p) { showBuildVersion(p && p.version); })
        .catch(function () {});
}

// The first poll takes the answer the page already asked for at load
// (LIVE_AT_START in shared.js) instead of asking again; every later poll
// asks afresh.
var pollGateFirst = true;
function pollGate() {
    var answer = pollGateFirst ? LIVE_AT_START
        : fetch('/api/live', { cache: 'no-store' })
            .then(function (r) { return r.json(); });
    pollGateFirst = false;
    answer
        .then(function (p) {
            setBadge(p);
            showBuildVersion(p.version);
            if (gateStarted && showEndedAt === null && followReconnect(p)) return;
            // An ended show whose element stands still without firing ended
            // is over all the same. dash.js 4.7.4 leaves the element short of
            // the end now and then after a Period change (measured
            // 2026-12-21); by then the static manifest may already have made
            // way for the next show, so a new show counts as the end too.
            if (gateStarted && showEndedAt === null && Date.now() - lastMoveAt > 15000
                    && (p.show_ended || (p.show && playedShow && !sameShow(p.show, playedShow)))) {
                onShowEnded();
                return;
            }
            if (gateStarted && showEndedAt !== null) {
                showEndPanel(p);
                if (Date.now() - showEndedAt < SHOW_END_MS) return;
                if (p.ready && p.show && !sameShow(p.show, playedShow) && !p.show_ended) {
                    joinNextShow(p);
                    return;
                }
                // still on its way: the panel stays up
                if (nextUp(p) || p.live) return;
                // nothing follows: the idle gate below, as for any stop
            }
            // The source can stop under a session that already started:
            // on-demand idling does exactly that once nobody has been
            // fetching segments for TEL_IDLE_STOP_MIN. Without this the
            // visitor is left with a dead player and no control at all,
            // because gateStarted latches true in beginPlayback() and
            // gateIdle - the only thing that can bring the stream back
            // up - is then unreachable for precisely the people who
            // need it. The same hazard the telemetry-down branch below
            // already guards against, on the path that is now common.
            // Not while someone else is taking over (nextUp), and not while
            // the element still plays out a show that has ended (the viewer
            // is 30 s behind the end): the end panel comes first, from the
            // ended event.
            if (gateStarted && p.on_demand && !p.live && !nextUp(p)
                    && !(p.show_ended && showEndedAt === null)) {
                holdStall(false);
                gateRearmed = true;
                gateStarted = false;
                var g0 = document.getElementById('gate');
                if (g0) g0.hidden = false;
                showIdle(p);
                schedule(3000);
                return;
            }
            if (gateStarted) return;
            if (p.reconnect_s != null && !p.ready) {
                stopWaiting();
                show('gateReconnect');
                return;
            }
            if (p.ready) {
                stopWaiting();
                // Straight into playback, no second button. Clicking "Start the
                // stream" grants the document a sticky user activation, so play()
                // is still honoured when the wait ends. Where it is not (Safari
                // expires activation), video.js's own play button is already
                // sitting there as the fallback, which is one familiar control
                // rather than a second bespoke one.
                return beginPlayback();
            }
            if (p.live || p.source_running || p.starting || heldFor(p) === 'starting') {
                show('gateWait');
                startWaiting();
                if (p.ready_in_s != null && (waitLeft == null || p.ready_in_s < waitLeft))
                    waitLeft = p.ready_in_s;
                // Genuinely stuck: segments appear within ~15 s of a start and the
                // readiness gate (telemetry's READY_S) waits for ~35 s of timeline,
                // so 150 s is far past both.
                if (Date.now() - waitStartedAt > 150000) {
                    stopWaiting();
                    var msg = document.getElementById('gateErrMsg');
                    if (msg) msg.textContent = 'The stream is taking much longer than usual to start. It may have failed to come up.';
                    show('gateErr');
                }
            } else {
                stopWaiting();
                showIdle(p);
            }
        })
        .catch(function () {
            if (gateStarted) return;
            // Tolerate one dropped poll before reacting; a single blip is
            // not worth a panel change at a 3 s interval.
            window.gateProbeFails = (window.gateProbeFails || 0) + 1;
            if (window.gateProbeFails < 2) return;
            if (probeOk) {
                // It answered before, so telemetry is down rather than absent.
                // Starting playback here would hide the gate, and with it the
                // only control that can bring an idle stream back up, leaving
                // the visitor pointed at a 404 manifest with no way out.
                var m = document.getElementById('gateErrMsg');
                if (m) m.textContent = 'The server status service is not responding, so the stream cannot be started from here just now. It usually comes back within a minute.';
                stopWaiting();
                show('gateErr');
                return;
            }
            // Never answered at all: most likely the stack is running without
            // telemetry, so fall back to unconditional playback as before.
            beginPlayback();
        });
}

function requestStart(btn) {
    if (btn) btn.disabled = true;
    show('gateWait');
    startWaiting();
    fetch('/api/start', { method: 'POST' })
        .then(function (r) { return r.json(); })
        .then(function (r) {
            if (!r.ok) { show('gateErr'); return; }
            // Recovering from an idle-out: reload instead of falling
            // back into beginPlayback, which would call
            // hoast360.initialize() a second time on an instance that
            // already has an XR plugin and an audio graph. The fresh
            // load takes the ordinary cold-start path (gateWait, then
            // auto-play once ready), which is the tested one.
            if (gateRearmed) location.reload();
        })
        .catch(function () { show('gateErr'); })
        .then(function () { if (btn) btn.disabled = false; });
}

function init() {
    // media events do not bubble; caught on the way down instead, as the
    // player builds its element only once playback begins
    document.addEventListener('ended', function (e) {
        if (e.target && e.target.tagName === 'VIDEO') onShowEnded();
    }, true);

    // Asked before Start (playabilityCheck in player.js): /api/start sits
    // behind the gate, so a visitor whose browser can never play the stream
    // would otherwise ask the server for a real encode and wait 45 s to find
    // out. The buttons work at once, but a click waits for the answer.
    var playable = playabilityCheck();

    var start = document.getElementById('gateStart');
    if (start) start.addEventListener('click', function () {
        playable.then(function (refused) { if (!refused) requestStart(start); });
    });

    var retry = document.getElementById('gateRetry');
    if (retry) retry.addEventListener('click', function () {
        playable.then(function (refused) { if (!refused) requestStart(retry); });
    });

    playable.then(function (refused) {
        if (refused) {
            var msg = document.getElementById('gateErrMsg');
            if (msg) msg.textContent = cannotPlayMessage(refused, 'stream');
            // Nothing to retry: the limitation is the browser, not the stream.
            if (retry && retry.parentNode) retry.parentNode.hidden = true;
            show('gateErr');
            return;
        }
        pollGate();
        schedule(3000);
    });
}
