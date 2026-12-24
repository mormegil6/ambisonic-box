// A simulated browser for the player's audio feed (hoast360's
// SegmentAudioFeed): a virtual clock that drives timers, performance.now(),
// the AudioContext clock and the media element together, a Web Audio stand-in
// that RENDERS what the feed schedules (source nodes, gain automation, the bus
// chain), a media element, a fetch whose every request the test controls, and
// just enough DOM for the feed to read a DASH manifest.
//
// Nothing here knows how the feed works inside. The test drives it through
// what a browser gives it (the clock, the element, the network, dash.js's
// events) and judges what comes out of the speakers, sample by sample, so the
// same scenarios hold for any design of the feed.
//
// Real asynchronous work (the WASM Opus decode) runs for real; the clock does
// not move while any of it is outstanding, and its result is delivered at the
// simulated time the scenario says the decode takes.
//
// A slow device's main thread can be modelled two ways (Clock.lateMs and
// Clock.busy): every task runs a set time late, or long tasks block it for
// spans during which nothing on the main thread runs (timers, fetch and
// decode callbacks, media and audio events) while the audio clock, the
// scheduled audio and the picture carry on. What it does not model: a picture
// that itself freezes or drops frames, a stale currentTime inside a task, and
// the decode worker competing with the page for cores.
//
// A live stream (makeLiveServer) is modelled as an encoder writing segments in
// real time: a dynamic manifest whose SegmentTimeline grows at the live edge
// and slides a fixed window, segments that 404 until they are written and
// after they leave the window, and encoder restarts that start a new run with
// its numbering and timeline from zero, each with an availabilityStartTime of
// its own (or all with the first run's, fixedAst, so that only the timeline
// shows the restart). What it does not model: dash.js's own live logic (where it joins,
// catch-up by playbackRate, how it moves the element onto a restarted
// timeline; a scenario says that explicitly, and run.mjs gives dash.js's
// manifest refresh a fixed pace where a scenario asks for it), wall-clock
// timing (nothing is timed from availabilityStartTime), Periods, and a
// segment read while it is still being written.

// ---- virtual clock ---------------------------------------------------------

export class Clock {
    constructor() {
        this.now = 0;            // ms
        this.timers = [];        // { id, at, fn, every }
        this.nextId = 1;
        this.real = new Set();   // outstanding real promises the clock waits for
        // main-thread contention: every timer fires lateMs after it is due,
        // and nothing fires inside a busy span [fromMs, toMs) (a long task)
        this.lateMs = 0;
        this.busy = [];
        // real milliseconds a run may take before it is called stuck (null: no limit)
        this.wallLimitMs = null;
        this.wallStart = null;
    }
    _checkWall() {
        if (this.wallLimitMs == null) return;
        if (this.wallStart === null) this.wallStart = Date.now();
        else if (Date.now() - this.wallStart > this.wallLimitMs)
            throw new Error('the simulation did not finish within ' + (this.wallLimitMs / 1000) + ' s of real time (stuck at context '
                + (this.now / 1000).toFixed(3) + ' s with ' + this.timers.length + ' timers)');
    }
    setTimeout(fn, ms, ...args) {
        const id = this.nextId++;
        this.timers.push({ id, at: this.now + Math.max(0, +ms || 0) + this.lateMs, fn: () => fn(...args), every: 0 });
        return id;
    }
    setInterval(fn, ms, ...args) {
        const id = this.nextId++;
        const every = Math.max(1, +ms || 0);
        this.timers.push({ id, at: this.now + every + this.lateMs, fn: () => fn(...args), every });
        return id;
    }
    // end of the long task running at ms, or null
    busyUntil(ms) {
        for (const b of this.busy) if (ms >= b[0] && ms < b[1]) return b[1];
        return null;
    }
    clear(id) {
        const i = this.timers.findIndex(t => t.id === id);
        if (i >= 0) this.timers.splice(i, 1);
    }
    // a promise for real work: the clock will not advance past now until it settles
    track(p) {
        this.real.add(p);
        const done = () => this.real.delete(p);
        p.then(done, done);
        return p;
    }
    async settle() {
        // let microtasks and real async work run to quiescence
        for (let round = 0; round < 1000; round++) {
            for (let i = 0; i < 4; i++) await new Promise(r => setImmediate(r));
            if (!this.real.size) return;
            await Promise.allSettled(Array.from(this.real));
        }
        throw new Error('simulation did not settle');
    }
    // fire every timer due at or before now, in time order
    fireDue() {
        if (this.busyUntil(this.now) !== null) return;
        for (let fired = 0; ; fired++) {
            if (fired % 1000 === 999) this._checkWall();
            let best = null;
            for (const t of this.timers) if (t.at <= this.now && (!best || t.at < best.at || (t.at === best.at && t.id < best.id))) best = t;
            if (!best) return;
            if (best.every) best.at += best.every;
            else this.clear(best.id);
            best.fn();
        }
    }
    nextAt() {
        let m = Infinity;
        for (const t of this.timers) if (t.at < m) m = t.at;
        return m;
    }
    async runUntil(ms, onStep) {
        while (this.now < ms) {
            this._checkWall();
            await this.settle();
            this.fireDue();
            await this.settle();
            const busyEnd = this.busyUntil(this.now);
            const target = busyEnd !== null ? Math.min(ms, busyEnd)
                : Math.min(ms, Math.max(this.now + 0.001, Math.min(this.nextAt(), this.now + 20)));
            this.now = target;
            if (onStep) onStep(this.now);
        }
        await this.settle();
        this.fireDue();
        await this.settle();
    }
}

// ---- Web Audio stand-in that renders ---------------------------------------

class Param {
    constructor(ctx, def) { this.ctx = ctx; this.def = def; this.events = []; }
    _insert(e) {
        // events at the same time keep insertion order
        let i = this.events.length;
        while (i > 0 && this.events[i - 1].time > e.time) i--;
        this.events.splice(i, 0, e);
    }
    get value() { return this.at(this.ctx.currentTime); }
    set value(v) { this.setValueAtTime(v, this.ctx.currentTime); }
    setValueAtTime(v, t) { this._insert({ type: 'set', value: +v, time: +t }); return this; }
    linearRampToValueAtTime(v, t) {
        const now = this.ctx.currentTime;
        this._insert({ type: 'lin', value: +v, time: +t, calledAt: now, valueAtCall: this.at(now) });
        return this;
    }
    cancelScheduledValues(t) { this.events = this.events.filter(e => e.time < t); return this; }
    cancelAndHoldAtTime(t) { const v = this.at(t); this.cancelScheduledValues(t); this.setValueAtTime(v, t); return this; }
    // value at context time t (seconds)
    at(t) {
        const ev = this.events;
        if (!ev.length) return this.def;
        let i = -1;
        for (let k = 0; k < ev.length; k++) { if (ev[k].time <= t) i = k; else break; }
        const next = ev[i + 1];
        if (next && next.type === 'lin') {
            const p = i >= 0 ? ev[i] : null;
            const t0 = p ? p.time : next.calledAt, v0 = p ? p.value : next.valueAtCall;
            if (next.time <= t0) return next.value;
            return v0 + (next.value - v0) * (t - t0) / (next.time - t0);
        }
        return i >= 0 ? ev[i].value : this.def;
    }
}

class Node {
    constructor(ctx) { this.ctx = ctx; this.out = null; this.connectedAt = null; this.disconnectedAt = Infinity; }
    connect(dst) {
        if (this.out && this.disconnectedAt === Infinity && this.out !== dst) throw new Error('sim supports one output per node');
        this.out = dst; this.connectedAt = this.ctx.currentTime; this.disconnectedAt = Infinity;
        return dst;
    }
    disconnect() { if (this.out && this.disconnectedAt === Infinity) this.disconnectedAt = this.ctx.currentTime; }
}

class Gain extends Node {
    constructor(ctx) { super(ctx); this.gain = new Param(ctx, 1); }
}

class BufferSource extends Node {
    constructor(ctx) { super(ctx); this.buffer = null; this.onended = null; this.startAt = null; this.offset = 0; this.stopAt = Infinity; }
    start(when, offset) {
        if (this.startAt !== null) throw new Error('start called twice');
        if (!this.buffer) throw new Error('start without a buffer');
        const sr = this.ctx.sampleRate;
        this.startAt = Math.max(+when || 0, this.ctx.currentTime);
        this.offset = Math.max(0, +offset || 0);
        this.ctx.sources.push(this);
        if (this.ctx.trace) this.ctx.trace('source ' + (this.id = this.ctx.sources.length) + ' start at ' + this.startAt.toFixed(4)
            + ' offset ' + this.offset.toFixed(4) + ' length ' + this.buffer.duration.toFixed(4));
        this._arm();
    }
    stop(when) {
        this.stopAt = Math.min(this.stopAt, Math.max(+when || 0, this.ctx.currentTime));
        if (this.ctx.trace && this.id) this.ctx.trace('source ' + this.id + ' stop at ' + this.stopAt.toFixed(4));
        this._arm();
    }
    endTime() {
        const natural = this.startAt + Math.max(0, this.buffer.duration - this.offset);
        return Math.min(natural, this.stopAt);
    }
    _arm() {
        if (this.startAt === null) return;
        if (this._timer) this.ctx.clock.clear(this._timer);
        const ms = this.endTime() * 1000;
        this._timer = this.ctx.clock.setTimeout(() => { this._timer = null; if (this.onended) this.onended({ target: this }); },
            Math.max(0, ms - this.ctx.clock.now));
    }
}

export class SimAudioBuffer {
    constructor(n, len, sr) {
        this.numberOfChannels = n; this.length = len; this.sampleRate = sr;
        this.duration = len / sr;
        this._ch = Array.from({ length: n }, () => new Float32Array(len));
    }
    getChannelData(c) { return this._ch[c]; }
    copyToChannel(src, c, start) { this._ch[c].set(src.subarray(0, Math.max(0, this.length - (start || 0))), start || 0); }
    copyFromChannel(dst, c, start) {
        const s = start || 0, ch = this._ch[c];
        const n = Math.min(dst.length, ch.length - s);
        for (let i = 0; i < n; i++) dst[i] = ch[s + i];
        for (let i = Math.max(0, n); i < dst.length; i++) dst[i] = 0;
    }
}

export class SimAudioContext {
    constructor(clock, sampleRate) {
        this.clock = clock;
        this.sampleRate = sampleRate || 48000;
        this.outputLatency = 0; this.baseLatency = 0; this.state = 'running';
        this.destination = new Node(this); this.destination.isDestination = true;
        this.sources = [];
        this.decodeAudioDataImpl = null;
    }
    get currentTime() { return this.clock.now / 1000; }
    // AudioContext.getOutputTimestamp, when a scenario turns the frame clock
    // on (run.mjs, sc.frames): the context time of the sample at the speakers
    // and the performance.now() time it is heard at, read at the last render
    // quantum (128 samples) as a browser reads it. outputLatency is 0 here, so
    // a sample is heard at its own context time.
    enableOutputTimestamp() {
        this.getOutputTimestamp = () => {
            const q = Math.floor(this.clock.now / 1000 * this.sampleRate / 128) * 128 / this.sampleRate;
            return { contextTime: q, performanceTime: q * 1000 };
        };
    }
    addEventListener() { }
    removeEventListener() { }
    createGain() { return new Gain(this); }
    createBufferSource() { return new BufferSource(this); }
    createBuffer(n, len, sr) { return new SimAudioBuffer(n, len, sr); }
    decodeAudioData(ab) {
        if (!this.decodeAudioDataImpl) return Promise.reject(new Error('no decodeAudioData in this simulation'));
        return this.decodeAudioDataImpl(ab);
    }

    // Everything that reached the destination, channels chs, from context time
    // 0 to endS. A source contributes while it plays and while every link on
    // its way to the destination is connected, scaled by every gain on the way.
    render(endS, chs) {
        const sr = this.sampleRate;
        const len = Math.ceil(endS * sr);
        const out = chs.map(() => new Float32Array(len));
        for (const src of this.sources) {
            if (src.buffer.sampleRate !== sr) throw new Error('sim renders only buffers at the context rate');
            const chain = [];
            let n = src, cut = src.disconnectedAt;
            let reaches = false;
            while (n.out) {
                cut = Math.min(cut, n.disconnectedAt);
                n = n.out;
                if (n.isDestination) { reaches = true; break; }
                if (n.gain) chain.push(n.gain);
            }
            if (!reaches) continue;
            const s0 = Math.round(src.startAt * sr);
            const off = Math.round(src.offset * sr);
            const s1 = Math.min(len, Math.round(Math.min(src.endTime(), cut) * sr));
            for (let k = s0; k < s1; k++) {
                const bi = off + (k - s0);
                if (bi >= src.buffer.length) break;
                const t = k / sr;
                let g = 1;
                for (const p of chain) { g *= p.at(t); if (g === 0) break; }
                if (g === 0) continue;
                for (let c = 0; c < chs.length; c++) {
                    if (chs[c] < src.buffer.numberOfChannels) out[c][k] += g * src.buffer._ch[chs[c]][bi];
                }
            }
        }
        return out;
    }
}

// ---- media element ---------------------------------------------------------

// Plays at the context's rate from the moment play() is called. Its timeline
// is logged, so the test knows which media time the picture shows at every
// context sample: that is where the sound belongs.
export class SimElement {
    constructor(clock, duration, loop) {
        this.clock = clock;
        this.duration = duration;
        this.loop = !!loop;
        this.paused = true; this.seeking = false; this.readyState = 4; this.playbackRate = 1;
        this._pos = 0; this._since = null;   // media position at clock _since (ms)
        this.listeners = {};
        this.timeline = [];   // { fromMs, toMs, media0, reason, run } spans where the picture runs
        this.run = 0;         // which encoder run's timeline the picture shows (live restarts)
        // media seconds per context second while playing: 1 - 17e-6 is a
        // context clock 17 ppm fast against the picture (an iPhone,
        // measured 2026-12-12). playbackRate stays 1, as the element's own
        // rate does in a browser; this is the two clocks disagreeing.
        this.rate = 1;
    }
    addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
    removeEventListener(type, fn) { const l = this.listeners[type]; if (l) { const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); } }
    dispatch(type) { (this.listeners[type] || []).slice().forEach(fn => fn({ type, target: this })); }
    _raw() {
        if (this.paused || this.seeking || this._since === null) return this._pos;
        return this._pos + (this.clock.now - this._since) / 1000 * this.rate;
    }
    get currentTime() {
        let t = this._raw();
        while (this.loop && isFinite(this.duration) && t >= this.duration) {
            // the element's own loop rewind, at the moment the media ran out:
            // no seeking or seeked events, as WebKit does it
            const wrapMs = this._since + (this.duration - this._pos) / this.rate * 1000;
            const s = this.timeline[this.timeline.length - 1];
            if (s && s.toMs === Infinity) s.toMs = wrapMs;
            this._pos = 0;
            this._since = wrapMs;
            this.timeline.push({ fromMs: wrapMs, toMs: Infinity, media0: 0, reason: 'loop', run: this.run, rate: this.rate });
            t = (this.clock.now - wrapMs) / 1000 * this.rate;
        }
        if (!this.loop && isFinite(this.duration) && t > this.duration) t = this.duration;
        return t;
    }
    set currentTime(v) { this.seek(v); }
    _openSpan(reason) { this.timeline.push({ fromMs: this.clock.now, toMs: Infinity, media0: this._pos, reason, run: this.run, rate: this.rate }); }
    _closeSpan() { const s = this.timeline[this.timeline.length - 1]; if (s && s.toMs === Infinity) s.toMs = this.clock.now; }
    play() {
        if (!this.paused) return Promise.resolve();
        this.paused = false; this._since = this.clock.now; this._openSpan('play');
        this.dispatch('play'); this.dispatch('playing');
        return Promise.resolve();
    }
    pause() {
        if (this.paused) return;
        this._pos = this._raw(); this.paused = true; this._since = null; this._closeSpan();
        this.dispatch('pause');
    }
    // A seek that settles after settleMs, as a real one takes a moment. As in
    // a browser, currentTime reads the target from the moment it is set, the
    // picture holds still until 'seeked', and a playing element fires
    // 'playing' once it has data again.
    seek(to, settleMs, run) {
        const wasPlaying = !this.paused;
        this._closeSpan();
        this._pos = to;
        if (run != null) this.run = run;
        this.seeking = true; this._since = null;
        this.dispatch('seeking');
        this.clock.setTimeout(() => {
            this.seeking = false;
            if (wasPlaying) { this._since = this.clock.now; this._openSpan('seek'); }
            this.dispatch('seeked');
            if (wasPlaying) this.dispatch('playing');
        }, settleMs == null ? 20 : settleMs);
    }
    // The element runs out of data while playing and waits for more, not
    // paused: its clock holds still, readyState drops to HAVE_CURRENT_DATA
    // (2) and 'waiting' fires; after ms it has data again, readyState is
    // HAVE_ENOUGH_DATA (4), the clock moves on and 'playing' fires, as the
    // HTML standard has a media element do when its buffer runs dry and
    // fills again.
    stall(ms) {
        if (this.paused || this.seeking) return;
        this._pos = this._raw(); this._since = null; this._closeSpan();
        this.readyState = 2;
        this.dispatch('waiting');
        this.clock.setTimeout(() => {
            this.readyState = 4;
            if (this.paused || this.seeking) return;
            this._since = this.clock.now; this._openSpan('stall');
            this.dispatch('playing');
        }, ms);
    }
    // The clock moves to another timeline with no seeking or seeked events,
    // as re-attaching a MediaSource does (the page's in-place recovery).
    jumpTo(to, run) {
        const wasPlaying = !this.paused;
        this._closeSpan();
        this._pos = to;
        if (run != null) this.run = run;
        if (wasPlaying) { this._since = this.clock.now; this._openSpan('rebase'); }
    }
    // requestVideoFrameCallback, when a scenario turns it on (run.mjs,
    // sc.frames). At each vsync (refreshHz) the frame the next one shows is
    // the one whose time the element clock has reached then; each new frame
    // is reported once, with mediaTime its time and expectedDisplayTime the
    // moment the element clock reaches it, so the reports put the picture
    // exactly where the judge puts it. Two departures a scenario can ask
    // for, both measured: swingMs, a sawtooth from +swingMs to -swingMs over
    // swingPeriodS added to expectedDisplayTime, as Chrome lets a picture
    // drift half a frame against its clock and then skips a frame (a 30 fps
    // clip on a 119.4 Hz Zenfone 9, studies/av-offset, zfl, 2026-12-15),
    // centred on the clock; and foreignMs, a constant added to both times, as
    // Safari reports them on another clock under MediaSource (WebKit,
    // scratch/rvfc-clock, 2026-12-14). What it does not model: a frame shown
    // late or not at all, and a report that arrives late.
    frames(opts) {
        this._fr = Object.assign({ fps: 30, refreshHz: 60, swingMs: 0, swingPeriodS: 9, foreignMs: 0 }, opts);
        this._rvfc = []; this._frLast = null; this._presented = 0;
        this.requestVideoFrameCallback = (cb) => { this._rvfc.push(cb); return this._rvfc.length; };
        this.clock.setInterval(() => this._vsync(), 1000 / this._fr.refreshHz);
    }
    _vsync() {
        const fr = this._fr, R = 1000 / fr.refreshHz, now = this.clock.now;
        const m = this.mediaAt(now + R);
        if (m === null) return;
        const f = Math.floor(m * fr.fps + 1e-9);
        if (f === this._frLast) return;
        this._frLast = f;
        const mt = f / fr.fps;
        let s = null;
        for (let i = this.timeline.length - 1; i >= 0; i--) {
            const t = this.timeline[i];
            if (now + R >= t.fromMs && now + R < t.toMs) { s = t; break; }
        }
        const due = s.fromMs + (mt - s.media0) / (s.rate || 1) * 1000;
        const swing = fr.swingMs ? fr.swingMs * (1 - 2 * ((due / 1000 / fr.swingPeriodS) % 1)) : 0;
        const edt = due + swing + fr.foreignMs;
        this._presented++;
        const cbs = this._rvfc; this._rvfc = [];
        cbs.forEach(cb => cb(now, { mediaTime: mt, expectedDisplayTime: edt, presentationTime: edt - R, presentedFrames: this._presented }));
    }
    // media time the picture shows at clock ms, or null while it is not running
    mediaAt(ms) {
        this.currentTime;   // let a pending loop rewind register
        for (let i = this.timeline.length - 1; i >= 0; i--) {
            const s = this.timeline[i];
            if (ms >= s.fromMs && ms < s.toMs) return s.media0 + (ms - s.fromMs) / 1000 * (s.rate || 1);
        }
        return null;
    }
}

// ---- DOM: a document, and a DOMParser that reads a DASH manifest -----------

function parseXml(xml) {
    const root = { tagName: '#document', attrs: {}, children: [], parent: null };
    let cur = root;
    const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[^\s=>/]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
    let m;
    while ((m = re.exec(xml))) {
        if (!m[2]) continue;
        if (m[1]) { if (cur.parent) cur = cur.parent; continue; }
        const attrs = {};
        const ar = /([^\s=>/]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
        let a;
        while ((a = ar.exec(m[3]))) attrs[a[1]] = a[3] !== undefined ? a[3] : a[4];
        const el = { tagName: m[2].replace(/^.*:/, ''), attrs, children: [], parent: cur };
        cur.children.push(el);
        if (!m[4]) cur = el;
    }
    return root;
}
function descendants(node, out) { for (const c of node.children) { out.push(c); descendants(c, out); } return out; }
function wrap(node) {
    return {
        tagName: node.tagName,
        getAttribute: (n) => (Object.prototype.hasOwnProperty.call(node.attrs, n) ? node.attrs[n] : null),
        querySelectorAll: (sel) => select(node, sel).map(wrap),
        querySelector: (sel) => { const r = select(node, sel); return r.length ? wrap(r[0]) : null; },
    };
}
function select(node, sel) {
    const parts = sel.split('>').map(s => s.trim());
    if (parts.length === 1) return descendants(node, []).filter(n => n.tagName === parts[0]);
    if (parts.length === 2) {
        const out = [];
        for (const p of descendants(node, []).filter(n => n.tagName === parts[0]))
            for (const c of p.children) if (c.tagName === parts[1]) out.push(c);
        return out;
    }
    throw new Error('sim selector not supported: ' + sel);
}
export class SimDOMParser {
    parseFromString(xml) { return wrap(parseXml(xml)); }
}

export class SimDocument {
    constructor(base) { this.baseURI = base; this.visibilityState = 'visible'; this.listeners = {}; this.head = { appendChild() { throw new Error('the sim loads no scripts'); } }; }
    addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
    removeEventListener(type, fn) { const l = this.listeners[type]; if (l) { const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); } }
    querySelector() { return null; }
    createElement() { throw new Error('the sim creates no elements'); }
}

// ---- network ---------------------------------------------------------------

// fetch over a directory of files. plan(path, attempt) says what happens to
// each request: { ms } delivers after ms, { ms, status } answers with an
// error status, { ms, bytes } delivers other bytes (a damaged segment),
// { hang: true } never answers. attempt counts requests for the same path.
// plan(path, attempt, url) answers each request: attempt counts the requests
// for that path so far, this one included, in the map attempts (pass one to
// share the count with another loader, as dash.js's audio loader does on the
// Chromium route); url is the whole URL, query included. A plan may add
// response headers ({ headers: { age: '30' } }, names in lower case).
export function makeFetch(clock, files, plan, log, attempts = new Map()) {
    return function fetch(url) {
        const u = new URL(String(url));
        const path = u.pathname.replace(/^\//, '');
        const n = (attempts.get(path) || 0) + 1;
        attempts.set(path, n);
        const p = plan(path, n, u.href) || { ms: 30 };
        const entry = { atMs: clock.now, path, query: u.search, attempt: n, plan: p, status: /** @type {number|null} */ (null) };
        if (log) log.push(entry);
        return new Promise((resolve) => {
            if (p.hang) return;
            clock.setTimeout(() => {
                const body = p.bytes || files.get(path);
                const status = p.status || (body ? 200 : 404);
                entry.status = status;   // null in the log until answered
                const ok = status >= 200 && status < 300;
                const headers = p.headers || {};
                resolve({
                    ok, status,
                    headers: { get: (h) => (Object.prototype.hasOwnProperty.call(headers, String(h).toLowerCase()) ? headers[String(h).toLowerCase()] : null) },
                    arrayBuffer: () => Promise.resolve(ok ? body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) : new ArrayBuffer(0)),
                    text: () => Promise.resolve(ok ? Buffer.from(body).toString('utf8') : ''),
                });
            }, p.ms || 0);
        });
    };
}

// ---- a live encoder and its HTTP origin -------------------------------------

// Serves encoder runs as an origin does while ffmpeg's dash muxer writes them
// live. runs: [{ fromMs, files, mpd }] in start order, each a fixture built
// with SegmentTimeline addressing: files maps names to bytes, mpd is its
// static manifest text. A run's segment is written (and served) once the
// clock reaches fromMs plus the segment's end time on that run's timeline;
// fromMs may be negative, for a stream that was on air before the page
// opened. The manifest lists the newest windowSegs written segments of each
// representation (ffmpeg's -window_size), and a segment stays on the origin
// for keepSegs more (ffmpeg's -extra_window_size, 5 by default). A new run
// replaces the old one in the manifest: its manifest numbers from 1 and its
// timeline starts at 0 again, as earshot's does when the publisher
// reconnects. Its segments go into the same directory under the same names,
// so an old run's segment stays on the origin until the new run writes the
// same number.
// Every manifest carries publishTime, the moment it was written, as ffmpeg's
// dash muxer writes it on each live write, and availabilityStartTime, which
// it sets once per run, at the run's first packet (libavformat/dashenc.c, the
// same in 7.1 and 9.1; 9.1's new availability_start_time_ms option, which
// earshot does not set, would fix it instead): the first run's is SIM_AST, and each later run's is that much later
// as the run started after the first. The clock's zero is one day after
// SIM_AST. fixedAst: every run keeps the first run's availabilityStartTime,
// as an origin that does not mark a new run would, so that only the
// timeline can show a restart. stale: { readNo: ageMs }, that read of the
// manifest answers with the copy written ageMs earlier (a cache or a second
// origin behind), publishTime included. ast(readNo): another
// availabilityStartTime for that read, or null for the usual one. noPub:
// no publishTime, as a packager that does not write it. mpdLog records
// the audio startNumber of every manifest served; astAt(ms) gives the
// availabilityStartTime of the run on the origin at clock ms, for a
// client that has read the manifest then (run.mjs, dash.js's own refresh).
const SIM_AST = '1970-01-01T00:00:00Z', SIM_CLOCK_ZERO_MS = 86400000;
export function makeLiveServer(clock, runs, { windowSegs = 100, keepSegs = 5, stale = {}, ast = () => null, fixedAst = false, noPub = false } = {}) {
    const re = /(<Representation\s+id="([^"]+)"[\s\S]*?<SegmentTemplate\s)([^>]*?)(>\s*<SegmentTimeline>)([\s\S]*?)(<\/SegmentTimeline>)/g;
    const parsed = runs.map((run) => {
        const reps = new Map();
        for (const m of run.mpd.matchAll(re)) {
            const ts = +/timescale="(\d+)"/.exec(m[3])[1];
            const start = +((/startNumber="(\d+)"/.exec(m[3]) || [0, 1])[1]);
            const segs = [];
            let t = 0, n = start;
            for (const S of m[5].matchAll(/<S\s([^>]*)\/>/g)) {
                const at = /\bt="(\d+)"/.exec(S[1]); if (at) t = +at[1];
                const d = +/\bd="(\d+)"/.exec(S[1])[1];
                const r = +((/\br="(\d+)"/.exec(S[1]) || [0, 0])[1]);
                for (let k = 0; k <= r; k++) { segs.push({ n: n++, t, d }); t += d; }
            }
            reps.set(m[2], { ts, segs });
        }
        return { ...run, reps };
    });
    const current = (now = clock.now) => {
        let r = null;
        for (const run of parsed) if (run.fromMs <= now) r = run;
        return r;
    };
    const astOf = (run) => new Date(Date.parse(SIM_AST) + (fixedAst ? 0 : run.fromMs - parsed[0].fromMs)).toISOString();
    // indices of the segments of one representation written by the time
    // now, oldest first
    const written = (run, rep, now = clock.now) => {
        const out = [];
        rep.segs.forEach((s, i) => { if (run.fromMs + (s.t + s.d) / rep.ts * 1000 <= now) out.push(i); });
        return out;
    };
    const mpdLog = [];
    let reads = 0;
    function manifest() {
        const readNo = ++reads;
        const asOf = clock.now - (stale[readNo] || 0);
        const run = current(asOf);
        if (!run) return undefined;
        let audioStart = null;
        let xml = run.mpd.replace(re, (all, head, id, attrs, open, body, close) => {
            const rep = run.reps.get(id);
            const w = written(run, rep, asOf).slice(-windowSegs);
            if (!w.length) return head + attrs + open + close;
            const first = rep.segs[w[0]];
            if (/mimeType="audio/.test(all)) audioStart = first.n;
            const lines = w.map((i, k) => '<S ' + (k === 0 ? 't="' + rep.segs[i].t + '" ' : '') + 'd="' + rep.segs[i].d + '" />');
            return head + attrs.replace(/startNumber="\d+"/, 'startNumber="' + first.n + '"') + open + lines.join('') + close;
        });
        const published = new Date(Date.parse(SIM_AST) + SIM_CLOCK_ZERO_MS + asOf).toISOString();
        xml = xml.replace(/type="static"/, 'type="dynamic" availabilityStartTime="' + (ast(readNo) || astOf(run)) + '"'
            + (noPub ? '' : ' publishTime="' + published + '"') + ' minimumUpdatePeriod="PT2S"'
            + ' timeShiftBufferDepth="PT' + windowSegs * 2 + 'S"')
            .replace(/\s+mediaPresentationDuration="[^"]*"/, '');
        mpdLog.push({ atMs: clock.now, audioStart, readNo, asOfMs: asOf });
        return Buffer.from(xml);
    }
    return {
        mpdLog,
        astAt(ms) { const run = current(ms); return run ? astOf(run) : null; },
        // the index in runs of the run on the origin at clock ms
        runAt(ms) { const run = current(ms); return run ? parsed.indexOf(run) : -1; },
        // what the manifest lists for representation id at clock ms (now
        // when not given): the run (its index in runs), its
        // availabilityStartTime and its window, { n, t, d } in seconds
        listed(id, ms = clock.now) {
            const run = current(ms);
            if (!run) return null;
            const rep = run.reps.get(id);
            return { run: parsed.indexOf(run), ast: astOf(run), segs: written(run, rep, ms).slice(-windowSegs)
                .map((i) => ({ n: rep.segs[i].n, t: rep.segs[i].t / rep.ts, d: rep.segs[i].d / rep.ts })) };
        },
        get(path) {
            const run = current();
            if (!run) return undefined;
            if (path === 'manifest.mpd') return manifest();
            const m = /^chunk-stream(\w+)-(\d+)\.m4s$/.exec(path);
            if (!m) return run.files.get(path);
            // the newest run that has this segment on the origin: the
            // current one, or an earlier one whose file the later runs have
            // not written over (all runs write into one directory under the
            // same names, as earshot's do; a run's own deletions stop when it
            // does, as ffmpeg's dash muxer deletes only what it wrote)
            for (let k = parsed.indexOf(run); k >= 0; k--) {
                const r = parsed[k];
                const rep = r.reps.get(m[1]);
                if (!rep) continue;
                const endMs = k + 1 < parsed.length ? Math.min(clock.now, parsed[k + 1].fromMs) : clock.now;
                const w = written(r, rep, endMs);
                const i = rep.segs.findIndex((s) => s.n === +m[2]);
                const at = w.indexOf(i);
                if (i < 0 || at < 0) continue;
                if (at < w.length - windowSegs - keepSegs) return undefined;
                return r.files.get(path);
            }
            return undefined;
        },
    };
}

// ---- a live show of several Periods and its HTTP origin ---------------------

// Serves encoder runs as Periods of one live manifest, as earshot's GPAC
// packager writes them (PACKAGER=gpac, dash-package.sh): every run is a
// Period of the same manifest, whose availabilityStartTime is the first
// run's and never moves; run k's Period starts where it began on that axis,
// (fromMs - runs[0].fromMs) / 1000, its segments carry their run's own
// timeline from zero, and its files are its own (prefixed p<k>-, as GPAC's
// template names each run's files after the run). A run ends when the next
// one starts, or at untilMs if given (a gap before the next); a run that has
// ended gets its Period@duration, what it wrote (an Early Terminated
// Period). Nothing leaves the window (GPAC's time-shift buffer is longer
// than any scenario). ended: the clock ms after which the manifest is
// static with mediaPresentationDuration, as GPAC's dmode=dynlast writes it
// at the end of a show. runs: [{ fromMs, untilMs, files, mpd }], fixtures
// built with SegmentTimeline addressing, as for makeLiveServer. openEnd: in
// the open Period the last S element of every timeline has r="-1", as
// DASH-IF IOP 4.3 4.4.3.4 asks of a live manifest: the segments of equal
// duration at the end of the list are one element, which runs to the next
// update.
export function makePeriodServer(clock, runs, { ended = null, openEnd = false } = {}) {
    const re = /(<Representation\s+id="([^"]+)"[\s\S]*?<SegmentTemplate\s)([^>]*?)(>\s*<SegmentTimeline>)([\s\S]*?)(<\/SegmentTimeline>)/g;
    const t0 = runs[0].fromMs;
    const parsed = runs.map((run, k) => {
        const reps = new Map();
        for (const m of run.mpd.matchAll(re)) {
            const ts = +/timescale="(\d+)"/.exec(m[3])[1];
            const start = +((/startNumber="(\d+)"/.exec(m[3]) || [0, 1])[1]);
            const segs = [];
            let t = 0, n = start;
            for (const S of m[5].matchAll(/<S\s([^>]*)\/>/g)) {
                const at = /\bt="(\d+)"/.exec(S[1]); if (at) t = +at[1];
                const d = +/\bd="(\d+)"/.exec(S[1])[1];
                const r = +((/\br="(\d+)"/.exec(S[1]) || [0, 0])[1]);
                for (let j = 0; j <= r; j++) { segs.push({ n: n++, t, d }); t += d; }
            }
            reps.set(m[2], { ts, segs });
        }
        const body = /<Period[^>]*>([\s\S]*?)<\/Period>/.exec(run.mpd)[1];
        const endMs = run.untilMs != null ? run.untilMs : (k + 1 < runs.length ? runs[k + 1].fromMs : Infinity);
        return { ...run, k, reps, body, startS: (run.fromMs - t0) / 1000, endMs };
    });
    const head = /^[\s\S]*?<MPD[^>]*>/.exec(runs[0].mpd)[0];
    const AST = '1970-01-01T00:00:00Z', ZERO_MS = 86400000;
    const astMs = Date.parse(AST) + ZERO_MS + t0;
    const ast = new Date(astMs).toISOString();
    // indices of the segments of one representation of run written by now
    const written = (run, rep, now = clock.now) => {
        const out = [];
        const until = Math.min(now, run.endMs);
        rep.segs.forEach((s, i) => { if (run.fromMs + (s.t + s.d) / rep.ts * 1000 <= until) out.push(i); });
        return out;
    };
    const started = (now = clock.now) => parsed.filter((r) => r.fromMs <= now);
    const isEnded = (now = clock.now) => ended != null && now >= ended;
    const mpdLog = [];
    let reads = 0;
    function periodXml(run, now) {
        const done = now >= run.endMs || isEnded(now);
        let span = 0;
        const body = run.body.replace(re, (all, h, id, attrs, open, tl, close) => {
            const rep = run.reps.get(id);
            const w = written(run, rep, now);
            if (w.length) span = Math.max(span, (rep.segs[w[w.length - 1]].t + rep.segs[w[w.length - 1]].d) / rep.ts);
            const lines = w.map((i, j) => '<S ' + (j === 0 ? 't="' + rep.segs[i].t + '" ' : '') + 'd="' + rep.segs[i].d + '" />');
            if (openEnd && !done && w.length) {
                let j = w.length - 1;
                while (j > 0 && rep.segs[w[j - 1]].d === rep.segs[w[j]].d) j--;
                lines.splice(j, lines.length, '<S ' + (j === 0 ? 't="' + rep.segs[w[j]].t + '" ' : '') + 'd="' + rep.segs[w[j]].d + '" r="-1" />');
            }
            return h + attrs.replace(/initialization="/, 'initialization="p' + run.k + '-').replace(/media="/, 'media="p' + run.k + '-')
                + open + lines.join('') + close;
        });
        return '<Period id="p' + run.k + '" start="PT' + run.startS.toFixed(3) + 'S"'
            + (done ? ' duration="PT' + span.toFixed(3) + 'S"' : '') + '>' + body + '</Period>';
    }
    function manifest() {
        const readNo = ++reads;
        const now = clock.now;
        const ps = started(now);
        if (!ps.length) return undefined;
        const fin = isEnded(now);
        let mhead = head.replace(/\s+mediaPresentationDuration="[^"]*"/, '');
        if (fin) {
            const last = ps[ps.length - 1];
            let span = 0;
            for (const rep of last.reps.values()) { const w = written(last, rep, now); if (w.length) span = Math.max(span, (rep.segs[w[w.length - 1]].t + rep.segs[w[w.length - 1]].d) / rep.ts); }
            mhead = mhead.replace(/type="static"/, 'type="static" mediaPresentationDuration="PT' + (last.startS + span).toFixed(3) + 'S"');
        } else {
            const published = new Date(Date.parse(AST) + ZERO_MS + now).toISOString();
            mhead = mhead.replace(/type="static"/, 'type="dynamic" availabilityStartTime="' + ast + '" publishTime="' + published
                + '" minimumUpdatePeriod="PT2S" timeShiftBufferDepth="PT600S"');
        }
        mpdLog.push({ atMs: now, readNo, periods: ps.length, ended: fin });
        return Buffer.from(mhead + ps.map((r) => periodXml(r, now)).join('') + '</MPD>');
    }
    return {
        mpdLog,
        periodStarts: parsed.map((r) => r.startS),
        astAt() { return ast; },
        runAt(ms) { const ps = started(ms); return ps.length ? ps[ps.length - 1].k : -1; },
        // every segment of representation id written by clock ms, across the
        // Periods, with its run, its name and its presentation time
        listedAll(id, ms = clock.now) {
            const out = [];
            for (const run of started(ms)) {
                const rep = run.reps.get(id);
                for (const i of written(run, rep, ms)) {
                    const s = rep.segs[i];
                    out.push({ run: run.k, n: s.n, t: run.startS + s.t / rep.ts, d: s.d / rep.ts,
                               name: 'p' + run.k + '-chunk-stream' + id + '-' + String(s.n).padStart(5, '0') + '.m4s' });
                }
            }
            return out;
        },
        ast,
        get(path) {
            if (path === 'manifest.mpd') return manifest();
            const m = /^p(\d+)-(.+)$/.exec(path);
            if (!m) return undefined;
            const run = parsed[+m[1]];
            if (!run || run.fromMs > clock.now) return undefined;
            const seg = /^chunk-stream(\w+)-(\d+)\.m4s$/.exec(m[2]);
            if (!seg) return run.files.get(m[2]);
            const rep = run.reps.get(seg[1]);
            if (!rep) return undefined;
            const i = rep.segs.findIndex((s) => s.n === +seg[2]);
            if (i < 0 || written(run, rep).indexOf(i) < 0) return undefined;
            return run.files.get(m[2]);
        },
    };
}

// ---- install the globals the feed reads ------------------------------------

export function installGlobals(clock, doc) {
    const prev = {};
    const set = (k, v) => {
        prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
        Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
    };
    set('performance', { now: () => clock.now });
    set('setTimeout', (fn, ms, ...a) => clock.setTimeout(fn, ms, ...a));
    set('clearTimeout', (id) => clock.clear(id));
    set('setInterval', (fn, ms, ...a) => clock.setInterval(fn, ms, ...a));
    set('clearInterval', (id) => clock.clear(id));
    set('document', doc);
    set('DOMParser', SimDOMParser);
    return function restore() {
        for (const k of Object.keys(prev)) {
            if (prev[k]) Object.defineProperty(globalThis, k, prev[k]);
            else delete globalThis[k];
        }
    };
}
