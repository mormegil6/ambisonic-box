// The HOAST360 player and what both pages feed it: the projection, the
// ambisonic order read from the manifest, and the console helpers that
// point the view. Needs the bundle, which loads just before this file; if
// the bundle failed, the first line throws and stops the rest of this file.
var hoast360 = new HOAST360();
// The player is a window onto the sphere, not onto the frame, so its
// box keeps one shape, 2:1, whatever the frame's shape. Left to
// vjs-fluid it follows the frame, and a square frame (180-2d, 360-3d)
// made the player as tall as it is wide.
hoast360.videoPlayer.aspectRatio('2:1');

// Whether this browser can play the stream at all, asked before Start so a
// visitor who never could is told at once instead of after a 45 s server
// start. The HOAST360 constructor starts a real decode probe
// (hoast360._opusProbe) but copies its answer to hoast360.opusSupport only
// inside initialize(), so the page waits for the probe itself. A failed
// probe is a dead end only where initialize() also gives up: in Chromium
// (which plays the audio with its own decoder unless ?wasmaudio) and with
// ?legacyaudio. Every other browser, Safari on macOS and iOS included, plays
// the sound through the player's WASM Opus decoder and never needs the
// platform's. cannotPlayHere is that rule, on its own so a test can run it
// (tests/player-page/test_playability.py).
function cannotPlayHere(probe, userAgent, search) {
    if (!probe || probe.ok) return false;
    var qp = new URLSearchParams(search);
    if (qp.has('legacyaudio')) return true;
    return /Chrome\//.test(userAgent) && !qp.has('wasmaudio');
}
// Resolves to null when the stream can play here, or to the probe's answer
// ({ ok, stereo, diagnosis }) when it cannot.
function playabilityCheck() {
    var p = hoast360._opusProbe;
    if (!p || typeof p.then !== 'function') return Promise.resolve(null);
    return p.then(function (r) {
        return cannotPlayHere(r, navigator.userAgent, location.search) ? r : null;
    }, function () { return null; });
}
// What to tell a visitor playabilityCheck() turned away. `what` is 'stream'
// or 'clip'.
function cannotPlayMessage(probe, what) {
    if (probe && probe.diagnosis === 'multichannel-only-failure')
        return 'This browser decodes stereo Opus audio but not the multichannel Opus the ' + what
            + ' carries. Updating the browser fixes this; Firefox and Safari also play it.';
    return 'This browser cannot decode the Opus audio the ' + what
        + ' carries. Use a current Firefox, Chrome, Edge or Safari.';
}

// ?audioDelay=<ms> delays the sound against the picture (negative:
// earlier), at most 250 ms either way. It is in no menu: it is for
// measuring a screen (the photodiode rig) and for the operator trying
// a value. Screens show the picture after the sound reaches the ear,
// by 0 to 80 ms in what has been measured (studies/av-offset,
// RESULTS.md Part 2). Where the <video> element plays the sound
// itself (Firefox) it does nothing.
(function () {
    var q = new URLSearchParams(location.search).get('audioDelay');
    if (q === null || q.trim() === '' || typeof hoast360.setAudioDelay !== 'function') return;
    var ms = Number(q);
    if (!isFinite(ms)) { console.warn('audioDelay=' + q + ' is not a number of milliseconds; ignored'); return; }
    console.info('sound delayed by ' + Math.round(hoast360.setAudioDelay(ms / 1000) * 1000) + ' ms (audioDelay)');
})();

// Ambisonic order from the manifest: the pipeline is order-flexible
// (Earshot's transcode carries any channel count into mapping_family
// 255 Opus), so the renderer order comes from the stream, not from a
// hardcoded constant. (o+1)^2 channels -> order o; anything else
// falls back to 3rd order, the stack's canonical configuration.
// Fingerprint of the manifest this page verified, used to key the URL
// handed to the player. Spent at the VOD page's initialize() call
// (vod.js), where the reason it exists is written out.
var LAST_MPD_VER = '';
function mpdFingerprint(t) {
    var h = 5381, i = t.length;
    while (i) h = (h * 33 ^ t.charCodeAt(--i)) >>> 0;
    return h.toString(36);
}

// ---- projection --------------------------------------------------
// How the picture is laid out. The stream itself cannot say, so the
// SENDER declares it in the link they push to (`,projection=180-3d`
// after the name: the SRT streamid, the RTMP stream key) and the box
// passes it on in /api/live; a VOD clip carries it in
// CLIPS. The keys are the box's names (telemetry's PROJECTIONS, the
// gateway's), `player` is what hoast360.initialize() calls the same
// thing.
var PROJECTIONS = {
    '360-2d': { player: '360',    label: '360\u00b0',    shape: 'equirectangular' },
    '360-3d': { player: '360_TB', label: '360\u00b0 3D', shape: 'equirectangular, left eye on top and right eye below' },
    '180-2d': { player: '180',    label: '180\u00b0',    shape: 'half sphere' },
    '180-3d': { player: '180_LR', label: '180\u00b0 3D', shape: 'half sphere, left and right eye side by side' }
};
// Plain 360 and 180 are read as 360-2d and 180-2d, as the box reads
// them: they were the names of the flat pictures up to v1.4.0, and
// links and bookmarks still carry them.
var PROJECTION_ALIASES = { '360': '360-2d', '180': '180-2d' };

// The PROJECTIONS key for a value as written (any case, spaces around
// it, an alias), or null when it is not one.
function projectionKey(v) {
    if (typeof v !== 'string') return null;
    var k = v.trim().toLowerCase();
    if (Object.prototype.hasOwnProperty.call(PROJECTION_ALIASES, k)) k = PROJECTION_ALIASES[k];
    return Object.prototype.hasOwnProperty.call(PROJECTIONS, k) ? k : null;
}

// Which projection to play, and on whose word: `by` is 'sender' or
// 'clip' (the source passed in), 'viewer', or 'default' when nobody
// said and 360-2d is assumed. ?projection= in this page's own address
// outranks the declared one - it is how a viewer corrects a sender who
// declared nothing, or the wrong thing. An unknown value there is not
// guessed at: it is ignored and named in the notice.
function chooseProjection(declared, source) {
    var out = { value: '360-2d', by: 'default', ignored: null };
    var d = projectionKey(declared);
    if (d) { out.value = d; out.by = source; }
    var q = new URLSearchParams(location.search).get('projection');
    if (q !== null && q !== '') {
        var k = projectionKey(q);
        if (k) { out.value = k; out.by = 'viewer'; }
        else out.ignored = q.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 24);
    }
    return out;
}

// Say what is being shown, where the page already describes the video:
// the kicker above the title, the line under it and the Video tile.
function showProjection(pr) {
    var P = PROJECTIONS[pr.value];
    var kp = document.getElementById('kickerProj'); if (kp) kp.textContent = P.label;
    var hp = document.getElementById('heroProj'); if (hp) hp.textContent = P.label;
    var vc = document.getElementById('stCodec');
    if (vc) vc.textContent = vc.textContent.replace(/^(360|180)\u00b0( 3D)?/, P.label);
    var sm = document.getElementById('stProj');
    if (sm) sm.textContent = P.shape + (
        pr.by === 'sender' ? ', as declared by the sender' :
        pr.by === 'clip'   ? ', as set for this clip' :
        pr.by === 'viewer' ? ', as set in this page\u2019s address' : '');
}

// The one notice box. Reasons in order of what the viewer most needs:
// a projection that changed under a running player (only a reload
// fixes that; initialize() is not re-entrant), a picture whose shape
// contradicts the projection in use, what the box said about the
// sender's declaration, and an unknown ?projection= on this page.
function renderProjNotice() {
    var box = document.getElementById('projNotice');
    if (!box) return;
    var pr = window.__PROJ__, live = window.__LAST_P__, text = '', reload = false;
    var vod = MODE === 'vod';
    var shape = window.__PROJ_SHAPE__;
    if (pr && pr.by !== 'viewer' && !vod && live && live.ready) {
        var now = projectionKey(live.projection) || '360-2d';
        if (now !== pr.value) {
            text = 'The stream is now sent as ' + PROJECTIONS[now].label
                 + ', and this page is still showing it as ' + PROJECTIONS[pr.value].label
                 + '. Reload the page to see it correctly.';
            reload = true;
        }
    }
    // The same rule as the SRT gateway's check_frame_shape: 360-2d and
    // 180-3d make a 2:1 frame, 360-3d and 180-2d a square one, and a
    // frame of any other shape is not judged.
    var fits = null;
    if (!text && pr && shape) {
        var ratio = shape.w / shape.h, square = pr.value === '360-3d' || pr.value === '180-2d';
        if (!square && Math.abs(ratio - 1) < 0.05) fits = ['square', '360-3d', '180-2d'];
        else if (square && Math.abs(ratio - 2) < 0.1) fits = ['twice as wide as it is high', '360-2d', '180-3d'];
    }
    if (fits) {
        text = 'The picture is ' + fits[0] + ' (' + shape.w + '\u00d7' + shape.h + '), which fits '
             + PROJECTIONS[fits[1]].label + ' or ' + PROJECTIONS[fits[2]].label
             + ', but it is being shown as ' + PROJECTIONS[pr.value].label + (
                pr.by === 'default' ? ' because nothing else was declared' :
                pr.by === 'viewer'  ? ' because this page\u2019s address says so' :
                pr.by === 'clip'    ? ' because the clip is set that way' :
                                      ' because the sender declared that')
             + '. To view it as one of those, add ?projection=' + fits[1] + ' or ?projection='
             + fits[2] + ' to this page\u2019s address.';
    }
    if (!text && !vod && live && live.projection_notice)
        text = String(live.projection_notice);
    if (!text && pr && pr.ignored !== null)
        text = '\u201c?projection=' + pr.ignored + '\u201d in this page\u2019s address is not a known '
             + 'projection, so it was ignored. Known values: 360-2d, 360-3d, 180-2d, 180-3d.';
    if (!text) { box.hidden = true; return; }
    document.getElementById('projNoticeText').textContent = text;
    document.getElementById('projNoticeReloadRow').hidden = !reload;
    var rb = document.getElementById('projNoticeReload');
    if (rb && !rb.dataset.bound) {
        rb.dataset.bound = '1';
        rb.addEventListener('click', function () { location.reload(); });
    }
    box.hidden = false;
}

// Read the picture's size once the player has one. The element is
// created by initialize(), and the size arrives with the first
// segment, so this looks for both for a while and then gives up
// quietly: the check is a courtesy, not a gate.
function watchFrameShape() {
    var tries = 0;
    var t = setInterval(function () {
        var v = document.querySelector('#hoast360-player video') || document.querySelector('video');
        if (v && v.videoWidth > 0 && v.videoHeight > 0) {
            clearInterval(t);
            window.__PROJ_SHAPE__ = { w: v.videoWidth, h: v.videoHeight };
            renderProjNotice();
        } else if (++tries > 240) clearInterval(t);
    }, 500);
}

// The options initialize() takes for the chosen projection, with the
// page's own state set on the way: every route into the player (live,
// VOD) goes through here.
function projectionOptions(declared, source) {
    var pr = window.__PROJ__ = chooseProjection(declared, source);
    showProjection(pr);
    renderProjNotice();
    watchFrameShape();
    return { projection: PROJECTIONS[pr.value].player };
}

function orderFromMpd(url) {
    return fetch(url, { cache: 'no-store' })
        .then(function (r) { return r.ok ? r.text() : ''; })
        .then(function (t) {
            LAST_MPD_VER = t ? mpdFingerprint(t) : '';
            // The silent stereo AAC keep-alive set also carries an
            // AudioChannelConfiguration, value="2". Only the Opus set
            // describes the ambisonic order, so read it from there and
            // never from whichever set the muxer emitted first: on a
            // 4-channel first-order stream a value="2" match falls
            // through to order 3 and builds a 16-convolver graph for a
            // 4-channel feed.
            var ch = 0;
            t.split(/(?=<AdaptationSet)/).forEach(function (blk) {
                if (!/codecs="opus"/i.test(blk)) return;
                var mm = blk.match(/audio_channel_configuration[^>]*value="(\d+)"/i)
                      || blk.match(/AudioChannelConfiguration[^>]*value="(\d+)"/);
                var n = mm ? parseInt(mm[1], 10) : 0;
                if (n > ch) ch = n;
            });
            if (!ch) ch = 16;
            var order = { 4: 1, 9: 2, 16: 3, 25: 4 }[ch];
            if (!order) order = 3;
            if (window.console) console.log('HOA order', order, '(' + ch + ' ch) from manifest');
            document.documentElement.setAttribute('data-hoa-order', order + ':' + ch);
            return order;
        })
        .catch(function () { return 3; });
}

// ---- view bearing helpers (console) --------------------------------
// hoastBearing()      -> {az, el} of the current view, in the SAME
//                        convention printed on each wall of the test
//                        card (az 0 front, +90 left; el +90 up).
// hoastLook(az, el)   -> point the view there.
//
// Derived from the scene graph rather than guessed: three's
// SphereGeometry lays u=0 on local -X and u=0.25 on local +Z, and the
// movie sphere is turned -90 deg about Y with scale.x = -1, which makes
// local (x, y, z) equal ambisonic (front, up, left). Driving the orbit
// controls (not the camera) keeps the "change" event firing, so the
// ambisonic field turns with the picture exactly as it does on a drag.
//
// If az comes out mirrored on your build, set window.HOAST_AZ_SIGN = -1.
window.HOAST_AZ_SIGN = window.HOAST_AZ_SIGN || 1;
function hoastXR() {
  var p = window.hoast360 && hoast360.videoPlayer;
  return (p && typeof p.xr === 'function') ? p.xr() : null;
}
// Rotate a vector by a quaternion, and by its inverse. Done by hand
// because THREE is bundled by webpack and is not a global here.
function qRot(v, q, inverse) {
  var qx = q.x, qy = q.y, qz = q.z, qw = q.w;
  if (inverse) { qx = -qx; qy = -qy; qz = -qz; }
  var x = v[0], y = v[1], z = v[2];
  var ix =  qw * x + qy * z - qz * y,
      iy =  qw * y + qz * x - qx * z,
      iz =  qw * z + qx * y - qy * x,
      iw = -qx * x - qy * y - qz * z;
  return [ix * qw + iw * -qx + iy * -qz - iz * -qy,
          iy * qw + iw * -qy + iz * -qx - ix * -qz,
          iz * qw + iw * -qz + ix * -qy - iy * -qx];
}
window.hoastBearing = function () {
  var xr = hoastXR();
  if (!xr || !xr.camera || !xr.movieScreen) return null;
  var d = qRot([0, 0, -1], xr.camera.quaternion, false);   // camera looks down -Z
  d = qRot(d, xr.movieScreen.quaternion, true);            // into sphere-local
  d[0] *= -1;                                              // undo scale.x = -1
  var az = Math.atan2(d[2], d[0]) * 180 / Math.PI * window.HOAST_AZ_SIGN;
  var el = Math.asin(Math.max(-1, Math.min(1, d[1]))) * 180 / Math.PI;
  return { az: +az.toFixed(1), el: +el.toFixed(1) };
};
window.hoastLook = function (azDeg, elDeg) {
  var xr = hoastXR();
  var orbit = xr && xr.controls3d && xr.controls3d.orbit;
  if (!orbit) return 'player not ready';
  azDeg = azDeg || 0; elDeg = Math.max(-89.9, Math.min(89.9, elDeg || 0));
  // converge on the target: robust to whichever sign the orbit uses
  for (var i = 0; i < 40; i++) {
    var b = window.hoastBearing(); if (!b) break;
    var dAz = ((azDeg - b.az + 540) % 360) - 180, dEl = elDeg - b.el;
    if (Math.abs(dAz) < 0.15 && Math.abs(dEl) < 0.15) break;
    var before = b.az;
    orbit.rotateLeft(dAz * Math.PI / 180); orbit.rotateUp(-dEl * Math.PI / 180);
    orbit.update();
    var after = window.hoastBearing();
    if (i === 0 && after && Math.abs(((azDeg - after.az + 540) % 360) - 180) > Math.abs(dAz)) {
      // first step moved away: the orbit turns the other way, so invert
      orbit.rotateLeft(-2 * dAz * Math.PI / 180); orbit.update();
    }
    if (after && before === after.az && Math.abs(dEl) < 0.15) break;
  }
  return window.hoastBearing();
};
