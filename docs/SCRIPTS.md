# Test and measurement scripts

Every file in `scripts/`: the scripts behind the studies listed under the README's [Measurements](../README.md#measurements), the end-to-end pipeline test, the other test suites, and the tools that make the demo content. A hygiene check fails when a file in `scripts/` is missing from this page. [`scripts/test-pipeline.sh`](../scripts/test-pipeline.sh) runs its media through the stack's own images, so it needs no `ffmpeg` on the host, only `python3`. The others need some of the following on the host:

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
| [`scripts/lib/corpus-excerpts.sh`](../scripts/lib/corpus-excerpts.sh) | sourced, not run: the corpus path, the five recordings and the excerpt picker shared by `measure-aac-bitrate.sh` and `measure-opus-compression.sh` |
| [`scripts/measure-bamq.sh`](../scripts/measure-bamq.sh) | the BAM-Q half of the AAC bitrate study in one command: render, pair, score, plot ([results](../studies/aac-bitrate/RESULTS.md#second-opinion-bam-q)) |
| [`scripts/binauralize.js`](../scripts/binauralize.js), [`scripts/binauralize.html`](../scripts/binauralize.html) | render the study's 16-channel WAVs to binaural stereo through HOAST360's own decoder in headless Chromium; the page holds the decoder, the script drives it |
| [`scripts/run_bamq.m`](../scripts/run_bamq.m) | MATLAB: BAM-Q and GPSMq over the reference and test pairs `measure-bamq.sh` lists; [`scripts/matlab-compat/`](../scripts/matlab-compat/) holds `nanmean` and `nansum` for a MATLAB without the Statistics and Machine Learning Toolbox |
| [`scripts/crf-sweep.sh`](../scripts/crf-sweep.sh) | encode one excerpt at a list of CRF values and print the video and total delivery bitrate of each, for choosing a delivery CRF |
| [`scripts/measure-sphere-distortion.py`](../scripts/measure-sphere-distortion.py) | how far the player's faceted sphere bends straight lines, in arcminutes and screen pixels, for each mesh resolution |
| [`scripts/render-sphere-distortion.py`](../scripts/render-sphere-distortion.py) | the same error rendered on the 360 test card, before and after, so it can be seen |
| [`scripts/measure-for-paper.sh`](../scripts/measure-for-paper.sh) | run every measurement meant for a paper against one commit and write a manifest of what produced each number (commit, encoder versions, the effective compose configuration) |

## Setting up and releasing

| Script | Purpose |
|---|---|
| [`scripts/setup.sh`](../scripts/setup.sh) | first-time setup: writes `.env` with your own key and SRT passphrase and, by default, the owner SRT route, and pins the stack to a published release ([Quick start](../README.md#quick-start)) |
| [`scripts/set-version.sh`](../scripts/set-version.sh) | write the version into `telemetry/VERSION` and `CITATION.cff` together ([CI.md](CI.md#versions-and-releases)) |

## Test suites and checks

| Script | Purpose |
|---|---|
| [`scripts/test-direct-session.sh`](../scripts/test-direct-session.sh) | the direct route's session protocol (claim, heartbeat, done, and earshot's listeners), with real containers and no media |
| [`scripts/test-srt-ingest.sh`](../scripts/test-srt-ingest.sh) | a real SRT push through the gateway, out as 16-channel DASH Opus with every channel in its place, and a second caller refused |
| [`scripts/test-guest-endpoint.sh`](../scripts/test-guest-endpoint.sh) | full guest cycles (loop, guest, loop) and the ways a guest session can end; about 12 minutes, nightly in CI |
| [`scripts/test-defaults.sh`](../scripts/test-defaults.sh) | a stack started with no `.env` overrides: the guest application and the on-demand page are really off |
| [`scripts/test-upgrade.sh`](../scripts/test-upgrade.sh) | installs a release with `setup.sh`, upgrades the same folder the way the README says (check out, set `AMBI_BOX_TAG`, `pull`, `up -d`) and rolls it back, checking after each step that every container runs the new images and is healthy, the demo stream comes back unattended, telemetry's state survives and `test-pipeline.sh` passes; downloads nothing unless given `--pull`, and needs the stack's ports free |
| [`scripts/test-obs-merge.sh`](../scripts/test-obs-merge.sh) | `merge-obs-tracks.sh` on synthetic OBS-shaped recordings, checking every channel keeps its place; `--e2e` also sends the result through the stack |
| [`scripts/check-tones.py`](../scripts/check-tones.py) | reads PCM on stdin and checks that each channel carries its own test tone at its own level; used by `test-obs-merge.sh`, `test-pipeline.sh` and `test-srt-ingest.sh` |
| [`scripts/verify-tests-can-fail.sh`](../scripts/verify-tests-can-fail.sh) | breaks product code on purpose, one mutation at a time, and checks the suites notice; slow, and it breaks the stack while it runs |
| [`scripts/check-live-dvr.js`](../scripts/check-live-dvr.js) | seeks the live player to the back of its scrub bar and checks that playback recovers |
| [`scripts/check-quality-menu.js`](../scripts/check-quality-menu.js) | loads a `/vod/` page in a browser and drives the resolution menu |
| [`scripts/scan-gateway.sh`](../scripts/scan-gateway.sh) | Trivy scan of the SRT gateway image, with the findings split into code the gateway runs and packages it only has installed |
| [`scripts/check-standards.sh`](../scripts/check-standards.sh) | checks a DASH stream (by default the live `./output`) against the standards it claims: the manifest against the MPEG-DASH schema and the durations and sizes of its segments, each track's codecs string against its sample entry, and, when installed, GPAC's MP4Box, Compliance Warden and the DASH-IF validator; departures already reported upstream show as KNOWN with the report. Exits 1 on anything new ([STANDARDS.md](STANDARDS.md#checking-a-stream)) |
| [`scripts/release-report.sh`](../scripts/release-report.sh) | the standards report of a release: runs `check-standards.sh` on the running stack's live stream under each packager and writes one Markdown file to attach to the GitHub release. Restarts earshot twice, so not on a host with viewers |
| [`scripts/lib/dash-check.py`](../scripts/lib/dash-check.py) | used by `check-standards.sh`: lists each Representation's segments from a manifest, compares `maxSegmentDuration` with the longest segment and `@bandwidth` with the sizes of the segments, and reads the DASH-IF validator's report |
| [`scripts/lib/programme-channels.py`](../scripts/lib/programme-channels.py) | used by `test-pipeline.sh`, `test-obs-merge.sh`, `test-srt-ingest.sh`, `test-guest-endpoint.sh` and `test-upgrade.sh`: prints how many channels a live manifest's programme has, read from the Opus header in its init segment |

## Making content

| Script | Purpose |
|---|---|
| [`scripts/make-demo-loop.sh`](../scripts/make-demo-loop.sh) | the placeholder demo loop (a test pattern and one 440 Hz source circling the listener in 3rd order); loop-source makes the same file when `content/demo.mp4` is missing |
| [`scripts/make-colortones.sh`](../scripts/make-colortones.sh) | the `colortones` A/V sync clip: colour flashes, each paired with its own tone |
| [`scripts/make-360-testcard.py`](../scripts/make-360-testcard.py) | the 360 test card: six flat test screens as the walls of a cube, projected to equirectangular |
| [`scripts/make-orientation-card.py`](../scripts/make-orientation-card.py) | a plain equirectangular grid with degree marks, for checking which way the view faces |
| [`scripts/make-directions-clip.sh`](../scripts/make-directions-clip.sh) | the `directions` clip: the test card, the ambisonic energy map over it, spoken direction cues and the music bed |
| [`scripts/make-directions-captions.sh`](../scripts/make-directions-captions.sh) | the WebVTT captions for the `directions` clip, and for no other clip |
| [`scripts/make-projection-clips.py`](../scripts/make-projection-clips.py) | the four projection test clips and their sound ([PROJECTION-TEST-CLIPS.md](PROJECTION-TEST-CLIPS.md)) |
| [`scripts/make-projection-vod.sh`](../scripts/make-projection-vod.sh) | the on-demand `projection-<value>` clips from those test clips |
| [`scripts/encode-vod-ladder.sh`](../scripts/encode-vod-ladder.sh) | encode a master into the AV1 ladder and one 16-channel Opus rendition, for `package-vod-dash.sh`; `AUDIO_ONLY=1` encodes the audio alone ([VOD.md](VOD.md)) |
| [`scripts/make-doc-figures.sh`](../scripts/make-doc-figures.sh) | regenerate the five figures in `docs/images/` that are made from the 360 test card |

## Sending a stream

| Script | Purpose |
|---|---|
| [`scripts/merge-obs-tracks.sh`](../scripts/merge-obs-tracks.sh) | join the 4-channel tracks of an OBS recording into one multichannel file in the right channel order, or push it to the RTMP ingest ([obs-macos.md](obs-macos.md)) |
| [`scripts/live-send-mac.sh`](../scripts/live-send-mac.sh) | send live from a Mac with ffmpeg: a camera or OBS Virtual Camera and a multichannel audio device, captured as one input so they share a clock |

[`scripts/package-vod-dash.sh`](../scripts/package-vod-dash.sh) packages the on-demand clips with GPAC from the `earshot` image, and [`scripts/lib/vod-manifest.py`](../scripts/lib/vod-manifest.py) then writes `@bandwidth` and `selectionPriority` into the manifest. `package-dash-variants.sh` and `make-lipsync-scene.sh` package with a patched Shaka Packager, built from this repository rather than pulled; how to build it, and why the official image cannot be used for Opus, is in [services/shaka/README.md](../services/shaka/README.md).
