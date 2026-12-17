// The capability check (index.html): runs the probes in probes.js and shows the verdict.
'use strict';
var lastText = '';

function card(title, okState, detail) {
  var cls = okState === true ? 'ok' : okState === false ? 'bad' : '';
  var mark = okState === true ? 'works' : okState === false ? 'FAILED' : '';
  return '<div class="card"><b>' + title + ':</b> <b class="' + cls + '">' + mark + '</b>' +
         '<div class="detail"></div></div>';
}

function render(out) {
  var p = out.results.probes;
  var cards = document.getElementById('cards');
  cards.textContent = '';
  function add(title, ok, detail) {
    var el = document.createElement('div'); el.className = 'card';
    var b1 = document.createElement('b'); b1.textContent = title + ': ';
    var b2 = document.createElement('b');
    b2.className = ok === true ? 'ok' : ok === false ? 'bad' : '';
    b2.textContent = ok === true ? 'works' : ok === false ? 'FAILED' : '';
    var d = document.createElement('div'); d.className = 'detail'; d.textContent = detail || '';
    el.appendChild(b1); el.appendChild(b2); el.appendChild(d);
    cards.appendChild(el);
  }
  function decDetail(x) {
    return x.ok ? x.channels + ' channels, ' + x.sampleRate + ' Hz, ' + x.duration + ' s'
                : x.error;
  }
  add('Stereo Opus (control)', p.opus2.ok, decDetail(p.opus2));
  add('16-channel Opus, 3rd order', p.opus16.ok, decDetail(p.opus16));
  add('25-channel Opus, 4th order', p.opus25.ok, decDetail(p.opus25));
  // Either container passes: which one the live stream ships is set by
  // FFMPEG_FLAGS (H.264 passthrough -> Opus-in-fMP4, VP9 -> Opus-in-WebM),
  // and this page has no way to know which one is running.
  add('Streaming support (MSE, Opus in WebM or fMP4)',
      p.mse.webmOpus === true || p.mse.mp4Opus === true,
      'MediaSource: ' + p.mse.present + ' | audio/webm opus: ' + p.mse.webmOpus +
      ' | audio/mp4 opus: ' + p.mse.mp4Opus);
  // Info, not pass/fail: MMS is a Safari-only API and is EXPECTED to be
  // absent in Chromium/Firefox, where classic MSE covers streaming. It only
  // decides anything on iPhone Safari, which has no classic MSE.
  add('ManagedMediaSource (Safari-only API)',
      p.managedMediaSource.present ? true : null,
      p.managedMediaSource.present
        ? 'present | audio/webm opus: ' + p.managedMediaSource.webmOpus + ' | audio/mp4 opus: ' + p.managedMediaSource.mp4Opus
        : 'absent, which is normal outside Safari; it matters only on iPhone, where classic MSE does not exist');
  add('Audio output channels (this device)', null, 'maxChannelCount: ' + p.maxChannelCount);

  var v = document.getElementById('verdict');
  var canDecode = p.opus16.ok;
  // Either container counts: the committed default path serves Opus-in-fMP4
  // (-c:v copy plus -dash_segment_type mp4), the VP9 path serves Opus-in-WebM.
  var canStream = p.mse.webmOpus === true || p.mse.mp4Opus === true ||
                  p.managedMediaSource.webmOpus === true || p.managedMediaSource.mp4Opus === true;
  if (canDecode && canStream) {
    v.className = 'verdict ok';
    v.textContent = 'This browser can play the stream: 16-channel Opus decodes and streaming is supported.';
  } else if (canDecode) {
    v.className = 'verdict ok';
    v.textContent = '16-channel Opus decodes here, but streaming (MSE/MMS with Opus in fMP4 or WebM) is not available, so the live player will not run yet.';
  } else {
    v.className = 'verdict bad';
    v.textContent = 'This browser cannot decode the stream’s 16-channel Opus audio.';
  }

  lastText = out.text;
  document.getElementById('raw').textContent = out.text;
  document.getElementById('copyBtn').hidden = false;
  document.getElementById('againBtn').hidden = false;
}

function run() {
  document.getElementById('verdict').className = 'verdict';
  document.getElementById('verdict').textContent = 'Running the checks…';
  runCapabilityProbes('./').then(render).catch(function (e) {
    var v = document.getElementById('verdict');
    v.className = 'verdict bad';
    v.textContent = 'The check itself failed: ' + e.message;
  });
}

document.getElementById('copyBtn').addEventListener('click', function () {
  var btn = this;
  function done() { btn.classList.add('done'); btn.textContent = 'Copied'; setTimeout(function () { btn.classList.remove('done'); btn.textContent = 'Copy the result'; }, 1800); }
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(lastText).then(done, function () { fallback(); done(); });
  } else { fallback(); done(); }
  function fallback() {
    var ta = document.createElement('textarea');
    ta.value = lastText; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); } catch (e) {}
    document.body.removeChild(ta);
  }
});
document.getElementById('againBtn').addEventListener('click', run);
run();
