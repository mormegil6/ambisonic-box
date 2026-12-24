# Sound against picture, stage by stage

How far apart does each stage of the chain put the sound and the picture, from the sender to the DASH segments, and which stage is responsible when they come apart? [RESULTS.md](RESULTS.md) has the answer. [docs/AV-SYNC.md](../../docs/AV-SYNC.md) holds the same numbers against EBU R37 and ITU-R BT.1359, together with the screen measurements from [av-offset](../av-offset/).

## Method

Every test file has a one-frame-long white flash and a 1 kHz beep that start together every 2 s on a black picture. A recording is read with [measure.py](measure.py): the flash is the first frame whose mean luma crosses 128, the beep is the first sample of the first audio channel above 0.1 after at least 0.1 s below it, and the result is the beep minus the flash in milliseconds, negative when the sound comes first. The median skips the first pair, which can be cut by the start of the stream.

MP4 and DASH output is read the way the Opus in ISOBMFF specification (4.4) says: the decoder's whole output, with nothing trimmed, placed by the sound track's own edit list (`MP4Box -diso`). The Opus header's pre-skip is informative only. ffmpeg's ordinary reader is not used for these, because FFmpeg 9.1 counts the pre-skip twice in a fragmented file and reads every one of them 6.5 ms early; FFmpeg master reads them correctly. Other files (FLV, MPEG-TS, a plain .mov) are read with ffmpeg as they are.

## Repeating it

You need Docker, ffmpeg, Python 3 with no extra packages, and MP4Box (GPAC) on the host. The push scripts take a stack built from this repository; the sources are encoded with the ffmpeg in its earshot image (`IMG`, default `ambi-box-earshot:periods`).

```bash
# the test files: FLV for RTMP, MPEG-TS for SRT, a .mov for OBS; each must read 0.0 (the FLV 0.4)
./studies/av-sync/make-sources.sh scratch/avsync

# earshot alone, pushed straight into its RTMP input (no rtmp-ingest, no telemetry); -bf 0 for no B-frames
PACKAGER=gpac ./studies/av-sync/push-earshot-rtmp.sh scratch/avsync/out-gpac-bf2
PACKAGER=gpac ./studies/av-sync/push-earshot-rtmp.sh scratch/avsync/out-gpac-bf0 -bf 0

# a running stack, through rtmp-ingest as the owner
./studies/av-sync/push-ingest-rtmp.sh scratch/avsync/ingest/gpac-bf2

# a running stack, through the SRT gateway as a guest
./studies/av-sync/push-srt.sh scratch/avsync/srt/fb-bf2.ts scratch/avsync/srt/out-bf2

# earshot's encode line on a file, before any packager, with the movflags under test
./studies/av-sync/encode-offline.sh scratch/avsync/out-src/src-bf2.flv scratch/avsync/out-off/bf2-delay.mp4 +frag_keyframe+delay_moov+default_base_moof

# read one recording, or all of runs.tsv
python3 studies/av-sync/measure.py dash scratch/avsync/out-gpac-bf2
./studies/av-sync/measure-all.sh scratch/avsync
```

The OBS runs used OBS 33.0.3 with a profile streaming SRT at a 2048x1024, 30 fps canvas, 4.0 audio, the FFmpeg AAC encoder and one audio track, and a scene holding one Media Source that plays `obs/flashbeep.mov` with "Restart playback when source becomes active" on. [obs-run-mac.sh](obs-run-mac.sh) starts OBS with that profile, streams for 50 s and copies the run's segments. To read what OBS sends before the stack, point OBS at an SRT listener instead (`ffmpeg -i 'srt://:9998?mode=listener' -map 0 -c copy obs-raw.ts`). The Linux runs used OBS built from source in an Ubuntu 26.04 container and run under Xvfb with software rendering; the fix they test is the `av-sync-preload-fix` branch of [mormegil6/obs-studio](https://github.com/mormegil6/obs-studio/tree/av-sync-preload-fix).

## Files

| File | What it is |
|---|---|
| [RESULTS.md](RESULTS.md) | what was found |
| [measure.py](measure.py) | the reader: `file`, `mp4` or `dash`, with `--tsv` for one line of output |
| [measure-all.sh](measure-all.sh) | runs measure.py on every recording in runs.tsv and writes results.tsv |
| [runs.tsv](runs.tsv) | every recording: stage, sender, route, packager, B-frames, image, and its path under the data directory |
| [results.tsv](results.tsv) | measure-all.sh's output for the recordings of 2026-12-23 and 24: the audio edit offset in samples, the number of pairs, the median and every pair |
| [make-sources.sh](make-sources.sh) | writes the test files and reads each one |
| [push-earshot-rtmp.sh](push-earshot-rtmp.sh) | a standalone earshot, pushed to over RTMP |
| [push-ingest-rtmp.sh](push-ingest-rtmp.sh) | a running stack, pushed to through rtmp-ingest as the owner |
| [push-srt.sh](push-srt.sh) | a running stack, pushed to through the SRT gateway as a guest |
| [encode-offline.sh](encode-offline.sh) | earshot's encode line on a file |
| [obs-run-mac.sh](obs-run-mac.sh) | one OBS push on macOS with the test profile |

The recordings themselves (1.3 GB) are not committed; every one can be made again with the scripts above, except the OBS runs, which depend on OBS's start-up timing and differ on every launch.
