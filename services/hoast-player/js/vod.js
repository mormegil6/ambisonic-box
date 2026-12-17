// The VOD page (/vod/): the clip table, the clip's start, the loop
// button, captions and the download links. Only initVod() (called by
// boot() in page.js on the VOD page) starts anything.

// VOD download block (brand.json vodDownloads). Rendered from both the brand
// fetch and initVod, so it applies whichever finishes last, on any URL.

// Default download links, derived from the same pinned release the
// DEMO_CONTENT fetch uses. KEEP IN SYNC with the asset list in
// services/loop-source/fetch-demo-content.sh (the re-upload checklist
// covers both). brand.json's vodDownloads overrides this wholesale.
var VOD_RELEASE = 'https://github.com/mormegil6/ambisonic-box/releases/download/vod-clips';
var VOD_RELEASE_PAGE = 'https://github.com/mormegil6/ambisonic-box/releases/tag/vod-clips';
// The download attribute marks a link that downloads instead of
// leaving, which the player reads to keep the sound playing (it fades
// the sound for a link that leaves). Browsers ignore it for its own
// purpose on a link to another site; GitHub's attachment header makes
// these download anyway.
var VOD_DL_DEFAULT = '<strong>Download the masters:</strong> '
  + '<a href="' + VOD_RELEASE + '/directions_8k360_16ch.webm" download>Directions (WebM)</a> &middot; '
  + '<a href="' + VOD_RELEASE + '/colortones_8k360_16ch.webm" download>Colortones (WebM)</a> &middot; '
  + '<a href="' + VOD_RELEASE_PAGE + '" target="_blank" rel="noopener">all files, captions &amp; test card</a>';

function showVodDownloads() {
  var dl = document.getElementById('brandDownloads');
  if (!dl || MODE !== 'vod') return;
  // Deployment override wins; the derived default renders otherwise,
  // including when no brand.json exists at all (generic stack).
  var render = function (b) {
    dl.innerHTML = (b && b.vodDownloads) ? b.vodDownloads : VOD_DL_DEFAULT;
    dl.hidden = false;
  };
  if (BRAND_DATA) { render(BRAND_DATA); return; }
  // Not applied by brand.js yet: wait for the same answer (BRAND_JSON in
  // shared.js) here, so this is independent of that chain's timing and
  // exceptions on any URL.
  BRAND_JSON
    .then(function (b) { if (b) { BRAND_DATA = b; } render(b); })
    .catch(function () { render(null); });
}
// Optional VOD offload (R2/CDN): brand.json may set vodBase, e.g.
// "https://vod.example.com". It is PREPENDED to the /vod-dash/... paths,
// so the remote must mirror that tree. Empty or absent = same-origin,
// the box-served default. The page keeps COOP/COEP; a cross-origin
// base therefore requires CORS on the remote (dash.js XHRs need it
// anyway), including the 'range' request header for SegmentBase.
function vodUrl(path) {
  var b = BRAND_DATA;
  var base = (b && typeof b.vodBase === 'string') ? b.vodBase.replace(/\/+$/, '') : '';
  return base + path;
}

// A clip that is not a flat 360 sphere says so with a projection field,
// one of the keys of PROJECTIONS (player.js): projection: '180-3d'. Without
// the field a clip plays as 360-2d.
var CLIPS = {
  directions: {
    title: "Directions",
    desc: "A 360° imaging test with spoken direction cues, for checking picture and spatial accuracy.",
    detail: "Broadcast test cards form the walls of a cube, so each arrives undistorted when you face it: colour bars, grey scale, PLUGE, multiburst and a Siemens star per wall, under an ambisonic energy-visualisation overlay.",
    meta: "8K (7680×3840) · AV1 · 16-channel Opus (3rd-order Ambisonics, ACN/SN3D) · 2 min loop",
    captions: [
      { src: '/vod-dash/directions/captions_en.vtt', lang: 'en', label: 'English' },
      { src: '/vod-dash/directions/captions_pl.vtt', lang: 'pl', label: 'Polski' }
    ]
  },
  colortones: {
    title: "Colortones (A/V sync)",
    desc: "An audio/video-sync test pattern: colour flashes paired with tones.",
    detail: "Ten colour flashes, each paired with a distinct 300-1200 Hz tone on channel 1, so any A/V offset is unambiguous by eye and ear.",
    meta: "8K (7680×3840) · AV1 · 16-channel Opus · 1 s lead-in · 2 min loop",
    captions: [
      { src: '/vod-dash/colortones/captions_en.vtt', lang: 'en', label: 'English' },
      { src: '/vod-dash/colortones/captions_pl.vtt', lang: 'pl', label: 'Polski' }
    ]
  },
  'projection-360-2d': {
    title: "Projection test: 360° 2D",
    desc: "One scene in all four projections, here as a flat 360° picture, with a sound that follows a ring.",
    detail: "A grid every 15° with direction labels, and spheres at 1, 2 and 4 m that look the same size to one eye, so only 3D shows which is nearest. Noise bursts follow the yellow ring along the horizon for 12 s, then come from the cyan ring 60° above the front.",
    meta: "4096×2048 · AV1 · 16-channel Opus (3rd-order Ambisonics, ACN/SN3D) · 2 min loop",
    projection: '360-2d'
  },
  'projection-360-3d': {
    title: "Projection test: 360° 3D",
    desc: "One scene in all four projections, here as a 360° picture in 3D, left eye on top, with a sound that follows a ring.",
    detail: "A grid every 15° with direction labels, and spheres at 1, 2 and 4 m that look the same size to one eye, so only 3D shows which is nearest. Noise bursts follow the yellow ring along the horizon for 12 s, then come from the cyan ring 60° above the front. On a flat screen you see the left eye's picture; in a headset each eye gets its own.",
    meta: "4096×4096 · AV1 · 16-channel Opus (3rd-order Ambisonics, ACN/SN3D) · 2 min loop",
    projection: '360-3d'
  },
  'projection-180-2d': {
    title: "Projection test: 180° 2D",
    desc: "One scene in all four projections, here as a flat 180° picture of the front half sphere, with a sound that follows a ring.",
    detail: "A grid every 15° with direction labels, and spheres at 1, 2 and 4 m that look the same size to one eye, so only 3D shows which is nearest. Noise bursts follow the yellow ring along the horizon for 12 s, then come from the cyan ring 60° above the front.",
    meta: "2048×2048 · AV1 · 16-channel Opus (3rd-order Ambisonics, ACN/SN3D) · 2 min loop",
    projection: '180-2d'
  },
  'projection-180-3d': {
    title: "Projection test: 180° 3D",
    desc: "One scene in all four projections, here as a 180° picture in 3D, left and right eye side by side, with a sound that follows a ring.",
    detail: "A grid every 15° with direction labels, and spheres at 1, 2 and 4 m that look the same size to one eye, so only 3D shows which is nearest. Noise bursts follow the yellow ring along the horizon for 12 s, then come from the cyan ring 60° above the front. On a flat screen you see the left eye's picture; in a headset each eye gets its own.",
    meta: "4096×2048 · AV1 · 16-channel Opus (3rd-order Ambisonics, ACN/SN3D) · 2 min loop",
    projection: '180-3d'
  }
};
var vodLoopOn = true;

function initVod() {
  var params = new URLSearchParams(location.search);
  var clip = params.get('clip'); if (!CLIPS[clip]) clip = 'directions';
  var info = CLIPS[clip];

  var k = document.getElementById('kicker'); if (k) k.textContent = 'Ambisonic Box · VOD test clips';
  var h = document.getElementById('h1'); if (h) h.textContent = info.title;
  var t = document.getElementById('hoast-text'); if (t) t.textContent = info.desc;
  var dt = document.getElementById('clipDetail');
  if (dt && info.detail) { dt.textContent = info.detail; dt.hidden = false; }
  var m = document.getElementById('clipMeta'); if (m) { m.textContent = info.meta; m.hidden = false; }

  var tabs = document.getElementById('clipTabs'); if (tabs) tabs.hidden = false;
  document.querySelectorAll('#clipTabs a').forEach(function (a) { a.classList.toggle('on', a.dataset.clip === clip); });

  // About lead + spec tiles reflect on-demand delivery; live keeps the
  // brand.json concert text (guarded in brand.js).
  var lead = document.getElementById('aboutLead');
  if (lead) lead.innerHTML = 'On-demand third-order Ambisonic (16-channel) 360° reference clips, delivered over the same MPEG-DASH pipeline as the live stream and rendered in your browser by the HOAST360 engine, which rotates the sound field to match wherever you look. Use them to check orientation, spatial imaging and audio/video sync.';
  var del = document.getElementById('stDelivery'); if (del) del.innerHTML = 'MPEG-DASH <small>on-demand, AV1</small>';
  var vc = document.getElementById('stCodec'); if (vc) vc.textContent = PROJECTIONS[chooseProjection(info.projection, 'clip').value].label + ' AV1';

  // hide live-only chrome
  var sp = document.getElementById('statusPanel'); if (sp) sp.hidden = true;
  var g = document.getElementById('gate'); if (g) g.hidden = true;
  var hint = document.getElementById('hint'); if (hint) hint.textContent = 'Drag to look around; use headphones for the spatial audio. The clip loops.';

  // vodBase must be known before the manifest URL is built. brand.json
  // is same-origin and tiny, so the wait is milliseconds; the 1.5 s
  // backstop means a missing or broken brand file can never block VOD
  // (it just falls back to same-origin delivery).
  var started = false;
  function startClip() {
    if (started) return; started = true;
    // Cloudflare Web Analytics beacon, VOD PAGE ONLY and only when the
    // deployment provides its site token in brand.json. Cookieless, no
    // personal data stored, so no consent banner; the script serves
    // ACAO * + CORP cross-origin, so COEP require-corp is satisfied.
    var cfTok = BRAND_DATA && BRAND_DATA.webAnalyticsToken;
    if (cfTok && !document.querySelector('script[data-cf-beacon]')) {
      var cb = document.createElement('script');
      cb.type = 'module';
      cb.src = 'https://static.cloudflareinsights.com/beacon.min.js';
      cb.setAttribute('data-cf-beacon', JSON.stringify({ token: String(cfTok) }));
      document.head.appendChild(cb);
    }
    var clipMpd = vodUrl('/vod-dash/' + clip + '/' + clip + '.mpd');
    // Check the manifest EXISTS before handing it to the player. Without
    // this, a deployment that enabled VOD but never packaged the clips
    // (VOD_ENABLED=1 serves the page; content/vod/dash/ is gitignored and
    // produced by scripts/package-vod-dash.sh) got a player that
    // initialised fine and 404ed every segment - which reads as broken
    // software rather than as missing input. orderFromMpd cannot report
    // it: it maps a failed fetch to the default order and carries on.
    fetch(clipMpd, { method: 'HEAD', cache: 'no-store' })
      .then(function (r) { return r.ok ? r : Promise.reject(r.status); })
      .then(function () {
        // the clip's measured loudness, fetched alongside; the gain it gives
        // is kept until the player's audio exists
        loudnessFromClip(vodUrl('/vod-dash/' + clip + '/loudness.json'));
        return orderFromMpd(clipMpd).then(function (order) {
            // HAND dash.js A URL KEYED TO THE MANIFEST THIS PAGE JUST READ.
            // The page fetches the manifest no-store while dash.js fetches it
            // again through the ordinary HTTP cache, so the two can disagree.
            // Measured 2026-08-28 in real Safari: the page read the current
            // manifest while dash.js was served one cached before the v1.2.0
            // repackage, naming files that now 404 (v_1080x540.mp4,
            // audio_16ch.webm). dash.js logged a single 'No video bytes to
            // push' warning and stopped, so the player span forever and the
            // viewer was told nothing.
            // Manifests now ship Cache-Control no-cache, which stops NEW
            // caches going stale; this is the failsafe for caches already
            // holding a header-less copy, which no server change can reach.
            // The fingerprint changes only when the manifest does, so repeat
            // visits still hit cache, and a query string does not affect how
            // relative segment URLs resolve.
            hoast360.initialize(clipMpd + (LAST_MPD_VER ? '?v=' + LAST_MPD_VER : ''),
                                '/irs/', order,
                                projectionOptions(info.projection, 'clip'));
        });
      })
      .catch(function (status) {
        // fetch rejects with a TypeError on any network-level failure, so
        // `status` is only a number when the server actually answered.
        var detail = typeof status === 'number'
          ? 'HTTP ' + status
          : 'the request did not complete';
        var msg = document.getElementById('gateErrMsg');
        if (msg) msg.textContent = status === 404
          ? 'This clip is not packaged on this deployment yet. The VOD page is enabled, but content/vod/dash/ is empty: run scripts/encode-vod-ladder.sh then scripts/package-vod-dash.sh, or point vodBase at a host that already serves the packaged tree.'
          : 'The clip manifest could not be loaded (' + detail + ').';
        show('gateErr');
      });
    // init() binds #gateRetry and never runs in VOD mode (boot() returns
    // into initVod before it), so the button inside #gateErr was dead on
    // this path. initialize() is not re-entrant, so retry is a reload,
    // the same recovery the live path uses.
    var vodRetry = document.getElementById('gateRetry');
    if (vodRetry) vodRetry.addEventListener('click', function () { location.reload(); });
    wireVodLoop();
    addLoopButton();
    if (info.captions) addCaptions(info.captions);
    showVodDownloads();
    setTimeout(showVodDownloads, 1200);
    setTimeout(showVodDownloads, 3000);
  }
  // The clip is loaded only once the browser is known to play it
  // (playabilityCheck in player.js, the same check as the live page's).
  playabilityCheck().then(function (refused) {
    if (refused) {
      var msg = document.getElementById('gateErrMsg');
      if (msg) msg.textContent = cannotPlayMessage(refused, 'clip');
      ['gateIdle', 'gateWait'].forEach(function (id) { var e = document.getElementById(id); if (e) e.hidden = true; });
      var retryRow = document.getElementById('gateRetry');
      if (retryRow && retryRow.parentNode) retryRow.parentNode.hidden = true;
      var err = document.getElementById('gateErr'); if (err) err.hidden = false;
      if (g) g.hidden = false;
      return;
    }
    if (BRAND_DATA) { startClip(); }
    else {
      BRAND_JSON
        .then(function (b) { if (b) BRAND_DATA = b; })
        .catch(function () {})
        .then(startClip);
      setTimeout(startClip, 1500);
    }
  });
}

// Loop the VOD. HTMLMediaElement.loop is unreliable through videojs-dash's
// managed source, so also drive it on 'ended'. The loop button toggles it.
function wireVodLoop() {
  var v = document.querySelector('#hoast360-player video') || document.querySelector('video');
  if (!v) return setTimeout(wireVodLoop, 400);
  // The element loops, and the 'ended' handler below rewinds through
  // video.js (through the element when there is no player) if it ends
  // anyway; the rewind's seeking/seeked pair is what the audio feed
  // rebuilds from. An iPhone Xs died at the wrap every single time, with
  // everything healthy right up to it: beacon run zn9ool reported
  // readyState 4, the feed running and 59 segments fetched at 108 s, and
  // the page never sent another report. The cause is in the next
  // paragraph.
  //
  // THE ELEMENT'S OWN LOOP, because on iOS it is the only one that works.
  // Rewinding from an 'ended' handler calls play() again, and iOS treats
  // that as a fresh playback request with no user gesture behind it: the
  // clip stopped at the end and waited for a tap, reported on an iPhone
  // Xs. The element's loop never asks, it just continues. Briefly removed
  // on 2026-08-28 on the theory that it raced with the handler below at
  // the wrap; the death at the wrap turned out to be an infinite loop in
  // the audio scheduler, so there was nothing to fix here.
  v.loop = vodLoopOn;
  v.addEventListener('ended', function () {
      if (!vodLoopOn) return;
      try {
          var p = hoast360 && hoast360.videoPlayer;
          if (p) { p.currentTime(0); p.play(); }
          else { v.currentTime = 0; v.play(); }
      } catch (e) { /* leave it ended rather than thrash */ }
  });
}

// Inject a loop toggle into the videojs control bar (before fullscreen).
// Done by DOM so it needs no videojs global; the bundle does not expose one.
function addLoopButton() {
  var p = hoast360.videoPlayer;
  if (!p || !p.controlBar || !p.controlBar.el()) return setTimeout(addLoopButton, 400);
  var cb = p.controlBar.el();
  if (cb.querySelector('.vjs-loop-button')) return;
  var btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'vjs-control vjs-button vjs-loop-button' + (vodLoopOn ? ' vjs-loop-on' : '');
  btn.title = 'Loop';
  btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 2l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg><span class="vjs-control-text">Loop</span>';
  btn.addEventListener('click', function () {
    vodLoopOn = !vodLoopOn;
    var v = document.querySelector('#hoast360-player video');
    if (v) v.loop = vodLoopOn;
    btn.classList.toggle('vjs-loop-on', vodLoopOn);
  });
  var fs = cb.querySelector('.vjs-fullscreen-control');
  if (fs) cb.insertBefore(btn, fs); else cb.appendChild(btn);
}

// Side-load caption/subtitle tracks as native video.js text tracks - the
// reliable path. DASH-embedded WebVTT (a text AdaptationSet) is handled
// inconsistently by videojs-contrib-dash (the CC button appears but the
// text never renders); pointing video.js straight at the .vtt files avoids
// that. The CC button lists them and the first is shown by default.
function addCaptions(caps) {
  var p = hoast360.videoPlayer;
  if (!p || typeof p.addRemoteTextTrack !== 'function') return setTimeout(function () { addCaptions(caps); }, 400);
  if (vodUrl('')) {
    // cross-origin captions: html5.nativeCaptions is false (hoast360.js),
    // so there is no <track> element; video.js fetches each caption file
    // with XHR, CORS when cross-origin, and logs a failed fetch. The
    // <video-js> element already carries crossorigin="anonymous" in the
    // markup. The segments go through dash.js XHR and are unaffected
    var v = document.querySelector('#hoast360-player video') || document.querySelector('video');
    if (v) v.setAttribute('crossorigin', 'anonymous');
  }
  caps.forEach(function (c, i) {
    var el = p.addRemoteTextTrack({ kind: 'captions', src: vodUrl(c.src), srclang: c.lang, label: c.label, 'default': i === 0 }, true);
    if (i === 0 && el && el.track) el.track.mode = 'showing';
  });
}
