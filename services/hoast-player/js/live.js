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
    // An owner or a guest connected whose first segments are not out yet is
    // starting too: the badge said idle for the seconds of every takeover,
    // between the loop's stop and the sender's first segments (measured
    // 2026-12-22, the owner on air and the badge idle on all three pages).
    var starting = p.live || p.source_running || p.starting || heldFor(p) === 'starting';
    // WHOSE stream this is, not just that one exists. The badge read
    // LIVE for the demo loop, a guest and an owner alike, so when the
    // loop resumed after a guest session the picture changed while the
    // page said the same thing, and a viewer could not tell whether
    // they were still watching the guest. sourceLabel() above says
    // how the three are told apart. The words themselves are decided in
    // setBroadcastBadge (shared.js), which status.js uses too.
    var who = (starting || p.ready) ? sourceLabel(p) : '';
    // A sender whose connection was lost holds its show open for it to come
    // back (p.reconnect_s): neither idle, which said nothing is on and was
    // what this badge read through an owner's reconnect window (measured
    // 2026-12-21), nor live. Only an owner's window and a lost guest's grace
    // set reconnect_s, and the guest's is the one in state 'grace'.
    if (p.reconnect_s != null)
        setBroadcastBadge(false, false,
            p.endpoint && p.endpoint.state === 'grace' ? 'guest' : 'owner', 'reconnecting');
    else
        setBroadcastBadge(p.ready, starting, who);
    noteShow(p);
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
// 'reconnect' while the sender's connection is lost and its show waits for
// it to come back (p.reconnect_s, an owner's reconnect window or a lost
// guest's grace), 'starting' when an owner or a guest is connected and its
// first segments are not out yet (a guest back after a lost connection, for
// one), 'grace' while a guest that stopped keeps its slot for GUEST_GRACE_S
// in case it comes back. The idle screen offered Start in all three
// (measured 2026-12-21: 9 s for a visitor arriving as a guest came back, a
// whole grace for one arriving after a stop, and the rest of an owner's
// reconnect window for a page whose show had ended).
function heldFor(p) {
    if (p.reconnect_s != null) return 'reconnect';
    var st = p.endpoint && p.endpoint.state;
    if (p.owner || st === 'owner' || st === 'live' || st === 'handover') return 'starting';
    if (st === 'grace') return 'grace';
    return '';
}

function showReconnect() {
    var sub = document.getElementById('gateReconnectSub');
    if (sub) sub.textContent = 'Waiting for it to come back.';
    show('gateReconnect');
}

function showGrace(p) {
    var left = p.endpoint && p.endpoint.remaining_s, sub = document.getElementById('gateHeldSub');
    if (sub) sub.textContent = left > 0
        ? 'If it does not, the demo loop starts in about ' + left + ' second' + (left === 1 ? '' : 's') + '.'
        : 'If it does not, the demo loop starts in a moment.';
    show('gateHeld');
}

// The idle screen, or what to say instead while the slot is held.
function showIdle(p) {
    var held = heldFor(p);
    if (held === 'reconnect') { showReconnect(); return; }
    if (held === 'starting') { show('gateWait'); return; }
    if (held === 'grace') { showGrace(p); return; }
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

// "Starting the stream", with the server's countdown
function showStarting(p) {
    show('gateWait');
    startWaiting();
    if (p.ready_in_s != null && (waitLeft == null || p.ready_in_s < waitLeft))
        waitLeft = p.ready_in_s;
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
// the show the element plays (its availabilityStartTime, as p.show gives it),
// its projection and who sent it; showEndedAt: when it ended, null while it
// plays
var playedShow = null, playedProj = null, playedWho = '', showEndedAt = null, joining = false;

// The same show? p.show is the manifest's availabilityStartTime, which GPAC
// writes again for every run of a show and now and then a millisecond off
// (…53.843Z, then …53.842Z, measured 2026-12-21); two shows are always
// seconds apart.
function sameShow(a, b) {
    var x = Date.parse(a), y = Date.parse(b);
    return isFinite(x) && isFinite(y) ? Math.abs(x - y) < 2000 : a === b;
}

// WHO SENT A SHOW. The page plays about 30 s behind the server, so the sender
// on air NOW is often not the one of the show the page plays or joins: a show
// joined while an owner was already back on air was labelled the owner's
// although it was the demo loop's (measured 2026-12-21). /api/live's show_by
// is telemetry's answer for p.show itself (who held the slot when that show
// began) and wins. Without it (a telemetry from before it) the first name
// heard while the show was on air stands, which is wrong for a page that
// opens in the seconds of a takeover: the new sender is named then while the
// show is still the old one's (measured 2026-12-22, 9 s under PACKAGER=ffmpeg).
// Every show /api/live reported is listed, named or not (who ''), so that
// elementShow's answer can be checked against them.
var showWho = [];

function entryOf(show) {
    for (var i = showWho.length - 1; i >= 0; i--)
        if (sameShow(showWho[i].show, show)) return showWho[i];
    return null;
}

function noteShow(p) {
    if (!p.show) return;
    var e = entryOf(p.show);
    if (!e) {
        e = { show: p.show, who: '' };
        showWho.push(e);
        if (showWho.length > 50) showWho.shift();
    }
    if (p.show_by) e.who = p.show_by;
    else if (!e.who && !p.show_ended) e.who = sourceLabel(p);
}

function whoOf(show) {
    var e = entryOf(show);
    return e ? e.who : '';
}

// The show of the manifest dash.js plays from: its availabilityStartTime, the
// value /api/live calls show. dash.js follows a new manifest at the same
// address by itself under PACKAGER=ffmpeg, where every encoder run is a show,
// so a show the page did not join itself is still known (the panel said "The
// demo loop has ended." for a guest's stream before, FFMPEG-GUEST-GRACE.md).
// It is the manifest's show, not yet the picture's: dash.js reads the next
// manifest 8 to 10 s before the picture gets there (followShow). A value
// /api/live never reported is no answer: dash.js 4.7.4 puts the manifest's
// load time in its place when the attribute is missing, as in a static
// manifest (DashManifestModel.getMpd), though it kept the dynamic manifest's
// value after the switch to static in every run measured. null when dash.js
// cannot say.
function elementShow() {
    try {
        var mp = window.hoast360.videoPlayer.dash.mediaPlayer;
        var s = mp.getActiveStream();
        var af = s && s.getStreamInfo().manifestInfo.availableFrom;
        var t = af ? new Date(af).getTime() : NaN;
        if (!isFinite(t) || t <= 0) return null;
        var iso = new Date(t).toISOString();
        return entryOf(iso) ? iso : null;
    } catch (e) {
        return null;
    }
}

// The page now plays show p.show: from the start, a join, a rejoin.
function playing(p) {
    playedShow = p.show || null;
    playedProj = projectionOf(p);
    playedWho = whoOf(playedShow) || sourceLabel(p);
    // the new show's clock starts afresh: a still element before the join
    // must not count against it, and its currentTime is not comparable
    lastVt = null; lastMoveAt = Date.now(); topVt = null;
    nextShow = null; nextSince = 0; jumpedAt = 0; jumpTo = null; landedAt = 0; endLost = false;
}

// The projection the player shows for p: no declaration is 360-2d, `360`
// is `360-2d`, and ?projection= in this page's address outranks both
// (chooseProjection in player.js).
function projectionOf(p) {
    return chooseProjection(p.projection, 'sender').value;
}

// Who is on air after the end: owner, guest, the demo loop, or nobody yet.
// 'reconnect': the sender's connection was lost and its show waits for it;
// 'grace': a guest that stopped still holds the slot for a quick restart.
// In both nothing can be named yet, but something will follow.
function nextUp(p) {
    if (p.reconnect_s != null) return 'reconnect';
    if (p.owner) return 'owner';
    var st = p.endpoint && p.endpoint.state;
    if (st === 'live' || st === 'handover') return 'guest';
    if (p.source_running || p.starting) return 'demo';
    if (st === 'grace') return 'grace';
    return '';
}

// What the page says once the show it played has stopped: the same as a
// visitor arriving then is told (pollGate's gate), so two viewers never read
// different things. A lost sender's show waiting for it is the reconnect
// slate (under PACKAGER=ffmpeg the manifest turns static when an SRT
// connection is lost, so the element ends while the sender may still come
// back), a stopped guest's grace the held panel, and otherwise the end.
function showEndPanel(p) {
    var next = nextUp(p);
    if (next === 'reconnect') { endLost = true; showReconnect(); return; }
    if (next === 'grace') { showGrace(p); return; }
    // A sender of the same kind as the one whose show ended is connecting
    // (senderBack): a visitor arriving is told "Starting the stream", so this
    // page says it too, where it said "The stream has ended." with "The live
    // stream starts in a moment." (reviews of 2026-12-22, a lost SRT guest
    // back under ffmpeg).
    if (senderBack(p)) { showStarting(p); return; }
    var msg = document.getElementById('gateEndedMsg');
    var sub = document.getElementById('gateEndedSub');
    // the demo loop gives way to a live stream: say which ended
    if (msg) msg.textContent = (whoOf(playedShow) || playedWho) === 'demo' && next && next !== 'demo'
        ? 'The demo loop has ended.' : 'The stream has ended.';
    if (sub) {
        sub.textContent = next === 'demo' ? 'The demo loop starts in a moment.'
            : next === 'owner' || next === 'guest' ? 'The live stream starts in a moment.' : '';
        sub.hidden = !sub.textContent;
    }
    show('gateEnded');
}

// Is a sender of the same kind as the one whose show the page played, which
// has ended, connecting? PACKAGER=ffmpeg ends a show the moment its sender's
// connection is lost (the manifest turns static), and the page, about 30 s
// behind, often reaches that end only after the sender is back: a guest back
// within its grace, or an owner (no reconnect window under ffmpeg) back before
// the demo loop came up. Then /api/live has never said reconnect_s to this
// page. What it can tell is the KIND of sender: an owner after an owner's show,
// a guest after a guest's, connecting now, with the show on air still the
// ended one (the first segments are not out) or a new one by that kind of
// sender. A show that the slate followed (endLost) counts whoever connects.
// That is wider than "the same sender back after a lost connection": an owner
// who stopped on purpose and pushes again, another owner stream name, or
// another guest after the grace match too. The rule it keeps is the page's
// rule: a visitor arriving then is told "Starting the stream", and so is this
// page (an owner's stop and restart no longer says the show ended; review of
// 2026-12-22, round 3). After the demo loop's show the page still says the loop
// ended and who comes next, since that is what changed for the viewer.
function senderBack(p) {
    if (heldFor(p) !== 'starting') return false;
    if (endLost) return true;
    var who = whoOf(playedShow) || playedWho;
    if ((who !== 'owner' && who !== 'guest') || nextUp(p) !== who) return false;
    return !p.show || sameShow(p.show, playedShow) || whoOf(p.show) === who;
}

function onShowEnded() {
    if (!gateStarted || showEndedAt !== null) return;
    showEndedAt = Date.now();
    endLost = false;
    backAt = null;
    // The element stands still from here until the next show is joined,
    // which can take minutes (a guest's grace): no reload meanwhile.
    holdStall(true);
    showEndPanel(window.__LAST_P__ || {});
    schedule(3000);
    // and a poll at once, for who comes next
    pollGateFirst = false;
    pollGate();
}

// Attaches p's manifest afresh in place (hoast360.switchSource) and calls
// then() once attached: the next show after an end, or the same show again
// after its sender came back. A show the running player cannot show (another
// ambisonic order or projection than it was built for) reloads the page
// instead: an owner back with a square 180-2d picture was shown as 360 for
// the whole of its return (measured 2026-12-21, RECONNECT.md).
function joinShow(p, then) {
    if (joining) return;
    joining = true;
    var mpd = p.mpd || window.__MPD__ || '/dash/hoast_demo.mpd';
    orderFromMpd(mpd).then(function (order) {
        joining = false;
        var h = window.hoast360;
        var same = h && typeof h.switchSource === 'function' && h.order === order
            && projectionOf(p) === playedProj;
        if (!same || !h.switchSource(mpd)) { location.reload(); return; }
        loudness.order = order;
        loudnessFromLive(p);
        playing(p);
        then();
    });
}

function joinNextShow(p) {
    joinShow(p, function () {
        stopWaiting();
        holdStall(false);
        showEndedAt = null;
        reconnecting = false; backAt = null;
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
// sender has been back REJOIN_MS, the page joins the show afresh in place
// (joinShow), which starts at the new Period; the panel stays until the
// picture moves. A sender that does not come back ends the show, and the end
// panel follows (onShowEnded).
var REJOIN_MS = 15000;
var reconnecting = false, backAt = null, lastVt = null, lastPollAt = 0, lastMoveAt = 0, movedNow = false;
// nextShow: the show of the manifest dash.js reads, while the picture is still
// on playedShow, and since when (the poll before it was first seen); jumpedAt:
// the poll at which the element's clock was last seen gone back, jumpTo: where
// it stood then, jumpAtStart: whether that is the start of dash.js's Period or
// of its DVR window (landedAtStart); landedAt: the later poll at which the
// clock was still on from there, for a jump to such a start, 0 until then (a
// crossing onto the next show lands at its start); endLost: the show
// ended while its sender's connection was lost (showEndPanel); stillRejoinAt:
// the last rejoin of a still picture on the show on air; topVt: the furthest
// the element got in this show, and replaying: it plays below that again (a
// jump back inside the show), so what it shows is not the sender's new picture
var nextShow = null, nextSince = 0, jumpedAt = 0, jumpTo = null, jumpAtStart = false, landedAt = 0;
var endLost = false, stillRejoinAt = 0;
var topVt = null, replaying = false;

// Has the picture played since the last poll? At least half the time between
// the polls counts: a stalled element nudged by a few hundredths of a second
// (dash.js does that at a gap) has not moved. Read on every poll while the
// page plays, so that "still for 15 s" means the element's own stillness.
function elementMoved() {
    var v = document.querySelector('video');
    var t = v ? v.currentTime : null, now = Date.now();
    // movedNow: measured moving since the last poll, not merely within the
    // start-up allowance a join gives (playing())
    movedNow = t !== null && lastVt !== null && !v.paused
        && t - lastVt >= 0.5 * (now - lastPollAt) / 1000;
    if (movedNow) lastMoveAt = now;
    // the clock went back: onto another timeline, or back inside this one.
    // Taken for a landing only at the next poll, if the clock is still on from
    // where it went (at most the time between the polls on, standing still
    // included): Safari now and then reads currentTime 0 for one poll and the
    // element's place the next (three times in the harness's samples,
    // faults-ut1, rel172-grace, rel172-grace2), and one such read is no jump
    if (jumpTo !== null && !landedAt && t !== null) {
        if (t >= jumpTo - 1 && t <= jumpTo + (now - jumpedAt) / 1000 + 1) {
            if (jumpAtStart) landedAt = now;
        } else {
            jumpedAt = 0; jumpTo = null;
        }
    }
    if (t !== null && lastVt !== null && t < lastVt - 1) {
        jumpedAt = now;
        jumpTo = t;
        // the most it can have played since the jump: the time since the poll before
        jumpAtStart = landedAtStart(t, (now - lastPollAt) / 1000);
        landedAt = 0;
    }
    if (t !== null && (topVt === null || t > topVt)) topVt = t;
    replaying = t !== null && topVt !== null && t < topVt - 1;
    lastVt = t; lastPollAt = now;
    return now - lastMoveAt < 2500;
}

// Did a clock that went back to t, read span seconds after the poll before,
// land at the start of what dash.js now plays? A crossing onto the next show
// lands where dash.js seeks it: the start of its current Period (0 for a
// show's first Period under PACKAGER=ffmpeg, its run's start in the show under
// gpac), or the start of its DVR window, which is that Period's start for a
// young show and later for one older than its time-shift buffer when the page
// gets there (the seek probe read "49.94 -> 0 dvr=[0,9.57]" on every page in
// gg-ffmpeg-r3). The clock can have played up to span seconds since (2 s
// allowed on top), and the window's start moved on by as much. A jump back
// inside the show it plays (30 s back on every page, measured 2026-12-22 under
// gpac) lands at neither, nor did any of the 29 crossings measured under
// ffmpeg land later than 0.93 s past the Period start. A later landing, at
// the DVR window's start, has not been seen on the stack; the simulation
// covers it (ffmpegCrossLandsLate in tests/player-page/live_shows_sim.mjs).
function landedAtStart(t, span) {
    var mp;
    try { mp = window.hoast360.videoPlayer.dash.mediaPlayer; } catch (e) { return false; }
    // past start by at most span + 2 s, and before it by at most `before`
    var near = function (start, before) { return isFinite(start) && t - start > -before && t - start < span + 2; };
    var ps = 0;
    try {
        var s = mp.getActiveStream();
        var st = s && s.getStreamInfo().start;
        if (isFinite(st)) ps = st;
    } catch (e) { /* 0: the first Period */ }
    if (near(ps, 1)) return true;
    try {
        var m = mp.getDashMetrics();
        var dvr = m.getCurrentDVRInfo('video') || m.getCurrentDVRInfo('audio');
        return !!(dvr && dvr.range && near(dvr.range.start, span + 1));
    } catch (e) {
        return false;
    }
}

function holdStall(on) {
    var h = window.hoast360;
    if (h && typeof h.holdStall === 'function') h.holdStall(on);
}

// DASH.JS MOVED TO ANOTHER SHOW BY ITSELF (PACKAGER=ffmpeg, where every encoder
// run is a show at the same address). It reads the next manifest 8 to 10 s
// before the picture gets there (measured 2026-12-22: a guest's show named by
// dash.js at 79.1 s while the loop's buffer still played, the picture on it
// at 89.1 s), and the picture gets onto the new timeline only by a jump of its
// clock back. So the page takes the new show for the one it plays only once
// the clock went back after dash.js named it (or in the poll before), landed
// at the start of dash.js's Period or DVR window (landedAtStart), and was
// still on from there at the next poll (elementMoved): taken at the naming, a
// picture that then stood at the end of the old show counted as a stall on the
// show on air, neither the end it was nor recovered; a jump back inside the
// old show is not a crossing; and a single read of 0 is not a jump (reviews of
// 2026-12-22).
function followElement(pollBefore) {
    var es = elementShow();
    if (!es || sameShow(es, playedShow)) { nextShow = null; return; }
    if (!nextShow || !sameShow(nextShow, es)) { nextShow = es; nextSince = pollBefore; }
    if (landedAt && jumpedAt >= nextSince) {
        playedShow = es;
        playedWho = whoOf(es) || playedWho;
        nextShow = null;
        jumpTo = null; landedAt = 0;
        topVt = lastVt;
        replaying = false;
    }
}

// The page plays a show (gateStarted): follows it through a lost connection
// and to its end. true when it decided what the page shows; false when the
// idle checks in pollGate apply (a show playing, or an ended show with
// nothing to follow).
function followShow(p) {
    var pollBefore = lastPollAt;
    var moving = elementMoved();
    if (showEndedAt === null) followElement(pollBefore);
    if (p.reconnect_s != null) {
        if (!reconnecting) { reconnecting = true; holdStall(true); schedule(2000); }
        backAt = null;
        if (showEndedAt !== null) showEndPanel(p);
        // a picture that replays what it already showed (dash.js jumped back
        // inside the show) is no news from the sender: the slate stays over it
        // (measured 2026-12-22 in Safari: 30 s of the show again, twice, with no
        // panel)
        else if (!moving || replaying) showReconnect();
        return true;
    }
    if (showEndedAt === null) {
        if (reconnecting) {
            if (movedNow && !replaying) {
                // back and playing (or still playing what it had); measured,
                // since a rejoin's start-up allowance is not a moving picture
                reconnecting = false; backAt = null;
                holdStall(false);
                var g = document.getElementById('gate'); if (g) g.hidden = true;
                schedule(10000);
                return true;
            }
            if (p.show_ended || (p.show && playedShow && !sameShow(p.show, playedShow))) {
                // the window ran out (or another sender began a show): the
                // end, at once; the slate has been up the whole window
                reconnecting = false;
                onShowEnded();
                return true;
            }
            // the sender is back, and the same show goes on
            if (backAt === null) backAt = Date.now();
            if (p.ready && Date.now() - backAt > REJOIN_MS) {
                console.warn('live: the sender is back and the picture has not moved; rejoining');
                backAt = Date.now();
                joinShow(p, function () { /* the slate stays until the picture moves */ });
            }
            return true;
        }
        // An ended show whose element stands still without firing ended
        // is over all the same. dash.js 4.7.4 leaves the element short of
        // the end now and then after a Period change (measured
        // 2026-12-21); by then the static manifest may already have made
        // way for the next show, so a new show counts as the end too.
        if (Date.now() - lastMoveAt > 15000
                && (p.show_ended || (p.show && playedShow && !sameShow(p.show, playedShow)))) {
            onShowEnded();
            return true;
        }
        // A picture that stands still on the show on air has not ended: it is
        // stuck (a decode error the player's own recovery did not get past,
        // measured under PACKAGER=ffmpeg after dash.js moved to the loop's
        // show by itself, FFMPEG-GUEST-GRACE.md case e). Rejoined in place, no
        // panel, at most every 30 s; the player's stall watchdog (a reload at
        // 60 s) stays the last resort. A paused element is the viewer's.
        var vid = document.querySelector('video');
        if (Date.now() - lastMoveAt > REJOIN_MS && vid && !vid.paused
                && p.ready && p.show && !p.show_ended && sameShow(p.show, playedShow)
                && Date.now() - stillRejoinAt > 30000) {
            console.warn('live: the picture stands still on the show on air; rejoining');
            stillRejoinAt = Date.now();
            joinShow(p, function () {});
            return true;
        }
        // playing: the idle checks in pollGate apply (the source stopped
        // under a show that has not ended)
        return false;
    }
    // the show has ended: its panel, then the next show
    if (reconnecting) { reconnecting = false; holdStall(true); schedule(3000); }
    showEndPanel(p);
    var nextReady = p.ready && p.show && !p.show_ended && !sameShow(p.show, playedShow);
    // A returning sender's new show that is already ready is joined at once: a
    // visitor arriving then plays it, and this page would otherwise say
    // "Starting the stream" over a show it could play, for SHOW_END_MS (review
    // of 2026-12-22, round 3, a lost guest back before the page reached its end)
    if (nextReady && senderBack(p)) { joinNextShow(p); return true; }
    if (Date.now() - showEndedAt < SHOW_END_MS) return true;
    if (nextReady) {
        joinNextShow(p);
        return true;
    }
    // still on its way: the panel stays up
    if (nextUp(p) || p.live) return true;
    // nothing follows: the idle gate, as for any stop
    return false;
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
    // ?page=live: telemetry counts these polls, and only these, as a page
    // waiting for the demo loop to come back (viewers() in collect.py); the
    // answer at load is every page's, the on-demand page's too
    var answer = pollGateFirst ? LIVE_AT_START
        : fetch('/api/live?page=live', { cache: 'no-store' })
            .then(function (r) { return r.json(); });
    pollGateFirst = false;
    answer
        .then(function (p) {
            setBadge(p);
            showBuildVersion(p.version);
            if (gateStarted && followShow(p)) return;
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
                showReconnect();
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
                showStarting(p);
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
