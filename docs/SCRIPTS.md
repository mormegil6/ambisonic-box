# Test and measurement scripts

The scripts behind the studies listed under the README's [Measurements](../README.md#measurements), and the end-to-end pipeline test. [`scripts/test-pipeline.sh`](../scripts/test-pipeline.sh) runs its media through the stack's own images, so it needs no `ffmpeg` on the host, only `python3`. The others need some of the following on the host:

- `ffmpeg` and `ffprobe`
- Node.js, with `npm ci` in the repository root, for the scripts that drive a browser. The dependency is `playwright-core`, which does not download a browser: `npx playwright-core install chromium` downloads the one `measure-lipsync.js` and `smoke-hoast360.js` launch, and the rotator check prefers an installed Google Chrome ([its README](../studies/rotator/README.md))
- `python3` with matplotlib for the plot scripts, and with numpy and soundfile for `pick-excerpt.py`

The guest-endpoint, SRT and defaults test suites, and how CI runs them, are in [.github/CONTRIBUTING.md](../.github/CONTRIBUTING.md#running-the-tests) and [CI.md](CI.md).

| Script | Purpose |
|---|---|
| [`scripts/test-pipeline.sh`](../scripts/test-pipeline.sh) | synthetic end-to-end test: 16 sine channels + test video pushed through ingest auth, asserts live 16-ch Opus DASH appears with the video codec the effective `FFMPEG_FLAGS` implies; also guards that README, `.env.example` and the compose fallback agree. PASS/FAIL |
| [`scripts/make-lipsync-scene.sh`](../scripts/make-lipsync-scene.sh) | cut a GOP-matched, tv-range transient excerpt for by-ear lip-sync judging |
| [`scripts/package-dash-variants.sh`](../scripts/package-dash-variants.sh) | package a WebM master into 0.5/1/2/4 s DASH variants for the comparison page (`studies/segment-duration/index.html`) |
| [`scripts/measure-lipsync.js`](../scripts/measure-lipsync.js) | headless-Chromium A/V measurement over the packaged variants ([results](../studies/segment-duration/RESULTS.md)) |
| [`studies/av-offset/run-matrix.sh`](../studies/av-offset/run-matrix.sh) | A/V offset of the player measured at the Mac's sound output through a loopback device, in Chrome, Safari and Firefox, over five clips that differ only in the video's edit list ([how to run](../studies/av-offset/README.md), [results](../studies/av-offset/RESULTS.md)) |
| [`studies/av-offset/measure-android.mjs`](../studies/av-offset/measure-android.mjs) | The same offset on a phone, timed by a photodiode on its screen and its sound output, both recorded by a Raspberry Pi; `rig/mac-run.sh` does the same for a Mac's screen ([the rig](../studies/av-offset/README.md#the-photodiode-rig), [results](../studies/av-offset/HISTORY.md#2026-11-27-to-2026-12-12-part-2-at-the-screen-by-the-photodiode-rig)) |
| [`scripts/plot-segment-tradeoff.py`](../scripts/plot-segment-tradeoff.py) | regenerate the segment-duration trade-off figure |
| [`scripts/plot-opus-compression.py`](../scripts/plot-opus-compression.py) | regenerate the compression-level quality figure |
| [`scripts/measure-opus-compression.sh`](../scripts/measure-opus-compression.sh) | libopus `-compression_level` A/B on real ambisonic material, scored with AMBIQUAL ([results](../studies/opus-compression/RESULTS.md)) |
| [`scripts/measure-aac-bitrate.sh`](../scripts/measure-aac-bitrate.sh) | contribution AAC bitrate ladder on real ambisonic material, scored with AMBIQUAL ([results](../studies/aac-bitrate/RESULTS.md)) |
| [`scripts/plot-aac-bitrate.py`](../scripts/plot-aac-bitrate.py) | regenerate the AAC bitrate-vs-quality figure |
| [`scripts/plot-bamq.py`](../scripts/plot-bamq.py) | regenerate the BAM-Q figure: the HOAST360 decoder defect against every codec condition ([results](../studies/aac-bitrate/RESULTS.md#second-opinion-bam-q)) |
| [`scripts/pick-excerpt.py`](../scripts/pick-excerpt.py) | choose a measurement excerpt by content - level, spectral flatness, steadiness - rather than by a fixed offset |
| [`scripts/smoke-hoast360.js`](../scripts/smoke-hoast360.js) | headless-browser smoke test of the patched player |
| [`studies/rotator/maths-check.mjs`](../studies/rotator/maths-check.mjs) | whether the sound field turns with the view: an independent spherical-harmonic computation against what any two `HoastRotator.js` files do ([results](../studies/rotator/README.md)) |
| [`studies/rotator/browser-check.mjs`](../studies/rotator/browser-check.mjs) | the same in headless Chrome, through the rotator's real Web Audio graph and the player's camera controls |
| [`scripts/binaural-peak.sh`](../scripts/binaural-peak.sh) | an ambisonic clip as the player plays it on headphones: the HOAST360 decoder rebuilt from the player's own filters, at eight headings; prints the peak and the BS.1770 loudness at each, and exits 1 if the clip would clip |
| [`scripts/measure-vod-loudness.sh`](../scripts/measure-vod-loudness.sh) | an on-demand clip's `loudness.json` for the player's loudness normalisation ([LOUDNESS.md](LOUDNESS.md)); `package-vod-dash.sh` runs it on every package |

`package-dash-variants.sh` and [`scripts/package-vod-dash.sh`](../scripts/package-vod-dash.sh) package with a patched Shaka Packager, built from this repository rather than pulled; how to build it, and why the official image cannot be used for Opus, is in [services/shaka/README.md](../services/shaka/README.md).
