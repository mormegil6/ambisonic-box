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

// ---- virtual clock ---------------------------------------------------------

export class Clock {
    constructor() {
        this.now = 0;            // ms
        this.timers = [];        // { id, at, fn, every }
        this.nextId = 1;
        this.real = new Set();   // outstanding real promises the clock waits for
    }
    setTimeout(fn, ms, ...args) {
        const id = this.nextId++;
        this.timers.push({ id, at: this.now + Math.max(0, +ms || 0), fn: () => fn(...args), every: 0 });
        return id;
    }
    setInterval(fn, ms, ...args) {
        const id = this.nextId++;
        const every = Math.max(1, +ms || 0);
        this.timers.push({ id, at: this.now + every, fn: () => fn(...args), every });
        return id;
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
        for (;;) {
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
            await this.settle();
            this.fireDue();
            await this.settle();
            const target = Math.min(ms, Math.max(this.now + 0.001, Math.min(this.nextAt(), this.now + 20)));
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
        this.timeline = [];   // { fromMs, toMs, media0 } spans where the picture runs
    }
    addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
    removeEventListener(type, fn) { const l = this.listeners[type]; if (l) { const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); } }
    dispatch(type) { (this.listeners[type] || []).slice().forEach(fn => fn({ type, target: this })); }
    _raw() {
        if (this.paused || this.seeking || this._since === null) return this._pos;
        return this._pos + (this.clock.now - this._since) / 1000;
    }
    get currentTime() {
        let t = this._raw();
        while (this.loop && isFinite(this.duration) && t >= this.duration) {
            // the element's own loop rewind, at the moment the media ran out:
            // no seeking or seeked events, as WebKit does it
            const wrapMs = this._since + (this.duration - this._pos) * 1000;
            const s = this.timeline[this.timeline.length - 1];
            if (s && s.toMs === Infinity) s.toMs = wrapMs;
            this._pos = 0;
            this._since = wrapMs;
            this.timeline.push({ fromMs: wrapMs, toMs: Infinity, media0: 0, reason: 'loop' });
            t = (this.clock.now - wrapMs) / 1000;
        }
        if (!this.loop && isFinite(this.duration) && t > this.duration) t = this.duration;
        return t;
    }
    set currentTime(v) { this.seek(v); }
    _openSpan(reason) { this.timeline.push({ fromMs: this.clock.now, toMs: Infinity, media0: this._pos, reason }); }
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
    seek(to, settleMs) {
        const wasPlaying = !this.paused;
        this._closeSpan();
        this._pos = to;
        this.seeking = true; this._since = null;
        this.dispatch('seeking');
        this.clock.setTimeout(() => {
            this.seeking = false;
            if (wasPlaying) { this._since = this.clock.now; this._openSpan('seek'); }
            this.dispatch('seeked');
            if (wasPlaying) this.dispatch('playing');
        }, settleMs == null ? 20 : settleMs);
    }
    // media time the picture shows at clock ms, or null while it is not running
    mediaAt(ms) {
        this.currentTime;   // let a pending loop rewind register
        for (let i = this.timeline.length - 1; i >= 0; i--) {
            const s = this.timeline[i];
            if (ms >= s.fromMs && ms < s.toMs) return s.media0 + (ms - s.fromMs) / 1000;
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
export function makeFetch(clock, files, plan, log) {
    const attempts = new Map();
    return function fetch(url) {
        const path = new URL(String(url)).pathname.replace(/^\//, '');
        const n = (attempts.get(path) || 0) + 1;
        attempts.set(path, n);
        const p = plan(path, n) || { ms: 30 };
        if (log) log.push({ atMs: clock.now, path, attempt: n, plan: p });
        return new Promise((resolve) => {
            if (p.hang) return;
            clock.setTimeout(() => {
                const body = p.bytes || files.get(path);
                const status = p.status || (body ? 200 : 404);
                const ok = status >= 200 && status < 300;
                resolve({
                    ok, status,
                    arrayBuffer: () => Promise.resolve(ok ? body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) : new ArrayBuffer(0)),
                    text: () => Promise.resolve(ok ? Buffer.from(body).toString('utf8') : ''),
                });
            }, p.ms || 0);
        });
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
