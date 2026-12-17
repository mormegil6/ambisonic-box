// Runs in the page: DynamicsCompressorNode set up as a limiter, measured offline.
window.limTest = async function (cfg) {
  const SR = 48000, dB = x => 20 * Math.log10(x), lin = d => Math.pow(10, d / 20);
  async function run(sig, makeupComp) {
    const n = sig.length, ctx = new OfflineAudioContext(1, n, SR);
    const b = ctx.createBuffer(1, n, SR); b.getChannelData(0).set(sig);
    const s = ctx.createBufferSource(); s.buffer = b;
    const c = ctx.createDynamicsCompressor();
    c.threshold.value = cfg.T; c.knee.value = cfg.knee; c.ratio.value = cfg.ratio; c.attack.value = cfg.attack; c.release.value = cfg.release;
    const g = ctx.createGain(); g.gain.value = lin(-makeupComp);
    s.connect(c); c.connect(g); g.connect(ctx.destination); s.start();
    return (await ctx.startRendering()).getChannelData(0);
  }
  const sine = (lvl, secs) => { const a = new Float32Array(SR * secs); for (let i = 0; i < a.length; i++) a[i] = lin(lvl) * Math.sqrt(2) * Math.sin(2 * Math.PI * 997 * i / SR) / Math.SQRT2 * Math.SQRT2 / Math.sqrt(2); return a; };
  // sine peak = lin(lvl): lvl is the PEAK level in dBFS
  const rms = (a, i0, i1) => { let s = 0; for (let i = i0; i < i1; i++) s += a[i] * a[i]; return Math.sqrt(s / (i1 - i0)); };
  const pk = (a, i0, i1) => { let m = 0; for (let i = i0; i < i1; i++) m = Math.max(m, Math.abs(a[i])); return m; };
  const out = { ua: navigator.userAgent.match(/(Chrome|Firefox|Version)\/[\d.]+/)?.[0], cfg };
  // steady levels: gain through the chain in the last second
  out.steady = {};
  for (const lvl of [-30, -20, -6, -3, -1.5, 0, 3, 6, 12]) {
    const x = sine(lvl, 2), y = await run(x, cfg.mc);
    out.steady[lvl] = { gain: +(dB(rms(y, SR, 2 * SR) / rms(x, SR, 2 * SR))).toFixed(2), outPeak: +dB(pk(y, SR, 2 * SR)).toFixed(2) };
  }
  // step from -20 to +6 dBFS peak at 1 s: the overshoot and how long until the output is under the ceiling
  { const x = new Float32Array(SR * 2); for (let i = 0; i < x.length; i++) x[i] = lin(i < SR ? -20 : 6) * Math.sin(2 * Math.PI * 997 * i / SR);
    const y = await run(x, cfg.mc); let last = 0; const ceil = lin(cfg.ceilCheck);
    for (let i = SR; i < 2 * SR; i++) if (Math.abs(y[i]) > ceil) last = i;
    out.step = { peak50ms: +dB(pk(y, SR, SR + 2400)).toFixed(2), overCeilFor_ms: +((last ? last - SR : 0) / 48).toFixed(1), samplesOver0dBFS: Array.from(y).filter(v => Math.abs(v) > 1).length }; }
  // pink-noise bursts (165 ms, twice a second, like the projection clips), scaled so the loudest sample is at each level
  out.bursts = {};
  { const n = SR * 4, base = new Float32Array(n); let b0 = 0, b1 = 0, b2 = 0, seed = 1;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff * 2 - 1; };
    for (let i = 0; i < n; i++) { const w = rnd(); b0 = 0.99765 * b0 + w * 0.0990460; b1 = 0.96300 * b1 + w * 0.2965164; b2 = 0.57000 * b2 + w * 1.0526913;
      const on = (i % (SR / 2)) < 0.165 * SR; base[i] = on ? (b0 + b1 + b2 + w * 0.1848) : 0; }
    const m = pk(base, 0, n);
    for (const lvl of [-6, -3, -1, 0, 3]) {
      const x = base.map(v => v / m * lin(lvl)), y = await run(x, cfg.mc);
      out.bursts[lvl] = { rmsChange: +dB(rms(y, SR, n) / rms(x, SR, n)).toFixed(2), outPeak: +dB(pk(y, SR, n)).toFixed(2) };
    } }
  // latency: one click at 0.5 s, find the output peak
  { const x = new Float32Array(SR); x[SR / 2] = 0.1; const y = await run(x, cfg.mc); let im = 0; for (let i = 0; i < y.length; i++) if (Math.abs(y[i]) > Math.abs(y[im])) im = i;
    out.latency_ms = +((im - SR / 2) / 48).toFixed(2); out.clickGain = +dB(Math.abs(y[im]) / 0.1).toFixed(2); }
  return out;
};
