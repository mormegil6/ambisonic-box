# Player page: its scripts' cache keys, who it turns away, its order, how it follows shows and its security headers

The player page ([services/hoast-player/index.html](../../services/hoast-player/index.html)) loads its own code from [services/hoast-player/js/](../../services/hoast-player/js/), in the order [shared.js](../../services/hoast-player/js/shared.js) describes. nginx serves that folder with no Cache-Control, so a browser may keep an old copy of a script without asking. The `?v=` on each `<script src="/js/...">` is what makes it fetch a changed file: the first 8 hex digits of the file's sha256 (`shasum -a 256 services/hoast-player/js/live.js | cut -c1-8`, or `sha256sum` on Linux). This test fails when a key no longer matches its file.

```bash
python3 tests/player-page/test_script_keys.py
```

It checks that:

- every `/js/` script the page loads carries a `?v=` key, and the key matches the file's sha256; a failure prints the key to set;
- every file in `services/hoast-player/js/` is loaded by the page, once;
- the image's Dockerfile copies the folder to `/usr/share/nginx/html/js/`.

The player bundle's own key (`/dist/hoast360.bundle.js?v=`, an md5) is checked by the player-key job in [.github/workflows/hygiene.yml](../../.github/workflows/hygiene.yml), which runs this test too.

## Which browsers the page turns away

Before Start, the page asks whether this browser can play the stream at all, so a visitor who never could is told at once instead of after the server has spent 45 s starting it. The answer comes from the player's own Opus decode probe, and the rule is the one the player applies: a failed probe is a dead end in Chromium (unless `?wasmaudio`) and with `?legacyaudio`; every other browser, Safari on macOS and iOS included, plays the sound through the player's WASM Opus decoder.

```bash
python3 tests/player-page/test_playability.py
```

It checks that:

- the rule (`cannotPlayHere` in [player.js](../../services/hoast-player/js/player.js), run in node) gives the expected answer for Chrome, Edge, Safari, Chrome on iOS and Firefox, with and without `?wasmaudio` and `?legacyaudio`;
- live.js and vod.js do not read `hoast360.opusSupport`, which stays true until the player is initialised and so never turned anyone away;
- the player library still decides the audio route with the conditions the rule mirrors (skipped when the `hoast360` submodule is not checked out).

The player-key job in [.github/workflows/hygiene.yml](../../.github/workflows/hygiene.yml) runs it with the submodule checked out.

## Which ambisonic order the page asks the player for

The player needs the ambisonic order before it starts, to build its decoder. The page reads it from the channel count in the Opus stream's own header, in the init segment of the manifest's Opus set (`dOps` in fMP4, `OpusHead` in WebM; for a whole-file WebM set, only the header's byte range), and falls back to the set's `AudioChannelConfiguration` only when that header cannot be read. The manifest's value is not reliable: FFmpeg writes a plain count under a scheme that expects a layout code ([FFmpeg #26837](https://code.ffmpeg.org/FFmpeg/FFmpeg/issues/26837)), and a proposed fix would drop the element for 16 channels.

```bash
python3 tests/player-page/test_hoa_order.py
```

It runs `orderFromMpd` from [player.js](../../services/hoast-player/js/player.js) in node against a local HTTP server and checks that:

- the header's count wins when the manifest says something else;
- a manifest with no `AudioChannelConfiguration` still gives 3rd order for a 16-channel stream;
- a missing init segment falls back to the manifest's count;
- the stereo keep-alive set's `value="2"` is never read;
- a whole-file WebM set is read from its header's byte range, and only that much is used when the server ignores `Range`;
- the real VOD and live init segments give 16 channels, when this checkout has them;
- a manifest that cannot be read (it does not load, or names no count and its header does not load) gives order 3, or the caller's own value for an unknown order: the live page's join passes `null` and then keeps the order it plays, since a reload would read the order the same way;
- a fetch that never answers gives up after `ORDER_FETCH_MS` (10 s; the test sets 1 s) with that value, where the caller used to wait for good.

## How the live page follows shows

A show is what one sender sends from its start to its end (the demo loop, an owner, a guest). The live page plays about 30 s behind the server, so what it shows is decided by the show it plays as much as by what `/api/live` says now: which sender's show it plays, when that show has ended, what comes next, and what to say while a sender whose connection was lost may still come back.

```bash
python3 tests/player-page/test_live_shows.py
node tests/player-page/live_shows_sim.mjs --log     # what each simulated page showed, second by second
```

[live_shows_sim.mjs](live_shows_sim.mjs) loads [live.js](../../services/hoast-player/js/live.js) in node against a simulated `/api/live`, a simulated video element and a stand-in for the player library, on a simulated clock. The element fires `timeupdate` while it plays, `seeking` and `seeked` when its position is set, and `emptied` for a new source followed by `loadedmetadata`, as a browser does (one `emptied` for each in-place attach and none for the element's first source, as measured in Chrome and Safari), and the stand-in for dash.js gives a DVR window for the show it reads and crosses into the next show the way dash.js 4.7.4 does (from past the window's end to its end less the live delay, or its start). The stand-in for the player library runs the player's own watchdogs as [hoast360.js](../../hoast360/hoast360.js) does: a re-attach in place 2 s after an `emptied` that leaves the element at readyState 0 with nothing buffered (once, until the clock moves again or the page attaches), a reload when two of its 15 s checks in a row find the element so, and a reload after 60 s with no change of the clock unless the element has ended or the page holds the stall; a pause, and the one the element fires as it ends, silences both until the next play. Every scenario runs at four poll phases (the page's 10 s polls moved by 0, 2.5, 5 and 7.5 s; `--phase=N` runs one), so none passes only because a poll happened to fall at a given moment. Its scenarios are sequences measured on the local stack, and it checks that:

- a show the page joins is named by the sender `/api/live` named while that show was on air, not by whoever is on air when the page joins it (an owner back on air while the page joins the demo loop's show), and a page that opens in the seconds of a takeover names the show it plays by `/api/live`'s `show_by`, not by the new sender;
- the page does not end a show that plays on after a join, and does not end the show on air when its element stands still: it rejoins that show in place, with no panel;
- through an owner's reconnect window the page shows only the reconnect slate, never the end panel, "The demo loop starts in a moment." or the idle screen, and the Broadcast badge says "reconnecting · owner";
- the end panel comes at the first poll after the window runs out under the slate;
- a sender back in the same show with another projection reloads the page, and with the same projection the page rejoins in place and keeps the slate until the picture moves;
- a picture that goes back inside the show during a reconnect window and plays what it already showed (measured in Safari under PACKAGER=gpac) keeps the slate over it, and the sender's return is met by the rejoin, not taken for the picture moving again;
- a single read of `currentTime` 0 with no seek before it (Safari, now and then) moves nothing: it puts no slate over a picture that plays, takes none off a frozen one, and does not undo a crossing;
- under PACKAGER=ffmpeg, where a lost SRT connection ends the show at once, a playing page and a visitor arriving then both read the slate, and a guest's show that dash.js joined by itself ends as a stream's, not the demo loop's. dash.js names the next show 7 to 11 s before the picture gets there (simulated as measured): the page takes it for the show it plays only at the seek that crosses into it, which it records with where the picture came from and went (`window.liveEvents`), so a picture that stands at the end of the old show gets that show's end panel, and so does one that went back inside the old show first, also when that jump lands near the new show's start or its DVR window's start; a crossing that lands late stands. A lost guest who comes back gets "Starting the stream" on the playing page, as a visitor arriving then does, whether the guest is back before or after the page's picture reached the end, and so does a page whose owner, lost under ffmpeg (no reconnect window there), is back before the demo loop came up;
- under PACKAGER=ffmpeg the page takes the next show at the crossing seek also when no poll has reported it yet (dash.js names it 7.0 to 10.9 s before the crossing, measured over 15 crossings, and the page polls every 10 s, so at any poll phase), also when the lead is longer than any measured; a source hoast360 attaches again by itself (its in-place recovery) plays the show dash.js reads, and the page takes that show at the source's first position; when the page has missed a crossing anyway, it takes dash.js's show once the picture has played 20 s since a poll found dash.js naming it (`live: late adoption`);
- a new source dash.js opens by itself to recover from a decode error that stands without playing (measured: under PACKAGER=ffmpeg at the end of the next show's DVR window, under gpac at the old show's position) gets, 8 s after it was attached, what a visitor arriving then is shown, "Starting the stream" while the show on air is not ready, and the page joins that show in place once it is; with hoast360's dash.js patch the recovery resumes inside the next show's window and plays, and the page takes that show at the new source with no panel; when such a source starts after all, the panel goes at the next poll and the page joins nothing; a paused new source is left alone;
- a source the page attached itself (its join of the next show, its rejoin) is a start however slow: with a start of 3, 12, 25 or 40 s the page joins once and the picture plays once it has started, where the stuck-source check joined again 8 s after the attach and threw the load away, and so it is when hoast360 attaches it again because it has no metadata 2 s after the join, which restarts the load once; a join that never gets metadata is reloaded by the player 15 to 30 s later, and a picture that stands still while `/api/live` does not answer is reloaded by the player 60 to 75 s after it stopped, the last resorts the page's comments name; a recovery from a decode error that comes after the page's join but before its picture has played is checked as any source the page did not attach, and one with data that never plays is rejoined by the still-picture rule;
- the join of the next show goes ahead in place when its manifest cannot be read: a fetch that never answers gives up after 10 s, where the page waited for good on "The demo loop starts in a moment.", and on a first-order show an unknown order keeps the first order the page plays, where one failed fetch reloaded the page; a next show of another order than the page plays still reloads it;
- a sender back in the same show whose picture the page rejoins under the slate is a start too: with a start of 12, 25 or 40 s the page rejoins once, keeps the slate until the picture moves and then plays the sender's show, where it rejoined every 15 s and threw away every start longer than that; the player's stall watchdog is released at that rejoin, as the last resort for a start that never comes, and a picture that played after the rejoin and stood still again is rejoined;
- under PACKAGER=ffmpeg, a picture that crossed into a guest's show at the start of its DVR window and ends before a poll has reported the guest's loss shows no panel from the answer before the end (it called the show on air), and the slate from the poll the page makes at once, as a visitor arriving is shown; when that poll fails, the panel the last answer decides shows at once, and the slate once `/api/live` answers;
- "Starting the stream" counts down for the show on air: a page that showed the panel while the ended show was still on air and a visitor who opens once the next show is on air read the same seconds; after 150 s of waiting for a show that never becomes ready, the visitor and the page that played the last show both say the stream is taking much longer than usual, and that stays until a show is ready, the stream goes idle or another show is on air (the visitor's panel turned back into the countdown 3 s later, and the playing page had no limit);
- an answer from `/api/live` that comes after a newer one is dropped: a slow answer from before an owner's return puts no reconnect badge back over the playing picture;
- a guest that stops on purpose: the playing page, once its show has ended, says what a new visitor is told (the held panel), and joins the demo loop after the grace.

## The pages' security headers

The pages (`/`, `/vod/`, `/check/`) carry a Content Security Policy that [16-page-headers.sh](../../services/hoast-player/16-page-headers.sh) writes from `brand.json` when the container starts, and every response carries [security-headers.conf](../../services/hoast-player/security-headers.conf) ([docs/DEPLOYMENT.md](../../docs/DEPLOYMENT.md#security-headers-on-the-player) has what each header does).

```bash
python3 tests/player-page/test_security_headers.py
```

It checks that:

- every nginx location that sets a header of its own includes `security-headers.conf`, since nginx does not pass `add_header` down into such a location, and the page locations include `page-headers.conf`;
- the pages hold no inline script, no `on...` attribute and no `javascript:` URL, and their scripts evaluate no strings;
- the script writes the expected policy with and without `vodBase` and `webAnalyticsToken`, and leaves out a value that is not a plain http(s) URL (skipped without `jq`);
- the image installs `jq` and copies both files where nginx reads them.
