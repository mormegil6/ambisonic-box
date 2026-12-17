// The ManagedMediaSource multichannel test (mms.html).
'use strict';
// Feed a 16-channel Opus WebM (the /check asset, one distinct sine per
// channel) through ManagedMediaSource (or classic MSE as the desktop
// control), tap the media element with createMediaElementSource, and COUNT
// the channels that actually carry signal. 16 bars = WebKit delivers discrete multichannel Opus, so an iPhone
// player is possible; fewer = WebKit downmixed or failed.
var LOG = [];
function log(k, v) { LOG.push(k + ': ' + v); render(); }
function render() { document.getElementById('raw').textContent = LOG.join('\n'); }

function verdict(ok, text) {
  var v = document.getElementById('verdict');
  v.hidden = false;
  v.className = 'verdict ' + (ok === true ? 'ok' : ok === false ? 'bad' : '');
  v.textContent = text;
  document.getElementById('copyBtn').hidden = false;
}

function runTest() {
  document.getElementById('runBtn').disabled = true;
  LOG = [];
  log('test', 'MMS multichannel Opus ' + new Date().toISOString());
  log('userAgent', navigator.userAgent);

  var MMS = window.ManagedMediaSource, MSE = window.MediaSource;
  var Api = MMS || MSE;
  var apiName = MMS ? 'ManagedMediaSource' : (MSE ? 'MediaSource (control fallback)' : 'none');
  log('api', apiName);
  if (!Api) return verdict(false, 'Neither ManagedMediaSource nor MediaSource exists here; nothing to test.');
  var mime = 'audio/webm; codecs="opus"';
  log('isTypeSupported(' + mime + ')', Api.isTypeSupported ? Api.isTypeSupported(mime) : 'n/a');

  var Q = new URLSearchParams(location.search);
  var MODE = { notap: Q.has('notap'), audioel: Q.has('audioel'), plain: Q.has('plain'),
               stereo: Q.has('stereo'), mf0: Q.has('mf0'), mf2: Q.has('mf2') };
  // Codec matrix: the original assets are ALL mapping_family 255 (independent
  // channels), which CoreAudio may reject as a class; mf0 is plain stereo
  // (the true control) and mf2 is the ambisonics mapping family (RFC 8486,
  // ACN/SN3D - literally designed for our layout). If Safari plays mf2, the
  // iPhone path reopens via a pipeline re-encode.
  var ASSET = MODE.mf2 ? 'opus-16ch-mf2.webm'
            : MODE.mf0 ? 'opus-2ch-mf0.webm'
            : MODE.stereo ? 'opus-2ch.webm' : 'opus-16ch.webm';
  var NEED = (MODE.mf0 || MODE.stereo) ? 2 : 16;
  // every run names its variant, so pasted results are self-identifying
  var variantName = [MODE.plain ? 'plain-src' : null, MODE.notap ? 'no-tap' : null,
                     MODE.audioel ? 'audio-el' : null,
                     MODE.mf2 ? '16ch-AMBISONICS-mf2' : MODE.mf0 ? 'stereo-mf0' :
                     MODE.stereo ? 'stereo-mf255' : '16ch-mf255']
                    .filter(Boolean).join('+');
  log('variant', variantName + (MODE.plain || MODE.notap || MODE.audioel ? '' : ' (standard path)'));
  log('asset', ASSET + ' = ' + (MODE.mf2 ? 'Opus mapping_family 2 (ambisonics, ACN/SN3D), 16 ch'
      : MODE.mf0 ? 'Opus mapping_family 0 (plain stereo), 2 ch'
      : MODE.stereo ? 'Opus mapping_family 255 (independent), 2 ch'
      : 'Opus mapping_family 255 (independent), 16 ch'));
  var el = document.createElement(MODE.audioel ? 'audio' : 'video');
  el.setAttribute('playsinline', '');
  el.disableRemotePlayback = true;      // REQUIRED for MMS in WebKit
  el.loop = true;                       // 1 s asset: loop it so the analysers
                                        // sample DURING playback, not after it
  // rendered but offscreen: display:none media is throttled in WebKit
  el.style.cssText = 'position:fixed;left:-9999px;width:2px;height:2px;opacity:0';
  document.body.appendChild(el);
  ['playing', 'waiting', 'stalled', 'ended', 'error', 'loadedmetadata', 'loadeddata', 'canplay', 'canplaythrough'].forEach(function (evn) {
    el.addEventListener(evn, function () { log('element event', evn + ' (t=' + el.currentTime.toFixed(2) + ', rs=' + el.readyState + ')'); });
  });

  // Audio graph BEFORE play (we are inside the user gesture): element ->
  // splitter -> 32 analysers, plus a near-silent monitor so iOS keeps the
  // pipeline "audible". OfflineAudioContext will not do here; the element
  // path needs a real context.
  var AC = window.AudioContext || window.webkitAudioContext;
  var ctx = new AC();
  // resume INSIDE the user gesture: WebKit keeps the context suspended
  // otherwise and play() on a captured element then hangs forever
  ctx.resume().then(function () { log('AudioContext state', ctx.state); },
                    function (e) { log('AudioContext resume failed', e.message); });
  var src = null;
  if (!MODE.notap) {
    try { src = ctx.createMediaElementSource(el); }
    catch (e) { return verdict(false, 'createMediaElementSource failed: ' + e.message); }
  } else {
    log('tap', 'SKIPPED (no createMediaElementSource); this run only proves playback, not channel delivery');
    el.volume = 1.0;
    log('volume', '1.0 (direct element output; you should HEAR the tones if decode works)');
  }
  var NCH = 32;
  var splitter = ctx.createChannelSplitter(NCH);
  var analysers = [];
  for (var i = 0; i < NCH; i++) {
    var an = ctx.createAnalyser(); an.fftSize = 2048;
    splitter.connect(an, i);
    analysers.push(an);
  }
  if (src) {
    try { src.channelCountMode = 'max'; src.channelInterpretation = 'discrete'; } catch (e) {}
    src.connect(splitter);
    var mon = ctx.createGain(); mon.gain.value = 0.03;
    src.connect(mon); mon.connect(ctx.destination);
  }

  var kick = document.getElementById('kickBtn');
  kick.hidden = true;
  kick.onclick = function () {
    kick.hidden = true;
    log('kick', 'manual play() inside a fresh gesture');
    ctx.resume().catch(function () {});
    el.play().then(function () { log('kick play', 'started'); sampleLoop(); },
                   function (e) { log('kick play refused', e.name + ' ' + e.message); });
  };

  if (MODE.plain) {
    // no MSE at all: does this WebKit play the file natively? Separates
    // container/codec support from the MSE/MMS pipeline question.
    log('plain', 'el.src = ' + ASSET + ' directly');
    el.src = ASSET;
    var settledP = false;
    setTimeout(function () {
      if (!settledP) { verdict(false, 'plain playback never settled within 6 s (rs=' + el.readyState + ')'); kick.hidden = false; }
    }, 6000);
    el.play().then(function () { settledP = true; log('play', 'started'); sampleLoop(); },
                   function (e) { settledP = true; verdict(false, 'plain play() refused: ' + e.name + ' ' + e.message); kick.hidden = false; });
    return;
  }

  var ms = new Api();
  ['startstreaming', 'endstreaming'].forEach(function (evn) {
    try { ms.addEventListener(evn, function () { log('mms event', evn); }); } catch (e) {}
  });
  el.src = URL.createObjectURL(ms);
  ms.addEventListener('sourceopen', function () {
    log('sourceopen', 'ok');
    var sb;
    try { sb = ms.addSourceBuffer(mime); }
    catch (e) { return verdict(false, 'addSourceBuffer refused ' + mime + ': ' + e.name + ' ' + e.message); }
    fetch(ASSET, { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('asset HTTP ' + r.status); return r.arrayBuffer(); })
      .then(function (buf) {
        log('asset', buf.byteLength + ' bytes fetched');
        sb.addEventListener('updateend', function done() {
          sb.removeEventListener('updateend', done);
          try { ms.endOfStream(); } catch (e) {}
          try {
            log('appended', 'endOfStream; buffered ranges: ' + sb.buffered.length
                + (sb.buffered.length ? ' [0..' + sb.buffered.end(0).toFixed(2) + 's]' : ''));
          } catch (e) { log('appended', 'endOfStream (buffered unreadable: ' + e.message + ')'); }
          // watchdog: a play() that never settles is itself a result worth
          // reporting (seen on Safari when the context was not resumed in
          // the gesture), not a silent hang
          var settled = false;
          setTimeout(function () {
            if (!settled) {
              verdict(false, 'element.play() never settled within 6 s '
                + '(readyState ' + el.readyState + ', currentTime ' + el.currentTime.toFixed(2)
                + ', ctx ' + ctx.state + '). Try the fresh-gesture button below.');
              kick.hidden = false;
            }
          }, 6000);
          el.play().then(function () { settled = true; log('play', 'started'); sampleLoop(); },
                         function (e) { settled = true; verdict(false, 'element.play() refused: ' + e.message); });
        });
        sb.addEventListener('error', function () {
          verdict(false, 'SourceBuffer error while appending (decode rejected). el.error: '
            + (el.error ? el.error.code + ' ' + (el.error.message || '') : 'none'));
        });
        sb.appendBuffer(buf);
      })
      .catch(function (e) { verdict(false, 'asset fetch failed: ' + e.message); });
  });
  el.addEventListener('error', function () {
    if (el.error) log('element error', el.error.code + ' ' + (el.error.message || ''));
  });

  // Rolling measurement DURING (looped) playback: sample every 250 ms for
  // 3 s and keep each channel's maximum RMS, so a 1 s asset can never be
  // measured only after it ended.
  var rmsMax = null;
  function sampleLoop() {
    if (MODE.notap) {
      // no graph in this mode: an unconnected splitter always reads zero,
      // so measuring it produced bogus CAPTURE SILENT verdicts on healthy
      // browsers. Playback progress + the operator's ears are the evidence.
      setTimeout(function () {
        if (el.currentTime > 0.3 || el.readyState === 4) {
          verdict(true, 'PLAYBACK OK (' + variantName + '): decoded and played to '
            + el.currentTime.toFixed(2) + ' s. Channel delivery is deliberately NOT '
            + 'measured in no-tap mode; the audible tones are the evidence.');
        } else {
          verdict(false, 'no-tap playback never progressed (rs=' + el.readyState + ')');
        }
      }, 2500);
      return;
    }
    var buf = new Float32Array(2048);
    var n = 0;
    var iv = setInterval(function () {
      var rms = [];
      for (var i = 0; i < NCH; i++) {
        analysers[i].getFloatTimeDomainData(buf);
        var s = 0; for (var j = 0; j < buf.length; j++) s += buf[j] * buf[j];
        rms.push(Math.sqrt(s / buf.length));
      }
      rmsMax = rmsMax ? rmsMax.map(function (x, i) { return Math.max(x, rms[i]); }) : rms;
      if (++n >= 12) { clearInterval(iv); measure(); }
    }, 250);
  }

  function measure() {
    var rms = rmsMax || [];
    var active = rms.filter(function (x) { return x > 0.005; }).length;
    var peak = Math.max.apply(null, rms) || 1;
    var bars = document.getElementById('bars');
    bars.textContent = '';
    rms.forEach(function (x) {
      var b = document.createElement('i');
      b.style.height = Math.max(2, Math.round(48 * x / peak)) + 'px';
      if (x <= 0.005) b.style.opacity = '0.15';
      bars.appendChild(b);
    });
    document.getElementById('barsCard').hidden = false;
    log('decoded duration', el.duration + ' s, currentTime ' + el.currentTime.toFixed(2));
    log('channels with signal', active + ' of ' + NCH + ' probed');
    log('rms (first 18)', rms.slice(0, 18).map(function (x) { return x.toFixed(3); }).join(','));
    if (active >= NEED) {
      verdict(true, 'PASS (' + variantName + '): ' + apiName + ' delivered ' + active
        + ' discrete audio channel(s) into Web Audio.'
        + (MODE.stereo ? ' Stereo control works; the 16-channel result is the verdict.' : ' The migration path to iPhone is real.'));
    } else if (active >= 1) {
      verdict(false, 'PARTIAL: audio decodes but only ' + active
        + ' channel(s) reach Web Audio (downmix). isTypeSupported was optimistic; iPhone stays blocked.');
    } else if (el.currentTime > 0.3 || el.readyState === 4) {
      verdict(false, 'PLAYBACK OK, CAPTURE SILENT: the element decoded and played ('
        + 'currentTime ' + el.currentTime.toFixed(2) + ', rs ' + el.readyState
        + ') but createMediaElementSource delivered zero signal on every channel. '
        + 'That is a WebKit Web Audio capture defect, separate from codec support.');
    } else {
      verdict(false, 'FAIL: appended and played, but no signal reached Web Audio. el.error: '
        + (el.error ? el.error.code : 'none') + ', readyState ' + el.readyState);
    }
    el.pause();
  }
}

// mark the selected codec and path, and make path links carry the codec
(function () {
  var q = new URLSearchParams(location.search);
  var codec = q.has('mf2') ? 'mf2' : q.has('mf0') ? 'mf0' : q.has('stereo') ? 'mf255-2' : 'mf255-16';
  var path = q.has('plain') ? 'plain' : q.has('notap') ? 'notap' : q.has('audioel') ? 'audioel' : '';
  var codecParam = { 'mf2': 'mf2', 'mf0': 'mf0', 'mf255-2': 'stereo', 'mf255-16': '' }[codec];
  document.querySelectorAll('a[data-codec]').forEach(function (a) {
    a.classList.toggle('sel', a.dataset.codec === codec);
    // codec links keep the current path
    var parts = [];
    if (a.dataset.codec === 'mf2') parts.push('mf2');
    if (a.dataset.codec === 'mf0') parts.push('mf0');
    if (a.dataset.codec === 'mf255-2') parts.push('stereo');
    if (path) parts.push(path);
    a.href = '?' + parts.join('&');
  });
  document.querySelectorAll('a[data-path]').forEach(function (a) {
    a.classList.toggle('sel', a.dataset.path === path);
    var parts = [];
    if (codecParam) parts.push(codecParam);
    if (a.dataset.path) parts.push(a.dataset.path);
    a.href = '?' + parts.join('&');
  });
})();

document.getElementById('runBtn').addEventListener('click', runTest);
document.getElementById('copyBtn').addEventListener('click', function () {
  var btn = this, t = LOG.join('\n');
  function done() { btn.textContent = 'Copied'; setTimeout(function () { btn.textContent = 'Copy the result'; }, 1800); }
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(done, done);
  else done();
});
