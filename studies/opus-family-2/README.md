# Opus channel mapping family 2

Can the live stream's Opus use channel mapping family 2 instead of 255 without breaking playback anywhere? Family 2 is the mapping RFC 8486 defines for ambisonics: it tells a decoder that the channels are ACN-ordered ambisonic components. Family 255 says only "this many channels, in this table". The stream carries the same audio either way; the question is whether every browser path the player uses still decodes it, in order. The answer is in [RESULTS.md](RESULTS.md).

## What you need

- ffmpeg with libopus (measured with 9.1).
- Node.js and the repository's own `npm install` (Playwright drives the browsers).
- For the browser runs: Chrome, Edge, Firefox (Playwright's Firefox build, given with `FX`). For Safari: macOS with Safari's "Allow Remote Automation" switched on (Develop menu); `check-safari.mjs` starts `safaridriver` itself.

## Running it

```
./make-clips.sh                  # the test clips, into clips/
node check.mjs chrome            # also: canary, edge, firefox (FX=<path to Playwright's Firefox>)
node check-safari.mjs            # real Safari, plus the player's WASM decoder inside Safari
node check-probe.mjs chrome      # the player's start-up probe clip under both families (also edge, webkit, firefox)
```

The browsers run muted. In Safari the test element is muted too.

## Files

| File | What it is |
|---|---|
| `make-clips.sh` | the five test clips: 6 s, 48 kHz, channel c a sine at 200 + 100 c Hz, libopus at 96 kb/s per channel, 2 s fMP4 DASH segments. 16 and 4 channels under family 2 and 255, and a stereo family-0 control |
| `check.mjs` | per clip, in one browser: `decodeAudioData` on the init segment and three media segments (the player's route on Chromium), each channel checked for its own tone, and the same segments appended through MSE and played muted |
| `check-safari.mjs` | the same in Safari through `safaridriver`, then the player's own WASM route on each clip (`wasm.html`) |
| `check-probe.mjs` | the 25-channel clip embedded in the player's `OpusProbe.js`, decoded with `decodeAudioData` as it ships (family 2) and with its family byte set back to 255, compared sample by sample |
| `wasm.html` | the page for the WASM route: the player's `WasmOpusBackend.js` parsers and its bundled `opus-decoder`, in the Web Worker variant the player runs in a browser |

## The player's listening test with family-2 clips

The player's own audio test ([tests/player-audio](../../tests/player-audio/)) builds its fixture with `-mapping_family 2` since v1.7.2, when the live stream moved to family 2; it used 255 before. To run it on 255, change that one option in `tests/player-audio/make-fixture.sh`, rebuild the fixture and run the test as its README describes; then change it back.
