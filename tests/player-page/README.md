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

[live_shows_sim.mjs](live_shows_sim.mjs) runs [live.js](../../services/hoast-player/js/live.js) in node on a simulated clock, against a simulated `/api/live`, a simulated video element and stand-ins for dash.js and the player library. Its scenarios replay sequences measured on the local stack.

- The element fires `timeupdate` while it plays, `seeking` and `seeked` when its position is set, and `emptied` then `loadedmetadata` for a new source. As measured in Chrome and Safari, it fires one `emptied` for each in-place attach and none for its first source.
- The dash.js stand-in gives a DVR window for the show it reads and crosses into the next show as dash.js 4.7.4 does: from past the window's end to its end less the live delay, or to its start. It names the next show 7 to 11 s before the picture gets there, as measured over 15 crossings.
- The player-library stand-in runs the same watchdogs as hoast360.js. It re-attaches in place 2 s after an `emptied` that leaves the element at readyState 0 with nothing buffered (once, until the clock moves or the page attaches). It reloads when two 15 s checks in a row find the element that way, and after 60 s without a clock change unless the element has ended or the page holds the stall. A pause, including the one the element fires at its end, silences both until the next play.
- Every scenario runs at four poll phases, with the page's 10 s polls moved by 0, 2.5, 5 and 7.5 s (`--phase=N` runs one), so no scenario passes only because of when a poll fell.

What the scenarios check, by topic:

**Naming the show.** A joined show is named after the sender `/api/live` reported while that show was on air, not after whoever is on air at the join. A page that opens during a takeover names its show by `/api/live`'s `show_by`.

**Ending a show.**
- A show that keeps playing after a join is not ended. When the element stands still on the show on air, the page rejoins it in place with no panel.
- Under PACKAGER=ffmpeg the page treats the next show as its own only at the seek that crosses into it, and records that seek in `window.liveEvents`. A picture that stops at the end of the old show gets that show's end panel, also after jumping back inside it. A crossing that lands late still counts.
- The page takes the next show at the crossing even when no poll has reported it yet, at any poll phase and with a lead longer than any measured. If it misses a crossing anyway, it takes dash.js's show once the picture has played 20 s after a poll found dash.js naming it (`live: late adoption`).
- Under PACKAGER=ffmpeg, a picture that crossed into a guest's show at the start of its DVR window and ends before a poll reported the guest's loss shows no panel from the earlier answer, which called the show on air, and the slate from an immediate poll. If that poll fails, it shows the panel the last answer decides, then the slate once `/api/live` answers.
- A guest that stops on purpose: once its show has ended, the playing page shows the held panel a new visitor sees, and joins the demo loop after the grace.

**A sender who lost the connection.**
- Through an owner's reconnect window the page shows only the reconnect slate, and the Broadcast badge says "reconnecting · owner". The end panel comes at the first poll after the window runs out.
- A sender back in the same show with another projection reloads the page. With the same projection the page rejoins in place and keeps the slate until the picture moves.
- A rejoin under the slate is treated as a start: with a start of 12, 25 or 40 s the page rejoins once and plays when the picture moves. The player's stall watchdog is released at that rejoin, and a picture that plays and then stops again is rejoined.
- In Safari under PACKAGER=gpac the picture can jump back during a reconnect window and replay what it showed. The slate stays over it, and the sender's return is met by the rejoin.
- Under PACKAGER=gpac a page that plays close to the live edge stands at the gap a 10 s loss leaves until dash.js jumps it, 21 to 24 s as measured. The page does not rejoin while a rejoin would start behind the picture, which would replay what it showed. If dash.js's jump never comes, the page rejoins once the rejoin would start past the picture, before the player's 60 s reload.
- Under PACKAGER=ffmpeg a lost SRT connection ends the show at once. The playing page and a visitor arriving then both see the slate, and a guest's show that dash.js joined by itself ends as a stream's, not as the demo loop's. A guest or owner who comes back gets "Starting the stream", before or after the picture reached the end.

**Slow and failed starts.**
- A source the page attached itself (a join or a rejoin) is waited for: with a start of 3, 12, 25 or 40 s the page joins once and plays when the picture starts, including when hoast360 re-attaches it for lack of metadata after 2 s. As a last resort the player reloads a join that never gets metadata after 15 to 30 s, and a picture that stands still while `/api/live` does not answer after 60 to 75 s.
- A source dash.js opens by itself to recover from a decode error, and that does not play (measured at the end of the next show's DVR window under PACKAGER=ffmpeg, at the old show's position under gpac), gets after 8 s what a visitor arriving then sees: "Starting the stream" until the show on air is ready, then a join in place. With hoast360's dash.js patch the recovery plays inside the next show's window and the page takes that show with no panel. If such a source starts after all, the panel goes at the next poll. A paused source is left alone. A recovery that comes after the page's join but before its picture played is checked like any source the page did not attach, and one that has data but never plays is rejoined by the still-picture rule.
- When the next show's manifest cannot be read, the join goes ahead in place: a fetch that never answers gives up after 10 s, and on a first-order show an unknown order keeps the order the page plays. A next show of a different order still reloads the page.

**What the panels say.**
- "Starting the stream" counts down for the show on air, so a page that has been waiting and a visitor who just opened read the same seconds.
- After 150 s without a ready show, both say the stream is taking much longer than usual, until a show is ready, the stream goes idle or another show comes on air.
- A single read of `currentTime` 0 with no seek before it (Safari, now and then) changes nothing: no slate over a playing picture, none taken off a frozen one, no crossing undone.
- An `/api/live` answer that arrives after a newer one is dropped, so a slow answer from before an owner's return cannot put the reconnect badge back.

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
