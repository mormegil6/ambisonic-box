# Results

Measured 2026-12-23 and 2026-12-24 on a MacBook Pro (M3 Max) with Docker Desktop, earshot built as v1.7.3 unless a row says otherwise. Offsets are the beep minus the flash in milliseconds, negative when the sound comes first, as the median over a run without its first pair. Every number here is in [results.tsv](results.tsv), with every pair; [runs.tsv](runs.tsv) says what each run was.

## Summary

- A sender that is in step arrives in step at the DASH output on every route: RTMP straight into earshot or through rtmp-ingest, SRT as a guest, with the ffmpeg packager or GPAC, with or without B-frames. The stack moves the sound by 0 to 1.4 ms.
- Before v1.7.3 was finished, the GPAC packager put the sound 15 to 23 ms early. earshot handed GPAC fragmented MP4 written with `empty_moov`, whose moov has no edit lists, so the Opus pre-skip and the video's composition delay were lost. With `delay_moov` they are kept (Earshot fork `aaba5e8`), and GPAC's output lines up with ffmpeg's.
- OBS 33.0.3 sending a file from a Media Source puts the sound 25 to 47 ms early on its own, a different amount on every launch. The stack passes that through unchanged. The cause is in OBS's audio timing after a reset, and a change there gives 0.0 on every run.

## The senders

| Sender | Offset |
|---|---|
| The FLV the RTMP pushes send, with no or two B-frames | +0.4 |
| The MPEG-TS the SRT pushes send (four 4.0 AAC tracks) | 0.0 |
| The file OBS's Media Source plays | 0.0 |

## The stack

| Route | Packager | No B-frames | Two B-frames |
|---|---|---|---|
| RTMP straight into earshot | ffmpeg | 0.0 | 0.0 |
| RTMP straight into earshot | GPAC | 0.0, then -1.0 from the seventh pair | 0.0 |
| rtmp-ingest as the owner, then earshot | ffmpeg | 0.0 | 0.0 |
| rtmp-ingest as the owner, then earshot | GPAC | 0.0, then -1.0 from the seventh pair | 0.0 |
| SRT gateway as a guest, straight into earshot | ffmpeg | 0.0 | 0.0 |
| SRT gateway as a guest, straight into earshot | GPAC | 0.0 | 0.0 |

The published v1.7.1 image, ffmpeg packager, two B-frames, also reads 0.0. Against the FLV's +0.4, the RTMP rows move the sound by 0.4 to 1.4 ms. rtmp-ingest adds nothing: its rows match the direct ones pair for pair. The 1 ms step without B-frames appears with GPAC only, on both RTMP routes, in the same place.

### The hand-off to GPAC

With the GPAC packager, earshot's ffmpeg writes fragmented MP4 into a pipe that GPAC reads. Run offline on the FLV with each `-movflags`, the encoder's own output reads:

| movflags | No B-frames | Two B-frames |
|---|---|---|
| `+frag_keyframe+empty_moov+default_base_moof` (before the fix) | -14.5 | -39.1 |
| `+frag_keyframe+delay_moov+default_base_moof` (v1.7.3) | +0.4 | +0.4 |
| `+faststart`, not fragmented | +0.4 | +0.4 |

`empty_moov` writes the moov before the first sample, so it has no edit list: the 312 samples of Opus pre-skip are played instead of trimmed, and the video's composition delay is not subtracted. Live, GPAC's output from an `empty_moov` hand-off read -23.3 without B-frames and -14.8 with two. ffmpeg's own DASH muxer never had the problem: its init segments carry the edit lists (media_time 312 on the sound track).

## OBS as the sender

OBS 33.0.3 on macOS, a Media Source playing the test file, 30 fps canvas unless noted:

| Run | Encoder | Read at | Offset |
|---|---|---|---|
| 1 | x264 | DASH output, SRT guest, GPAC | -35.0, -35.0, -13.7, then -47.0 |
| 2 | x264 | OBS's SRT output, captured | -26.7 |
| 2, replayed through the stack | x264 | DASH output, SRT guest, GPAC | -26.7 |
| 3 | x264 | captured | -24.7 |
| 4 | VideoToolbox H.264 | captured | -24.7 |
| 5 | x264, 60 fps | captured | -40.0 |
| 6 | x264, 60 fps | captured | -44.5 |

Run 2 replayed shows the stack adding nothing to what OBS sends. The offset does not depend on the encoder and does not shrink at 60 fps, so it is not one frame's wait.

### Why, and the fix

OBS 33.0.3 built from source on Linux behaves the same way (-38.9). Tracing it accounts for the offset to 0.1 ms. When the Media Source starts, `obs_source_show_preloaded_video()` resets the source's audio timing to the current time and empties its audio buffer. Three audio packets (64 ms) have already been decoded by then, so the next packet arrives 64 ms after the reset point. That is under `TS_SMOOTHING_THRESHOLD` (70 ms), so OBS treats it as jitter and appends it to the buffer instead of placing it by its timestamp: the sound starts 64 ms early. When the first frame is drawn, the video's timing moves 25 ms the other way, and the audio absorbs that change too. 64 minus 25 is 39.0, against -38.9 measured. Both amounts depend on thread timing at start, which is why every launch differs ([OBS issue 7874](https://github.com/obsproject/obs-studio/issues/7874)), and why the source's Sync Offset cannot correct it.

The fix places the first packet after either reset by its timestamp. Linux builds, captured output:

| Build | Runs | Offset |
|---|---|---|
| 33.0.3 unchanged | 1 | -38.9 |
| 33.0.3, first version of the fix, with trace logging | 3 | 0.0, 0.0, 0.0 |
| 33.0.3 with the fix | 3 | 0.0, 0.0, 0.0 |
| master 8057a2e with the fix | 2 | 0.0, 0.0 |
| 33.0.3 unchanged, Media Source hidden and shown twice | 1 | +38.1, then -64.0 and -64.5 after each showing |
| 33.0.3 with the fix, the same | 1 | 0.0 throughout |
| 33.0.3 with the fix, a 10 s clip re-cut to exactly 10.000 s, looping | 1 | 0.0 throughout |

A first 10 s clip, cut with `-c copy`, held 5.3 ms more sound than picture, and it drifted by that much on every loop with and without the fix (unchanged: from -18.7 upward; with the fix: from 0.0 upward). The drift comes from the clip.

## Where this stops

- Only a file played by OBS's Media Source was measured. A camera and an audio interface reach OBS through other code; reading it, the camera's picture is timed when OBS draws it and the sound when it is captured, so the sound should come early by the camera's own delay. Not measured on a real camera.
- OBS over RTMP was not measured.
- The 1 ms step with GPAC and no B-frames is not explained; it is within every recommendation.
- The players were not fed from these runs. What a browser does with the segments is in [av-offset](../av-offset/RESULTS.md), measured on clips that read 0.0.
