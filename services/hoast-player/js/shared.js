// What the player page's scripts share. index.html loads them as classic
// scripts, in this order, from one place after the footer:
//
//   shared.js   this file: the page mode, the shared answers, the badge words
//   notices.js  the Privacy notice and the guest panels (EN/PL)
//   brand.js    applies the deployment's /brand.json
//   /dist/hoast360.bundle.js
//   player.js   the HOAST360 player, the projection, the manifest's order
//   live.js     the live page: readiness gate, badge, start button
//   vod.js      the VOD page: clips, loop, captions, downloads
//   status.js   the Server status panel, from status.json
//   page.js     boot() at window load, theme, outside links, ?dbg
//
// The first three need nothing from the player bundle and come before it, so
// the Privacy notice and the guest panels still work when the bundle fails to
// load or throws. Each later file only defines functions or starts work that
// the files before it make possible; nothing here waits on a file that comes
// after it, except through a typeof guard written where the call is.
// Top-level var and function names are globals shared between the files, as
// they were between the inline blocks these files came from.

// Unified page: this one document serves the live stream (/) and the
// on-demand test clips (/vod/). Mode comes from the URL path; the header
// title/subtitle and the player middle switch, while About, tiles,
// Reference, footer, nav and theme are shared. The live gate/start/status
// logic runs in live mode only (gated in boot() and in the status poll).
var MODE = /^\/vod\/?$/.test(location.pathname) ? 'vod' : 'live';

// The page's /brand.json, once brand.js has it (null until then, and on a
// deployment without one). Declared here, before anything can assign it:
// declared in a later block, as it used to be, its `= null` wiped a value
// the brand callback had already stored when that callback ran first.
var BRAND_DATA = null;

// The two answers several parts of the page need, each asked for ONCE and
// shared as a promise. They used to be fetched separately by each reader
// (/api/live twice as every page loaded, /brand.json up to five times on
// the VOD page), and the readers could disagree about what the server said.
//
// LIVE_AT_START: /api/live as it answered when the page loaded. The Privacy
// notice reads its numbers from it, the VOD page its build version, and the
// live page's first readiness poll uses it instead of asking again; later
// polls ask afresh. Rejects when telemetry does not answer or answers with
// something that is not JSON, and every reader has its own catch.
var LIVE_AT_START = fetch('/api/live', { cache: 'no-store' })
    .then(function (r) { return r.json(); });
// BRAND_JSON: the parsed /brand.json, or null when the deployment has none
// (a 404 on a generic stack). Rejects only on a network failure or a file
// that is not JSON.
var BRAND_JSON = fetch('/brand.json', { cache: 'no-store' })
    .then(function (r) { return r.ok ? r.json() : null; });
// Each reader attaches its own catch, some only at onload; these keep a
// failure from being reported as an unhandled rejection before they do.
LIVE_AT_START.catch(function () {});
BRAND_JSON.catch(function () {});

// The Broadcast badge in Server status and the dot beside the panel's title:
// the one place their words are decided. Two paths set them, /api/live
// (setBadge in live.js) and, on a stack whose /api/live never answered,
// status.json (status.js), and they used to word the same states
// differently ('starting'/'idle' against 'connecting'/'offline'). ready: the
// stream can be played now; starting: a source is publishing or being
// started but is not ready yet; who: whose stream it is ('owner', 'guest',
// 'demo', see sourceLabel in live.js), or '' when nobody can be named;
// word, when given, is said instead of 'starting' or 'idle' ('reconnecting'
// while a lost sender's show waits for it to come back).
function setBroadcastBadge(ready, starting, who, word) {
    var badge = document.getElementById('stLive'), dot = document.getElementById('stDot');
    if (badge) {
        badge.textContent = (ready ? 'LIVE' : (word || (starting ? 'starting' : 'idle')))
                          + (who ? ' \u00b7 ' + who : '');
        badge.className = 'stat-badge ' + (ready ? 'sb-live' : 'sb-off');
    }
    if (dot) {
        dot.style.background = ready
            ? getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()
            : '#b9bfc7';
    }
}
