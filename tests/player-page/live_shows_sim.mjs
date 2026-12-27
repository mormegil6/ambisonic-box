// The live page's show following (services/hoast-player/js/live.js), run in node against a simulated
// /api/live, a simulated video element and a stand-in for the player library, on a simulated clock.
// test_live_shows.py runs it; on its own:
//
//   node tests/player-page/live_shows_sim.mjs            every scenario, a JSON report on stdout
//   node tests/player-page/live_shows_sim.mjs --log      and what each page showed, second by second, on stderr
//   node tests/player-page/live_shows_sim.mjs owner      only the scenarios whose name contains "owner"
//   node tests/player-page/live_shows_sim.mjs --live=/some/live.js   another copy of live.js
//   node tests/player-page/live_shows_sim.mjs --player=/some/player.js   orderFromMpd's timeout from another player.js
//   node tests/player-page/live_shows_sim.mjs --phase=2500   the page's 10 s polls 2.5 s later than at phase 0
//
// Every scenario runs at four poll phases (0, 2.5, 5 and 7.5 s: the page's first 10 s poll interval, once it plays,
// starts that much later, and every poll after it until the page reschedules), so none of them relies on a poll
// falling at a given moment, between a new show's appearance and the crossing into it for one; the report names a
// run at phase p "<scenario>@p" (phase 0: the bare name). --phase=N runs one phase only.
//
// Each scenario is a sequence of server states (what /api/live answers) and of what the element does (plays,
// stands still, fires ended, moves to another show by itself as dash.js does under PACKAGER=ffmpeg), with
// checks on what the page shows: which gate panel, its words, the Broadcast badge, the show it says it plays,
// and whether it joined, rejoined or reloaded. A scenario passes when its list of problems is empty.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const JS = path.join(HERE, '..', '..', 'services', 'hoast-player', 'js');
const LOG = process.argv.includes('--log');
// --live=<file>: another copy of live.js (to show what a scenario catches in an older one)
const LIVE = (process.argv.find((a) => a.startsWith('--live=')) || '').slice(7) || path.join(JS, 'live.js');
const PHASE_ARG = (process.argv.find((a) => a.startsWith('--phase=')) || '').slice(8);
const PHASES = PHASE_ARG ? [+PHASE_ARG] : [0, 2500, 5000, 7500];
const T0 = Date.UTC(2026, 11, 21, 22, 0, 0);
const iso = (s) => new Date(T0 + s * 1000).toISOString();
// seconds from an in-place attach (switchSource) to the picture moving: about 3 s on the local stack
const START_S = 3;
// how long orderFromMpd waits for a fetch, from player.js (--player=<file>: another copy; one without the timeout waits
// for good)
const PLAYER = (process.argv.find((a) => a.startsWith('--player=')) || '').slice(9) || path.join(JS, 'player.js');
const ORDER_FETCH_MS = +((/var ORDER_FETCH_MS = (\d+)/.exec(fs.readFileSync(PLAYER, 'utf8')) || [])[1] || Infinity);

function functionSource(text, name) {
  const m = text.match(new RegExp('^function ' + name + '\\(.*?^}', 'ms'));
  if (!m) throw new Error('no function ' + name);
  return m[0];
}

// ---------- one page ----------
class Page {
  constructor(sim, name, query) {
    this.sim = sim; this.name = name; this.query = query || '';
    this.els = {}; this.listeners = {}; this.video = null; this.reloads = 0; this.switches = []; this.held = false;
    this.problems = []; this.log = [];
    const page = this;
    const el = (id) => page.els[id] || (page.els[id] = { id, hidden: !['gate', 'gateIdle'].includes(id) && /^gate/.test(id), textContent: '',
      className: '', style: {}, disabled: false, parentNode: {}, addEventListener() {} });
    const clock = () => sim.now;
    class D extends Date { constructor(...a) { if (a.length) super(...a); else super(clock()); } static now() { return clock(); } }
    const ctx = {
      console: { log() {}, warn: (...a) => page.log.push(sim.t() + ' warn ' + a.join(' ')), error: (...a) => page.log.push(sim.t() + ' error ' + a.join(' ')) },
      Date: D, Math, JSON, isFinite, parseInt, parseFloat, Promise, Error, URLSearchParams,
      // the poll phase: the page's first 10 s interval (beginPlayback's) starts sim.phase ms late, which moves every
      // poll after it until the page reschedules (an end, a lost connection)
      setInterval: (fn, ms) => { const first = ms === 10000 && !page.phased ? sim.phase : 0; if (ms === 10000) page.phased = true;
        return sim.addTimer(page, fn, ms, true, first); }, clearInterval: (id) => sim.clearTimer(id),
      setTimeout: (fn, ms) => sim.addTimer(page, fn, ms, false), clearTimeout: (id) => sim.clearTimer(id),
      location: { search: page.query, reload: () => { page.reloads++; page.note('RELOAD'); page.dead = true; } },
      document: {
        getElementById: (id) => el(id),
        querySelector: (q) => (/video/.test(q) ? page.readVideo() : null),
        addEventListener: (t, fn) => { (page.listeners[t] = page.listeners[t] || []).push(fn); },
      },
      // the page's own polls (?page=live) are recorded in page.polls, by the simulated second
      // sim.down: /api/live does not answer (telemetry down), and the fetch fails
      // sim.slowNext: the next answer comes that many ms late, with what /api/live said when it was asked
      fetch: (url) => { if (/page=live/.test(url)) (page.polls = page.polls || []).push(sim.t());
        if (page.dead) return new Promise(() => {});
        if (sim.down) return Promise.reject(new Error('telemetry down'));
        const snap = JSON.parse(JSON.stringify(sim.api)), late = sim.slowNext; sim.slowNext = 0;
        const r = { json: () => Promise.resolve(snap) };
        return late ? new Promise((res) => sim.addTimer(page, () => res(r), late, false)) : Promise.resolve(r); },
      getComputedStyle: () => ({ getPropertyValue: () => '#000' }),
      // player.js and the rest, as far as live.js uses them
      chooseProjection: (d) => ({ value: ({ 360: '360-2d', 180: '180-2d' })[d] || d || '360-2d' }),
      projectionOptions: () => ({}),
      // orderFromMpd (player.js): sim.order, or what a scenario queues in sim.orderQueue for the next calls: 'fail' (the
      // manifest did not load: the caller's value for an unknown order, 3 by default) or 'hang' (a fetch that never
      // answers: the same, once ORDER_FETCH_MS has passed)
      orderFromMpd: (url, unknown) => { const q = sim.orderQueue && sim.orderQueue.shift(), u = unknown === undefined ? 3 : unknown;
        if (q === 'fail') return Promise.resolve(u);
        if (q === 'hang') return new Promise((res) => { if (isFinite(ORDER_FETCH_MS)) sim.addTimer(page, () => res(u), ORDER_FETCH_MS, false); });
        return Promise.resolve(q != null ? q : sim.order); },
      loudness: {}, loudnessFromLive() {}, renderProjNotice() {}, setGuestCell() {},
      playabilityCheck: () => Promise.resolve(null), cannotPlayMessage: () => '',
    };
    ctx.window = ctx;
    ctx.LIVE_AT_START = ctx.fetch('/api/live').then((r) => r.json());
    // hoast360's own watchdogs (hoast360.js, initialize), as page.w: the emptied listener (2 s after an emptied, an
    // element at readyState 0 with nothing buffered is re-attached in place, once per collapse), the interval every
    // STALL_CHECK_INTERVAL_MS (15 s: two ticks in a row at readyState 0 with nothing buffered re-attach in place, or
    // reload once that is spent; with the element neither ended nor held, no clock change for STALL_RELOAD_MS, 60 s,
    // reloads), and what arms and disarms them (a pause, which the element fires before ended, silences both until the
    // next play; holdStall and switchSource restart the 60 s; switchSource and a moving clock re-arm the re-attach). The
    // simulated element has nothing buffered exactly while its readyState is 0, and no tab is hidden.
    const w = page.w = { userPaused: false, started: false, tried: false, ticks: 0, lastAt: 0, lastT: null };
    const recoverInPlace = (why) => { if (w.tried) return false; w.tried = true; w.ticks = 0; page.note('hoast360 re-attach: ' + why); page.attach(); return true; };
    page.hoastEmptied = () => { if (w.userPaused || page.video.paused || !w.started) return;
      sim.addTimer(page, () => { if (page.video._rs === 0) recoverInPlace('emptied'); }, 2000, false); };
    page.hoastTimeupdate = () => { const t = page.video._t;
      if (t !== w.lastT) { w.lastT = t; w.lastAt = sim.now; }
      if (t > 0) w.tried = false; };
    const tick = () => {
      const v = page.video;
      if (w.userPaused || v.paused) return;
      w.ticks = v._rs === 0 && w.started ? w.ticks + 1 : 0;
      if (w.ticks >= 2) { if (recoverInPlace('torn down')) return; page.note('hoast360 reload: torn down'); ctx.location.reload(); return; }
      if (v.ended || page.held) { w.lastAt = sim.now; return; }
      if (sim.now - w.lastAt > 60000) { page.note('hoast360 reload: no progress for 60 s'); ctx.location.reload(); }
    };
    ctx.hoast360 = {
      order: 3,
      holdStall: (on) => { page.held = !!on; w.lastAt = sim.now; },
      // the first attach: the element's first source fires no emptied, and loadedmetadata after the call returns
      // (measured 2026-12-22 in Chrome 159 and Safari 27.2, scratch/periods/emptied-probe.mjs)
      initialize: () => { page.video = page.newVideo(); page.rate = 1; page.dashShow = sim.api.show; page.note('initialize');
        w.started = true; w.lastAt = sim.now; sim.addTimer(page, tick, 15000, true);
        sim.addTimer(page, () => page.fire('loadedmetadata'), 0, false); },
      // an in-place attach of the page's (switchSource): page.attach() below, which the player's re-attach shares
      switchSource: (url) => { page.switches.push(sim.t()); page.dashShow = sim.api.show; page.dvrStart = null; page.note('switchSource');
        w.lastAt = sim.now; w.tried = false; page.attach(); return true; },
      videoPlayer: { dash: { mediaPlayer: { getActiveStream: () => page.dashShow
        ? { getStreamInfo: () => ({ start: page.periodStart || 0, manifestInfo: { availableFrom: new D(page.dashShow), loadedTime: new D(page.dashLoaded || T0), isDynamic: page.dashStatic !== true } }) } : null,
        getDashMetrics: () => ({ getCurrentDVRInfo: () => page.dvr() }),
        getTargetLiveDelay: () => 30 } } },
    };
    vm.createContext(ctx);
    vm.runInContext(functionSource(fs.readFileSync(path.join(JS, 'shared.js'), 'utf8'), 'setBroadcastBadge'), ctx);
    vm.runInContext(fs.readFileSync(LIVE, 'utf8'), ctx, { filename: 'live.js' });
    this.ctx = ctx;
    ctx.init();
  }
  note(s) { this.log.push(this.sim.t() + ' ' + s); }
  // An in-place attach (dash.js's attachSource), by the page (switchSource) or by the player itself (its re-attach):
  // the old source goes at once, and one emptied comes as a task after the call returns (the HTML load algorithm queues
  // it), here at the next 100 ms step, with loadedmetadata after it (measured: one emptied per switchSource in Chrome 159
  // and Safari 27.2, loadedmetadata 8 to 194 ms later, scratch/periods/emptied-probe.mjs), or page.metaS seconds after
  // the call if a scenario sets it. The new source has no data (readyState 1 from its metadata on, 0 before) until it
  // has started, page.startS later (START_S unless a scenario sets it); an attach before that throws the load away and
  // starts it afresh. The player's play() after the attach (_playAfterAttach) ends a pause, here at the emptied.
  attach() {
    const page = this, sim = this.sim, v = this.video;
    v._t = 0; v.ended = false; page.rate = 0; v._rs = 0; v._seeking = false;
    if (page.startTimer) sim.clearTimer(page.startTimer);
    page.startTimer = sim.addTimer(page, () => { page.rate = 1; v._rs = 4; page.startTimer = null; },
      (page.startS == null ? START_S : page.startS) * 1000, false);
    if (page.metaTimer) sim.clearTimer(page.metaTimer);
    const meta = () => { page.metaTimer = null; if (v._rs < 1) v._rs = 1; page.fire('loadedmetadata'); };
    sim.addTimer(page, () => { page.w.userPaused = false; page.fire('emptied'); if (page.metaS == null) meta(); }, 0, false);
    if (page.metaS != null) page.metaTimer = sim.addTimer(page, meta, page.metaS * 1000, false);
  }
  // The element. Its clock (_t) runs at page.rate; setting currentTime is a seek, and fires seeking with the element
  // already at its target and seeked after it, as a browser does; a new source (initialize, switchSource) fires emptied.
  // _rs is its readyState and _seeking a seek that waits for data (a scenario sets them for a source that cannot play).
  newVideo() {
    const page = this;
    const v = { _t: 0, _rs: 4, _seeking: false, paused: false, ended: false,
      get currentTime() { return this._t; },
      set currentTime(x) { this._t = x; page.fire('seeking'); page.fire('seeked'); } };
    return v;
  }
  // the element as the page reads it: after zeroRead(), the next read gives currentTime 0 while the element stays where
  // it is, as Safari does now and then for one poll (faults-ut1 428.8 s, rel172-grace 34.3 s, rel172-grace2 23.2 s)
  readVideo() {
    if (!this.video) return null;
    const page = this, v = this.video;
    return { tagName: 'VIDEO', get paused() { return v.paused; }, get ended() { return v.ended; }, networkState: 2,
      get readyState() { return v._rs; }, get seeking() { return v._seeking; },
      get currentTime() { page.reads = (page.reads || 0) + 1; if (page.zeroReads) { page.zeroReads--; return 0; } return v._t; } };
  }
  zeroRead() { this.zeroReads = 1; }
  // the element's events, to the page's capturing listeners on document
  // (the page's listeners capture on document, so they run before the player's own on the element)
  fire(type) { if (!this.video || this.dead) return; const target = this.readVideo(); for (const fn of this.listeners[type] || []) fn({ type, target });
    if (type === 'emptied') this.hoastEmptied(); else if (type === 'timeupdate') this.hoastTimeupdate(); }
  // dash.js's DVR window for the show it reads: from page.dvrStart (0 unless a scenario sets it) to that show's age,
  // a second short of the live edge
  dvr() {
    if (!this.dashShow) return null;
    const start = this.dvrStart == null ? 0 : this.dvrStart;
    return { range: { start, end: Math.max(start, (this.sim.now - Date.parse(this.dashShow)) / 1000 - 1) } };
  }
  // what the page shows now
  view() {
    const e = this.els, gate = e.gate && !e.gate.hidden;
    const panel = gate ? (['gateIdle', 'gateWait', 'gateEnded', 'gateReconnect', 'gateHeld', 'gateErr'].find((k) => e[k] && !e[k].hidden) || 'gate') : '-';
    const words = panel === 'gateEnded' ? e.gateEndedMsg.textContent + (e.gateEndedSub && !e.gateEndedSub.hidden ? ' | ' + e.gateEndedSub.textContent : '')
      : panel === 'gateHeld' ? (e.gateHeldSub || {}).textContent || ''
      : panel === 'gateWait' ? (e.gateWaitSub || {}).textContent || '' : '';
    return { panel, words, badge: (e.stLive || {}).textContent || '', who: this.ctx.playedWho, show: this.ctx.playedShow,
      ct: this.video ? Math.round(this.video._t * 10) / 10 : null };
  }
  // the element pauses as it ends (the HTML spec fires pause before ended), which the player takes for the viewer's
  // dash.js stops the element itself in its last milliseconds: paused, no ended event, only the player's hoast360ended
  dashStops() { this.video.paused = true; this.rate = 0; this.w.userPaused = true; for (const fn of this.listeners.hoast360ended || []) fn({}); }
  fireEnded() { if (!this.video) return; this.video.ended = true; this.rate = 0; this.w.userPaused = true; for (const fn of this.listeners.ended || []) fn({ target: { tagName: 'VIDEO' } }); }
  // PACKAGER=ffmpeg, as measured 2026-12-22: dash.js reads the next show's manifest (its manifest info names the new
  // show) 7.0 to 10.9 s before the picture gets there (its forward buffer at that moment, bufferTimeAtTopQuality 8 s
  // plus a segment in flight); the picture plays on in the old show's buffer meanwhile, and crosses by a jump of its
  // clock back to the new timeline's start
  dashReads(show) { this.dashShow = show; }
  // the show's last manifest, static and without availabilityStartTime: the player's dash.js takes it from hoast360 rf77
  // on, and puts its load time where the show's start was (DashManifestModel.getMpd)
  dashReadsStatic(at) { this.dashStatic = true; this.dashShow = this.dashLoaded = at; }
  // the crossing: dash.js finds the stalled picture outside the new show's DVR window and seeks it to the window's end
  // less the live delay, or to its start if that is later (PlaybackController.updateCurrentTime in dash.js 4.7.4)
  cross() { const w = this.dvr().range; this.video.currentTime = Math.max(w.end - 30, w.start); }
}

// ---------- the simulation: one clock, one server, any number of pages ----------
class Sim {
  constructor(name, phase) { this.name = name; this.phase = phase || 0; this.now = T0; this.timers = []; this.nextId = 1; this.pages = []; this.order = 3; this.samples = []; this.api = null; }
  t() { return Math.round((this.now - T0) / 100) / 10; }
  // first: an extra delay before an interval's first run (the poll phase)
  addTimer(page, fn, ms, every, first) { const id = this.nextId++; this.timers.push({ id, page, fn, ms, every, at: this.now + ms + (first || 0) }); return id; }
  clearTimer(id) { this.timers = this.timers.filter((x) => x.id !== id); }
  set(p) { this.api = Object.assign({ live: false, ready: false, source_running: false, starting: false, owner: false, endpoint: { state: 'free' },
    show: null, show_ended: false, reconnect_s: null, mpd: '/dash/hoast_demo.mpd', on_demand: true, projection: null, version: 'sim' }, p); }
  open(name, query) { const p = new Page(this, name, query); this.pages.push(p); return p; }
  async flush() { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); }
  // run the clock for secs, 100 ms at a time; the element moves at page.rate
  async run(secs) {
    const end = this.now + secs * 1000;
    await this.flush();
    while (this.now < end) {
      this.now += 100;
      // the element plays, and reports it in timeupdate every 200 ms
      for (const p of this.pages) if (p.video && !p.dead && !p.video.paused && p.rate) {
        p.video._t += 0.1 * p.rate;
        if (this.now % 200 === 0) p.fire('timeupdate');
      }
      for (const tm of [...this.timers].sort((a, b) => a.at - b.at)) {
        if (tm.at > this.now || !this.timers.includes(tm) || tm.page.dead) continue;
        if (tm.every) tm.at += tm.ms; else this.clearTimer(tm.id);
        tm.fn(); await this.flush();
      }
      if (this.now % 1000 === 0) for (const p of this.pages) {
        const v = p.view(); this.samples.push({ t: this.t(), page: p.name, api: this.api, ...v });
        if (LOG) { const k = JSON.stringify([v.panel, v.words, v.badge, v.who]); if (k !== p.lastK) process.stderr.write(`${this.name} ${p.name} ${this.t()} ${JSON.stringify(v)}\n`); p.lastK = k; }
      }
    }
  }
  // checks over the samples taken from t0 on (or between t0 and t1)
  seen(page, t0, t1 = Infinity) { return this.samples.filter((s) => s.page === page.name && s.t >= t0 && s.t <= t1); }
}

function expect(problems, cond, msg) { if (!cond) problems.push(msg); }
const sameShowSim = (a, b) => !!a && !!b && Math.abs(Date.parse(a) - Date.parse(b)) < 2000;
const fmt = (s) => s ? `${s.t} s: panel ${s.panel}${s.words ? ' "' + s.words + '"' : ''}, badge "${s.badge}", playedWho ${s.who}` : 'no sample';

// ---------- scenarios ----------
const LOOP = (show, extra) => ({ live: true, ready: true, source_running: true, show, ...extra });
// Each scenario's "Sequence:" line says where its steps come from: measured on the stack (the run named), from the
// code (the function named), or composed of steps each measured or from the code but not seen together.
const scenarios = {
  // usertiming2 (2026-12-21): the owner stops, the loop's next show is ready, the owner pushes again at once and its
  // connection is lost; the page joins the loop's show while the owner is on air (fault 1), compares the joined show's
  // clock with the old one's and ends a playing show (fault 3), then shows "The demo loop starts in a moment." and
  // the idle screen through the owner's reconnect window (fault 4); the badge says idle there (fault 7).
  // Sequence: measured (usertiming2, 2026-12-21).
  async ownerBackAtOnce(sim, P) {
    const L0 = iso(-300), O1 = iso(40), L1 = iso(130), O2 = iso(178), L2 = iso(330);
    sim.set(LOOP(L0)); const a = sim.open('a');
    await sim.run(20);
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: L0, live: true, ready: true }); await sim.run(5);
    // the loop stopped and its show ended, the owner's first segments not out yet
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: L0, show_ended: true }); await sim.run(10);
    expect(P, a.view().badge === 'starting \u00b7 owner', 'the badge between the loop\'s stop and the owner\'s first segments: ' + a.view().badge);
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: O1, live: true }); await sim.run(20);
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: O1, live: true, ready: true }); await sim.run(10);
    a.rate = 0; a.fireEnded(); await sim.run(2);
    let v = a.view();
    expect(P, v.panel === 'gateEnded' && /demo loop has ended/.test(v.words) && /live stream starts/.test(v.words), 'the loop\'s end, owner next: ' + fmt(v && { t: sim.t(), ...v }));
    await sim.run(12);
    expect(P, a.switches.length === 1 && a.view().panel === '-', 'joins the owner\'s show 10 s after the end: ' + fmt({ t: sim.t(), ...a.view() }));
    await sim.run(40);
    // the owner stops on purpose: its show ends, the loop starts a new one
    sim.set({ show: O1, show_ended: true, source_running: true, starting: true }); await sim.run(10);
    sim.set(LOOP(L1, { ready: false })); await sim.run(25);
    sim.set(LOOP(L1)); await sim.run(5);
    a.rate = 0; a.fireEnded(); await sim.run(1);
    v = a.view();
    expect(P, v.panel === 'gateEnded' && /^The stream has ended/.test(v.words) && /demo loop starts/.test(v.words), 'the owner\'s end, loop next: ' + fmt({ t: sim.t(), ...v }));
    // the owner pushes again while the end panel is up; /api/live still names the loop's show
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: L1, live: true, ready: true, source_running: true }); await sim.run(12);
    v = a.view();
    expect(P, a.switches.length === 2, 'joined the loop\'s show: ' + a.switches.length + ' joins');
    expect(P, v.who === 'demo', 'the joined show is labelled the demo loop\'s (fault 1): playedWho ' + v.who);
    // the owner's new show begins while the page plays the loop's show, which has ended with the takeover
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: O2, live: true }); const tJoin = sim.t(); await sim.run(14);
    // the owner's connection is lost 15 s after it went on air
    sim.set({ endpoint: { state: 'owner' }, show: O2, reconnect_s: 119, live: true }); await sim.run(6);
    sim.set({ endpoint: { state: 'owner' }, show: O2, reconnect_s: 113 });
    const tCut = sim.t();
    await sim.run(10);
    const early = sim.seen(a, tJoin, sim.t()).filter((s) => s.panel === 'gateEnded');
    expect(P, !early.length, 'no end panel over the loop\'s show playing after the join (fault 3): ' + fmt(early[0]));
    // the page reaches the end of the loop's show during the owner's window
    a.rate = 0; a.fireEnded(); await sim.run(3);
    for (let r = 100; r > 0; r -= 10) { sim.set({ endpoint: { state: 'owner' }, show: O2, reconnect_s: r }); await sim.run(10); }
    const win = sim.seen(a, tCut + 1, sim.t());
    const bad = win.filter((s) => s.panel !== '-' && s.panel !== 'gateReconnect');
    expect(P, !bad.length, 'only the reconnect slate during the owner\'s window (faults 4, 6): ' + fmt(bad[0]));
    expect(P, win.some((s) => s.panel === 'gateReconnect'), 'the slate shows once the picture stopped in the window');
    const badge = win.filter((s) => s.badge !== 'reconnecting \u00b7 owner');
    expect(P, !badge.length, 'the badge says "reconnecting \u00b7 owner" through the window (fault 7): ' + fmt(badge[0]));
    // the window runs out; the show ends, the loop starts
    sim.set({ show: O2, show_ended: true, source_running: true, starting: true }); await sim.run(3);
    v = a.view();
    expect(P, v.panel === 'gateEnded' && /^The stream has ended/.test(v.words) && /demo loop starts/.test(v.words), 'after the window: ' + fmt({ t: sim.t(), ...v }));
    sim.set(LOOP(L2, { ready: false })); await sim.run(30);
    sim.set(LOOP(L2)); await sim.run(5);
    expect(P, a.switches.length === 3 && a.view().panel === '-' && a.view().who === 'demo', 'joins the loop after the window: ' + fmt({ t: sim.t(), ...a.view() }));
    const idle = sim.seen(a, 0).filter((s) => /gateIdle|gateErr/.test(s.panel));
    expect(P, !idle.length, 'never the idle screen or the error panel: ' + fmt(idle[0]));
    expect(P, !a.reloads, 'no reload');
  },

  // The owner's connection is lost and it comes back under the same name, the same show going on, with a square
  // 180-2d picture. The rejoin must reload (another projection than the player was built for), as the join of a next
  // show does (fault 2); with the same projection it joins in place and keeps the show's sender.
  // Sequence: composed: the owner lost and back under the same name is measured (periods runs); a square 180-2d
  // picture on the rejoin is not.
  async rejoinChecksProjection(sim, P) {
    for (const back of ['180-2d', null]) {
      const O = iso(-100);
      sim.set({ owner: true, endpoint: { state: 'owner' }, show: O, live: true, ready: true });
      const a = sim.open(back ? 'proj' : 'same');
      await sim.run(15);
      sim.set({ endpoint: { state: 'owner' }, show: O, reconnect_s: 100, live: true }); await sim.run(5);
      sim.set({ endpoint: { state: 'owner' }, show: O, reconnect_s: 95 }); await sim.run(10);
      a.rate = 0; await sim.run(20);
      expect(P, a.view().panel === 'gateReconnect', `${a.name}: slate once the picture stopped: ` + fmt({ t: sim.t(), ...a.view() }));
      sim.set({ owner: true, endpoint: { state: 'owner' }, show: O, live: true, ready: true, projection: back }); await sim.run(20);
      if (back) expect(P, a.reloads === 1 && a.switches.length === 0, `${a.name}: reload for a return as ${back}: ${a.reloads} reloads, ${a.switches.length} in-place joins`);
      else {
        expect(P, a.switches.length === 1 && !a.reloads, `${a.name}: rejoin in place: ${a.switches.length} joins, ${a.reloads} reloads`);
        expect(P, a.view().panel === 'gateReconnect', `${a.name}: the slate stays until the picture moves: ` + fmt({ t: sim.t(), ...a.view() }));
        await sim.run(4);
        expect(P, a.view().panel === '-' && a.view().who === 'owner', `${a.name}: playing again, the owner's show: ` + fmt({ t: sim.t(), ...a.view() }));
      }
      a.dead = true; sim.pages = [];
    }
  },

  // An owner stops; the player's dash.js reads the static manifest about when the loop's next show starts, so the load
  // time it gives for the show's start is within 2 s of a show /api/live reports. The page is still on the owner's last
  // 30 s and must not take itself for the loop's viewer.
  // Sequence: composed: the static manifest read by the player is measured (sweep-page-bp, 2026-12-24), its load time
  // so near the next show's start is not.
  async staticEndNearNextShow(sim, P) {
    const O = iso(-100), L = iso(26);
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: O, live: true, ready: true });
    const a = sim.open('a'); await sim.run(20);
    sim.set({ show: O, show_ended: true, source_running: true, starting: true }); await sim.run(5);
    a.dashReadsStatic(iso(25)); await sim.run(2);
    sim.set(LOOP(L, { ready: false })); const t = sim.t(); await sim.run(26);
    const wrong = sim.seen(a, t).filter((s) => s.who !== 'owner');
    expect(P, !wrong.length, 'the owner\'s last seconds stay the owner\'s: ' + fmt(wrong[0]));
    a.rate = 0; a.fireEnded(); await sim.run(2);
    expect(P, a.view().panel === 'gateEnded' && /^The stream has ended/.test(a.view().words), 'the owner\'s end: ' + fmt({ t: sim.t(), ...a.view() }));
  },

  // The window runs out while the slate is up: the end panel at the next poll, not 15 s later (fault 6).
  // Sequence: measured (fault 6, demo2 and full1, 2026-12-21).
  async windowRunsOut(sim, P) {
    const O = iso(-100), L = iso(60);
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: O, live: true, ready: true });
    const a = sim.open('a'); await sim.run(15);
    sim.set({ endpoint: { state: 'owner' }, show: O, reconnect_s: 60 }); await sim.run(12);
    a.rate = 0; await sim.run(30);
    expect(P, a.view().panel === 'gateReconnect', 'slate: ' + fmt({ t: sim.t(), ...a.view() }));
    sim.set({ show: O, show_ended: true, source_running: true, starting: true }); const t = sim.t(); await sim.run(4);
    const s = sim.seen(a, t).find((x) => x.panel === 'gateEnded');
    expect(P, s && s.t - t <= 3 && /^The stream has ended/.test(s.words) && /demo loop starts/.test(s.words), 'end panel within one poll of the window\'s end: ' + fmt(s || { t: sim.t(), ...a.view() }));
    sim.set(LOOP(L)); await sim.run(12);
    expect(P, a.switches.length === 1 && a.view().panel === '-', 'joins the loop: ' + fmt({ t: sim.t(), ...a.view() }));
  },

  // dash.js reaches the end before the browser does and pauses the element there: no ended event, only its own
  // playbackEnded, which hoast360.js passes on. The end panel shows at once, not after the 15 s stand-still, and the
  // next show is joined (seen in Safari and Chrome, 2026-12-25).
  async dashStopsAtTheEnd(sim, P) {
    const O1 = iso(-100), L1 = iso(40);
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: O1, live: true, ready: true }); const a = sim.open('a'); await sim.run(20);
    sim.set({ show: O1, show_ended: true, source_running: true, starting: true }); await sim.run(5);
    a.dashStops(); await sim.run(2);
    expect(P, a.view().panel === 'gateEnded', 'the end panel within 2 s: ' + fmt({ t: sim.t(), ...a.view() }));
    sim.set(LOOP(L1)); await sim.run(20);
    expect(P, a.switches.length === 1 && a.view().panel === '-' && !a.reloads, 'joins the next show once: ' + a.switches.length + ', ' + fmt({ t: sim.t(), ...a.view() }));
  },

  // PACKAGER=ffmpeg over SRT: the manifest turns static when the connection is lost, so show_ended and reconnect_s
  // come together and the element fires ended. A playing page and a visitor arriving then must read the same thing:
  // the slate (FFMPEG-GUEST-GRACE.md defect 3). The guest's show was joined by dash.js by itself; when the grace runs
  // out its end is a stream's, not the demo loop's (defect 1).
  // Sequence: measured (FFMPEG-GUEST-GRACE.md).
  async ffmpegLostGuest(sim, P) {
    const L0 = iso(-300), G = iso(30), L1 = iso(200);
    sim.set(LOOP(L0)); const a = sim.open('a'); await sim.run(20);
    sim.set({ endpoint: { state: 'handover' }, show: L0, live: true, ready: true }); await sim.run(4);
    sim.set({ endpoint: { state: 'live' }, show: G, live: true }); await sim.run(20);
    sim.set({ endpoint: { state: 'live' }, show: G, live: true, ready: true }); await sim.run(10);
    a.dashReads(G); await sim.run(9); a.cross();      // dash.js follows the new manifest by itself
    await sim.run(31);
    sim.set({ endpoint: { state: 'grace', remaining_s: 119 }, show: G, show_ended: true, reconnect_s: 119 }); await sim.run(20);
    a.rate = 0; a.fireEnded(); await sim.run(2);
    const b = sim.open('b'); await sim.run(10);
    expect(P, a.view().panel === 'gateReconnect' && b.view().panel === 'gateReconnect', `both the slate: a ${fmt({ t: sim.t(), ...a.view() })}; b ${fmt({ t: sim.t(), ...b.view() })}`);
    await sim.run(60);
    const bad = sim.seen(a, sim.t() - 70).filter((s) => s.panel !== 'gateReconnect');
    expect(P, !bad.length, 'the slate through the grace on the playing page: ' + fmt(bad[0]));
    expect(P, a.view().badge === 'reconnecting \u00b7 guest', 'badge: ' + a.view().badge);
    sim.set({ show: G, show_ended: true, source_running: true, starting: true }); await sim.run(4);
    const v = a.view();
    expect(P, v.panel === 'gateEnded' && /^The stream has ended/.test(v.words), 'the guest\'s stream has ended, not the demo loop: ' + fmt({ t: sim.t(), ...v }));
    sim.set(LOOP(L1)); await sim.run(12);
    expect(P, a.switches.length === 1 && a.view().panel === '-', 'joins the loop: ' + fmt({ t: sim.t(), ...a.view() }));
  },

  // PACKAGER=ffmpeg: dash.js moves to the loop's manifest by itself after a guest, the picture crosses onto it, and
  // then stands still on it (a decode error 1.5 s in, FFMPEG-GUEST-GRACE.md case e). That show is the one on air: no
  // end panel (defect 2 there), and the page rejoins it in place rather than leave a frozen picture to the player's
  // 60 s stall watchdog (review finding 2, 2026-12-22).
  // Sequence: measured (FFMPEG-GUEST-GRACE.md case e).
  async ffmpegStallOnCurrentShow(sim, P) {
    const G = iso(-100), L = iso(20);
    sim.set({ endpoint: { state: 'live' }, show: G, live: true, ready: true }); const a = sim.open('a'); await sim.run(15);
    sim.set(LOOP(L)); await sim.run(20);
    a.dashReads(L); await sim.run(9);
    expect(P, a.view().who === 'guest', 'the picture still plays the guest\'s show after dash.js read the loop\'s manifest: playedWho ' + a.view().who);
    a.cross(); await sim.run(1.5);
    a.rate = 0; const t = sim.t(); await sim.run(40);
    const bad = sim.seen(a, t).filter((s) => s.panel !== '-');
    expect(P, !bad.length, 'no panel over a stall on the show on air: ' + fmt(bad[0]));
    expect(P, a.view().who === 'demo', 'the element\'s show is the loop\'s: playedWho ' + a.view().who);
    expect(P, a.switches.length === 1 && a.switches[0] - t <= 25 && !a.reloads, `rejoined in place within 25 s of the stall: joins at ${JSON.stringify(a.switches)}, stall at ${t}, ${a.reloads} reloads`);
    expect(P, a.view().ct > 10, 'playing again after the rejoin: ' + fmt({ t: sim.t(), ...a.view() }));
  },

  // PACKAGER=ffmpeg: the picture crosses onto the loop's show but lands 20 s into it, at the start of dash.js's DVR
  // window, as it does when the new show is older than its time-shift buffer by the time the page gets there; then it
  // stands still. The crossing is adopted (the landing is measured against the DVR window as well as the Period start),
  // so the stall is one on the show on air: no panel, a rejoin in place (review of 2026-12-22, round 3, finding 1).
  // Sequence: from the code: PlaybackController.updateCurrentTime puts a picture before the DVR window at its
  // start; the late landing itself was not seen on the stack.
  async ffmpegCrossLandsLate(sim, P) {
    const G = iso(-100), L = iso(20);
    sim.set({ endpoint: { state: 'live' }, show: G, live: true, ready: true }); const a = sim.open('a'); await sim.run(15);
    sim.set(LOOP(L)); await sim.run(20);
    a.dashReads(L); await sim.run(9);
    a.dvrStart = 20; a.video.currentTime = 20; await sim.run(1.5);
    a.rate = 0; const t = sim.t(); await sim.run(40);
    const bad = sim.seen(a, t).filter((s) => s.panel !== '-');
    expect(P, !bad.length, 'no panel over a stall on the show on air: ' + fmt(bad[0]));
    expect(P, a.view().who === 'demo', 'the element\'s show is the loop\'s: playedWho ' + a.view().who);
    expect(P, a.switches.length === 1 && a.switches[0] - t <= 25 && !a.reloads, `rejoined in place within 25 s of the stall: joins at ${JSON.stringify(a.switches)}, stall at ${t}, ${a.reloads} reloads`);
  },

  // PACKAGER=ffmpeg, Safari: dash.js has named the loop's show, and one poll reads currentTime 0 while the element is
  // still in the guest's show; then the picture stands at the guest's end. One read of 0 is not a crossing: the page
  // still plays the guest's show, which has ended (round 3, finding 4).
  // Sequence: composed: Safari's single read of 0 is measured (three times in the harness samples), the crossing
  // is measured; the two together were not seen.
  async ffmpegZeroReadBeforeCrossing(sim, P) {
    const G = iso(-100), L = iso(20);
    sim.set({ endpoint: { state: 'live' }, show: G, live: true, ready: true }); const a = sim.open('a'); await sim.run(15);
    sim.set(LOOP(L)); await sim.run(20);
    a.dashReads(L); await sim.run(1);
    a.zeroRead(); await sim.run(10);
    expect(P, !a.zeroReads, 'a poll read the 0');
    await sim.run(3);
    a.rate = 0; const t = sim.t(); await sim.run(30);
    const s = sim.seen(a, t).find((x) => x.panel === 'gateEnded');
    expect(P, s && s.who === 'guest', 'still the guest\'s show at its end: ' + fmt(s || { t: sim.t(), ...a.view() }));
    expect(P, s && /^The stream has ended/.test(s.words) && /demo loop starts/.test(s.words), 'the guest\'s show ended, the loop next: ' + fmt(s || { t: sim.t(), ...a.view() }));
    await sim.run(14);
    expect(P, a.switches.length === 1 && a.view().panel === '-' && a.view().who === 'demo' && !a.reloads, 'joins the loop in place: ' + fmt({ t: sim.t(), ...a.view() }));
  },

  // PACKAGER=ffmpeg: a lost guest is back 8 s later and its new show is ready before the page, about 30 s behind,
  // reaches the end of the old one. A visitor arriving plays it at once, and so does the playing page, in place, rather
  // than say "Starting the stream" over a show it could play for SHOW_END_MS (round 3, finding 3).
  // Sequence: composed: a lost guest back 8 s later is measured (guest-back runs); its show ready before the
  // page reaches the old one's end was not seen.
  async ffmpegGuestBackReadyBeforeEnded(sim, P) {
    const G = iso(-100), G2 = iso(40);
    sim.set({ endpoint: { state: 'live' }, show: G, live: true, ready: true }); const a = sim.open('a'); await sim.run(15);
    sim.set({ endpoint: { state: 'grace', remaining_s: 119 }, show: G, show_ended: true, reconnect_s: 119 }); await sim.run(8);
    sim.set({ endpoint: { state: 'live' }, show: G, show_ended: true }); await sim.run(6);
    sim.set({ endpoint: { state: 'live' }, show: G2, live: true }); await sim.run(9);
    sim.set({ endpoint: { state: 'live' }, show: G2, live: true, ready: true }); await sim.run(3);
    a.rate = 0; a.fireEnded(); const te = sim.t(); await sim.run(1);
    const b = sim.open('b'); await sim.run(4);
    expect(P, a.view().panel === '-' && b.view().panel === '-', `both play: a ${fmt({ t: sim.t(), ...a.view() })}; b ${fmt({ t: sim.t(), ...b.view() })}`);
    expect(P, a.switches.length === 1 && a.switches[0] - te <= 1 && a.view().who === 'guest' && !a.reloads, `the playing page joins the guest's new show in place at once: joins at ${JSON.stringify(a.switches)}, ended at ${te}, ${a.reloads} reloads, playedWho ${a.view().who}`);
    const panels = sim.seen(a, te + 1).filter((x) => x.panel !== '-');
    expect(P, !panels.length, 'no panel once joined: ' + fmt(panels[0]));
  },

  // PACKAGER=gpac: the owner stops on purpose (the loop's return is counted) and pushes a new show 5 s later; the page
  // reaches the end of the old show while the owner's first segments are not out. A visitor arriving is told "Starting
  // the stream", and so is the playing page: senderBack matches an owner after an owner's show, not only the same
  // owner after a lost connection (round 3, finding 2, the behaviour chosen).
  // Sequence: composed: an owner stopping and pushing again is measured (periods runs, act2 and act3); a restart
  // 5 s later was not run.
  async ownerStopsAndRestarts(sim, P) {
    const O = iso(-100), O2 = iso(30);
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: O, live: true, ready: true }); const a = sim.open('a'); await sim.run(15);
    sim.set({ show: O, show_ended: true, source_running: true, starting: true }); await sim.run(5);
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: O, show_ended: true }); await sim.run(10);
    a.rate = 0; a.fireEnded(); await sim.run(2);
    const b = sim.open('b'); await sim.run(3);
    expect(P, a.view().panel === 'gateWait' && b.view().panel === 'gateWait', `both "Starting the stream": a ${fmt({ t: sim.t(), ...a.view() })}; b ${fmt({ t: sim.t(), ...b.view() })}`);
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: O2, live: true }); await sim.run(20);
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: O2, live: true, ready: true }); await sim.run(5);
    expect(P, a.switches.length === 1 && a.view().panel === '-' && a.view().who === 'owner' && !a.reloads, 'joins the owner\'s new show in place: ' + fmt({ t: sim.t(), ...a.view() }));
    const ended = sim.seen(a, 0).filter((x) => x.panel === 'gateEnded');
    expect(P, !ended.length, 'never "The stream has ended." on the playing page: ' + fmt(ended[0]));
  },

  // PACKAGER=ffmpeg: dash.js reads the loop's manifest after a guest's show, and the picture stands still at the end of
  // the guest's show before it crosses. The guest's show is what the page plays, and it has ended: the end panel says
  // the stream ended (not the demo loop), and the page joins the loop. Taking the loop's show at the moment dash.js
  // named it left this picture frozen with no panel (review finding 2, 2026-12-22).
  // Sequence: composed: dash.js naming the next show before the crossing is measured (gg-ffmpeg2), and so is a stall
  // (FFMPEG-GUEST-GRACE.md case e); a stall at the guest show's end before the crossing was not seen.
  async ffmpegStallAtBoundary(sim, P) {
    const G = iso(-100), L = iso(20);
    sim.set({ endpoint: { state: 'live' }, show: G, live: true, ready: true }); const a = sim.open('a'); await sim.run(15);
    sim.set(LOOP(L)); await sim.run(20);
    a.dashReads(L); await sim.run(5);
    // the end comes at the first poll once the picture has stood 15 s: up to 25 s, by the poll phase
    a.rate = 0; const t = sim.t(); await sim.run(26);
    const s = sim.seen(a, t).find((x) => x.panel === 'gateEnded');
    expect(P, s && s.who === 'guest', 'the page still says it plays the guest\'s show at its end: ' + fmt(s || { t: sim.t(), ...a.view() }));
    expect(P, s && s.t - t <= 26 && /^The stream has ended/.test(s.words) && /demo loop starts/.test(s.words), 'the guest\'s show ended, the loop next: ' + fmt(s || { t: sim.t(), ...a.view() }));
    await sim.run(14);
    expect(P, a.switches.length === 1 && a.view().panel === '-' && a.view().who === 'demo' && !a.reloads, 'joins the loop in place: ' + fmt({ t: sim.t(), ...a.view() }));
  },

  // PACKAGER=ffmpeg over SRT: a lost guest comes back. The page's show ended with the connection (static manifest) and
  // showed the slate; once the guest is connected again a visitor arriving is told "Starting the stream", and the
  // playing page must say the same, not "The stream has ended." (review finding 4, 2026-12-22). Then both play the
  // guest's new show, the playing page in place.
  // Sequence: measured (guest-back runs under PACKAGER=ffmpeg).
  async ffmpegLostGuestBack(sim, P) {
    const G = iso(-100), G2 = iso(80);
    sim.set({ endpoint: { state: 'live' }, show: G, live: true, ready: true }); const a = sim.open('a'); await sim.run(15);
    sim.set({ endpoint: { state: 'grace', remaining_s: 119 }, show: G, show_ended: true, reconnect_s: 119 }); await sim.run(20);
    a.rate = 0; a.fireEnded(); await sim.run(10);
    expect(P, a.view().panel === 'gateReconnect', 'the slate after the loss: ' + fmt({ t: sim.t(), ...a.view() }));
    // the guest is connected again; its first segments are not out yet, the manifest is still the old show's
    sim.set({ endpoint: { state: 'live' }, show: G, show_ended: true }); await sim.run(4);
    const b = sim.open('b'); await sim.run(6);
    expect(P, a.view().panel === 'gateWait' && b.view().panel === 'gateWait', `both "Starting the stream": a ${fmt({ t: sim.t(), ...a.view() })}; b ${fmt({ t: sim.t(), ...b.view() })}`);
    sim.set({ endpoint: { state: 'live' }, show: G2, live: true }); await sim.run(20);
    expect(P, a.view().panel === 'gateWait', 'still "Starting the stream" until the new show is ready: ' + fmt({ t: sim.t(), ...a.view() }));
    sim.set({ endpoint: { state: 'live' }, show: G2, live: true, ready: true }); await sim.run(12);
    expect(P, a.switches.length === 1 && a.view().panel === '-' && a.view().who === 'guest' && !a.reloads, 'the playing page joins the guest\'s new show in place: ' + fmt({ t: sim.t(), ...a.view() }));
    expect(P, b.view().panel === '-', 'the visitor plays: ' + fmt({ t: sim.t(), ...b.view() }));
    const ended = sim.seen(a, 0).filter((x) => x.panel === 'gateEnded');
    expect(P, !ended.length, 'never "The stream has ended." on the playing page: ' + fmt(ended[0]));
  },

  // PACKAGER=ffmpeg over SRT: a lost guest is back 8 s later, before the page (about 30 s behind) has played to the end
  // of the show that ended with the connection; the page never saw reconnect_s at its end. A visitor arriving is told
  // "Starting the stream", and so must the playing page be (review of 2026-12-22, round 2, finding 1).
  // Sequence: measured (guest-back runs under PACKAGER=ffmpeg, 2026-12-22).
  async ffmpegGuestBackBeforeEnded(sim, P) {
    const G = iso(-100), G2 = iso(40);
    sim.set({ endpoint: { state: 'live' }, show: G, live: true, ready: true }); const a = sim.open('a'); await sim.run(15);
    sim.set({ endpoint: { state: 'grace', remaining_s: 119 }, show: G, show_ended: true, reconnect_s: 119 }); await sim.run(8);
    sim.set({ endpoint: { state: 'live' }, show: G, show_ended: true }); await sim.run(6);
    sim.set({ endpoint: { state: 'live' }, show: G2, live: true }); await sim.run(9);
    a.rate = 0; a.fireEnded(); await sim.run(1);
    const b = sim.open('b'); await sim.run(8);
    expect(P, a.view().panel === 'gateWait' && b.view().panel === 'gateWait', `both "Starting the stream": a ${fmt({ t: sim.t(), ...a.view() })}; b ${fmt({ t: sim.t(), ...b.view() })}`);
    sim.set({ endpoint: { state: 'live' }, show: G2, live: true, ready: true }); await sim.run(12);
    expect(P, a.switches.length === 1 && a.view().panel === '-' && a.view().who === 'guest' && !a.reloads, 'the playing page joins the guest\'s new show in place: ' + fmt({ t: sim.t(), ...a.view() }));
    const ended = sim.seen(a, 0).filter((x) => x.panel === 'gateEnded');
    expect(P, !ended.length, 'never "The stream has ended." on the playing page: ' + fmt(ended[0]));
  },

  // PACKAGER=ffmpeg: an owner's connection is lost (no reconnect window there, OWNER_RECONNECT_S=0), so its show ends
  // at once and the demo loop's return is counted; the owner is back 8 s later, before the loop came up and before the
  // page reached the end of the owner's show. Both pages say "Starting the stream" (round 2, finding 1).
  // Sequence: composed: the guest's version is measured; an owner lost and back under PACKAGER=ffmpeg was not run.
  async ffmpegOwnerLostBack(sim, P) {
    const O = iso(-100), O2 = iso(40);
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: O, live: true, ready: true }); const a = sim.open('a'); await sim.run(15);
    sim.set({ show: O, show_ended: true, source_running: true, starting: true }); await sim.run(8);
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: O, show_ended: true }); await sim.run(6);
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: O2, live: true }); await sim.run(9);
    a.rate = 0; a.fireEnded(); await sim.run(1);
    const b = sim.open('b'); await sim.run(8);
    expect(P, a.view().panel === 'gateWait' && b.view().panel === 'gateWait', `both "Starting the stream": a ${fmt({ t: sim.t(), ...a.view() })}; b ${fmt({ t: sim.t(), ...b.view() })}`);
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: O2, live: true, ready: true }); await sim.run(12);
    expect(P, a.switches.length === 1 && a.view().panel === '-' && a.view().who === 'owner' && !a.reloads, 'the playing page joins the owner\'s new show in place: ' + fmt({ t: sim.t(), ...a.view() }));
    const ended = sim.seen(a, 0).filter((x) => x.panel === 'gateEnded');
    expect(P, !ended.length, 'never "The stream has ended." on the playing page: ' + fmt(ended[0]));
  },

  // PACKAGER=ffmpeg: dash.js has named the loop's show, and before the crossing the picture jumps 30 s back inside the
  // guest's show (as every page did under gpac on 2026-12-22, periods-rf75 cycle 4), then stands at the guest's end.
  // A jump back that does not land at the start of a Period is not the crossing: the page still plays the guest's
  // show, which has ended (round 2, finding 4).
  // Sequence: composed: the 30 s jump back is measured under gpac (periods-rf75 cycle 4); under ffmpeg before a
  // crossing it was not seen.
  async ffmpegJumpBackBeforeCrossing(sim, P) {
    const G = iso(-100), L = iso(60);
    sim.set({ endpoint: { state: 'live' }, show: G, live: true, ready: true }); const a = sim.open('a'); await sim.run(60);
    sim.set(LOOP(L)); await sim.run(10);
    // the loop's show is young: dash.js's DVR window starts at its start, 0, and the jump lands 30 s from there
    a.dashReads(L); a.dvrStart = 0; await sim.run(4);
    a.video.currentTime -= 30; await sim.run(5);
    a.rate = 0; const t = sim.t(); await sim.run(10);
    expect(P, a.view().who === 'guest', 'the page still says it plays the guest\'s show after the jump back: playedWho ' + a.view().who);
    await sim.run(16);
    const s = sim.seen(a, t).find((x) => x.panel === 'gateEnded');
    expect(P, s && s.who === 'guest' && s.t - t <= 26 && /^The stream has ended/.test(s.words) && /demo loop starts/.test(s.words), 'the guest\'s show ended, the loop next: ' + fmt(s || { t: sim.t(), ...a.view() }));
    await sim.run(14);
    expect(P, a.switches.length === 1 && a.view().panel === '-' && a.view().who === 'demo' && !a.reloads, 'joins the loop in place: ' + fmt({ t: sim.t(), ...a.view() }));
  },

  // PACKAGER=gpac, the owner's reconnect window: the picture plays to the end of what it had, dash.js jumps it 30 s
  // back and it plays those 30 s again (Safari, periods-rf75 cycle 4); the owner comes back meanwhile. The replay is no
  // news from the sender: the slate stays over it, and the owner's return is met by the rejoin, not taken for the
  // picture moving again (round 2, finding 3).
  // Sequence: measured (Safari, periods-rf75 cycle 4).
  async gpacReplayInWindow(sim, P) {
    const O = iso(-100);
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: O, live: true, ready: true }); const a = sim.open('a'); await sim.run(60);
    sim.set({ endpoint: { state: 'owner' }, show: O, reconnect_s: 119, live: true }); await sim.run(12);
    // at the end of what it had the picture goes 30 s back at once, never standing still for a poll
    a.video.currentTime -= 30; const tj = sim.t(); await sim.run(12);
    const open = sim.seen(a, tj + 3).filter((x) => x.panel !== 'gateReconnect');
    expect(P, !open.length, 'the slate stays over the replay: ' + fmt(open[0]));
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: O, live: true, ready: true }); const tb = sim.t(); await sim.run(16);
    a.rate = 0; await sim.run(8);
    expect(P, a.switches.length === 1 && a.switches[0] - tb <= 20 && !a.reloads, `rejoined in place within 20 s of the owner's return: joins at ${JSON.stringify(a.switches)}, return at ${tb}, ${a.reloads} reloads`);
    await sim.run(4);
    expect(P, a.view().panel === '-' && a.view().who === 'owner', 'playing the owner\'s show again: ' + fmt({ t: sim.t(), ...a.view() }));
  },

  // PACKAGER=gpac: the owner is lost for 10 s while the page plays 2.6 s behind the live edge, where dash.js leaves it
  // after it crossed an earlier gap at once. The picture stands at the end of the old Period 15 s after the loss, the
  // new Period is listed 10 s later, and dash.js jumps the 10.6 s gap after a wait as long as the gap, 22 s after the
  // picture stopped. A rejoin in that time would start at the live delay behind the live edge, which is behind the
  // picture: the page played 7 s again and then stood at the gap once more, 38 s without the sender's new picture
  // (Zenfone, 12 h soak of 2026-12-26, losses 5 and 25). No rejoin, no reload, no panel.
  // Sequence: measured (scratch/periods/soak-causes/run1, loss 7, phone, 2026-12-27).
  async gpacShortGapNearLive(sim, P) {
    const O = iso(-600), ON = { owner: true, endpoint: { state: 'owner' }, show: O, live: true, ready: true };
    sim.set(ON); const a = sim.open('a'); await sim.run(20);
    a.video.currentTime = a.dvr().range.end - 2.6; await sim.run(20);
    sim.set({ endpoint: { state: 'owner' }, show: O, reconnect_s: 300, live: true, ready: true }); await sim.run(10);
    sim.set(ON); await sim.run(4.8);
    a.rate = 0; const ts = sim.t(); await sim.run(21.8);
    expect(P, !a.switches.length && !a.reloads, `no rejoin while a rejoin would start behind the picture: joins at ${JSON.stringify(a.switches)}, the picture stopped at ${ts}, ${a.reloads} reloads`);
    // dash.js's jump over the gap
    a.video.currentTime += 10.6; a.rate = 1; await sim.run(15);
    const bad = sim.seen(a, ts).filter((x) => x.panel !== '-');
    expect(P, !bad.length, 'no panel while the picture waits at the gap: ' + fmt(bad[0]));
    expect(P, !a.switches.length && !a.reloads && a.view().who === 'owner', `plays on after dash.js's jump: joins at ${JSON.stringify(a.switches)}, ${a.reloads} reloads, playedWho ${a.view().who}`);
  },

  // The same, and dash.js's jump never comes: the page rejoins once a rejoin would start past the picture, which is
  // before the player's 60 s reload.
  // Sequence: composed: the stand at the gap is measured (as above), the missing jump is not.
  async gpacShortGapNoJump(sim, P) {
    const O = iso(-600), ON = { owner: true, endpoint: { state: 'owner' }, show: O, live: true, ready: true };
    sim.set(ON); const a = sim.open('a'); await sim.run(20);
    a.video.currentTime = a.dvr().range.end - 2.6; await sim.run(20);
    sim.set({ endpoint: { state: 'owner' }, show: O, reconnect_s: 300, live: true, ready: true }); await sim.run(10);
    sim.set(ON); await sim.run(4.8);
    a.rate = 0; const ts = sim.t(); await sim.run(60);
    expect(P, a.switches.length === 1 && a.switches[0] - ts > 25 && a.switches[0] - ts <= 45 && !a.reloads,
      `rejoined once, 25 to 45 s after the picture stopped: joins at ${JSON.stringify(a.switches)}, stopped at ${ts}, ${a.reloads} reloads`);
    expect(P, a.view().panel === '-', 'playing after the rejoin: ' + fmt({ t: sim.t(), ...a.view() }));
  },

  // A page that opens in the seconds of a takeover: /api/live already names the owner while its show is still the demo
  // loop's (9 s measured 2026-12-22 under PACKAGER=ffmpeg). The page plays the loop's show and must name it the
  // loop's, from telemetry's show_by; at its end "The demo loop has ended." is true (review finding 5).
  // Sequence: measured (the 9 s under PACKAGER=ffmpeg, 2026-12-22).
  async takeoverOpen(sim, P) {
    const L0 = iso(-300), O = iso(40);
    sim.set(LOOP(L0, { show_by: 'demo' })); const a = sim.open('a'); await sim.run(20);
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: L0, show_by: 'demo', live: true, ready: true });
    const b = sim.open('b'); await sim.run(15);
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: O, show_by: 'owner', live: true }); await sim.run(20);
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: O, show_by: 'owner', live: true, ready: true }); await sim.run(5);
    for (const x of [a, b]) {
      expect(P, x.view().who === 'demo', `${x.name}: the loop's show is the loop's: playedWho ` + x.view().who);
      x.rate = 0; x.fireEnded();
    }
    await sim.run(2);
    for (const x of [a, b]) {
      const v = x.view();
      expect(P, v.panel === 'gateEnded' && /demo loop has ended/.test(v.words) && /live stream starts/.test(v.words), `${x.name}: the loop's end, the owner next: ` + fmt({ t: sim.t(), ...v }));
    }
    await sim.run(12);
    for (const x of [a, b]) expect(P, x.switches.length === 1 && x.view().who === 'owner', `${x.name}: joins the owner's show: ` + fmt({ t: sim.t(), ...x.view() }));
  },

  // A guest that stops on purpose keeps its slot through the grace: the playing page, once its show has ended, says
  // what a visitor arriving then is told (the held panel), and joins the loop after the grace.
  // Sequence: measured (guest-grace runs).
  async guestStops(sim, P) {
    const G = iso(-100), L = iso(160);
    sim.set({ endpoint: { state: 'live' }, show: G, live: true, ready: true }); const a = sim.open('a'); await sim.run(15);
    sim.set({ endpoint: { state: 'grace', remaining_s: 110 }, show: G, show_ended: true }); await sim.run(30);
    a.rate = 0; a.fireEnded(); await sim.run(5);
    const b = sim.open('b'); await sim.run(10);
    expect(P, a.view().panel === 'gateHeld' && b.view().panel === 'gateHeld', `both the held panel: a ${fmt({ t: sim.t(), ...a.view() })}; b ${fmt({ t: sim.t(), ...b.view() })}`);
    sim.set({ show: G, show_ended: true, source_running: true, starting: true }); await sim.run(4);
    expect(P, /demo loop starts/.test(a.view().words), 'the loop next: ' + fmt({ t: sim.t(), ...a.view() }));
    sim.set(LOOP(L)); await sim.run(12);
    expect(P, a.switches.length === 1 && a.view().panel === '-', 'joins the loop: ' + fmt({ t: sim.t(), ...a.view() }));
  },
  // ---- review of 2026-12-22, round 4: the reviewer's scenarios (adv*) ----

  // gpac, an owner's reconnect window: the picture still plays its buffer, and Safari reads currentTime 0 once. One
  // read of 0 with no seek is no movement: no slate over a picture that plays (round 4, finding 1).
  // Sequence: composed: Safari's single read of 0 is measured (harness samples), the reconnect window is
  // measured; the two together were not seen.
  async advZeroReadInWindow(sim, P) {
    const O = iso(-100);
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: O, live: true, ready: true }); const a = sim.open('a'); await sim.run(60);
    sim.set({ endpoint: { state: 'owner' }, show: O, reconnect_s: 119, live: true }); await sim.run(3);
    const t = sim.t(); a.zeroRead(); await sim.run(20);
    const bad = sim.seen(a, t).filter((s) => s.panel !== '-');
    expect(P, !bad.length, 'no slate over a picture still playing its buffer after one zero read: ' + fmt(bad[0]));
  },

  // gpac: the owner is back, the picture still stands under the slate, and one read gives 0. The slate stays over the
  // frozen picture (round 4, finding 1).
  // Sequence: composed: as advZeroReadInWindow, after the owner's return.
  async advZeroReadAfterReturnFrozen(sim, P) {
    const O = iso(-100);
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: O, live: true, ready: true }); const a = sim.open('a'); await sim.run(60);
    sim.set({ endpoint: { state: 'owner' }, show: O, reconnect_s: 119, live: true }); await sim.run(5);
    a.rate = 0; await sim.run(15);
    expect(P, a.view().panel === 'gateReconnect', 'slate: ' + fmt({ t: sim.t(), ...a.view() }));
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: O, live: true, ready: true }); await sim.run(3);
    const t = sim.t(); a.zeroRead(); await sim.run(6);
    const bad = sim.seen(a, t).filter((s) => s.panel === '-');
    expect(P, !bad.length, 'the slate stays over a frozen picture after one zero read: ' + fmt(bad[0]) + ' held=' + a.held);
  },

  // The same, followed for 40 s: the frozen picture keeps the slate until the rejoin starts it moving again (round 4:
  // about 20 s of frozen picture with no panel).
  // Sequence: composed: as advZeroReadInWindow, after the owner's return.
  async advZeroReadAfterReturnFrozenLong(sim, P) {
    const O = iso(-100);
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: O, live: true, ready: true }); const a = sim.open('a'); await sim.run(60);
    sim.set({ endpoint: { state: 'owner' }, show: O, reconnect_s: 119, live: true }); await sim.run(5);
    a.rate = 0; await sim.run(15);
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: O, live: true, ready: true }); await sim.run(3);
    const t = sim.t(); a.zeroRead(); await sim.run(40);
    const samples = sim.seen(a, t);
    const frozen = samples.filter((s, i) => s.panel === '-' && i > 0 && s.ct === samples[i - 1].ct);
    expect(P, !frozen.length, `no frozen picture without a panel: ${frozen.length} s from ${frozen[0] && frozen[0].t}`);
    expect(P, a.switches.length === 1 && !a.reloads && a.view().panel === '-', `rejoined in place and playing: joins ${JSON.stringify(a.switches)}, ${a.reloads} reloads, ` + fmt({ t: sim.t(), ...a.view() }));
  },

  // ffmpeg: a late landing (dash.js's DVR window starts at 20) and a read of 0 just after it. The crossing stands, and a
  // stall on the loop's show then is a stall on the show on air (round 4, finding 2).
  // Sequence: composed: a late landing (from the code, as ffmpegCrossLandsLate) and Safari's single read of 0
  // (measured).
  async advZeroReadAfterLateLanding(sim, P) {
    const G = iso(-100), L = iso(20);
    sim.set({ endpoint: { state: 'live' }, show: G, live: true, ready: true }); const a = sim.open('a'); await sim.run(15);
    sim.set(LOOP(L)); await sim.run(20);
    a.dashReads(L); await sim.run(9);
    a.dvrStart = 20; a.video.currentTime = 20;
    // the next read after the landing gives 0
    const n0 = a.reads || 0; while ((a.reads || 0) === n0) await sim.run(0.1);
    a.zeroRead(); await sim.run(1.5);
    a.rate = 0; const t = sim.t(); await sim.run(40);
    const bad = sim.seen(a, t).filter((s) => s.panel !== '-');
    expect(P, !bad.length, 'no panel over a stall on the show on air: ' + fmt(bad[0]));
    expect(P, a.view().who === 'demo', 'adopted the loop: playedWho ' + a.view().who);
  },

  // ffmpeg: a guest's show about 35 s long on the page's clock; dash.js names the loop's show, and the picture jumps
  // 30 s back inside the guest's show, near the start of both timelines; then it stands at the guest's end. A jump back
  // is not the crossing: the end panel is due (round 4, finding 3).
  // Sequence: composed: a 30 s jump back is measured under gpac; a guest show of 35 s under ffmpeg with one was
  // not seen.
  async advShortShowJumpBack(sim, P) {
    const G = iso(-40), L = iso(30);
    sim.set({ endpoint: { state: 'live' }, show: G, live: true, ready: true }); const a = sim.open('a'); await sim.run(30);
    sim.set(LOOP(L)); await sim.run(3);
    a.dashReads(L); a.dvrStart = 0; await sim.run(4);
    a.video.currentTime -= 30; await sim.run(15);
    a.rate = 0; const t = sim.t(); await sim.run(25);
    expect(P, a.view().who === 'guest', 'still the guest\'s show after a jump back inside it: playedWho ' + a.view().who);
    const s = sim.seen(a, t).find((x) => x.panel === 'gateEnded');
    expect(P, !!s, 'the end panel for the guest\'s show: ' + fmt(s || { t: sim.t(), ...a.view() }));
  },

  // ffmpeg: the next show is older than its time-shift buffer (DVR start 40), and a jump inside the guest's show lands
  // at 45, near that start by coincidence. Not the crossing (round 4, finding 3).
  // Sequence: composed: a jump back (measured under gpac) landing near a DVR window start (from the code); not
  // seen together.
  async advJumpBackNearForeignDvrStart(sim, P) {
    const G = iso(-100), L = iso(60);
    sim.set({ endpoint: { state: 'live' }, show: G, live: true, ready: true }); const a = sim.open('a'); await sim.run(70);
    sim.set(LOOP(L)); await sim.run(3);
    a.dashReads(L); a.dvrStart = 40; await sim.run(4);
    a.video.currentTime = 45; await sim.run(15);
    a.rate = 0; const t = sim.t(); await sim.run(25);
    expect(P, a.view().who === 'guest', 'still the guest\'s show: playedWho ' + a.view().who);
    const s = sim.seen(a, t).find((x) => x.panel === 'gateEnded');
    expect(P, !!s, 'the end panel for the guest\'s show: ' + fmt(s || { t: sim.t(), ...a.view() }));
  },

  // ffmpeg, the control: a crossing to the start of the loop's show and a stall half a second later; adopted, no panel.
  // Sequence: composed: a crossing and a stall on the show on air are each measured (guest-back runs, FFMPEG-
  // GUEST-GRACE.md case e).
  async advCrossThenStallImmediately(sim, P) {
    const G = iso(-100), L = iso(20);
    sim.set({ endpoint: { state: 'live' }, show: G, live: true, ready: true }); const a = sim.open('a'); await sim.run(15);
    sim.set(LOOP(L)); await sim.run(20);
    a.dashReads(L); await sim.run(9); a.cross(); await sim.run(0.5);
    a.rate = 0; const t = sim.t(); await sim.run(40);
    const bad = sim.seen(a, t).filter((s) => s.panel !== '-');
    expect(P, !bad.length, 'no panel: ' + fmt(bad[0]));
    expect(P, a.view().who === 'demo', 'adopted: ' + a.view().who);
  },


  // gpac: the owner's window runs out after the slate (endLost), the loop's show is ready, and the owner pushes again
  // before the page joined. The playing page and a visitor arriving then play the same show, the loop's.
  // Sequence: composed: the end of an owner's window and the loop's return are measured (periods runs act5); the
  // owner pushing again before the page joined was not run.
  async advEndLostThenOwnerAndLoopReady(sim, P) {
    const O = iso(-100), L = iso(60);
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: O, live: true, ready: true }); const a = sim.open('a'); await sim.run(15);
    sim.set({ endpoint: { state: 'owner' }, show: O, reconnect_s: 60 }); await sim.run(12);
    a.rate = 0; a.fireEnded(); await sim.run(30);
    sim.set({ show: O, show_ended: true, source_running: true, starting: true }); await sim.run(3);
    sim.set(LOOP(L, { owner: true, endpoint: { state: 'owner' } })); await sim.run(4);
    const b = sim.open('b'); await sim.run(4);
    const va = a.view(), vb = b.view();
    expect(P, va.panel === '-' && vb.panel === '-' && sameShowSim(va.show, vb.show) && a.switches.length === 1 && !a.reloads,
      `both play the same show: a ${fmt({ t: sim.t(), ...va })} (${va.show}), b ${fmt({ t: sim.t(), ...vb })} (${vb.show})`);
  },


  // ffmpeg: the page records the crossing when dash.js seeks the picture in, with where it came from and where it went
  // (window.liveEvents, and a "live: crossing" console line), and records nothing else for it.
  // Sequence: measured (guest-back runs, the crossing at dash.js's seek).
  async ffmpegCrossingRecorded(sim, P) {
    const G = iso(-100), L = iso(20);
    sim.set({ endpoint: { state: 'live' }, show: G, live: true, ready: true }); const a = sim.open('a'); await sim.run(15);
    sim.set(LOOP(L)); await sim.run(20);
    a.dashReads(L); await sim.run(9);
    const from = a.video._t; a.cross(); const tc = sim.t(); await sim.run(12);
    const ev = a.ctx.liveEvents.filter((e) => e.kind !== 'misread');
    expect(P, ev.length === 1 && ev[0].kind === 'crossing' && Math.abs(ev[0].from - from) < 0.3 && ev[0].to === 0 && ev[0].show === L,
      'one crossing recorded, from ' + from.toFixed(1) + ' to 0: ' + JSON.stringify(ev));
    expect(P, a.view().who === 'demo' && Math.abs((ev[0] ? (ev[0].at - T0) / 1000 : -99) - tc) < 0.2, 'adopted at the seek, ' + tc + ' s: ' + fmt({ t: sim.t(), ...a.view() }));
  },



  // ---- review of 2026-12-22, round 5 (rev*: the reviewer's scenarios) ----

  // ffmpeg: the next show appears in /api/live and in dash.js at the same moment, just after the page's poll, and the
  // crossing comes 8.4 s later (dash.js's measured leads 7.0 to 10.9 s; the page polls every 10 s while it plays). Then the picture
  // stands still on the show on air (FFMPEG-GUEST-GRACE.md case e). The crossing is the page's at the seek, though no
  // poll has reported the show (round 5, finding 1).
  // Sequence: measured (guest-back runs, 2026-12-22: a crossing before any poll reported the show).
  async revCrossingBeforePoll(sim, P) {
    const G = iso(-100);
    sim.set({ endpoint: { state: 'live' }, show: G, live: true, ready: true }); const a = sim.open('a'); await sim.run(25);
    const n = (a.polls || []).length; while ((a.polls || []).length === n) await sim.run(0.1);
    await sim.run(0.5);
    const L = iso(sim.t());
    sim.set(LOOP(L, { ready: false })); a.dashReads(L);
    await sim.run(8.4); a.cross(); await sim.run(1.5);
    a.rate = 0; const t = sim.t();
    sim.set(LOOP(L)); await sim.run(40);
    const ev = a.ctx.liveEvents.map((e) => e.kind + ' ' + (e.from == null ? '-' : e.from.toFixed(1)) + '->' + (e.to == null ? '-' : e.to.toFixed(1)));
    expect(P, a.view().who === 'demo', 'adopted the loop: playedWho ' + a.view().who + ' events ' + JSON.stringify(ev) + ' polls ' + JSON.stringify(a.polls));
    const bad = sim.seen(a, t).filter((s) => s.panel !== '-');
    expect(P, !bad.length, 'no panel over a stall on the show on air: ' + fmt(bad[0]));
  },

  // ffmpeg: dash.js has read the loop's manifest, and hoast360's in-place recovery (_recoverInPlace: attachSource of the
  // same address after a torn-down media session) restarts the element on the loop's show, no seeking event (the
  // position is written before metadata). The picture plays, then stands still on the show on air (round 5, finding 2).
  // Sequence: from the code: hoast360's _recoverInPlace attaches the same address again; on the loop's show it
  // was not seen.
  async revRecoverInPlaceOnNextShow(sim, P) {
    const G = iso(-100), L = iso(20);
    sim.set({ endpoint: { state: 'live' }, show: G, live: true, ready: true }); const a = sim.open('a'); await sim.run(15);
    sim.set(LOOP(L)); await sim.run(20);
    a.dashReads(L); await sim.run(3);
    a.video._t = 5; a.fire('emptied'); await sim.run(10);
    a.rate = 0; const t = sim.t(); await sim.run(40);
    expect(P, a.view().who === 'demo', 'the element plays the loop: playedWho ' + a.view().who);
    const bad = sim.seen(a, t).filter((s) => s.panel !== '-');
    expect(P, !bad.length, 'no panel over a stall on the show on air: ' + fmt(bad[0]));
  },

  // ffmpeg: a crossing no poll has reported (as in revCrossingBeforePoll) into a guest's new show, whose connection is
  // lost again 15 s later while the picture plays its buffer. No slate over a picture that plays (round 5, finding 1).
  // Sequence: composed: a crossing no poll reported is measured; the guest lost again 15 s later was not run.
  async revMissedCrossingThenLost(sim, P) {
    const G = iso(-100);
    sim.set({ endpoint: { state: 'live' }, show: G, live: true, ready: true }); const a = sim.open('a'); await sim.run(45);
    const n = (a.polls || []).length; while ((a.polls || []).length === n) await sim.run(0.1);
    await sim.run(0.5);
    const G2 = iso(sim.t());
    sim.set({ endpoint: { state: 'live' }, show: G2, live: true }); a.dashReads(G2);
    await sim.run(8.4); a.cross(); await sim.run(15);
    sim.set({ endpoint: { state: 'grace', remaining_s: 119 }, show: G2, show_ended: true, reconnect_s: 119 }); const t = sim.t(); await sim.run(14);
    const bad = sim.seen(a, t + 3).filter((s) => s.panel !== '-');
    expect(P, !bad.length, 'no slate over a picture that plays its buffer: ' + fmt(bad[0]) + ' ct ' + a.view().ct);
  },

  // ffmpeg, every poll phase: the next show appears in /api/live and in dash.js together 0 to 9.5 s after the page's
  // last poll, and the crossing comes 8.4 s later. The page records the crossing at the seek each time, and plays the
  // loop's show by the loop's name once a poll has reported it.
  // Sequence: measured (the crossing and its lead, guest-back runs), at every poll phase.
  async crossingAtEveryPollPhase(sim, P) {
    for (let off = 0; off < 10; off += 0.5) {
      const G = iso(sim.t() - 100);
      sim.set({ endpoint: { state: 'live' }, show: G, live: true, ready: true }); const a = sim.open('p' + off); await sim.run(25);
      const n = (a.polls || []).length; while ((a.polls || []).length === n) await sim.run(0.1);
      await sim.run(off);
      const L = iso(sim.t());
      sim.set(LOOP(L)); a.dashReads(L);
      await sim.run(8.4); const tc = sim.t(); a.cross(); await sim.run(12);
      const c = a.ctx.liveEvents.find((e) => e.kind === 'crossing');
      expect(P, c && Math.abs((c.at - T0) / 1000 - tc) < 0.2 && sameShowSim(c.show, L) && a.view().who === 'demo',
        `${off} s after a poll: the crossing at the seek (${tc} s): ${JSON.stringify(a.ctx.liveEvents.map((e) => e.kind))}, playedWho ${a.view().who}`);
      a.dead = true; sim.pages = [];
    }
  },

  // ffmpeg: dash.js names the loop's show and the picture goes into it with no seek at all (the old show shorter than
  // the new one's age, so the old position lies inside the new DVR window). The failsafe takes dash.js's show once the
  // picture has played 20 s since the naming, logs "late adoption", and a stall then is one on the show on air (round
  // 5, finding 3).
  // Sequence: from the code: dash.js 4.7.4 seeks only a picture outside the new DVR window; one inside it moves
  // on with no seek. Not seen on the stack.
  async lateAdoptionWithoutSeek(sim, P) {
    const G = iso(-100), L = iso(20);
    sim.set({ endpoint: { state: 'live' }, show: G, live: true, ready: true }); const a = sim.open('a'); await sim.run(15);
    sim.set(LOOP(L)); await sim.run(10);
    a.dashReads(L); await sim.run(35);
    expect(P, a.view().who === 'demo' && a.ctx.liveEvents.some((e) => e.kind === 'late adoption'), 'adopted late: playedWho ' + a.view().who + ' ' + JSON.stringify(a.ctx.liveEvents.map((e) => e.kind)));
    a.rate = 0; const t = sim.t(); await sim.run(30);
    const bad = sim.seen(a, t).filter((s) => s.panel !== '-');
    expect(P, !bad.length, 'no panel over a stall on the show on air: ' + fmt(bad[0]));
  },



  // ---- review of 2026-12-22, round 6 (mine*: the reviewer's scenarios) and round 7 ----

  // ffmpeg: dash.js names the next show 14 s before the crossing, longer than any lead measured (7.0 to 10.9 s). The
  // lead is dash.js's forward buffer, bufferTimeAtTopQuality 8 s plus a segment in flight, so it is that long with the
  // longer video segments a master without -g gives under -c:v copy (8.3 s, CLAUDE.md). The crossing is taken at the
  // seek, and the failsafe does not take the show before it.
  // Sequence: from the code: the lead is the forward buffer (BufferController, bufferTimeAtTopQuality 8 s) plus
  // a segment in flight; 14 s was not measured.
  async mineLongLead(sim, P) {
    const G = iso(-100);
    sim.set({ endpoint: { state: 'live' }, show: G, live: true, ready: true }); const a = sim.open('a'); await sim.run(30);
    const L = iso(sim.t()); sim.set(LOOP(L)); a.dashReads(L);
    await sim.run(14); a.cross(); await sim.run(30);
    const k = a.ctx.liveEvents.map((e) => e.kind);
    expect(P, k.includes('crossing') && !k.includes('late adoption'), 'crossing at the seek, no late adoption: ' + JSON.stringify(k));
  },



  // ffmpeg, measured 2026-12-22 (guest-back-ffmpeg-r8a-decode): a lost guest is back 8 s later; /api/live counts the
  // ended show down from 2 s, and once the guest's new show is on air from 25 s. A page whose picture ended on the old
  // show, and a visitor who opens once the new show is on air, read the same countdown, the new show's (the playing
  // pages said "Almost there." for 35 s while the visitor counted down from 25 s).
  // Sequence: measured (guest-back-ffmpeg-r8a-decode).
  async ffmpegGuestBackCountdown(sim, P) {
    const G = iso(-100), G2 = iso(40);
    sim.set({ endpoint: { state: 'live' }, show: G, live: true, ready: true }); const a = sim.open('a'); await sim.run(15);
    sim.set({ endpoint: { state: 'grace', remaining_s: 119 }, show: G, show_ended: true, reconnect_s: 119 }); await sim.run(8);
    sim.set({ endpoint: { state: 'live' }, show: G, show_ended: true, live: true, ready_in_s: 2 }); await sim.run(2);
    a.rate = 0; a.fireEnded(); await sim.run(8);
    expect(P, a.view().panel === 'gateWait', '"Starting the stream" on the playing page: ' + fmt({ t: sim.t(), ...a.view() }));
    sim.set({ endpoint: { state: 'live' }, show: G2, live: true, ready_in_s: 25 }); await sim.run(1);
    const b = sim.open('b');
    for (let r = 20; r > 0; r -= 5) { await sim.run(5); sim.set({ endpoint: { state: 'live' }, show: G2, live: true, ready_in_s: r }); }
    await sim.run(1);
    const va = a.view(), vb = b.view();
    const left = (w) => { const m = /About (\d+)/.exec(w); return m ? +m[1] : /Almost/.test(w) ? 0 : NaN; };
    expect(P, va.panel === 'gateWait' && vb.panel === 'gateWait' && Math.abs(left(va.words) - left(vb.words)) <= 1 && left(va.words) > 0,
      `the same countdown: a "${va.words}", b "${vb.words}"`);
  },

  // ---- a new source that cannot play (round 7, finding 2) ----

  // ffmpeg, measured 2026-12-22 (guest-back-ffmpeg-r7c-decode, chrome-default, dash.js 4.7.4 without hoast360's resume
  // patch): the demo loop plays, a guest's show appears (not ready) and dash.js reads its manifest; 3 s later dash.js
  // recovers from a decode error, and the new source stands at the end of the guest's DVR window (3.54 s into it, the
  // element's own clamp of the old position 42.06) at readyState 1 until the page acts (the run recorded readyState;
  // that the element stayed seeking follows from the HTML seek algorithm and dash.js's code, and the simulated element
  // is set seeking for it); the guest's show is ready 26 s after it appeared. A visitor arriving meanwhile reads "Starting the stream": so does the page, within
  // STUCK_MS, and it joins the guest's show in place at the first poll that finds it ready (before: 22 s of
  // frozen picture with no panel).
  // Sequence: measured (guest-back-ffmpeg-r7c-decode).
  async ffmpegDecodeResetStandsAtWindowEnd(sim, P) {
    const L = iso(-100);
    sim.set(LOOP(L, { show_by: 'demo' })); const a = sim.open('a'); await sim.run(40);
    const tg = sim.t(), G = iso(tg);
    sim.set({ endpoint: { state: 'live' }, show: G, show_by: 'guest', live: true }); a.dashReads(G); await sim.run(3);
    a.rate = 0; a.video._rs = 1; a.video._seeking = true; a.fire('emptied');
    a.video._t = a.dvr().range.end; a.fire('timeupdate'); const tr = sim.t();
    const b = sim.open('b'); await sim.run(14);
    expect(P, a.view().panel === 'gateWait' && b.view().panel === 'gateWait', `both "Starting the stream": a ${fmt({ t: sim.t(), ...a.view() })}; b ${fmt({ t: sim.t(), ...b.view() })}`);
    expect(P, a.ctx.liveEvents.some((e) => /^stuck source/.test(e.kind)), 'recorded as a stuck source: ' + JSON.stringify(a.ctx.liveEvents.map((e) => e.kind)));
    expect(P, a.held, 'the stall watchdog held while the page waits');
    await sim.run(tg + 26 - sim.t()); sim.set({ endpoint: { state: 'live' }, show: G, show_by: 'guest', live: true, ready: true }); const ty = sim.t();
    await sim.run(8);
    expect(P, a.switches.length === 1 && a.switches[0] - ty <= 3.5 && !a.reloads && a.view().panel === '-' && a.view().who === 'guest',
      `joins the guest's show in place once ready: joins ${JSON.stringify(a.switches)}, ready at ${ty}, ` + fmt({ t: sim.t(), ...a.view() }));
    const frozen = sim.seen(a, tr, ty).filter((s) => s.panel === '-');
    expect(P, frozen.length <= 9, `a frozen picture with no panel for at most STUCK_MS: ${frozen.length} s from ${frozen[0] && frozen[0].t}`);
  },

  // ffmpeg, the same decode error with hoast360's dash.js patch (patches/dashjs+4.7.4.patch, code-proven: the resume
  // time moved into the DVR window by updateCurrentTime's rule, here the guest show's start). The new source plays the
  // guest's show from its start: the page takes that show (new source), shows no panel, and when the guest is lost again
  // 15 s later puts no slate over the picture while it plays its buffer.
  // Sequence: from the code (hoast360's dash.js patch), and seen in guest-back-ffmpeg-r8a-decode.
  async ffmpegDecodeResetResumesInWindow(sim, P) {
    const L = iso(-100);
    sim.set(LOOP(L, { show_by: 'demo' })); const a = sim.open('a'); await sim.run(40);
    const G = iso(sim.t());
    sim.set({ endpoint: { state: 'live' }, show: G, show_by: 'guest', live: true }); a.dashReads(G); await sim.run(3);
    a.fire('emptied'); a.video._t = a.dvr().range.start; a.fire('timeupdate'); const tr = sim.t();
    await sim.run(15);
    expect(P, sameShowSim(a.ctx.playedShow, G) && a.ctx.liveEvents.some((e) => e.kind === 'new source'), 'took the guest\'s show at the new source: ' + a.ctx.playedShow + ' ' + JSON.stringify(a.ctx.liveEvents.map((e) => e.kind)));
    const panels = sim.seen(a, tr).filter((s) => s.panel !== '-');
    expect(P, !panels.length && !a.switches.length, 'no panel and no join over a picture that plays: ' + fmt(panels[0]));
    sim.set({ endpoint: { state: 'grace', remaining_s: 119 }, show: G, show_by: 'guest', show_ended: true, reconnect_s: 119 }); const t = sim.t(); await sim.run(14);
    const bad = sim.seen(a, t + 3).filter((s) => s.panel !== '-');
    expect(P, !bad.length, 'no slate over a picture that plays its buffer: ' + fmt(bad[0]) + ' ct ' + a.view().ct);
  },

  // gpac, measured 2026-12-21 (auto-smoke1, TAKEOVER-DECODE.md): the page plays the demo loop's tail while the owner's
  // show is on air; dash.js recovers from a decode error and the new source stands at the loop show's old position,
  // readyState 1, with dash.js still naming the loop's show (likely because dash.js resumed 0.02 s before the end of the
  // loop's show, whose manifest it still held as dynamic, so the new source had nothing to play and no end to reach;
  // TAKEOVER-DECODE.md). The owner's show is ready: the page
  // joins it in place STUCK_MS after the reset (before: 32 s frozen with no panel, until the 15 s stand-still end).
  // Sequence: measured (auto-smoke1, TAKEOVER-DECODE.md).
  async gpacDecodeResetStandsAtOldPosition(sim, P) {
    const L = iso(-300), O = iso(-40);
    sim.set(LOOP(L, { show_by: 'demo' })); const a = sim.open('a'); await sim.run(30);
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: O, show_by: 'owner', live: true, ready: true }); await sim.run(10);
    const old = a.video._t;
    a.rate = 0; a.video._rs = 1; a.video._seeking = true; a.fire('emptied'); a.video._t = old; a.fire('timeupdate'); const tr = sim.t();
    await sim.run(14);
    expect(P, a.switches.length === 1 && a.switches[0] - tr <= 9 && !a.reloads, `joined the owner's show in place: joins ${JSON.stringify(a.switches)}, reset at ${tr}`);
    await sim.run(5);
    expect(P, a.view().panel === '-' && a.view().who === 'owner' && a.view().ct > 1, 'plays the owner\'s show: ' + fmt({ t: sim.t(), ...a.view() }));
  },

  // A paused new source is the viewer's (or a browser that wants a tap): never taken for a stuck one.
  // Sequence: control: a viewer's pause on a new source.
  async pausedNewSourceLeftAlone(sim, P) {
    const L = iso(-100);
    sim.set(LOOP(L, { show_by: 'demo' })); const a = sim.open('a'); await sim.run(30);
    a.video.paused = true; a.video._rs = 1; a.fire('emptied'); a.video._t = 20; a.fire('timeupdate');
    await sim.run(20);
    expect(P, !a.ctx.liveEvents.some((e) => /^stuck source/.test(e.kind)) && !a.switches.length, 'left alone: ' + JSON.stringify(a.ctx.liveEvents.map((e) => e.kind)));
  },

  // ---- round 8, finding 2: the element ends before a poll has reported the end ----

  // ffmpeg: the demo loop plays, a guest's show appears and the picture crosses into it at the start of dash.js's DVR
  // window (about 8 s behind live); the guest is lost just after the page's next poll, the manifest turns static, and
  // the picture plays out what was published and fires ended 7 s later, before any poll has reported the end. The last
  // answer still calls the guest's show on air (not ready yet): its panel, "Starting the stream", must not show; the
  // poll the page makes at once says the show ended in the guest's grace, and the page shows the slate, as a visitor
  // arriving then is shown.
  // Sequence: composed: the crossing to the DVR window's start (guest-back runs, seeks to 0) and a guest lost under
  // PACKAGER=ffmpeg (FFMPEG-GUEST-GRACE.md, the manifest static with the grace) are each measured; a loss within one
  // poll after a crossing was not seen.
  async ffmpegLostWithinPollOfCrossing(sim, P) {
    const L = iso(-100);
    sim.set(LOOP(L, { show_by: 'demo' })); const a = sim.open('a'); await sim.run(30);
    const G = iso(sim.t());
    sim.set({ endpoint: { state: 'live' }, show: G, show_by: 'guest', live: true }); a.dashReads(G);
    await sim.run(9); a.cross(); await sim.run(0.5);
    const n = (a.polls || []).length; while ((a.polls || []).length === n) await sim.run(0.1);
    await sim.run(0.3);
    sim.set({ endpoint: { state: 'grace', remaining_s: 119 }, show: G, show_by: 'guest', show_ended: true, reconnect_s: 119 });
    await sim.run(7);
    a.rate = 0; a.fireEnded();
    const v0 = a.view();
    expect(P, v0.panel === '-', 'no panel from the answer before the end, at the ended event: ' + fmt({ t: sim.t(), ...v0 }));
    await sim.run(1);
    const b = sim.open('b'); await sim.run(3);
    const va = a.view(), vb = b.view();
    expect(P, va.panel === 'gateReconnect' && vb.panel === 'gateReconnect' && va.badge === 'reconnecting \u00b7 guest',
      `the slate on the playing page and for a visitor: a ${fmt({ t: sim.t(), ...va })}; b ${fmt({ t: sim.t(), ...vb })}`);
    expect(P, !a.switches.length && !a.reloads, `no join, no reload: joins ${JSON.stringify(a.switches)}, ${a.reloads} reloads`);
  },

  // The same with the guest's show ready (the page played it 40 s): the last answer calls it on air and ready. The page
  // does not rejoin it, and shows the slate from the poll it makes at once.
  // Sequence: composed: as ffmpegLostWithinPollOfCrossing.
  async ffmpegLostWithinPollReady(sim, P) {
    const L = iso(-100);
    sim.set(LOOP(L, { show_by: 'demo' })); const a = sim.open('a'); await sim.run(30);
    const G = iso(sim.t());
    sim.set({ endpoint: { state: 'live' }, show: G, show_by: 'guest', live: true }); a.dashReads(G);
    await sim.run(9); a.cross(); await sim.run(30);
    sim.set({ endpoint: { state: 'live' }, show: G, show_by: 'guest', live: true, ready: true }); await sim.run(10);
    const n = (a.polls || []).length; while ((a.polls || []).length === n) await sim.run(0.1);
    await sim.run(0.3);
    sim.set({ endpoint: { state: 'grace', remaining_s: 119 }, show: G, show_by: 'guest', show_ended: true, reconnect_s: 119 });
    await sim.run(7);
    a.rate = 0; a.fireEnded();
    expect(P, a.view().panel === '-', 'no panel from the answer before the end, at the ended event: ' + fmt({ t: sim.t(), ...a.view() }));
    await sim.run(4);
    expect(P, a.view().panel === 'gateReconnect' && !a.switches.length && !a.reloads,
      `the slate, no join: joins ${JSON.stringify(a.switches)}, ` + fmt({ t: sim.t(), ...a.view() }));
  },

  // The same, and the poll the page makes at the ended event fails (telemetry's rolling restart answers 502 for a few
  // seconds). The panel the last answer decides shows at that failure, so the ended picture does not stand with no
  // panel; once /api/live answers again the page shows the slate.
  // Sequence: composed: as ffmpegLostWithinPollReady, with /api/live failing (a telemetry restart, pollGate's
  // comment).
  async ffmpegLostWithinPollPollFails(sim, P) {
    const L = iso(-100);
    sim.set(LOOP(L, { show_by: 'demo' })); const a = sim.open('a'); await sim.run(30);
    const G = iso(sim.t());
    sim.set({ endpoint: { state: 'live' }, show: G, show_by: 'guest', live: true }); a.dashReads(G);
    await sim.run(9); a.cross(); await sim.run(30);
    sim.set({ endpoint: { state: 'live' }, show: G, show_by: 'guest', live: true, ready: true }); await sim.run(10);
    const n = (a.polls || []).length; while ((a.polls || []).length === n) await sim.run(0.1);
    await sim.run(0.3);
    sim.set({ endpoint: { state: 'grace', remaining_s: 119 }, show: G, show_by: 'guest', show_ended: true, reconnect_s: 119 });
    await sim.run(7);
    sim.down = true; a.rate = 0; a.fireEnded(); await sim.run(1);
    expect(P, a.view().panel !== '-', 'a panel over the ended picture once the poll failed: ' + fmt({ t: sim.t(), ...a.view() }));
    sim.down = false; await sim.run(4);
    expect(P, a.view().panel === 'gateReconnect' && !a.switches.length && !a.reloads,
      `the slate once /api/live answers, no join: joins ${JSON.stringify(a.switches)}, ` + fmt({ t: sim.t(), ...a.view() }));
  },

  // ---- round 8, finding 1: a source the page attached that is slow to start ----

  // slowStart3, 12, 25 and 40: the owner stops on purpose, the page plays its show to the end and joins the demo loop's
  // next show in place, whose new source takes 3, 12, 25 or 40 s to start (no data, readyState 1, until then). A start
  // is the page's own attach, not a source that cannot play: one join, no "stuck source", the picture plays once it
  // has started, and the player's stall watchdog (a reload after 60 s without progress) stays the last resort. On the
  // page before this change the stuck-source failsafe joined again 8 s after the attach and threw the load away (12 s:
  // the picture after 20 s; 40 s: never).
  // Sequence: composed: the owner's stop, its end and the join of the loop's next show are measured (periods runs);
  // a start longer than the local stack's 3 s is the same join on a slower link (the element stays at readyState 1
  // until data arrives, the HTML spec's HAVE_METADATA, for as long as that takes).
  ...Object.fromEntries([3, 12, 25, 40].map((startS) => ['slowStart' + startS, async (sim, P) => {
    const O = iso(-100), L = iso(20);
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: O, show_by: 'owner', live: true, ready: true }); const a = sim.open('a'); await sim.run(15);
    sim.set({ show: O, show_by: 'owner', show_ended: true, source_running: true, starting: true }); await sim.run(5);
    sim.set(LOOP(L, { show_by: 'demo' }));
    a.startS = startS; a.rate = 0; a.fireEnded(); await sim.run(12);
    expect(P, a.switches.length === 1, 'joined the loop\'s show: joins ' + JSON.stringify(a.switches));
    const tj = a.switches[0];
    await sim.run(Math.max(0, tj + startS + 5 - sim.t()));
    expect(P, a.switches.length === 1 && !a.reloads, `one join, no reload, through a ${startS} s start: joins ${JSON.stringify(a.switches)}, ${a.reloads} reloads`);
    expect(P, !a.ctx.liveEvents.some((e) => /^stuck source/.test(e.kind)), 'no stuck source: ' + JSON.stringify(a.ctx.liveEvents.map((e) => e.kind)));
    expect(P, a.view().ct >= 3 && a.view().who === 'demo', `playing the loop's show ${startS} s after the join: ` + fmt({ t: sim.t(), ...a.view() }));
  }])),

  // A new source dash.js opens to recover from a decode error (not the page's attach) resumes inside the guest's new
  // show (hoast360's dash.js patch) but takes 12 s to start, while the guest's show is not ready yet. At 8 s the page
  // takes it for a source that cannot play ("Starting the stream", the watchdog held); when it starts after all, the
  // panel goes at the next poll, the watchdog is released, and the page joins nothing.
  // Sequence: composed: the decode recovery resuming in the new show's window is measured
  // (guest-back-ffmpeg-r8a-decode); a start of 12 s is the same source on a slower link (as slowStart12).
  async stuckSourceStartsAfterAll(sim, P) {
    const L = iso(-100);
    sim.set(LOOP(L, { show_by: 'demo' })); const a = sim.open('a'); await sim.run(40);
    const G = iso(sim.t());
    sim.set({ endpoint: { state: 'live' }, show: G, show_by: 'guest', live: true }); a.dashReads(G); await sim.run(3);
    a.rate = 0; a.video._rs = 1; a.fire('emptied'); a.video._t = a.dvr().range.start; a.fire('timeupdate'); const tr = sim.t();
    await sim.run(10);
    expect(P, a.ctx.liveEvents.some((e) => /^stuck source/.test(e.kind)) && a.view().panel === 'gateWait' && a.held,
      'taken for a stuck source at 8 s: ' + JSON.stringify(a.ctx.liveEvents.map((e) => e.kind)) + ' ' + fmt({ t: sim.t(), ...a.view() }));
    await sim.run(tr + 12 - sim.t()); a.rate = 1; a.video._rs = 4; const ts = sim.t();
    await sim.run(8);
    const v = a.view();
    expect(P, v.panel === '-' && !a.held && !a.switches.length && !a.reloads,
      `the panel goes once it plays, no join: joins ${JSON.stringify(a.switches)}, held ${a.held}, ` + fmt({ t: sim.t(), ...v }));
    const panel = sim.seen(a, ts + 7).filter((s) => s.panel !== '-');
    expect(P, !panel.length, 'no panel over the playing picture from the next poll on: ' + fmt(panel[0]));
    expect(P, sameShowSim(a.ctx.playedShow, G), 'plays the guest\'s show: ' + a.ctx.playedShow);
  },

  // A source dash.js opens on the show on air (decode recovery, not the page's attach) has data at 8 s (readyState 4,
  // not seeking), so the stuck-source check passes it, but it never plays. The page rejoins the show on air by the
  // still-picture rule within 30 s instead of leaving it to the player's 60 s reload (round 9 review, probe A).
  // Sequence: composed: the decode recovery on the show on air and a picture standing still are measured
  // (TAKEOVER-DECODE.md, auto-smoke1); their combination with readyState 4 is not.
  async probeRecoveryWithDataNeverPlays(sim, P) {
    const L = iso(-100);
    sim.set(LOOP(L, { show_by: 'demo' })); const a = sim.open('a'); await sim.run(40);
    a.rate = 0; a.video._rs = 4; a.fire('emptied'); a.video._t = 20; a.fire('timeupdate'); const tr = sim.t();
    await sim.run(45);
    expect(P, a.switches.length >= 1 && a.switches[0] - tr <= 30, `rejoined within 30 s: joins ${JSON.stringify(a.switches)}, reset at ${tr}`);
  },

  // ---- round 9, finding 2: another attach after the page's join, before the joined source has played ----

  // The owner stops, the page joins the demo loop's next show in place, and 1 s later, before the picture has moved,
  // dash.js recovers from a decode error; its new source stands seeking at readyState 1. The page's join owed one
  // emptied, which it had; this one is another attach, so the stuck-source check runs, and the page joins the show on
  // air again within STUCK_MS plus a poll (before: unchecked until the first play, left to the player's 60 s reload).
  // Sequence: composed: the join of the loop's next show (periods runs), one emptied per join (emptied-probe,
  // 2026-12-22) and a decode recovery standing at readyState 1 (guest-back-ffmpeg-r7c-decode) are measured; a recovery
  // within the join's first seconds was not seen (AppleAVD reset bursts came every 3.4 s, TAKEOVER-DECODE.md).
  async probeRecoveryBeforeOwnJoinPlayed(sim, P) {
    const O = iso(-100), L = iso(20);
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: O, show_by: 'owner', live: true, ready: true }); const a = sim.open('a'); await sim.run(15);
    sim.set({ show: O, show_by: 'owner', show_ended: true, source_running: true, starting: true }); await sim.run(5);
    sim.set(LOOP(L, { show_by: 'demo' }));
    a.rate = 0; a.fireEnded(); await sim.run(12);
    const tj = a.switches[0];
    await sim.run(Math.max(0, tj + 1 - sim.t()));
    if (a.startTimer) sim.clearTimer(a.startTimer);
    a.rate = 0; a.video._rs = 1; a.video._seeking = true; a.fire('emptied'); a.video._t = 0; a.fire('timeupdate'); const tr = sim.t();
    await sim.run(40);
    expect(P, a.ctx.liveEvents.some((e) => /^stuck source/.test(e.kind)), 'stuck source logged: ' + JSON.stringify(a.ctx.liveEvents.map((e) => e.kind)) + ' joins ' + JSON.stringify(a.switches) + ' at ' + tr);
    expect(P, a.switches.length === 2 && a.switches[1] - tr <= 12 && !a.reloads, `joined the loop's show again: joins ${JSON.stringify(a.switches)}, recovery at ${tr}, ${a.reloads} reloads`);
  },

  // The page joins the loop's next show on a link where the new source has no metadata for 4 s and data at 20 s. 2 s
  // after the join's emptied the element is at readyState 0 with no buffer, so hoast360 re-attaches it in place (a
  // second emptied the page did not cause), which throws the load away and starts it afresh, once: the re-attach's own
  // emptied finds the attempt spent. That is the page's slow start going on, not a source that cannot play: one join,
  // one re-attach, no stuck source, no reload, the picture plays once the second load has started.
  // Sequence: composed: hoast360's re-attach 2 s after an emptied whose element is at readyState 0 with no buffer is
  // from the code (hoast360.js, its emptied listener and _recoverInPlace, modelled in the stand-in); metadata 4 s and
  // data 20 s after a join were not measured (locally the metadata came 8 to 194 ms after the emptied, emptied-probe
  // 2026-12-22).
  async slowStartReattachedBeforeMetadata(sim, P) {
    const O = iso(-100), L = iso(20);
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: O, show_by: 'owner', live: true, ready: true }); const a = sim.open('a'); await sim.run(15);
    sim.set({ show: O, show_by: 'owner', show_ended: true, source_running: true, starting: true }); await sim.run(5);
    sim.set(LOOP(L, { show_by: 'demo' }));
    a.metaS = 4; a.startS = 20; a.rate = 0; a.fireEnded(); await sim.run(12);
    const tj = a.switches[0];
    await sim.run(Math.max(0, tj + 2.3 - sim.t()));
    const re = a.log.filter((l) => /hoast360 re-attach/.test(l));
    expect(P, re.length === 1, 'the player re-attached the join with no metadata 2 s after its emptied: ' + JSON.stringify(re));
    await sim.run(Math.max(0, tj + 2.1 + 20 + 5 - sim.t()));
    expect(P, a.switches.length === 1 && !a.reloads && a.log.filter((l) => /hoast360 re-attach/.test(l)).length === 1,
      `one join and one re-attach, no reload: joins ${JSON.stringify(a.switches)}, ${a.reloads} reloads, ` + JSON.stringify(a.log.filter((l) => /hoast360/.test(l))));
    expect(P, !a.ctx.liveEvents.some((e) => /^stuck source/.test(e.kind)), 'no stuck source: ' + JSON.stringify(a.ctx.liveEvents.map((e) => e.kind)));
    expect(P, a.view().ct >= 3 && a.view().who === 'demo' && a.view().panel === '-', 'playing the loop\'s show: ' + fmt({ t: sim.t(), ...a.view() }));
  },

  // ---- round 9, finding 5: the rejoin after a sender came back, on a source that is slow to start ----

  // reconnectSlowStart12, 25 and 40: the owner's connection is lost, the picture stops under the slate, the owner is
  // back under the same name and the show goes on; the picture has not moved, so the page rejoins the show in place
  // REJOIN_MS after the owner's return, and the new source takes 12, 25 or 40 s to start. That start is the page's own
  // attach: one rejoin, the slate until the picture moves, then the owner's show playing, and the player's stall
  // watchdog (a reload after 60 s without progress) released at the rejoin as the last resort for a source that never
  // starts. On the page before this change the reconnecting branch rejoined every REJOIN_MS while the picture stood,
  // and so threw away every start longer than 15 s (25 s and 40 s: never playing, a rejoin every 15 s).
  // Sequence: composed: the owner lost and back under the same name and the page's rejoin in place under the slate
  // are measured (periods runs, RECONNECT.md); a start longer than the local stack's 3 s is the same join on a slower
  // link (as slowStart25).
  ...Object.fromEntries([12, 25, 40].map((startS) => ['reconnectSlowStart' + startS, async (sim, P) => {
    const O = iso(-100);
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: O, show_by: 'owner', live: true, ready: true }); const a = sim.open('a'); await sim.run(15);
    sim.set({ endpoint: { state: 'owner' }, show: O, show_by: 'owner', reconnect_s: 100, live: true }); await sim.run(5);
    sim.set({ endpoint: { state: 'owner' }, show: O, show_by: 'owner', reconnect_s: 95 }); await sim.run(10);
    a.rate = 0; await sim.run(20);
    expect(P, a.view().panel === 'gateReconnect' && a.held, 'the slate, the watchdog held: ' + fmt({ t: sim.t(), ...a.view() }));
    a.startS = startS;
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: O, show_by: 'owner', live: true, ready: true }); const tb = sim.t();
    await sim.run(20);
    expect(P, a.switches.length === 1 && a.switches[0] - tb <= 20, `rejoined within 20 s of the owner's return: joins ${JSON.stringify(a.switches)}, back at ${tb}`);
    const tj = a.switches[0];
    expect(P, !a.held, 'the stall watchdog released at the rejoin, the last resort for a start that never comes');
    await sim.run(Math.max(0, tj + startS - 1 - sim.t()));
    const slate = sim.seen(a, tb, sim.t()).filter((s) => s.panel !== 'gateReconnect');
    expect(P, !slate.length, 'the slate until the picture moves: ' + fmt(slate[0]));
    await sim.run(Math.max(0, tj + startS + 12 - sim.t()));
    expect(P, a.switches.length === 1 && !a.reloads, `one rejoin, no reload, through a ${startS} s start: joins ${JSON.stringify(a.switches)}, ${a.reloads} reloads`);
    expect(P, a.view().panel === '-' && a.view().ct >= 3 && a.view().who === 'owner' && !a.held,
      `playing the owner's show ${startS} s after the rejoin, the watchdog free: held ${a.held}, ` + fmt({ t: sim.t(), ...a.view() }));
  }])),

  // After that rejoin's source has played, the owner's picture stands still again with the owner on air (the new
  // Period's segments stop coming): the page rejoins again, since the rule spares only a start, not a source that
  // played and stopped.
  // Sequence: composed: the rejoin under the slate is measured (as above); a stop after it played is the stand-still
  // of the still-picture rule (FFMPEG-GUEST-GRACE.md case e), not seen inside a reconnect.
  async reconnectRejoinPlayedThenStands(sim, P) {
    const O = iso(-100);
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: O, show_by: 'owner', live: true, ready: true }); const a = sim.open('a'); await sim.run(15);
    sim.set({ endpoint: { state: 'owner' }, show: O, show_by: 'owner', reconnect_s: 100, live: true }); await sim.run(5);
    sim.set({ endpoint: { state: 'owner' }, show: O, show_by: 'owner', reconnect_s: 95 }); await sim.run(10);
    a.rate = 0; await sim.run(20);
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: O, show_by: 'owner', live: true, ready: true }); await sim.run(20);
    const tj = a.switches[0];
    await sim.run(Math.max(0, tj + START_S + 5 - sim.t()));
    a.rate = 0; const ts = sim.t();
    await sim.run(50);
    expect(P, a.switches.length === 2 && a.switches[1] - ts <= 30 && !a.reloads, `rejoined the show on air after its picture stood again: joins ${JSON.stringify(a.switches)}, stood at ${ts}, ${a.reloads} reloads`);
  },

  // ---- architecture review of 2026-12-22, D4: the player's own watchdogs, modelled in the stand-in ----

  // The stand-in's 60 s reload is the last resort the page's comments name: a picture that stands still while
  // /api/live does not answer (so the page can decide nothing) is reloaded by the player 60 to 75 s after it stopped,
  // the interval's 15 s check deciding when.
  // Sequence: from the code (hoast360.js, the interval watchdog); a telemetry outage this long while playing was not
  // run.
  async watchdogStallReload(sim, P) {
    const L = iso(-100);
    sim.set(LOOP(L, { show_by: 'demo' })); const a = sim.open('a'); await sim.run(30);
    sim.down = true; a.rate = 0; const ts = sim.t();
    await sim.run(80);
    const r = a.log.find((l) => /hoast360 reload: no progress/.test(l)), tr = r ? +r.split(' ')[0] : NaN;
    expect(P, a.reloads === 1 && tr - ts >= 60 && tr - ts <= 76, `the player reloaded 60 to 75 s after the picture stopped: ${a.reloads} reloads, stopped at ${ts}, ` + JSON.stringify(a.log.filter((l) => /hoast360/.test(l))));
  },

  // A join whose source gets no metadata at all: the player re-attaches it 2 s after its emptied, and reloads once two
  // of its 15 s checks find it at readyState 0 with nothing buffered, held or not. The page itself joins nothing more
  // (its own attach is a start, however slow).
  // Sequence: from the code (hoast360.js, the emptied listener and the interval's torn-down check); a join that never
  // gets metadata was not seen on the stack.
  async watchdogJoinWithoutMetadata(sim, P) {
    const O = iso(-100), L = iso(20);
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: O, show_by: 'owner', live: true, ready: true }); const a = sim.open('a'); await sim.run(15);
    sim.set({ show: O, show_by: 'owner', show_ended: true, source_running: true, starting: true }); await sim.run(5);
    sim.set(LOOP(L, { show_by: 'demo' }));
    a.metaS = 1000; a.startS = 1000; a.rate = 0; a.fireEnded(); await sim.run(12);
    const tj = a.switches[0];
    await sim.run(Math.max(0, tj + 40 - sim.t()));
    const r = a.log.find((l) => /hoast360 reload: torn down/.test(l)), tr = r ? +r.split(' ')[0] : NaN;
    expect(P, a.switches.length === 1 && a.reloads === 1 && tr - tj >= 15 && tr - tj <= 33,
      `one join, one re-attach, a reload 15 to 30 s on: joins ${JSON.stringify(a.switches)}, ${a.reloads} reloads, ` + JSON.stringify(a.log.filter((l) => /hoast360/.test(l))));
  },

  // ---- architecture review of 2026-12-22 ----

  // D1: the owner stops, the page plays its show to the end, and the join of the demo loop's next show reads the
  // manifest on a connection that never answers. orderFromMpd gives up after ORDER_FETCH_MS with an unknown order, and
  // the page joins in place with the order it plays (before: the page waited for good, "The stream has ended. | The
  // demo loop starts in a moment." under a LIVE badge, joining nothing, and with the stall watchdog held never
  // reloading either).
  // Sequence: composed: the owner's stop, its end and the join of the loop's next show are measured (periods runs); a
  // fetch that never answers is from the code (fetch has no timeout of its own) and was not seen on the stack.
  async joinFetchHangs(sim, P) {
    const O = iso(-100), L = iso(20);
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: O, show_by: 'owner', live: true, ready: true }); const a = sim.open('a'); await sim.run(15);
    sim.set({ show: O, show_by: 'owner', show_ended: true, source_running: true, starting: true }); await sim.run(5);
    sim.set(LOOP(L, { show_by: 'demo' }));
    sim.orderQueue = ['hang'];
    a.rate = 0; a.fireEnded(); const te = sim.t(); await sim.run(30);
    expect(P, a.switches.length === 1 && a.switches[0] - te <= 10 + ORDER_FETCH_MS / 1000 + 3.5 && !a.reloads,
      `joined in place once the fetch gave up: joins ${JSON.stringify(a.switches)}, ended at ${te}, ${a.reloads} reloads, joining=${a.ctx.joining}`);
    expect(P, a.view().panel === '-' && a.view().who === 'demo' && a.view().ct >= 3, 'plays the loop\'s show: ' + fmt({ t: sim.t(), ...a.view() }));
  },

  // D2: a first-order owner show, its end, and the join's manifest fetch fails once. The order cannot be read, so the
  // page keeps the first order it plays and joins in place (before: orderFromMpd answered 3 for the failure, and the
  // page reloaded for an order change that was not there).
  // Sequence: composed: as joinFetchHangs, with a first-order stream (4 channels, measured end to end on 2026-07-26)
  // and a failed fetch from the code.
  async joinFetchFailsFirstOrder(sim, P) {
    sim.order = 1;
    const O = iso(-100), L = iso(20);
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: O, show_by: 'owner', live: true, ready: true }); const a = sim.open('a'); await sim.run(1);
    a.ctx.hoast360.order = 1; await sim.run(14);
    sim.set({ show: O, show_by: 'owner', show_ended: true, source_running: true, starting: true }); await sim.run(5);
    sim.set(LOOP(L, { show_by: 'demo' }));
    sim.orderQueue = ['fail'];
    a.rate = 0; a.fireEnded(); await sim.run(30);
    expect(P, !a.reloads && a.switches.length === 1, `joined in place: joins ${JSON.stringify(a.switches)}, ${a.reloads} reloads`);
  },

  // The control for joinFetchFailsFirstOrder: the next show's order is read, and it is another order than the page
  // plays, so the page reloads (switchSource cannot change the order of the audio graph).
  // Sequence: from the code (joinShow, hoast360.switchSource).
  async joinOtherOrderReloads(sim, P) {
    const O = iso(-100), L = iso(20);
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: O, show_by: 'owner', live: true, ready: true }); const a = sim.open('a'); await sim.run(15);
    sim.set({ show: O, show_by: 'owner', show_ended: true, source_running: true, starting: true }); await sim.run(5);
    sim.set(LOOP(L, { show_by: 'demo' }));
    sim.orderQueue = [1];
    a.rate = 0; a.fireEnded(); await sim.run(30);
    expect(P, a.reloads === 1 && !a.switches.length, `reloaded for order 1: joins ${JSON.stringify(a.switches)}, ${a.reloads} reloads`);
  },

  // D3: the owner's show ends and the owner, connected again, never gets a ready show (its stream never comes up). A
  // visitor arriving is told after 150 s that the stream is taking much longer than usual, and that stays; the playing
  // page, which waits too, says the same at the same limit (before: the visitor's error panel turned back into the
  // countdown 3 s later, every 150 s, and the playing page said "Starting the stream" for good).
  // Sequence: from the code (pollGate's 150 s limit, since before v1.7.1); an owner connected whose stream never comes
  // up was not run.
  async startingTooLong(sim, P) {
    const O = iso(-100);
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: O, show_by: 'owner', live: true, ready: true }); const a = sim.open('a'); await sim.run(15);
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: O, show_by: 'owner', show_ended: true }); a.rate = 0; a.fireEnded(); const te = sim.t(); await sim.run(2);
    const b = sim.open('b'); const tb = sim.t(); await sim.run(300);
    const firstErr = (pg) => sim.seen(pg, 0).find((x) => x.panel === 'gateErr');
    const eb = firstErr(b), ea = firstErr(a);
    expect(P, eb && eb.t - tb >= 150 && eb.t - tb <= 154, 'the visitor\'s error panel at 150 s: ' + fmt(eb));
    expect(P, ea && ea.t - te >= 150 && ea.t - te <= 166, 'the playing page\'s error panel at 150 s of waiting: ' + fmt(ea));
    for (const [pg, e] of [[b, eb], [a, ea]]) {
      const back = e ? sim.seen(pg, e.t).filter((x) => x.panel !== 'gateErr') : [];
      expect(P, !back.length, `${pg.name}: the error panel stays: ` + fmt(back[0]));
    }
    // the owner's stream comes up after all: both play it
    const O2 = iso(sim.t());
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: O2, show_by: 'owner', live: true, ready: true }); await sim.run(15);
    expect(P, a.view().panel === '-' && a.switches.length === 1, 'the playing page joins the owner\'s new show: ' + fmt({ t: sim.t(), ...a.view() }));
    expect(P, b.view().panel === '-', 'the visitor plays it: ' + fmt({ t: sim.t(), ...b.view() }));
  },

  // D5: the owner's connection is lost and the page polls every 2 s under the slate; one answer, asked while the owner
  // was still away, comes 5 s late, after newer answers said the owner is back and the picture moves again. Dropped,
  // it changes nothing: the badge stays "LIVE · owner", the watchdog free (before: applied last, it put the page back
  // into the reconnect state, the badge "reconnecting · owner" and the watchdog held, until the next poll).
  // Sequence: composed: the owner lost and back under the same name is measured (periods runs); a late answer is from
  // the code (the interval and the polls the page makes at once are not ordered) and was not seen.
  async lateAnswerDropped(sim, P) {
    const O = iso(-100);
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: O, show_by: 'owner', live: true, ready: true }); const a = sim.open('a'); await sim.run(15);
    sim.set({ endpoint: { state: 'owner' }, show: O, show_by: 'owner', reconnect_s: 100, live: true }); await sim.run(12);
    expect(P, a.view().badge === 'reconnecting \u00b7 owner', 'reconnecting: ' + fmt({ t: sim.t(), ...a.view() }));
    const n = (a.polls || []).length; while ((a.polls || []).length === n) { sim.slowNext = 5000; await sim.run(0.1); }
    sim.slowNext = 0;
    sim.set({ owner: true, endpoint: { state: 'owner' }, show: O, show_by: 'owner', live: true, ready: true }); const tb = sim.t();
    await sim.run(12);
    const bad = sim.seen(a, tb + 3).filter((x) => x.badge !== 'LIVE \u00b7 owner' || x.panel !== '-');
    expect(P, !bad.length && !a.held, `no reconnect state from the late answer: held ${a.held}, ` + fmt(bad[0]));
  },

  // D6: the server under an open page is older than v1.7.3 and names no show in /api/live. The page shows the end,
  // does not reload into the stream that just ended while that still counts as ready, and reloads once the next one is.
  // Sequence: measured 2026-12-24, the v1.7.3 page against a v1.7.2 stack: the demo loop was on its way before the
  // page's picture ended, and the page stayed on the end panel for good.
  async serverNamesNoShow(sim, P) {
    const none = { show: undefined, show_by: undefined, show_ended: undefined, source_running: true, live: true };
    sim.set({ ...none, ready: true }); const a = sim.open('a'); await sim.run(15);
    a.rate = 0; a.fireEnded(); await sim.run(12);
    expect(P, !a.reloads && a.view().panel !== '-', `the end panel, no reload yet: ${a.reloads} reloads, ` + fmt({ t: sim.t(), ...a.view() }));
    sim.set({ ...none, ready: false }); await sim.run(30);
    expect(P, !a.reloads, `no reload while the next stream is not ready: ${a.reloads}`);
    sim.set({ ...none, ready: true }); await sim.run(12);
    expect(P, a.reloads === 1, `one reload into the next stream: ${a.reloads}`);
  },

  // D6b: the same server, and the next stream was ready before the page's picture ended (it plays about 30 s behind).
  // Sequence: composed from the code.
  async serverNamesNoShowReadyFirst(sim, P) {
    const none = { show: undefined, show_by: undefined, show_ended: undefined, source_running: true, live: true };
    sim.set({ ...none, ready: true }); const a = sim.open('a'); await sim.run(15);
    a.rate = 0; a.fireEnded(); const te = sim.t(); await sim.run(60);
    const r = a.log.find((l) => /RELOAD/.test(l)), tr = r ? +r.split(' ')[0] : NaN;
    expect(P, a.reloads === 1 && tr - te >= 45 && tr - te <= 56, `one reload 45 to 56 s after the end: ${a.reloads}, ended at ${te}, reloaded at ${tr}`);
  },

  // D6c: the same server, in the order measured most often: ready went away and came back while the page's picture
  // still played the old stream's last 30 s. The page reloads into the next stream as soon as its picture ends.
  // Sequence: measured 2026-12-25 against v1.7.2 (the page then waited the full 45 s).
  async serverNamesNoShowGapFirst(sim, P) {
    const none = { show: undefined, show_by: undefined, show_ended: undefined, source_running: true, live: true };
    sim.set({ ...none, ready: true }); const a = sim.open('a'); await sim.run(15);
    sim.set({ ...none, ready: false }); await sim.run(12);   // longer than the 10 s between polls; measured: about 40 s
    sim.set({ ...none, ready: true }); await sim.run(12);
    expect(P, !a.reloads, `no reload while the old picture still plays: ${a.reloads}`);
    a.rate = 0; a.fireEnded(); const te = sim.t(); await sim.run(20);
    const r = a.log.find((l) => /RELOAD/.test(l)), tr = r ? +r.split(' ')[0] : NaN;
    expect(P, a.reloads === 1 && tr - te <= 12, `one reload within 12 s of the end: ${a.reloads}, ended at ${te}, reloaded at ${tr}`);
  },

  // D6d: the same server, and the element stops just short of the end without an ended event. The page reloads into
  // the next stream once its picture has stood still for 15 s.
  // Sequence: measured 2026-12-25 against v1.7.2, where the page stood on its last frame for good.
  async serverNamesNoShowNoEndedEvent(sim, P) {
    const none = { show: undefined, show_by: undefined, show_ended: undefined, source_running: true, live: true };
    sim.set({ ...none, ready: true }); const a = sim.open('a'); await sim.run(15);
    sim.set({ ...none, ready: false }); await sim.run(12);   // longer than the 10 s between polls; measured: about 40 s
    sim.set({ ...none, ready: true }); await sim.run(6);
    a.rate = 0; const te = sim.t(); await sim.run(45);
    const r = a.log.find((l) => /RELOAD/.test(l)), tr = r ? +r.split(' ')[0] : NaN;
    expect(P, a.reloads === 1 && tr - te >= 15 && tr - te <= 40, `one reload 15 to 40 s after the picture stopped: ${a.reloads}, stopped at ${te}, reloaded at ${tr}`);
  },

  // D6e: the same server with one stream that goes on: nothing reloads, whatever the picture does for a moment.
  // Sequence: composed from the code.
  async serverNamesNoShowSteady(sim, P) {
    const none = { show: undefined, show_by: undefined, show_ended: undefined, source_running: true, live: true };
    sim.set({ ...none, ready: true }); const a = sim.open('a'); await sim.run(15);
    a.rate = 0; await sim.run(40); a.rate = 1; await sim.run(20);
    expect(P, !a.reloads && a.view().panel === '-', `no reload and no panel: ${a.reloads}, ` + fmt({ t: sim.t(), ...a.view() }));
  },
};

const only = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const out = {};
for (const [name, fn] of Object.entries(scenarios)) {
  if (only.length && !only.some((o) => name.includes(o))) continue;
  for (const phase of PHASES) {
    const key = phase ? name + '@' + phase / 1000 : name;
    const sim = new Sim(key, phase), problems = [];
    try { await fn(sim, problems); } catch (e) { problems.push('threw: ' + (e.stack || e)); }
    out[key] = { problems, log: sim.pages.flatMap((p) => p.log.map((l) => p.name + ' ' + l)).slice(-30) };
  }
}
process.stdout.write(JSON.stringify(out, null, 1) + '\n');
