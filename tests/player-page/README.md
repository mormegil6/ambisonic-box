# Player page: its scripts' cache keys, who it turns away, its order and its security headers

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
- the real VOD and live init segments give 16 channels, when this checkout has them.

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
