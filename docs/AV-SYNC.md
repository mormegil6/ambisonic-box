# Sound against picture, stage by stage

This page holds each stage of the chain against two lip-sync recommendations, with what was measured and where the chain is still outside them. Offsets are the time of the sound minus the time of the picture, in milliseconds: negative means the sound comes first.

## The two recommendations

[EBU R37-2007](https://tech.ebu.ch/docs/r/r037.pdf) covers the broadcaster's side, from the sender to the emission output. Each stage may put the sound at most 5 ms early and 15 ms late, and the whole chain at most 40 ms early and 60 ms late at its output. For this stack the output is the DASH segments. R37 measures with a one-frame white flash and a 1 kHz tone that start together in the file, which is the method used here.

[ITU-R BT.1359-1](https://www.itu.int/dms_pubrec/itu-r/rec/bt/R-REC-BT.1359-1-199811-I!!PDF-E.pdf) covers what the viewer sees and hears. Viewers start to notice when the sound is 45 ms early or 125 ms late (detectability), and find it unacceptable at 90 ms early or 185 ms late (acceptability). This is the target at the viewer's screen, so the player and the device count against it as well.

## Measurements

Measured on 2026-12-23 and 24 on a local stack built as v1.7.3, except the screen rows; the scripts, every pair and how to repeat it are in [studies/av-sync](../studies/av-sync/). The test clips are H.264, once without B-frames and once with two, with a flash and a beep every few seconds that read 0.0 ms in the file. The segments are read the way the Opus-in-ISOBMFF specification says: decoder output without any trimming, then each track placed by its own edit list. Both packagers' segments were read this way.

| Stage | What was measured | Result | R37 per stage (-5 to +15) |
|---|---|---|---|
| Sender: ffmpeg, a file pushed as RTMP (FLV) | the FLV it sends | +0.4 | within |
| Sender: ffmpeg, a file pushed as SRT (MPEG-TS) | the TS it sends | 0.0 | within |
| Sender: OBS 33.0.3, a Media Source playing the test file, x264 or VideoToolbox H.264, 30 or 60 fps | OBS's SRT output, captured on the same machine, and in one run the segments it produced | -24.7 to -47.0, different on each launch | outside: sound early ([OBS issue 7874](https://github.com/obsproject/obs-studio/issues/7874)) |
| SRT gateway, earshot and the ffmpeg packager (guest, direct to earshot) | segments | 0.0 with and without B-frames | within |
| SRT gateway, earshot and the GPAC packager | segments | 0.0 with and without B-frames | within |
| The same, fed OBS's captured stream (one 4.0 track) | segments against OBS's own -26.7 | -26.7: nothing added | within |
| rtmp-ingest, earshot and the ffmpeg packager | segments, against the sender's +0.4 | 0.0 | within |
| rtmp-ingest, earshot and the GPAC packager | segments, against the sender's +0.4 | 0.0; without B-frames it steps to -1.0 part-way through | within |

At the DASH output, against R37's 40 ms early and 60 ms late: a sender that is in step arrives in step on every route (0.0 to -1.0). With OBS as the sender the output carries OBS's own offset, and the -47.0 run is past the 40 ms limit.

At the screen, against BT.1359 (from [studies/av-offset](../studies/av-offset/RESULTS.md), players v1.6.1 to v1.6.3 except where a row names v1.7.6, measured with a photodiode on clips that read 0.0 in the file, so these rows carry nothing from the sender):

| Screen and view | Result | BT.1359 detectability (-45 to +125) |
|---|---|---|
| Zenfone 9 and OnePlus 5T through the headphone jack, Chrome, either view, player v1.7.6 | 0 to +3 | within |
| Galaxy S25 through a USB-C audio adapter (Unitek M1204A) | -25 to +37 | within |
| iPhone XS through Apple's Lightning adapter (A1749), flat view | -5 to 0 | within |
| iPhone XS through Apple's Lightning adapter (A1749), 360° view | -46 to -52 | outside by up to 7 ms |
| MacBook Pro, Chrome, either view | -32 to -52 | outside by up to 7 ms |
| MacBook Pro, Safari, either view | -25 to -41 | within |
| MacBook Pro, 360° view, player v1.7.6 | +6 in Safari, -12 in Firefox, -19 in Chrome | within |
| ASUS VA24EQSB monitor on the same Mac, 360° view, player v1.7.6 | +20 in Safari, -5 in Chrome | within |
| Zenfone 9, Firefox, 360° view, player v1.7.6 | -7 at 120 Hz, -9 at 60 Hz | within |
| Galaxy S25, 360° view, same USB-C adapter, player v1.7.6 | +16 in Chrome, +8 in Firefox | within |
| OnePlus 5T, Firefox, 360° view, player v1.7.6 | -61 | outside by 16 ms |
| iPhone XS, 360° view, player v1.7.6 | 0 | within |

## Where the chain is outside

- **OBS puts the sound 25 to 47 ms early.** This is OBS's own offset: the stack passes it through unchanged, it is the same with either encoder, and it does not shrink at 60 fps (-40.0 and -44.5). Tracing an OBS 33.0.3 build shows where it comes from. When a Media Source starts playing, OBS resets the source's sound to start "now" and empties its buffer, but sound that is already 64 ms further on arrives next. OBS treats any jump under 70 ms as jitter and appends the sound to the buffer instead of placing it by its time, so the sound starts early by the gap. When the first frame is drawn, the picture's timing moves too, and the sound again absorbs the change. Both amounts depend on thread timing at start, which is why each launch differs ([OBS issue 7874](https://github.com/obsproject/obs-studio/issues/7874) reports the same symptom). For the same reason the per-source Sync Offset cannot correct it. A change that places the sound by its time after either reset ([av-sync-preload-fix](https://github.com/mormegil6/obs-studio/tree/av-sync-preload-fix)) gives 0.0 ms on every pair in every run, after the Media Source is hidden and shown again too. A camera and an audio interface go through other parts of OBS and have not been measured. Reading the code, the camera's picture is timed when OBS draws it and the sound when it is captured, so the sound should come early by the camera's own delay.
- **The 360° view on the iPhone and Chrome on the Mac put the sound up to 52 ms early,** past the 45 ms at which viewers start to notice, in the players measured there. Both browsers report frame times wrongly ([Chromium 597427358](https://issues.chromium.org/issues/597427358), [WebKit 336220](https://bugs.webkit.org/show_bug.cgi?id=336220)). From v1.7.6 the 360° view holds the sound back and draws the frame that belongs to it. With it the iPhone XS reads 0 ms and the MacBook Pro +6 in Safari and -19 in Chrome. What is left on the Mac is the screen: the MacBook's own lights up 17 ms later than an external monitor beside it, which no browser reports.
- **Firefox on Android 11 and older can put the sound far too early,** by 61 ms on a OnePlus 5T. It reports the sound's delay as 80 ms where 28 was measured, and a page sees nothing else ([Mozilla 1612093](https://bugzilla.mozilla.org/show_bug.cgi?id=1612093)). Newer Android is not affected.
- **The two add up.** An OBS sender at -25 to -47 watched in the 360° view on an iPhone, on the players measured there, comes to about -71 to -99, past detectability and, at the far end, past acceptability.

## Not measured

- OBS over RTMP, and OBS with a camera and an audio interface.
- The player and screen fed by the live stack rather than by test clips.
