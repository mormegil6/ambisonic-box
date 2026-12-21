# tests/loudness/ - loudness normalisation

Checks the parts of the player's loudness normalisation ([docs/LOUDNESS.md](../../docs/LOUDNESS.md)) that can be checked without a browser:

- `loudnessGainFor()` from `services/hoast-player/js/player.js`, run in Node: a loud programme is turned down, a quiet one raised only until its loudest known peak reaches the ceiling (−1 dBFS, or the lower one the player sets in Firefox), nothing without a measurement or with normalisation switched off, and the +12 and −24 dB limits;
- that the player and the dashboard carry the same table of offsets from W to the headphone render;
- that telemetry reads `LOUDNESS_TARGET` (default −16, an invalid value falls back to it) and passes earshot's `loudness.json` on only while it is fresh;
- earshot's live meter ([`loudness-meter.sh`](https://github.com/mormegil6/Earshot/blob/master/nginx-transcoder/loudness-meter.sh), in the `services/earshot/src` submodule), fed a simulated live session written by ffmpeg's own DASH muxer: it must report the W loudness ffmpeg measures on the same segments, within 0.3 LU, and start again when a second session begins. It runs twice: with ffmpeg's file names, and with the run-prefixed names earshot's GPAC packager writes (`run0002-init-stream1.mp4`), where the first session's files stay on disk when the second begins.

```
python3 tests/loudness/test_loudness.py
```

Needs Node for the first check. The meter test needs an ffmpeg with libopus on the PATH and the earshot submodule checked out, and is skipped without either. The meter test plays two sessions in real time, about 10 seconds each time.
