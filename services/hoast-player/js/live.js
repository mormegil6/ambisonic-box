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
    stopWaiting();
    var sub = document.getElementById('gateReconnectSub');
    if (sub) sub.textContent = 'Waiting for it to come back.';
    show('gateReconnect');
}

function showGrace(p) {
    stopWaiting();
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
// waitShow: the show on air whose countdown waitLeft is
var waitLeft = null, waitTicker = null, waitStartedAt = 0, waitShow = null;

function renderWait() {
    var sub = document.getElementById('gateWaitSub');
    if (!sub) return;
    sub.textContent = waitLeft == null ? 'This usually takes about 45 seconds.'
        : waitLeft > 0 ? 'About ' + waitLeft + ' second' + (waitLeft === 1 ? '' : 's') + ' to go.'
        : 'Almost there.';
}

function tickWait() {
    if (waitLeft != null) waitLeft = Math.max(0, waitLeft - 1);
    renderWait();
}

// A new wait writes its text at once: the panel kept the last wait's words
// ("Almost there.") for the first second of the next one (r7c, 2026-12-22)
function startWaiting() {
    if (waitTicker) return;
    waitStartedAt = Date.now();
    renderWait();
    waitTicker = setInterval(tickWait, 1000);
}

// "Starting the stream", with the server's countdown. The countdown is the
// show's: a new show on air starts it afresh. Kept as the lowest value heard,
// a page whose show ended as a lost guest came back took the ended show's 2 s,
// and said "Almost there." for 35 s while a page that reached its end once the
// guest's new show was on air counted down from 25 s (measured 2026-12-22).
// Genuinely stuck after WAIT_LIMIT_MS: segments appear within ~15 s of a start
// and the readiness gate (telemetry's READY_S) waits for ~35 s of timeline, so
// 150 s is far past both. The error panel then stays until the wait ends
// (stopWaiting: a ready show, the idle screen, a lost connection) or another
// show is on air. Before, the next poll put the countdown back for another
// 150 s, and a page that had played a show had no limit at all and said
// "Starting the stream" for good (architecture review of 2026-12-22, D3).
var WAIT_LIMIT_MS = 150000, waitFailed = false, waitFailedShow = null;
function showStarting(p) {
    if (waitFailed && sameShow(p.show || null, waitFailedShow)) { show('gateErr'); return; }
    waitFailed = false;
    show('gateWait');
    var fresh = !waitTicker;
    startWaiting();
    var news = !sameShow(p.show || null, waitShow);
    if (news) { waitShow = p.show || null; waitLeft = null; }
    if (p.ready_in_s != null && (waitLeft == null || p.ready_in_s < waitLeft))
        waitLeft = p.ready_in_s;
    if (fresh || news) renderWait();
    if (Date.now() - waitStartedAt > WAIT_LIMIT_MS) {
        stopWaiting();
        waitFailed = true; waitFailedShow = p.show || null;
        var msg = document.getElementById('gateErrMsg');
        if (msg) msg.textContent = 'The stream is taking much longer than usual to start. It may have failed to come up.';
        show('gateErr');
    }
}

function stopWaiting() {
    if (waitTicker) { clearInterval(waitTicker); waitTicker = null; }
    waitLeft = null; waitShow = null; waitFailed = false;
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
var playedShow = null, playedProj = null, playedWho = '', showEndedAt = null, joining = false, unnamedGapAt = 0;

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
    // a show the page took before /api/live reported it (adoptShow) gets its
    // sender now
    if (!playedWho && playedShow && sameShow(e.show, playedShow)) playedWho = e.who;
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
// manifest 7.0 to 10.9 s before the picture gets there (onSeeking). In a
// dynamic manifest availabilityStartTime is required, so dash.js's value is
// the show. A static one may leave it out, and then dash.js puts the
// manifest's load time in its place (DashManifestModel.getMpd), which names no
// show, though it can fall within 2 s of the next one's start. dash.js takes
// such a manifest when it attaches to a show that has ended, and, from
// hoast360 rf77 on, at the end of a show it is playing. null then, and
// whenever dash.js names no show the page can take: the page keeps the show it
// has. A static manifest that does give the time counts once /api/live has
// reported that show.
function elementShow() {
    try {
        var mp = window.hoast360.videoPlayer.dash.mediaPlayer;
        var s = mp.getActiveStream();
        var mi = s && s.getStreamInfo().manifestInfo;
        var af = mi && mi.availableFrom;
        var t = af ? new Date(af).getTime() : NaN;
        if (!isFinite(t) || t <= 0) return null;
        var loaded = mi.loadedTime ? new Date(mi.loadedTime).getTime() : NaN;
        if (mi.isDynamic !== true && t === loaded) return null;
        var iso = new Date(t).toISOString();
        return mi.isDynamic === true || entryOf(iso) ? iso : null;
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
    vPos = null; vPlayed = false; playedSincePoll = 0; lastMoveAt = Date.now();
    topVt = null; replaying = false; endLost = false;
    named = null; stuck = false;
}

// The page now plays `show`, which it found by itself (kind: how, for the
// "live:" line): the crossing, a new source, the late adoption. Who sent it is
// what /api/live said while it was on air; a show /api/live has not reported
// yet gets its name at the poll that does (whoOf reads the list then).
function adoptShow(show, kind, from, to) {
    noteLive(kind, from, to, show);
    playedShow = show;
    playedWho = whoOf(show);
    topVt = to; replaying = false;
    named = null;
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
    // A sender of the same kind as the one whose show ended is on air, its
    // first segments out or not (senderBack): a visitor arriving is told
    // "Starting the stream", so this page says it too, where it said "The
    // stream has ended." with "The live stream starts in a moment." (reviews
    // of 2026-12-22, a lost SRT guest back under ffmpeg).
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
// has ended, on air, whether its first segments are out or not (heldFor
// says 'starting' for any owner or guest)? PACKAGER=ffmpeg ends a show the
// moment its sender's connection is lost (the manifest turns static), and
// the page, about 30 s behind, often reaches that end only after the sender
// is back: a guest back within its grace, or an owner (no reconnect window
// under ffmpeg) back before the demo loop came up. Then /api/live has never
// said reconnect_s to this page. What it can tell is the KIND of sender: an
// owner after an owner's show, a guest after a guest's, on air now, with
// the show on air still the ended one (the first segments are not out) or a
// new one by that kind of sender. A show that the slate followed (endLost)
// counts whoever connects. That is wider than "the same sender back after a
// lost connection": an owner who stopped on purpose and pushes again,
// another owner stream name, or another guest after the grace match too.
// The rule it keeps is the page's rule: a visitor arriving then is told
// "Starting the stream", and so is this page (an owner's stop and restart
// no longer says the show ended; review of 2026-12-22, round 3). After the
// demo loop's show the page still says the loop ended and who comes next,
// since that is what changed for the viewer.
function senderBack(p) {
    if (heldFor(p) !== 'starting') return false;
    if (endLost) return true;
    var who = whoOf(playedShow) || playedWho;
    if ((who !== 'owner' && who !== 'guest') || nextUp(p) !== who) return false;
    return !p.show || sameShow(p.show, playedShow) || whoOf(p.show) === who;
}

// The show the page plays has ended. fresh: the /api/live answer that decided
// it (followShow, followStuck), whose panel shows at once. At the element's
// ended event (no answer given) the last answer predates the end and cannot
// say what follows: under PACKAGER=ffmpeg a crossing seeks the picture to the
// start of the next show's DVR window (PlaybackController.updateCurrentTime,
// measured as seeks to 0), so the page plays that show only seconds behind
// live, and a sender lost within one 10 s poll makes the element end before
// any poll has reported the end. The last answer then still calls the show on
// air, and its panel ("Starting the stream" for a guest on air) flashed before
// the poll that says it ended and puts up the slate. So the panel waits for
// the poll the page makes at once, and shows from the last answer only when
// that poll fails (pollGate's catch).
function onShowEnded(fresh) {
    if (!gateStarted || showEndedAt !== null) return;
    showEndedAt = Date.now();
    endLost = false;
    backAt = null;
    // The element stands still from here until the next show is joined,
    // which can take minutes (a guest's grace): no reload meanwhile.
    holdStall(true);
    stuck = false;
    if (fresh) showEndPanel(fresh);
    else endedPanelOwed = true;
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
// the whole of its return (measured 2026-12-21, RECONNECT.md). An order that
// cannot be read (the manifest's fetch failed or timed out: orderFromMpd's
// null) keeps the order the page plays. A reload would read it the same way
// and take order 3 when that fails too, so it is never the better guess, and
// on a first-order show one failed fetch cost the viewer the tap the join
// exists to save (architecture review of 2026-12-22, D2).
function joinShow(p, then) {
    if (joining) return;
    joining = true;
    var mpd = p.mpd || window.__MPD__ || '/dash/hoast_demo.mpd';
    orderFromMpd(mpd, null).then(function (order) {
        joining = false;
        var h = window.hoast360;
        if (order === null && h) order = h.order;
        var same = h && typeof h.switchSource === 'function' && h.order === order
            && projectionOf(p) === playedProj;
        if (!same) { location.reload(); return; }
        ownAttachStarts();
        if (!h.switchSource(mpd)) { location.reload(); return; }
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
// picture moves. The page joins again only a source that played and stood
// still, or one it did not attach, as the still-picture rejoin does: a
// source it attached that has not started yet is a start, however slow, and
// joining again every REJOIN_MS threw away every start longer than that
// (review of 2026-12-22, round 9, finding 5). From that point the stand-still
// is no longer the sender's absence, so the stall watchdog is released
// (backReleased), once, and the player's own watchdogs are the last resort
// for a start that never comes (THE PLAYER'S WATCHDOGS below); a sender lost
// again holds it again. A sender that does not come back ends the show, and
// the end panel follows (onShowEnded).
//
// THE PLAYER'S WATCHDOGS (hoast360.js, initialize), which the page's own
// rules rely on as the last resort. For a source that has its metadata
// (readyState 1 or more): a reload after 60 s with no change of the clock,
// counted afresh at every attach (switchSource) and every holdStall call, and
// suspended while the element has ended, while the stall is held, and while
// the tab is hidden. For a source still without metadata (readyState 0, nothing
// buffered): a re-attach in place 2 s after its emptied, which throws the load
// away and starts it afresh once (switchSource re-arms it, so a join whose
// manifest and init segment take more than 2 s is loaded twice), and a reload
// once two checks 15 s apart find it so, 15 to 30 s later, held or not. Both
// are silent after a pause until the next play, and the element pauses as it
// ends. Locally the metadata came 8 to 194 ms after a join's emptied
// (emptied-probe, 2026-12-22), so only the 60 s reload has stood behind the
// page's rules in any run (architecture review of 2026-12-22, D4).
var REJOIN_MS = 15000;
var reconnecting = false, backAt = null, backReleased = false, lastPollAt = 0, lastMoveAt = 0, movedNow = false;
// endLost: the show ended while its sender's connection was lost
// (showEndPanel); stillRejoinAt: the last rejoin in place of a picture that
// stood still on the show on air or of a source that could not play;
// endedPanelOwed: the element ended and the panel waits for the poll that
// decides it (onShowEnded)
var endLost = false, stillRejoinAt = 0, endedPanelOwed = false;

// WHERE THE PICTURE IS, FROM THE ELEMENT'S OWN EVENTS. The page used to read
// currentTime once a poll (every 10 s while playing) and infer from two reads
// whether the picture had moved, jumped back inside its show, or crossed into
// the next one. Each review of 2026-12-22 found another way for that to go
// wrong: Safari reads 0 for one poll now and then, a forward correction inside
// a poll hid a crossing, and a jump back landed by chance where a crossing
// would. A seek has an event of its own, fired as it happens with the element
// already at its target, and the element reports playback in timeupdate, so
// the page now keeps its position from those: a seek is recorded with where it
// came from and where it went, and progress is the sum of the steps forward
// between timeupdates. A position that goes back with no seeking event before
// it is a misread and moves nothing (Safari's single read of 0, three times in
// the harness's samples, faults-ut1, rel172-grace, rel172-grace2): by the HTML
// spec the element's position goes back only by a seek, which fires seeking,
// or with a new source, which fires emptied. The poll reads currentTime too,
// through the same check, so its decisions use where the picture is at that
// moment.
// vPos: the position the element's events last gave, vPosAt: when, null for a
// source that has not reported one yet; vPlayed: the source has played from
// a position of its own (a seek before that is where dash.js starts it, no
// jump); playedSincePoll: seconds
// played forward since the last poll; topVt: the furthest point played in this
// show, and replaying: the picture is behind it again (a jump back inside the
// show), so what it shows is not the sender's new picture
var vPos = null, vPosAt = 0, vPlayed = false, playedSincePoll = 0;
var topVt = null, replaying = false;
// freshSource: an emptied element whose new source has not yet said which show
// it plays (onVideoEvent); named: the show dash.js has named other than the
// page's, and the seconds the picture has played since (lateAdoption)
var freshSource = false, named = null;
// The seeks, crossings and misreads the page recorded, newest last (the
// harness reads window.liveEvents), and the same as "live:" console lines.
var liveEvents = [];

// A show the page takes before any poll has reported it is marked
// "unreported" (e.unreported), so a run shows how often the crossing came
// before the poll.
function noteLive(kind, from, to, show) {
    var e = { at: Date.now(), kind: kind, from: from, to: to, show: show || null,
        unreported: !!show && !entryOf(show) };
    liveEvents.push(e);
    if (liveEvents.length > 100) liveEvents.shift();
    console.log('live: ' + kind + ' ' + (from == null ? '-' : from.toFixed(2)) + ' -> '
        + (to == null ? '-' : to.toFixed(2)) + (show ? ' show ' + show : '')
        + (e.unreported ? ' unreported' : ''));
}

// A position read from the element at `now` (a timeupdate, a seeked, or the
// poll's own read): progress, or a misread.
function takePosition(t, now) {
    if (t === null || !isFinite(t)) return;
    if (freshSource) sourceShow(t);
    if (vPos === null) { vPos = t; vPosAt = now; noteTop(); return; }
    var d = t - vPos;
    if (d < -1) {
        // behind where the element was, with no seek: a misread
        noteLive('misread', vPos, t, null);
        return;
    }
    // forward by at most the time since the last position (1 s allowed on
    // top): the picture played; more than that without a seek is a position
    // taken, not playback
    if (d > 0 && d <= (now - vPosAt) / 1000 + 1) {
        playedSincePoll += d;
        if (named) named.played += d;
        // it moved d seconds somewhere since vPosAt, at the picture's own
        // rate right after vPosAt (a playing element sends timeupdate every
        // 15 to 250 ms, by the HTML spec): it was moving until vPosAt + d.
        // That is the poll's read after a stall (the last fraction of a second
        // before it, from the last timeupdate, however old), which counted as a
        // move at the poll and put off the stall's rejoin by a whole poll
        if (d >= 0.05) {
            lastMoveAt = Math.max(lastMoveAt, Math.min(now, vPosAt + d * 1000));
            vPlayed = true;
            ownAttach = false; ownEmptied = 0;
        }
    }
    vPos = t; vPosAt = now;
    noteTop();
}

// The furthest point the picture reached in the show it plays. A new source
// starts it afresh at its first position (sourceShow), and so does a show the
// page joins or takes (playing, adoptShow).
function noteTop() {
    if (vPos !== null && (topVt === null || vPos > topVt)) topVt = vPos;
    replaying = vPos !== null && topVt !== null && vPos < topVt - 1;
}

// A seek, as the element fires seeking (already at its target). A seek while
// dash.js reads another show's manifest is the crossing into that show when it
// went where dash.js sends a picture its new manifest cannot play
// (dashSeeksTo); any other seek is a jump inside the show the page plays. The
// show dash.js names is not the picture's before that: taken at the naming, a
// picture that then stood at the end of the old show counted as a stall on the
// show on air, neither the end it was nor recovered (review of 2026-12-22).
// The crossing does not wait for /api/live: a page polls every 10 s while it
// plays, and dash.js names the next show only 7.0 to 10.9 s before the
// crossing (lateAdoption says why), so a page whose last poll
// came just before the next show appeared reached the seek with the show
// unreported and kept the old one for good (review of 2026-12-22, round 5).
// The seek comes only from a dynamic manifest (dash.js makes it only for one),
// whose show dash.js gives as it is (elementShow); a static manifest's show
// /api/live has not reported is no crossing. The poll runs at once, so the
// panels are decided for the new show.
function onSeeking(to, now) {
    var from = vPos;
    vPos = to; vPosAt = now;
    if (from === null || !vPlayed || !isFinite(to)) { noteTop(); return; }
    if (Math.abs(to - from) <= 1) { noteTop(); return; }    // a nudge at a gap
    var es = showEndedAt === null ? elementShow() : null;
    if (es && !sameShow(es, playedShow) && dashSeeksTo(from, to)) {
        adoptShow(es, 'crossing', from, to);
        if (gateStarted) pollGate();
        return;
    }
    noteLive(to < from ? 'jump back' : 'jump forward', from, to, null);
    noteTop();
}

// A NEW SOURCE: the element emptied and attached again. playing() follows the
// page's own attaches (beginPlayback, joinShow), but hoast360 also re-attaches
// by itself (_recoverInPlace, after a torn-down media session, from its emptied
// path and its watchdog), with no seeking event, and once dash.js has read the
// next show's manifest that source plays the next show from its live edge
// (review of 2026-12-22, round 5). A fresh source holds nothing of the old
// show, so at its first position the page takes the show dash.js plays and
// starts the furthest point afresh. If dash.js names no show before the
// picture has played, the page keeps its own.
function sourceShow(t) {
    var es = elementShow();
    if (!es && !vPlayed) return;
    freshSource = false;
    topVt = null; replaying = false;
    if (es && showEndedAt === null && !sameShow(es, playedShow)) adoptShow(es, 'new source', null, t);
}

// A NEW SOURCE THAT CANNOT PLAY. dash.js's recovery from a decode error
// (StreamController._handleMediaErrorDecode) opens a new MediaSource and
// resumes at the old position with an internal seek. After a manifest update
// that replaced the timeline (PACKAGER=ffmpeg, the next show at the same
// address) that position lies past the new show's DVR window: the element
// moved itself to the end of its seekable range, PlaybackController ignored
// the element's seeking event as it does for its own internal seeks, and
// dash.js went on buffering for the old position, which the new show did not
// have yet. Measured 2026-12-22 with a forced decode error 3 s after dash.js
// named a guest's new show: the picture stood 3.54 s into it at readyState 1,
// and the page asked for no media segment, for 22 s, until it rejoined the
// show on air (the player's access log). That the element stayed seeking all
// that time follows from the HTML seek algorithm and dash.js's code; the run
// did not record video.seeking. hoast360 carries a dash.js patch that resumes
// inside the window (patches/dashjs+4.7.4.patch), and this is the failsafe
// for any other such source. A source that stood 32 s under gpac (2026-12-21)
// was not one of these: that show had a gap between two Periods, dash.js took
// the gap off the show's length, and the show never reached its end. The same
// patch file fixes that in ManifestLoader.
// The element clamps any seek to its seekable range (the HTML seek algorithm),
// which dash.js sets to its DVR window when the source opens, so the sign is
// not where the source stands but that it stands: one that has not played
// STUCK_MS after it was attached and stands seeking or without data
// (readyState under 2) plays nothing the page can show. The page then shows
// what a visitor arriving is shown, and joins the show on air in place as soon
// as it is ready (followStuck). Only a source the page did not attach is
// checked (dash.js's recovery, hoast360's own re-attach): a start the page
// asked for (beginPlayback, joinShow) has no data for as long as the link
// takes, and joining again after STUCK_MS threw the load away and started it
// afresh, so a start over 8 s took one more join and one over 30 s never
// finished (review of 2026-12-22, round 8). Every stand-still measured followed
// dash.js's own attach. A paused element is left alone (the viewer's pause, or
// a browser that wants a tap).
// Which emptied is the page's own: an attach fires emptied once when the
// element had a source (the HTML load algorithm fires it only when
// networkState is not NETWORK_EMPTY), and none on the element's first source.
// Measured 2026-12-22 in Chrome 159 and Safari 27.2 on the local stack
// (scratch/periods/emptied-probe.mjs): hoast360.initialize fired no emptied,
// and each of three switchSource calls fired exactly one, after the call
// returned, with loadedmetadata 8 to 194 ms after it. So the page's attach
// owes the emptied it causes (ownEmptied), and a later emptied before its
// source has played is another attach: dash.js's recovery from a decode
// error, which needs a source that had metadata, is checked from then on
// (review of 2026-12-22, round 9: one 1 s after a join was left to the 60 s
// reload). hoast360's own re-attach of a source that has no metadata 2 s after
// its emptied (hoast360.js, the emptied listener) is the page's slow start
// going on, and stays unchecked as the start is.
var STUCK_MS = 8000;
// ownAttach: the page attached the source itself, and it has not played yet;
// ownEmptied: emptied events that attach still owes; srcMeta: the source
// reached loadedmetadata
var stuck = false, stuckTimer = null, ownAttach = false, ownEmptied = 0, srcMeta = false;

function ownAttachStarts() {
    var v = document.querySelector('video');
    ownAttach = true; srcMeta = false;
    ownEmptied = v && v.networkState !== 0 ? 1 : 0;    // NETWORK_EMPTY
}

function checkStuck() {
    stuckTimer = null;
    var v = document.querySelector('video');
    if (!v || v.paused || vPlayed) return;
    if (v.readyState >= 2 && !v.seeking) return;
    sourceStuck('stands', v.currentTime);
}

function sourceStuck(why, t) {
    if (stuck || !gateStarted || showEndedAt !== null || reconnecting || joining) return;
    stuck = true;
    noteLive('stuck source, ' + why, null, t, null);
    holdStall(true);
    followStuck(window.__LAST_P__ || {});
    schedule(3000);
    pollGateFirst = false;
    pollGate();
}

// What a visitor arriving now is shown (pollGate before the start), and the
// show on air joined in place once it is ready (at most every 30 s, as the
// other rejoins). With nothing on air or on its way it is the end of the show,
// as for any show (onShowEnded).
function followStuck(p) {
    if (p.ready && p.show && !p.show_ended && p.reconnect_s == null
            && Date.now() - stillRejoinAt > 30000) {
        console.warn('live: a new source cannot play; joining the show on air');
        stillRejoinAt = Date.now();
        joinNextShow(p);
        return;
    }
    if (p.reconnect_s != null && !p.ready) { showReconnect(); return; }
    if (p.ready || p.live || p.source_running || p.starting || heldFor(p) === 'starting') {
        showStarting(p);
        return;
    }
    if (heldFor(p) === 'grace') { showGrace(p); return; }
    onShowEnded(p);
}

// THE FAILSAFE (review of 2026-12-22, round 5). The seek and the new source are
// the page's ways into the next show; a crossing either one misses (a seek from
// a position one timeupdate stale, see dashSeeksTo, or a show shorter than the
// next one's age at the crossing, where dash.js need not seek at all) would
// leave the page on the old show for as long as the next one lasts. So when a
// poll finds dash.js naming a show other than the page's, and by a later poll
// the picture has played LATE_S since, still moves, and no seek is in
// progress, the picture plays dash.js's show. It is taken at that poll and
// logged as "live: late adoption", which the stack runs count to show whether
// the primary paths ever miss. What the old show still holds when dash.js
// names the next one is bounded by dash.js's buffer, not by how far the page
// is behind live: under PACKAGER=ffmpeg the old show's manifest is replaced by
// the next show's while still dynamic, dash.js fetches nothing more of the old
// show, and the picture plays out its forward buffer. The live stream has one
// rendition, so dash.js always plays its top quality and keeps hoast360's
// bufferTimeAtTopQuality of 8 s ahead (BufferController._getGenericBufferTarget
// in 4.7.4; stableBufferTime applies only below the top quality), plus up to a
// segment it had in flight. Measured, the lead lies within 7.0 to 10.9 s (15
// crossings, 2026-12-22, read from 1 s samples: 7.0 to 9.9 s from the first
// sample naming the next show, 1 s more at most). A jump back inside the old
// show after the naming gives the old show more to play than this allows; the
// page would then take the old show's end for a stall on the show on air and
// rejoin that in place. One was seen, 30 s back under gpac on 2026-12-22: GPAC
// wrote a SegmentTimeline with no entry for a Period leaving the window,
// dash.js stopped updating its DVR window on that manifest without a word, and
// moved the page back when it stalled past the stale window's end. Earshot's
// GPAC patch 12 keeps that manifest valid.
var LATE_S = 20;
function lateAdoption(moving) {
    var es = showEndedAt === null && !joining ? elementShow() : null;
    if (!es || !playedShow || sameShow(es, playedShow)) { named = null; return; }
    if (!named || !sameShow(named.show, es)) { named = { show: es, played: 0 }; return; }
    var v = document.querySelector('video');
    if (named.played < LATE_S || !moving || (v && v.seeking)) return;
    adoptShow(es, 'late adoption', null, vPos);
    noteTop();
}

// dash.js's DVR window and live delay, as dashSeeksTo and rejoinBehind read
// them: { start, end, delay }, or null when dash.js gives no window.
function dashWindow() {
    var mp, w, delay = 30;
    try {
        mp = window.hoast360.videoPlayer.dash.mediaPlayer;
        var m = mp.getDashMetrics();
        w = m.getCurrentDVRInfo('video') || m.getCurrentDVRInfo('audio');
        w = w && w.range;
    } catch (e) {
        return null;
    }
    if (!w || !isFinite(w.start) || !isFinite(w.end)) return null;
    try {
        var d = mp.getTargetLiveDelay();
        if (isFinite(d) && d > 0) delay = d;
    } catch (e) { /* LIVE_DELAY_S in hoast360.js */ }
    return { start: w.start, end: w.end, delay: delay };
}

// THE CROSSING INTO THE NEXT SHOW (PACKAGER=ffmpeg, where every encoder run is
// a new show at the same address). dash.js reads the next show's manifest 7.0
// to 10.9 s before the picture gets there, the picture plays out the old show's
// buffer, and when it stalls at its end dash.js finds its position outside the
// new show's DVR window and seeks it in (PlaybackController.updateCurrentTime,
// dash.js 4.7.4, which returns at once for a static manifest): from past the
// window's end to the window's end less the live delay, or its start if that
// is earlier, and from before the window's start to its start. The seek probe read "49.94 -> 0 dvr=[0,9.57]" on every page in
// gg-ffmpeg-r3. So a seek is the crossing when it went from where dash.js's
// rule moves a picture to where the rule sends it, read from dash.js's DVR
// window at that moment. A jump back inside the old show goes to wherever it
// goes, and lands where the rule would only by chance, within 1 s.
// Two edges, neither of which mattered in any run measured (every crossing so
// far landed at the window's start: the new show 9 to 11 s old, so end less
// delay is before the start). `from` is vPos, the last timeupdate, up to 250 ms
// behind where the picture stalled (Chrome: 47.91 against the seek probe's
// 47.99), so a picture stalled just past the window's end can test as inside
// it. And dash.js moves to its current liveDelay, where the page reads
// getTargetLiveDelay() (the delay set at start); they differ only after a seek
// through dash.js's API with adjustLiveDelay, which this page never makes. A
// crossing missed at either edge is left to lateAdoption.
function dashSeeksTo(from, to) {
    var w = dashWindow();
    if (!w) return false;
    if (from > w.end) return Math.abs(to - Math.max(w.end - w.delay, w.start)) < 1;
    if (from < w.start) return Math.abs(to - w.start) < 1;
    return false;
}

// WHERE A REJOIN WOULD START. A page that joins the show afresh (joinShow)
// starts where dash.js starts any live stream: the live delay behind the end
// of its DVR window, or at the window's start if that is later. A rejoin
// that would start behind the place where the picture stands is no use: the
// page plays again what it has just shown and then stands at the same place.
// That happened at the gap a returning sender leaves in the show's timeline
// (12 h soak of 2026-12-26 on the Zenfone, losses 5 and 25, both of 10 s;
// reproduced 2026-12-27, scratch/periods/SOAK-1226B-CAUSES.md). The page
// played close to the live edge and so stood at the end of the old Period
// before the new one was listed. dash.js then had the new Period buffered
// behind the gap and its jump over the gap scheduled, which on a live stream
// comes only after a wait as long as the gap (GapController, timeToWait).
// The stand-still rule's 15 s ran out 2 to 3 s before that jump, the rejoin
// started 7 s before the gap, the page played those 7 s again, and dash.js
// waited the length of the gap once more: 38 s without the sender's new
// picture after a loss of 10 s. Both rejoin rules therefore wait until the
// rejoin would start at or past the picture. Nothing is lost by the wait:
// the place a rejoin starts at moves on with the clock, so the viewer gets
// new picture at the same moment either way, without the replay, and the
// wait is at most the live delay, which is under the player's 60 s reload.
// A show younger than the live delay is the exception: there a rejoin starts
// at the window's start however long the page waits, so the rules do not
// wait. true when a rejoin would start more than 1 s behind the picture and
// that start moves with the clock; false otherwise, and when dash.js gives
// no window.
function rejoinBehind(v) {
    var w = dashWindow();
    if (!w || !v || !isFinite(v.currentTime)) return false;
    var start = w.end - w.delay;
    return start > w.start && start < v.currentTime - 1;
}

// What the two rejoin rules ask: rejoinBehind, said in the console once for
// each time the picture stands.
var rejoinHeldAt = 0;
function rejoinHeld(v) {
    if (!rejoinBehind(v)) return false;
    if (rejoinHeldAt !== lastMoveAt) {
        rejoinHeldAt = lastMoveAt;
        console.warn('live: no rejoin yet, it would start behind the picture');
    }
    return true;
}

function onVideoEvent(e) {
    var v = e && e.target;
    if (!gateStarted || !v || v.tagName !== 'VIDEO') return;
    var now = Date.now();
    if (e.type === 'loadedmetadata') { srcMeta = true; return; }
    if (e.type === 'emptied') {    // a new source (sourceShow, checkStuck)
        vPos = null; vPlayed = false;
        named = null; freshSource = true;
        if (stuckTimer) { clearTimeout(stuckTimer); stuckTimer = null; }
        // the page's own attach (ownAttach) is a start, however slow: only a
        // source the page did not attach is checked (ownAttachStarts)
        if (ownEmptied > 0) ownEmptied--;
        else if (ownAttach && srcMeta) ownAttach = false;
        srcMeta = false;
        if (!ownAttach) stuckTimer = setTimeout(checkStuck, STUCK_MS);
        return;
    }
    var t = v.currentTime;
    if (e.type === 'seeking') onSeeking(t, now);
    else takePosition(t, now);
}

// Has the picture played since the last poll? At least half the time between
// the polls counts, as the sum of the steps forward the element reported, so a
// stalled element nudged by a few hundredths of a second (dash.js seeks over a
// gap that way) has not moved. Returns whether it moved in the last 2.5 s.
function elementMoved() {
    var v = document.querySelector('video'), now = Date.now();
    if (v) takePosition(v.currentTime, now);
    movedNow = !!v && !v.paused && playedSincePoll >= 0.5 * (now - lastPollAt) / 1000;
    playedSincePoll = 0;
    lastPollAt = now;
    return now - lastMoveAt < 2500;
}

function holdStall(on) {
    var h = window.hoast360;
    if (h && typeof h.holdStall === 'function') h.holdStall(on);
}

// The page plays a show (gateStarted): follows it through a lost connection
// and to its end. true when it decided what the page shows; false when the
// idle checks in pollGate apply (a show playing, or an ended show with
// nothing to follow).
function followShow(p) {
    var moving = elementMoved();
    if (stuck) {
        // it started after all: the panel goes
        if (movedNow) {
            stuck = false;
            stopWaiting();
            holdStall(false);
            var g1 = document.getElementById('gate'); if (g1) g1.hidden = true;
            schedule(10000);
        } else {
            followStuck(p);
            return true;
        }
    }
    // a server older than v1.7.3 names no show: its stream is known to have
    // changed by ready going away (see the end of this function)
    if (p.show === undefined && !p.ready) unnamedGapAt = Date.now();
    lateAdoption(movedNow);
    if (p.reconnect_s != null) {
        if (!reconnecting || backReleased) holdStall(true);
        if (!reconnecting) { reconnecting = true; schedule(2000); }
        backAt = null; backReleased = false;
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
                onShowEnded(p);
                return true;
            }
            // the sender is back, and the same show goes on
            if (backAt === null) backAt = Date.now();
            // (not while the rejoin would start behind the picture,
            // rejoinHeld: asked again at the next poll, 2 s later)
            if (p.ready && Date.now() - backAt > REJOIN_MS
                    && !rejoinHeld(document.querySelector('video'))) {
                backAt = Date.now();
                if (!backReleased) { backReleased = true; holdStall(false); }
                // not a source the page attached that has not started yet
                if (vPlayed || !ownAttach) {
                    console.warn('live: the sender is back and the picture has not moved; rejoining');
                    joinShow(p, function () { /* the slate stays until the picture moves */ });
                }
            }
            return true;
        }
        // An ended show whose element stands still without firing ended
        // is over all the same. A failsafe: up to rf77 every show whose
        // sender had been away ended like this, because dash.js took the
        // time away off the show's length and never told the browser that
        // the media had ended (fixed in our dash.js patch, ManifestLoader).
        // By then the static manifest may already have made way for the
        // next show, so a new show counts as the end too.
        if (Date.now() - lastMoveAt > 15000
                && (p.show_ended || (p.show && playedShow && !sameShow(p.show, playedShow)))) {
            onShowEnded(p);
            return true;
        }
        // The same on a server that names no show: there the end is known by
        // ready having gone away in the last two minutes (measured 2026-12-25
        // against v1.7.2, whose shows may end without an ended event: the
        // page stood on its last frame for good).
        if (p.show === undefined && Date.now() - lastMoveAt > 15000
                && Date.now() - unnamedGapAt < 120000) {
            onShowEnded(p);
            return true;
        }
        // A picture that stands still on the show on air has not ended: it is
        // stuck (a decode error the player's own recovery did not get past,
        // measured under PACKAGER=ffmpeg after dash.js moved to the loop's
        // show by itself, FFMPEG-GUEST-GRACE.md case e). Rejoined in place, no
        // panel, at most every 30 s; the player's watchdogs (its reload after
        // 60 s without progress, for a source with metadata) stay the last
        // resort. A paused element is the viewer's. Only
        // a picture that played on its source and then stood still: a source
        // that has not started yet is a start, however slow, and a rejoin
        // would throw its load away (round 8). A source the page did not
        // attach is rejoined here too: checkStuck covers only one that is
        // still seeking or without data at 8 s, and one with data that never
        // plays would otherwise wait for the 60 s reload. Not while the
        // rejoin would start behind the picture (rejoinHeld)
        var vid = document.querySelector('video');
        if ((vPlayed || !ownAttach) && Date.now() - lastMoveAt > REJOIN_MS && vid && !vid.paused
                && p.ready && p.show && !p.show_ended && sameShow(p.show, playedShow)
                && Date.now() - stillRejoinAt > 30000 && !rejoinHeld(vid)) {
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
    // A server older than v1.7.3 (rolled back under an open page) names no show
    // at all, so nextReady never comes and the end panel stayed for good
    // (measured 2026-12-24 against v1.7.2). There the next stream is known by
    // ready having gone away with the old one (in the two minutes before now,
    // since the page plays 30 s behind) and being back, or by ready 45 s after
    // the end, when the old one no longer counts, and the page reloads into it.
    if (p.show === undefined && p.ready
            && (Date.now() - unnamedGapAt < 120000 || Date.now() - showEndedAt > 45000)) {
        location.reload();
        return true;
    }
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
        ownAttachStarts();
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
// asks afresh. The interval and the polls the page makes at once (an end, a
// stuck source, a crossing) can overlap, and an answer that comes after a
// newer one is dropped (pollSeq, pollApplied): applied last, a slow answer
// from before a sender's return put the reconnect state back, held the
// watchdog again and restarted the rejoin's 15 s (architecture review of
// 2026-12-22, D5).
var pollGateFirst = true, pollSeq = 0, pollApplied = 0;
function pollGate() {
    var seq = ++pollSeq;
    // ?page=live: telemetry counts these polls, and only these, as a page
    // waiting for the demo loop to come back (viewers() in collect.py); the
    // answer at load is every page's, the on-demand page's too
    var answer = pollGateFirst ? LIVE_AT_START
        : fetch('/api/live?page=live', { cache: 'no-store' })
            .then(function (r) { return r.json(); });
    pollGateFirst = false;
    answer
        .then(function (p) {
            if (seq < pollApplied) return;
            pollApplied = seq;
            endedPanelOwed = false;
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
            } else {
                stopWaiting();
                showIdle(p);
            }
        })
        .catch(function () {
            if (seq < pollApplied) return;
            pollApplied = seq;
            if (gateStarted) {
                // the poll after the element's ended event failed: the panel
                // the last answer decides shows now, over the ended element
                if (endedPanelOwed && showEndedAt !== null) {
                    endedPanelOwed = false;
                    showEndPanel(window.__LAST_P__ || {});
                }
                return;
            }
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
    stopWaiting();      // a new wait, after the error panel too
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
    // the end as dash.js announces it (announceEnd in hoast360.js, from rf78 on):
    // when it stops the element itself, the browser fires no ended event
    document.addEventListener('hoast360ended', function () { onShowEnded(); });
    // the element's position, seeks and new sources (onVideoEvent)
    ['timeupdate', 'seeking', 'seeked', 'emptied', 'loadedmetadata'].forEach(function (k) {
        document.addEventListener(k, onVideoEvent, true);
    });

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
