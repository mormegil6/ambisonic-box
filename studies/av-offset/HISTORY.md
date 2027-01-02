# Sound against picture: the record, by date

This is the dated record of every measurement behind [RESULTS.md](RESULTS.md), which gives the current state. Entries stay as they were written, so an early entry may describe a player that has since changed; the release it measured is named in each. Offsets follow the convention in RESULTS.md: beep minus flash in milliseconds, positive when the sound is late.

## The two instruments

| | Browser timing (Part 1) | Photodiode rig (Part 2) |
|---|---|---|
| Picture timed by | the browser's report of when each frame is shown (`requestVideoFrameCallback`) | a photodiode taped to the screen |
| Sound timed by | a recording of the system output through a loopback device, linked to the page's clock by calibration clicks | the headphone output, recorded on the same sound card as the photodiode |
| Trusts the device for | the frame's display time | nothing |
| Good for | differences between builds, clips and browsers larger than about 30 ms; the ten pairs of one run agree to a few ms | the offset a viewer gets on one screen |
| Runs | all five clips, six browser configurations, two builds | the reference clip, four screens |

## 2026-11-27, Part 1: the edit-list defect, by the browser's timing (v1.3.13 and v1.3.14)

### Method

The setup below is called the harness on the rest of this page.

- **Sound:** the Mac's system output is BlackHole 2ch, a loopback device, recorded by `cap`, a small CoreAudio recorder in this folder (sample-accurate). ffmpeg's avfoundation capture drops about 20 percent of samples and cannot be used for this.
- **Picture:** `requestVideoFrameCallback` on the player's video element gives, for each painted frame, its mean luma, its media time and a display time. Safari reports `expectedDisplayTime` on another clock, so there the callback time is used.
- **Flash time:** taken from the frames' media time. The flash's place in the 4 s slot is the earliest media time at which a flash was seen to start or end at least twice in the run, and media time is mapped to the page clock by the median of (frame time minus media time) over the frames within 1 s. Timing by the first callback that shows a bright frame is one frame late whenever the browser delivers no callback for that frame, which Firefox did for 1 to 7 flashes of 10 in a run; `results.tsv` keeps that time as `first_callback`.
- **Clock link:** three 3 kHz clicks, scheduled on an AudioContext at known output times. Their onsets in the recording map the recording's clock to the page's clock.
- **Pairing:** the slots repeat every 4 s, so an offset is only defined modulo 4 s. Each beep is paired with the nearest flash within 2 s.
- **Clips:** five 44 s DASH clips made by [`make-fixtures.sh`](make-fixtures.sh), identical except for the video track's edit list. Flash and beep present together at 2.7 + 4k s (2.7193 + 4k s in `live`, where the flash can only land on a frame and the beep is placed to match). Each clip was decoded and checked: every beep starts on the sample asked for and every flash on the frame asked for.

| Clip | Edit list of the video track | Why it is there |
|---|---|---|
| `nob` | one entry that trims nothing (no B-frames) | reference |
| `ctrl` | a 67 ms trim | what ffmpeg writes for any B-frame video |
| `trim` | one 0.5 s trim, no empty edit | the shape that exposed the v1.3.13 defect |
| `live` | a 53 ms empty edit, then the 67 ms trim | the live stream's list |
| `elst` | a 1.7 s empty edit, then the 67 ms trim | the 1.7 s empty edit behind the Chromium desync described in [docs/UPSTREAM.md](../../docs/UPSTREAM.md) |

- **Engines:** Chrome 157 (ignores an edit list that opens with an empty edit), Chrome Canary 160 (applies it), Canary with `--disable-features=MP4ApplyEmptyEditList` (ignores it), Safari 27.2 (ignores it), Firefox 161 Beta and Firefox 163 Nightly (both apply it, and play Opus natively, so the feed is not involved). Every engine applies a list that is only a trim.
- **Player builds:** v1.3.14 is the deployed player. v1.3.13 is its bundle taken from the release tag and served in place of the deployed one (the harness's `BUNDLE=` option). The player measures at page load what the engine does with each shape of list (`hoast360/dependencies/EmptyEditProbe.js`) and the audio feed shifts accordingly.

### v1.3.13 (before the fix)

| Engine | nob | ctrl 67 ms | trim 0.5 s | live | elst 1.7 s |
|---|---|---|---|---|---|
| Chrome 157 | -10 | **62** | **506** | -7 | -10 |
| Canary 160 | -10 | -9 | -7 | 8 | -11 |
| Canary 160, empty edit skipped | 10 | **60** | **494** | 8 | -10 |
| Safari 27.2 | -6 | **50** | **493** | -5 | -6 |
| Firefox 161 Beta | -14 | -5 | -6 | -14 | -2 |
| Firefox 163 Nightly | -1 | -6 | -15 | -15 | -7 |

The engines that ignore a list opening with an empty edit still apply a list that is only a trim, and the feed took the trim off the audio a second time. In Chrome 157 the ordinary 67 ms trim of B-frame video was therefore about 70 ms later than the reference clip, and a 0.5 s trim about 500 ms later. The live stream was not affected, because its list opens with an empty edit and so falls under the shape the player already handled. v1.3.12 and earlier played the `elst` clip 1610 ms early in Canary, which applies the empty edit that the player assumed every browser ignored (measured with an earlier set of clips, see Limits; `results-first-clips.tsv`).

### v1.3.14 (deployed)

| Engine | nob | ctrl 67 ms | trim 0.5 s | live | elst 1.7 s |
|---|---|---|---|---|---|
| Chrome 157 | -9 | 7 | -10 | -11 | -6 |
| Canary 160 | -7 | -4 | -5 | 18 | -6 |
| Canary 160, empty edit skipped | -6 | -4 | 21 | -11 | -10 |
| Safari 27.2 | -13 | -56 | -14 | -17 | -7 |
| Safari 27.2, repeated | -9 | -9 | -16 | | |
| Firefox 161 Beta | -9 | -6 | -5 | -5 | -4 |
| Firefox 163 Nightly | -8 | -5 | -4 | -4 | 0 |

The table shows one run per cell. The repeated row is a second Safari pass over three clips, made after the -56 ms reading. Safari was run 30 times in all on this build in the daytime (see Reading).

### Both builds

![Audio offset by the browser's timing for each clip and browser, v1.3.13 and v1.3.14](offsets.png)

*Colour is the build and shape is the browser; each dot is one run of ten pairs. Clips are as in the table under Method ([`plot-offsets.py`](plot-offsets.py) draws it from `results.tsv`, as PNG and SVG; the repeated Safari row and the overnight Safari runs are not drawn). The three dots on the right are the `trim` clip in the engines that ignore an empty edit (Chrome 157, Canary with the empty edit skipped, Safari); the axis is broken between 110 and 450 ms so that the rest stay readable.*

### Reading

- v1.3.14 removes the trim-only defect. In the three engines that ignore the empty edit, `trim` went from 493 to 506 ms to between -16 and 21 ms, and `ctrl` from 50 to 62 ms to between -56 and 7 ms. In each engine both clips now read like that engine's reference clip, apart from one Safari `ctrl` run (below).
- Nothing that was right in v1.3.13 got worse. `nob`, `elst` and `live` read alike in the two builds.
- Firefox, which plays the audio natively, reads 0 to 15 ms early, like Chrome. By the first-callback time it would read 18 to 31 ms early, because its frame callback skipped the first bright frame in 1 to 7 flashes of 10.
- Safari's offset is fixed for the length of a playback (the ten pairs of a run agree to within a few ms) but can change between playbacks. In the daytime 28 of 30 runs on v1.3.14 read -4 to -17 ms, and two `ctrl` runs read -56 and -64 ms, each steady for the whole playback. Both came from runs without a screen recording (2 of 16); 14 runs with a screen recording, nine of them `ctrl`, had none. Six of those 14 are the screen-check runs described below, which have no row in `results.tsv`. Whether the screen recording prevents the odd state or the difference is chance is not known, and the state has not been caught on the photodiode rig, which would show whether a viewer sees it.
- Checks on the page had passed on v1.3.13 while the sound was late at the output. Its probe of the engine tested the empty edit only, and the page's clocks agreed with each other.
- These numbers stop at the browser's report of when a frame is shown. A screen recording made on the same Mac ([`screen-check.sh`](screen-check.sh), ScreenCaptureKit, picture and system audio on the host clock) read 2 to 13 ms later than the harness in Chrome 157 and Safari 27.2 over all five clips, so it agrees with the browser's report and shares whatever that report leaves out.

## 2026-11-27 to 2026-12-12, Part 2: at the screen, by the photodiode rig

The player was v1.3.14; the iPhone played the release deployed on 2026-12-12.

A photodiode is taped over the video and a Raspberry Pi records it together with the device's headphone output on one sound card (an ESI Maya44 USB). Light and sound share one sample clock, and the offset comes from the recording alone. [`analyze-rig.py`](analyze-rig.py) times each flash at half the height of the photodiode's edge and each beep at half of its 1 kHz envelope. The six short iPhone player runs of 2026-12-12 gave light edges too weak for it to find unaided and were timed by [`analyze-targeted.py`](analyze-targeted.py), which looks for each flash only near its beep; the two 20-minute runs were timed by `analyze-rig.py`. How the rig is built and run is in [README.md](README.md#the-photodiode-rig).

![The photodiode rig: Raspberry Pi 4, breadboard divider, Maya44 USB, and the phone under a cloth](rig/rig-overview.jpg)

*The rig on 2026-11-27: the Raspberry Pi 4, the divider on a breadboard, the Maya44 USB, and the Galaxy S25 under a cloth with the sensor taped over the player's video area (a close-up is in [README.md](README.md#the-photodiode-rig)).*

The rig's own delay is about 0.2 ms. An LED switched by a Pi GPIO pin faced the photodiode, and the same pin went into a spare input as the electrical reference. On the soldered rig, with the photodiode taped to the LED, 40 edges in each of two recordings put the light's edge 0.21 and 0.22 ms after the electrical one. The breadboard rig used before 2026-12-11 gave 0.5 to 0.7 ms with its potentiometer turned down, by an amount not noted. Turned down on the soldered rig, the potentiometer gives 0.9 ms, so it is the likely cause; the breadboard was not tested again. Those runs are kept in `rig-results.tsv`. The sound needs no such check: it enters the same card as a line signal.

### What was played

- This player: v1.3.14 with the reference clip `nob`, which has no edit list to apply, so Part 1's defect plays no part here. The iPhone played the release deployed on 2026-12-12.
- The browser's own playback: a plain MP4 (H.264 and stereo AAC, the same flash and beep) in a bare `<video>` element, unmuted, with nothing of ours in the path.
- A bare page: a white flash painted by the page and a Web Audio beep, due at the same moment by the browser's clocks. Two variants map the audio clock to the page clock, one as the player does (by the reported output latency) and one by `getOutputTimestamp`.

### Results

![Audio offset at the screen for each screen and browser: the browser's own playback, this player and a bare page](rig-offsets.png)

*Each dot is one run of ten pairs. The dashed lines are the BT.1359 limits for sound ahead of picture (see Against the broadcast recommendation). [`plot-rig.py`](plot-rig.py) draws it from `rig-results.tsv`, as PNG and SVG.*

Each number is one run of ten pairs (eleven in the iPhone's own-playback runs), in ms. Only one run, on the iPhone with the flat picture, read positive.

| Screen | Browser | Browser's own playback | This player | Bare page |
|---|---|---|---|---|
| MacBook Pro built-in, 120 Hz | Chrome 157 | -38, -34 | -59, -61 | -60, -55 |
| | Safari 27.2 | -58 | -44 | |
| | Firefox 161 | | -59 | |
| ASUS VA24EQSB, external, 75 Hz | Chrome 157 | -14 | -66, -78 | -34 |
| | Safari 27.2 | -20 | -34 | |
| Galaxy S25 (Android 17) | Chrome 158 | | -63, -54, -62 | -48, -47 |
| iPhone XS (iOS 18.7), 60 Hz | Safari 18.7 | -17, -19, -18 | 360°: -49, -49, -51; flat: +8, -1, -1 | -41, -42, -41 |

Empty cells were not measured. The bare page's two numbers are the output-latency variant, then the `getOutputTimestamp` one; the ASUS has only the second, and the iPhone's three runs are all the first. In Firefox the player leaves the audio to the browser, so that cell is Firefox's own synchronisation of a DASH stream on our page.

### Reading

- The picture reaches the viewer after the sound on every screen and in every browser tried, by 14 to 78 ms, except on the iPhone with the video shown flat (below). The browsers' own playback of a plain MP4 does it too (14 to 58 ms), so part of the gap belongs to the browser and the screen, whatever the page.
- Part 1 read this player within about 20 ms of zero on the same MacBook, in the same browsers, on the same clip. The rig reads it 44 to 61 ms early there. The likeliest source of the difference is the time between the moment the browser reports for a frame and the light leaving the panel; it was not measured separately. Part 1 also times the sound at a software loopback and Part 2 at the headphone jack, but a delay in the analogue output would make the sound later and cannot account for it arriving earlier.
- `requestVideoFrameCallback` also reports an `expectedDisplayTime`, and it does not account for the gap. On the S25 it equals the callback time (median 0 ms ahead over 1195 frames). On the MacBook it is one refresh after the callback (8.3 ms at 120 Hz in Chrome 157 and Canary 160, one 60 Hz refresh, 16.7 ms, in Firefox), against a gap of 44 to 61 ms. On the devices tried the page has no value to read the delay from.
- Chrome's own playback read -38 and -34 ms on the MacBook and -14 ms on the ASUS; Safari's read -58 and -20 (one run each except Chrome on the MacBook). If those differences hold on repetition, a fixed delay added to the audio would suit one screen and overshoot on the other, so the player adds none until more screens are measured.
- In Chrome the sound leads the picture by more in this player than in Chrome's own playback: about 25 ms more on the MacBook and 52 to 63 ms more on the ASUS, where Chrome's own playback is a single run. The bare page reads like the player on the MacBook, and on the ASUS between the two, nearer Chrome's own playback. The cause is not established on the Mac. The player draws the video through WebGL; on the iPhone, showing the same video flat instead removed about 50 ms (below), and the same test has not been run on the Mac.
- In Safari the player read 14 ms nearer to zero than Safari's own playback on the MacBook and 15 ms further from it on the ASUS. Each cell is one run, and repeated cells elsewhere differ by up to about 10 ms, so one run cannot say whether these differences are real.
- On the S25 the gap is on the picture's side. Chrome reports 16 to 24 ms of output latency there, and the player shifts the sound by that. If the real output latency were zero, a wrong report could explain at most 24 ms of the bare page's 48. An audio round trip (the Pi clicks into the phone's microphone input and a page echoes it out) took 146 ms against the 61 ms Chrome reports for input plus output, so if anything the audio latency is under-reported, which would make the display delay larger still.

### Part 2 against the broadcast recommendation

Recommendation ITU-R BT.1359-1 [1] puts the detectability thresholds for sound relative to picture at about +45 ms to -125 ms, and the acceptability thresholds at about +90 ms to -185 ms, on the average, where a positive value means the sound is advanced. This page counts the other way (positive means the sound is late), so in this page's sign the detectability window is -45 ms to +125 ms and the acceptability window is -90 ms to +185 ms.

- At the screen (Part 2), every reading is inside the acceptability window. The browsers' own playback is inside the detectability window on the ASUS (-14, -20) and on the iPhone (-17 to -19), and outside it in Safari on the MacBook (-58). This player read past the -45 ms detectability limit in Chrome on all three screens where Chrome was tried and in Firefox (-54 to -78). On the iPhone with the 360° picture it read -49 to -51 in three runs, 4 to 6 ms past the limit. That is less than the spread between repeated runs elsewhere, but every iPhone run with the 360° picture on either day read past it, and over 20 minutes the player before v1.6.1 drifted to -68 ms. The Safari readings of the player on the Mac (-44 on the MacBook, -34 on the ASUS) and Chrome's own playback on the MacBook (-34, -38) lie 1 to 11 ms inside the limit, about the spread between repeated runs, so they cannot be placed firmly on either side. On the iPhone the flat picture read -1 to +8 ms, well inside the window.
- The v1.3.13 defect (Part 1) moved the sound 60 ms later for the ordinary 67 ms trim and 500 ms later for the 0.5 s trim. v1.3.13 was never measured at the screen. If the two effects add, the 67 ms trim would have landed near zero on the MacBook, and the 0.5 s trim about 440 ms late, far outside the acceptability limit.

The thresholds come from subjective tests on television material (a newsreader, Appendix 2 of the recommendation), so they are a scale for the numbers here; no listening test of this player has been run.

## 2026-12-12: the iPhone, the 360° picture against the flat one

On 2026-12-12 an iPhone XS (iOS 18.7, Safari 18.7) played the reference clip in the released player, three times with the 360° picture and three times with the same video shown flat, alternating. Flat means the player's own `<video>` element shown as a plain rectangle, with the WebGL sphere hidden; the sound path is the same (the rig driver's `--flat` option). The sensor was left in place. Earlier that day it ran Safari's own playback of the plain MP4 and the bare page, three times each.

| On the iPhone | Sound against light (ms) |
|---|---|
| This player, 360° picture | -49, -49, -51 |
| This player, picture shown flat | +8, -1, -1 |
| Safari's own playback of a plain MP4 | -17, -19, -18 |
| Bare page | -41, -42, -41 |

The player schedules the sound the same way with either picture, so the 50 ms between them comes from the picture. With the 360° picture the page draws each video frame into WebGL itself, as the bare page paints its flash, and the two read 41 to 51 ms early. Shown flat, the video is a `<video>` element that the system composites, and sound and picture met within 8 ms. Safari's own playback is also a composited `<video>` element, yet it read 17 to 19 ms early; there Safari plays the sound itself, while the player schedules it by the output latency the browser reports, so the difference may lie on the sound's side. Apple's description of the render loop puts three refreshes, 50 ms at 60 Hz, between an app drawing a frame and the frame reaching the display [2], which would account for the WebGL path. The stages were not measured separately here, and no published measurement of this difference was found. The own-playback and bare-page runs were made about four hours before the player's, and the sensor may have moved a little in between.

## 2026-12-12 and 13: the iPhone over 20 minutes (the drift correction of v1.6.1)

On the evening of 2026-12-12 the iPhone played a 20-minute copy of the reference clip with the 360° picture while the player logged its own state. The offset drifted from -52 ms in the first two minutes to -68 ms in the last two, a trend of 15 ppm by the rig. The player's log put the phone's audio clock 17 ppm fast against the video, so the sound moved earlier by about 1 ms a minute. The player corrects nothing until its own drift reading passes 20 ms, and then steps the sound back by 5 ms. That happened 57 s before the end: the 15 pairs after the step had a median of -66 ms, against -68 ms in the minute before.

A later build of the player also corrects drift inside that 20 ms band: where two decoded audio chunks join, it moves the next chunk by up to 8 samples inside their crossfade (hoast360 commits 7d99928 and b8d24d6, released in v1.6.1). In the simulated listening test ([tests/player-audio](../../tests/player-audio/README.md)), the `clock-fast` and `clock-slow` scenarios run the audio clock 40 ppm off the picture's and keep the sound within 1 ms of it.

On 2026-12-13 the same phone ran the same 20 minutes with a pre-release of v1.6.1 (hoast360 b8d24d6). The sensor sat 9 px lower in the 166 px player box than the day before; the first two minutes read -49 ms against -52 ms, within the spread between runs, so the move does not explain the difference. The offset held still (every other 2-minute block shown; each run's summary row is in [rig-results.tsv](rig-results.tsv)):

| 2-minute block | 0-2 | 4-6 | 8-10 | 12-14 | 16-18 | 18-20 |
|---|---|---|---|---|---|---|
| 2026-12-12, player before v1.6.1 (ms) | -51.6 | -56.0 | -58.1 | -60.9 | -66.0 | -67.7 |
| 2026-12-13, v1.6.1 pre-release (ms) | -49.3 | -49.5 | -50.6 | -50.0 | -49.9 | -49.0 |
| 2026-12-13, v1.6.1 player (ms) | -48.6 | -49.4 | -49.9 | -48.6 | -47.8 | -50.7 |

Each cell is the median of about 30 pairs. Over the whole run the offset drifted at 0.4 ppm, about 0.5 ms in 20 minutes, against 15 ppm the day before. The player made 110 small corrections, a net 624 samples (13 ms), which puts this run's clock difference at about 11 ppm, against 17 ppm the day before, so the same phone's clock difference varies between runs. The player needed neither its 5 ms step nor a full restart of the audio, and its own drift reading stayed within 0.1 ms of zero as a 2-minute median (within 1.8 ms second by second).

Later that day the phone ran the same 20 minutes again with the player as released in v1.6.1 (hoast360 2fa6363, the bundle the stack serves), to check the release itself rather than the pre-release. The sensor sat about 10 px higher and 19 px further right than in the pre-release's run, still inside the player box. The offset again held still: it drifted at -0.2 ppm, and every 2-minute block's median lay between -47.8 and -50.7 ms. The player made 124 small corrections, a net 656 samples (14 ms), a clock difference of about 11 ppm as in the pre-release's run, and again needed neither its 5 ms step nor a restart of the audio.

## 2026-12-13: three Android phones on the deployed player

Three phones played the reference clip on the player deployed that day, with the 360° picture: an ASUS Zenfone 9 (Chrome 158, 120 Hz, headphone jack, two sets), a Galaxy S25 (Chrome 159, USB-C audio adapter) and a OnePlus 5T (Chrome 159, 60 Hz, headphone jack). Each also ran Chrome's own playback of the plain MP4 and the bare page, and one 20-minute run.

| Phone | This player, 360° | Chrome's own playback | Bare page | 20 minutes, this player |
|---|---|---|---|---|
| Zenfone 9 | -32 to -45 (6 runs) | -3 to -15 (6) | -49 to -55 (6) | -38.5 and -38.4, drifting at most 0.13 ms a minute |
| Galaxy S25 | -35 to -46 (3) | +1.5, +154, +160 | -77 to -86 (3) | -33.5; minute medians wander between -19 and -47 with no trend |
| OnePlus 5T | -59 to -71 (3) | -5 to +13 (3) | -58 to -72 (3) | -58.7, drifting 0.009 ms a minute |

On all three phones the player put the sound 30 to 70 ms ahead of the picture and held it there for 20 minutes, so the error was a constant on the picture's side, not drift. Chrome's own playback stayed within about 15 ms, except two of the three S25 runs, where the sound came 154 and 160 ms late and grew later within the run by about 1 ms a second. A later S25 set on the same player, alternating the 360° picture and the flat one, read -18 to -52 and -20 to -56: on this phone, unlike the iPhone, showing the picture flat did not help.

## 2026-12-14: the sound tied to the frame on the screen (the v1.6.2 pre-release)

A pre-release of v1.6.2 changed how the player places the sound in Chrome. Instead of the video element's clock it uses the display time Chrome reports for each frame (`requestVideoFrameCallback`), and on Android it plays the sound a fixed 27 ms later than that time. On Android it also drew the 360° view on Chrome's low-latency canvas. The deployed player (v1.6.1) and the pre-release alternated, usually six rounds each, the reference clip throughout.

| Screen, sound output | Pre-release, 360° | Pre-release, flat | Deployed, 360° | Deployed, flat |
|---|---|---|---|---|
| Zenfone 9, 120 Hz, jack | +3 to +12 | -3 to +12 | -19 to -26 | -24 to -29 |
| Zenfone 9, 120 Hz, jack, second set (2 rounds) | +4.5, +5.0 | +6, +11 | -40, -42 | -46, -52 |
| Zenfone 9, 120 Hz, USB-C adapter | +4 to +24 | +11 to +43 | -13 to +28 | -24 to +11 |
| OnePlus 5T, 60 Hz, jack | +12 to +21 | -7 to +17 | -49 to -66 | -13 to -34 |
| Galaxy S25, refresh rate left to the phone | +21 to +32 | -25 to +14 | -27 to -46 | -51 to +8 |
| Galaxy S25, held at 120 Hz | +20 to +31 | +29 to +37 | +3 to +30 | -6 to +36 |
| MacBook Pro, Chrome | -41 to -49 | -32 to -52 | -57 to -65 | -44 to -48 |
| MacBook Pro, Safari | -39 to -41 | -25 to -29 | -39 to -49 | -24 to -28 |
| iPhone XS, Safari | -49 to -56 | -1 to -5 | -46 to -52 | -5 to 0 |

On the Zenfone and the OnePlus, through the headphone jack, the pre-release moved the sound from 13 to 66 ms ahead of the picture to between 7 ms ahead and 21 ms behind. On the Mac it moved Chrome's 360° reading by about 16 ms, without the Android constant. The iPhone did not change, because Safari reports frame times on another clock and the player does not use them ([WebKit 336220](https://bugs.webkit.org/show_bug.cgi?id=336220)). On the S25 the pre-release put the sound 20 to 37 ms late. With the screen held at 120 Hz the deployed player read late there too, unlike in every earlier S25 run; neither is explained. Through the USB-C adapter the Zenfone's readings spread over 30 ms within a cell, where Chrome's own playback through the same adapter read -1 to +2.

The rows labelled `xrlog`, `fix1` to `fix4` and `nogl` in `rig-results.tsv` come from the same days' search for the cause of silent sessions: on the deployed player, when Chrome refused the page a WebGL context (seen on Android with an earlier player tab still open, 13 of 52 sessions), the 360° set-up failed and the picture played on in silence. In `rig-results.tsv`, a run marked NO SOUND has an offset that means nothing (down to minus 1.7 s): the analyser took noise for beeps. The pre-release plays the plain video with sound instead, released in v1.6.2.

## 2026-12-15: v1.6.2's start, v1.6.3's canvas, on the Zenfone

The Zenfone (Chrome 158, headphone jack) ran four sets, driven from the Raspberry Pi with the phone under a cloth.

- **The start (v1.6.2).** The pre-release of the day before scheduled 12 s of sound ahead, so an error in the first frame-time estimate stayed for about 15 s. Scheduling 2 s ahead while the estimate settles brought the pairs of the first 12 s to 10.9 ms from the picture on average, against 18.2 (12 flat runs each way, permutation p 0.03). With that build, flat runs at 60 Hz read -2.5 to +12.0 (12 runs) against -40 to -56 for v1.6.1 (6 runs), runs at 120 Hz read -4.5 to +10.2 (16 runs), and two 20-minute runs at 120 Hz read +3.7 and +3.6.
- **The canvas (v1.6.3).** v1.6.2's low-latency canvas tore along horizontal lines on Android while the 360° view was dragged (seen on a Galaxy S25 in Brave), so the view went back to the normal canvas. The same build on the two canvases, alternating, read -6.4 to +2.2 on the normal canvas and +1.9 to +11.2 on the low-latency one (10 runs each): the normal canvas shows the picture about 8 ms later. v1.6.3 plays the sound 7 ms later while the 360° view is on the normal canvas on Android. The OnePlus 5T measured 38 ms for the same canvas, so there v1.6.3's 360° sound is expected about 30 ms early; that was not measured on v1.6.3.
- **v1.6.3 as released** (bundle 20b8d8db), 30 runs:

| Zenfone 9 | 360° | Flat | Chrome's own playback |
|---|---|---|---|
| 120 Hz | +3.0 to +10.4, median 7.3 (11 runs) | -3.4 to +8.1, median 6.2 (11) | -4.9 to -11.8 (4) |
| 60 Hz | +0.5 to +9.7 (4) | +0.5 to +17.3 (4) | -5.8, -1.4, +15.3 |

## 2026-12-16: v1.6.3 on the OnePlus 5T

The OnePlus 5T (Chrome 159, 60 Hz, headphone jack) ran v1.6.3 as released, driven from the Pi with the phone under a cloth: 6 runs with the 360° view, 6 flat and 4 of Chrome's own playback, in shuffled order.

| OnePlus 5T | 360° | Flat | Chrome's own playback |
|---|---|---|---|
| v1.6.3 | -15.9 to -29.6, median -20.0 | +5.1 to +22.4, median 16.2 | -2.1 to -0.3 |
| v1.6.2 (2026-12-14) | +11.5 to +20.9 | -6.6 to +17.3 | -5.0 to +13.4 (2026-12-13) |

The 360° view moved about 35 ms earlier (medians) between the two releases, as the canvas change predicted: v1.6.3's normal canvas costs this phone 38 ms, and the player allows 7. The flat view, which v1.6.3 did not change, read about 15 ms later than on v1.6.2 (median 16.2 against 1.6); whether that is the start schedule of v1.6.2 or run-to-run spread is not known.

## 2026-12-16: what Chrome's display time leaves out

The fixed 27 ms of v1.6.2 suited the Zenfone and not the S25. To find what it stands for, each phone ran a page that times a flash with `requestVideoFrameCallback` on a plain `<video>` source, the clip either muted with Web Audio beeps or playing its own sound, at both refresh rates, under a Perfetto trace of Chrome and SurfaceFlinger. The rig's recording was put on the trace's clock: the Pi's sample count to the Pi's clock, then to the phone's clock by 300 timed adb exchanges before and after each run (the fastest tenth kept). For each flash this gives three times on one clock: the `expectedDisplayTime` the page received (E), Chrome's own internal estimate of the display time, and SurfaceFlinger's present of the frame that carried the flash.

| Phone | Light after SurfaceFlinger's present (the panel) | Light after Chrome's internal estimate | Light after the page's E | Runs |
|---|---|---|---|---|
| Zenfone 9, Android 14, Chrome 158 | 13.8 | 14.7 to 14.9 | 29.4 to 29.5 | 40 |
| Galaxy S25, Android 17, Chrome 159 | 6.4 | 6.9 to 7.0 | 6.3, 39.7 or 73.3, by the depth SurfaceFlinger queued the frame at | 148 |
| OnePlus 5T, Android 10, Chrome 159 | not recorded | not recorded | 27.2 to 27.3 | 84 |

- E leaves out the time the frame waits in the system compositor. On the Zenfone that is 15.7 ms on every flash (438 of 438). On the S25 it is 0, 33 or 67 ms, by the depth at which SurfaceFlinger queues the frame, and the depth can change in the middle of a run; most flashes were at 33 ms.
- Chrome's internal estimate includes that wait and lands within 1 ms of the present on both phones. Chrome passes it to the page only for WebRTC video (Chromium change 7829772). For a normal video element, src or MSE, the page gets the frame's start time plus one refresh. A report asking for the same change for normal video was filed the same day as [Chromium 597427358](https://issues.chromium.org/issues/597427358).
- What remains after the present is the panel's own delay, 13.8 ms on the Zenfone and 6.4 ms on the S25. No browser can know it.
- A fixed allowance like the player's 27 ms stands for the sum of the two, 29.5 ms on the Zenfone. No single value fits the S25, whose wait changes during playback.
- The muted clip with Web Audio beeps and the clip playing its own sound gave the same picture times on both phones. Both are a plain `<video>` source. The player feeds its video through MSE, so the same clip was then traced through MSE on the OnePlus 5T, 6 runs alternating with 6 of the plain source, both muted with Web Audio beeps: the light came 27.1 ms after E either way, every run median between 26.9 and 27.3 ms. In Chromium's code both go through the same `VideoFrameCompositor`. The report's first attachment had called the muted runs "MSE page"; a correction and a corrected attachment followed on the issue.
- The OnePlus 5T (Android 10, Chrome 159; 84 runs, 904 flashes) records no SurfaceFlinger frame timeline, so there only E can be placed: the light came 27.3 ms after it, 26.4 to 27.7 ms per run in 82 of 84 runs, the same with Web Audio beeps and with the clip's own sound. The page's Web Audio beeps, scheduled by `getOutputTimestamp`, were heard within 0.15 ms of where they were aimed (median of 41 runs).
- The clock link over Wi-Fi is good to about ±2 ms per run. Twelve S25 runs on a USB cable (±0.3 ms) gave 6.1 to 6.5 ms for the panel, median 6.4, the same as over Wi-Fi; a twelfth run, where the phone's clock stepped by 134 ms between the two exchanges, is left out.
- On the S25, Chrome's own playback of the clip put its sound about 160 ms after the picture in every traced run, while the Zenfone through the same USB-C adapter stayed in step. Whether Chrome is told the output delay of the S25's USB audio has not been checked yet.

The page, the driver and the analysis are in [trace/](trace/) ([README.md](README.md#traces-chromes-frame-times-against-the-light)). The traces, about 50 MB each, are not committed.

## 2026-12-16: where the 360° view's delay goes on the OnePlus 5T

v1.6.3's normal canvas costs the OnePlus 5T 38 ms in the 360° view, against 8 on the Zenfone. To see where, the phone played the v1.6.3 production bundle in 360° and flat, 3 rounds of each, under a Perfetto trace of Chrome's viz, gpu, cc and media events (Android 10 records no SurfaceFlinger frame timeline). For each decoded video frame the trace gives the moment the GPU process has it ready, the page's WebGL draw of it (360° only), the start of the next display frame Chrome composites, and that frame's presentation. Medians over all frames of each run:

| OnePlus 5T, v1.6.3 | ready to the page's draw | to the display frame | display frame to presentation | total |
|---|---|---|---|---|
| 360°, runs 1, 2, 3 | 10.7, 8.2, 8.1 ms | 9.1, 10.2, 10.4 ms | 41.8, 42.6, 42.8 ms | 57.5, 58.2, 58.9 ms |
| Flat, runs 1, 2, 3 | none | 5.4, 4.0, 4.0 ms | 21.1, 20.9, 21.0 ms | 27.0, 24.9, 25.1 ms |

The 360° view takes about 32 ms longer. The rig agrees: in the same runs the 360° view read 30 ms earlier than flat (mean of the run centres, -17.8 against +12.2 ms), on top of the 7 ms by which the player already delays its sound in 360°. The time goes in two parts:

- About 14 ms waiting: the 360° frame waits for the page's next animation frame and then for the display frame after it, where the flat video goes to the compositor directly.
- About 21 ms from the display frame to the screen: the 360° frame is composited on the GPU in every display frame (a render pass in 3145 of 3145 frames), while the flat video is handed to the display as an overlay (705 render passes in 1891 frames).

Is the second part GPU load, from drawing at the phone's full pixel ratio (2.625) with antialiasing? Four more rounds (18:12 to 18:26, shuffled) played the 360° view at the phone's pixel ratio and at pixel ratio 1 (`?legacydpr`): -15.7, -26.8, -20.1 and -21.5 ms (mean -21.0) against -20.0, -16.2, -26.5 and -19.9 ms (mean -20.7). The same. Chrome's events were missing from those four traces, so this answer rests on the rig alone.

So the delay is the path (canvas, then composition on the GPU, then one more refresh), not the amount drawn. At the time the player had no way to see when a canvas frame reaches the screen (`requestVideoFrameCallback` reports the video element's own path). Since player rf92 it has one in Chrome 145 and later: a small element painted together with the canvas is timed by the Element Timing API, whose `presentationTime` is when that drawing was shown. Other browsers report nothing about it, and there rf92 used a fixed 50 ms, 44 ms in Safari. Later builds use other values, given under the dates below. The rig runs of both sets are in `rig-results.tsv` (`opd-*`, `opdpr-*`); the analysis is [trace/canvas-chain.py](trace/canvas-chain.py).

## 2026-12-31: the sound held behind the picture (the player for v1.7.6)

Up to v1.7.5 the sound was placed by the video element's frames, with a fixed allowance for the 360° canvas. The canvas path takes a different time on each phone, and on the OnePlus it changes during playback (49, 66 or 82 ms), while the sound is scheduled seconds ahead and cannot follow. In v1.7.6 the 360° view holds the sound 120 ms behind the video element, keeps the decoded frames, and draws the frame that belongs to the sound heard when that drawing is on the screen. Chrome 145 and later report the time from drawing to screen (Element Timing).

Two phones played the 21-minute clip through the headphone jack, two runs per cell with about 307 pairs each. The table gives the mean of each run and, in brackets, the standard deviation of its pairs.

| Phone, view | v1.7.5 | Build rf92, for v1.7.6 |
|---|---|---|
| Zenfone 9, 120 Hz, 360° | +21.5, +23.4 ms (5.5, 6.5) | +3.3, +2.9 ms (5.3, 5.6) |
| Zenfone 9, 120 Hz, flat | +10.4, +10.3 ms (9.8, 10.0) | +1.7, +1.5 ms (9.9, 10.2) |
| OnePlus 5T, 60 Hz, 360° | -13.2, -15.3 ms (13.9, 12.5) | -0.2, +0.6 ms (7.3, 6.6) |
| OnePlus 5T, 60 Hz, flat | +11.1, +10.9 ms (9.9, 10.2) | +2.3, +2.3 ms (10.2, 10.2) |

- With the new build both phones and both views read within 4 ms of zero. With v1.7.5 the two phones were 35 to 39 ms apart in 360°, so no single allowance could have suited both.
- In 360° on the OnePlus the pairs spread half as much, because the picture now follows the changes in the path.
- The new build does not drift: a line through the pairs of a run changes by at most 1.0 ms in 10 minutes. On the OnePlus in 360°, v1.7.5 changed by 2.5 and 3.1 ms in 10 minutes.
- The flat view does not use the canvas, yet it moved by 9 ms on both phones. 6 ms of that is the delay of the player's own limiter, which v1.7.5 left out when it placed the sound by the video frames. The other 3 ms have not been traced.

On the iPhone XS (Safari 18.7) a trial build of the same design read +1.3 to +4.9 ms in 360° (five runs of ten pairs) and +3.3 ms over 21 minutes, where v1.7.5 reads about -50 ms. Flat it read -3.3 and -3.1 ms. Safari does not report the time from drawing to screen, so a fixed value is used there. The finished player was measured on the iPhone the next day (below).

One OnePlus run of v1.7.5 was stopped after 38 pairs, when the phone was used during the run; it read -14.2 ms and is not in the table. After rf92 the player changed in how many frame textures it keeps, a message in Safari's log, and how a live stream starts when Play is pressed some time after the page opened.

A third pair of runs on 2027-01-01, with the sensor still in place and the player build rf95, which has those changes: 360° +0.2 ms (spread 6.4), flat +3.1 ms (spread 10.3), 314 pairs each. A line through the pairs changes by 0.2 ms in 10 minutes or less.

**The Galaxy S25 on 2027-01-01** (Chrome 159, build rf96, on battery, through the Unitek M1204A USB-C adapter):

| View | Length | Screen rate | Mean (spread) |
|---|---|---|---|
| 360° | 21 min, 315 pairs | chosen by the phone | +16.0 ms (3.6) |
| flat | 21 min, 315 pairs | chosen by the phone | -7.7 ms (16.4), two levels: about +5 and -29 ms |
| flat | 10 min, 148 pairs | chosen by the phone: 30 Hz from 25 s on | -29.8 ms (6.5) |
| flat | 10 min, 149 pairs | held at 120 Hz | +35.2 ms (9.5), two levels: about +38 and +6 ms |

- In 360° the offset is steady, 0.4 ms of change in 10 minutes. The same adapter made the sound of the Zenfone 9 about 12 ms later than its headphone jack did (2026-12-31), which would leave about 4 ms here. The S25 has no headphone jack to check that with.
- Flat, the picture moves by whole video frames of 33 ms. The system traces of December had shown that the S25 queues the plain video 0, 1 or 2 frames deep, and that Chrome's frame time does not tell the page. The two 10-minute runs show that the depth goes with the screen's refresh rate. At 120 Hz it still changed, for about 10 % of the pairs. The rate was not recorded in the 21-minute run.
- The 360° view does not use that queue, and the player measures its path to the screen.

**The Zenfone 9 on 2027-01-01** (Chrome 159, build rf96, headphone jack, screen held at 120 Hz where the phone allowed it):

| View | Length | Mean (spread) | Pairs moved by a frame |
|---|---|---|---|
| 360° | 10 min, 155 pairs | +2.7 ms (5.0) | 0 |
| flat | 10 min, 154 pairs | +1.1 ms (10.5) | 12 |
| 360°, screen rate logged | 21 min, 315 pairs | +1.0 ms (8.7) | 17 |
| flat, screen rate logged | 21 min, 315 pairs | -4.3 ms (22.6) | 87 |

- The first two rows are the result. The other two were recorded before them, minutes after the phone had restarted and while a script read the screen rate from SurfaceFlinger once a second. The averages hold, but the picture moved by a frame far more often. Which of the two did that was not separated, so the script is not used any more.
- In the logged flat run the phone went from 120 to 60 Hz after 17 s, although both limits were set to 120.

**The iPhone XS on 2027-01-01** (iOS 18.7, Safari 18.7, 60 Hz, Lightning adapter), 21 minutes per run:

| Player | View | Mean (spread) | Pairs |
|---|---|---|---|
| v1.7.5 (rf91) | 360° | -53.6 ms (9.6) | 309 |
| rf96 | 360° | +10.2 ms (5.0) | 311 |
| rf96 | flat | -4.2 ms (4.8) | 311 |
| rf97 | 360° | +0.2 ms (5.2) | 311 |
| rf97 | 360° | -0.3 ms (8.9) | 310 |

- Safari does not report when a drawing reaches the screen, so the player uses a fixed value there. In rf96 it was 44 ms, and the sound came 10 ms late. In short runs taken turn about, the trial build of the day before read +3.8 to +5.6 ms (three runs) and rf96 +6.7 to +11.0 ms (eight runs).
- The cause was an assumption. The trial build used 35 ms. The finished player also counts the output latency that Safari's sound timestamp leaves out ([WebKit 332977](https://bugs.webkit.org/show_bug.cgi?id=332977)), and the value was raised by 9 ms because that latency was taken to be 11 ms. Logged on the phone, it is 2 ms. rf97 uses 34 ms and read -0.4 to +0.9 ms in four short runs.
- 34 ms is the value of one phone. Another iPhone, or Safari on a Mac, may need another one.
- No run drifts: a line through the pairs changes by at most 0.6 ms in 10 minutes.

**Gaps in the long recordings.** From the evening of 2026-12-31 on, most of the 21-minute recordings of the Android phones have one to three places where 0.5 to 1.3 s of both light and sound is missing. The recorder's buffer was too small: these recordings are written to the Pi's USB drive, and the iPhone's, written to memory, have none. With a buffer of 2 s since 12:47 on 2027-01-01 the gaps are gone: 18 of them in 16 recordings (293 minutes) before the change, none in 7 Android recordings (about 120 minutes) after it. Light and sound are lost together, so the offsets of the other pairs are not touched.

## 2027-01-01, evening: the original HOAST360, and v1.7.6 on a Mac

**The original HOAST360** (commit afee17d, May 2021) against v1.7.5 and rf97, in turn, four runs of 44 s each, then 10 minutes of the original. 360° view, Chrome 159, headphone jack.

| Phone | Original, 10 minutes | v1.7.5 | rf97 |
|---|---|---|---|
| OnePlus 5T, 60 Hz | -58.0 ms (spread 10.4, from -82 to -35, 155 flashes) | -14.4 ms | +0.8 ms |
| Zenfone 9, 120 Hz | -22.9 ms (spread 5.1, from -38 to -13, 155 flashes) | +20.9 ms | +3.0 ms |

It plays the sound through the browser's own element and does not correct the offset. It cannot be compared on an iPhone, where Safari does not play the 16-channel Opus it needs.

**A MacBook Pro (M3 Max, macOS 15.8.5)**, headphone jack into the Maya, runs of 30 to 40 s, the flashes of a kind pooled. On the built-in screen rf97 was also recorded in a few single runs (`t0101`, `n0101`, `p0101` and `s0101` in `rig-results.tsv`). They are not in the table and would change its means by less than 1 ms:

| Screen | Browser | View | Build | Mean (spread) | Flashes |
|---|---|---|---|---|---|
| built-in, 120 Hz | Safari 27.3.1 | 360° | rf91 (v1.7.5) | -44.3 ms (4.2) | 26 |
| built-in, 120 Hz | Safari 27.3.1 | 360° | rf97 | +6.2 ms (6.3) | 28 |
| built-in, 120 Hz | Safari 27.3.1 | flat | rf97 | -32.3 ms (6.7) | 24 |
| built-in, 120 Hz | Chrome 159 | 360° | rf91 (v1.7.5) | -34.2 ms (8.4) | 25 |
| built-in, 120 Hz | Chrome 159 | 360° | rf97 | -18.7 ms (2.5) | 25 |
| built-in, 120 Hz | Chrome 159 | 360° | 18 ms added | +1.2 ms (2.8) | 21 |
| built-in, 120 Hz | Chrome 159 | flat | rf97 | -40.1 ms (10.1) | 24 |
| ASUS VA24EQSB, 75 Hz | Chrome 159 | 360° | rf97 | -5.6 ms (7.4) | 28 |
| ASUS VA24EQSB, 75 Hz | Chrome 159 | 360° | 18 ms added | +8.9 ms (9.1) | 7 |
| ASUS VA24EQSB, 75 Hz | Chrome 159 | 360° | 10 ms added | +5.8 ms (8.2) | 21 |
| ASUS VA24EQSB, 75 Hz | Safari 27.3.1 | 360° | rf97 | +20.5 ms | 21 |

Picture and sound timed apart against the Mac's clock, 14 flashes and beeps per run (`trace/mac-abs.cjs`, WebGL canvas):

| | Chrome: light after the reported time | Chrome: sound after its own time | Safari: light after the animation frame | Safari: sound after its own time |
|---|---|---|---|---|
| built-in, 120 Hz | 27.1 ms | 0.7 ms | 49.9 ms | 12.1 ms |
| built-in, 120 Hz, no second screen | 26.9 ms | 0.5 ms | 49.7 ms | 12.1 ms |
| built-in, set to 60 Hz | 26.1 ms | 0.4 ms | 56.2 ms | 12.0 ms |
| ASUS VA24EQSB, 75 Hz | 10.1 ms | 0.1 ms | 34.6 ms | 12.1 ms |
| built-in, sound through a Unitek M1204A | 26.9 ms | 8.0 ms | 49.2 ms | 18.4 ms |

- The built-in screen shows the picture about 17 ms later than the ASUS, in both browsers. The next section traces it. The browsers' own playback had shown it in November: -34 and -38 ms in Chrome on the built-in screen, -14 on the ASUS.
- A page cannot tell the two screens apart: Chrome reports neither as high dynamic range. Adding 18 ms, right for the built-in screen, put the ASUS 9 ms late in one run. Adding 10 ms, the middle, was tried too and dropped: it would only share out a difference whose cause is not known. The player stays at rf97.
- Safari reports 2 ms of output latency and its sound leaves 12 ms after its own time. Its 34 ms stays, since the two errors partly cancel on the built-in screen and the iPhone.
- The Unitek adapter adds 6 to 7.5 ms on the Mac that the browser does not know of, where the Zenfone had shown 12 to 14. So at most part of the S25's 12 ms is the adapter itself.

**The jack's pulses.** Through a TRRS splitter, the Mac looked for a microphone every 3.8 s ("Begin mic detection" in the kernel log), each time with a full-scale pulse on the headphone line. 28 of the 180 beeps of the first set were hit and are left out. With the plain stereo plug there are none. 36 of the 98 Mac recordings of November and December have the pulses too. Their offsets have not been computed again; the 53 recordings of the `mac2-` set behind the v1.6.2 rows of RESULTS.md have none.

## 2027-01-01, late evening: the MacBook's 17 ms, and Firefox

**Where the 17 ms come from.** A small program that draws through Metal, without a browser, asked macOS when each of 14 flashes was presented:

| Screen | Light after the presented time |
|---|---|
| built-in, 120 Hz | 19.0 ms |
| built-in, set to 60 Hz | 26.8 ms |
| ASUS VA24EQSB, 75 Hz | 10.4 ms |

The built-in screen's values are the ASUS's 10 ms and one refresh more (8.3 and 16.7 ms), so it lights up one refresh after the time macOS gives. Chrome's reported time is 8 ms earlier still at 120 Hz and the same as macOS's at 60, which is why the difference between the screens comes to 17 ms at both rates.

**Firefox and Canary on the Mac**, rf97 and then the builds of the Firefox fix, runs of 30 s, 7 flashes each:

| Screen | Browser | View | Build | Mean (spread) | Flashes |
|---|---|---|---|---|---|
| built-in, 120 Hz | Canary 162 | 360° | rf97 | -20.1 ms (2.8) | 21 |
| built-in, 120 Hz | Firefox 163 | 360° | rf97 | -49.1 ms (12.7) | 21 |
| built-in, 120 Hz | Firefox 163 | 360° | rf99a: the sound from the player's own feed | -20.2 ms (18.2) | 21 |
| built-in, 120 Hz | Firefox 163 | 360° | rf99b: and each frame copied once it is on | -12.4 ms (13.2) | 21 |
| built-in, 120 Hz | Firefox 163 | flat | rf97 | -30.0 ms (5.3) | 21 |
| built-in, 120 Hz | Firefox 163 | flat | rf99b | -33.1 ms (6.0) | 21 |
| ASUS VA24EQSB, 75 Hz | Firefox 163 | 360° | rf97 | -42.0 ms (12.9) | 21 |
| ASUS VA24EQSB, 75 Hz | Firefox 163 | 360° | rf99a | -18.1 ms (16.5) | 21 |

Up to rf97 Firefox played the sound through the video element, so the player could not hold it for the picture. Two faults of Firefox's frame callback showed up with the change. It names about a quarter of the frames one refresh before they are on, and a copy made then still holds the frame before: in a clip with numbered frames, 121 of 501 copies. And it runs at most about 25 times a second, so some frames are never named ([Mozilla 1935256](https://bugzilla.mozilla.org/show_bug.cgi?id=1935256)). The player waits for the first and can do nothing about the second.

**Firefox 162 on two phones**, headphone jack, picture and sound timed apart against the phone's clock, 14 flashes and beeps per run:

| Phone | Light after the animation frame | Sound after the page's clock | Delay Firefox reports |
|---|---|---|---|
| Zenfone 9, Android 14, 120 Hz | 28.5 or 37 ms | 18 ms | 15 ms |
| Zenfone 9, set to 60 Hz | 62 ms | 19 ms | 15 ms |
| OnePlus 5T, Android 10, 60 Hz | 58.5 or 75 ms | 28 ms | 80 ms |

- The way to the screen is three refreshes, as Firefox's and Android's sources have it: Firefox composites at the next one, Android takes the result at the one after and shows it at the third. On some flashes it is four. A frame too many then probably waits in Android's queue: with the canvas drawn 30 times a second instead of 120, 25 of 28 flashes took three. The player draws at every refresh, as a phone held in the hand makes it do anyway, and allows three.
- The OnePlus's 80 ms belongs to another output. Firefox asks Android for the delay of music in general (`AudioManager.getOutputLatency`). Qualcomm's Android answers for the deep buffer, which was asleep, while Firefox played on the fast output. With `audio.deep_buffer.media` switched off Firefox reports 48 ms. With the deep buffer taken out of the phone's audio configuration it also reports 48, and the sound still comes after 30. Both were put back. Firefox does this on Android 11 and older ([Mozilla 1612093](https://bugzilla.mozilla.org/show_bug.cgi?id=1612093)).

The same phones in the player:

| Phone | View | Build | Mean (spread) | Flashes |
|---|---|---|---|---|
| Zenfone 9, 120 Hz | 360° | rf97 | -38.1 ms (9.6) | 20 |
| Zenfone 9, 120 Hz | 360° | rf99d: sound from the feed, 34 ms allowed to the screen | +2.4 ms (13.5) | 98 |
| Zenfone 9, 120 Hz | 360° | rf99e: three refreshes allowed | -2.5 ms (10.7) | 22 |
| Zenfone 9, 60 Hz | 360° | rf99d | -20.1 ms (10.2) | 22 |
| Zenfone 9, 60 Hz | 360° | rf99e | -9.0 ms (14.1) | 22 |
| Zenfone 9, 120 Hz | flat | rf99d | -6.3 ms (2.8) | 10 |
| OnePlus 5T, 60 Hz | 360° | rf97 | -48.5 ms (15.1) | 22 |
| OnePlus 5T, 60 Hz | 360° | rf99d, 4 minutes | -76.3 ms (18.5) | 61 |
| OnePlus 5T, 60 Hz | 360° | rf99e, 4 minutes | -60.9 ms (16.7) | 61 |
| OnePlus 5T, 60 Hz | flat | rf99d | -82.6 ms (8.6) | 22 |

On the OnePlus the change from 34 ms to three refreshes should move the offset by 16 ms and moved it by 15.4. In 22 s of playback there, 119 of about 655 frames were never named. Where the first frame of a flash is missing the flash is short, and those pairs read 28 ms earlier than the others (8 of 61 with rf99e, 13 of 61 with rf99d).

The release carries rf99, which is rf99e built from the committed source. Six runs of the evening are left out: Firefox's question about notifications covered the picture, or the flat view stayed black.

## 2027-01-02: Firefox in the background, and a check of the offset

rf99 muted the video element in Firefox. With the app in the background on the OnePlus, the element then ran on a clock of its own: after 38 s the picture was 6 s ahead of the sound. Firefox also offered no media control. In rf100 the element is captured at zero gain and follows the clock of the sound, as it did up to rf98. In two background runs of 45 s each the two stayed together within 0.1 s. The sound itself ran about 10 % slow in the background in both, and 13 % slow in two runs of rf98.

The offset in the 360° view, OnePlus 5T, Firefox 162, 60 Hz, runs of 240 s one after the other:

| Build | Mean (spread) | Flashes |
|---|---|---|
| rf99 | -57.5 ms (15.7) | 61 |
| rf100 | -62.1 ms (17.6) | 61 |

The difference is within the noise (standard error 3 ms), and rf99e had given -60.9 ms the evening before. The MacBook has not been measured again with rf100.

On the Zenfone 9 at 120 Hz, Firefox 162, three runs of 40 s with rf100 gave -8.4, -2.4 and -11.4 ms, together -7.4 ms (15.9) over 30 flashes. rf99e had given -2.5 ms over 22 flashes the evening before; the difference is within the noise (standard error 4 ms).

**Firefox on the Galaxy S25** (Android 17, Firefox 162, 120 Hz, through the Unitek M1204A USB-C adapter), three runs each:

- Timed apart, 14 flashes and beeps a run: the sound came 14.5, 11.7 and 14.8 ms after the time Firefox gives (medians). The same adapter added 12 to 14 ms on the Zenfone in Chrome. The light came 47.3, 38.8 and 38.6 ms after the drawing. The clock link over Wi-Fi was good to about 5 ms.
- In the 360° view with rf100: +11.2, +7.1 and +5.8 ms, together +8.0 ms (17.5) over 33 flashes.

### The frames Firefox does not report

Firefox runs `requestVideoFrameCallback` at most about 25 times a second, so of a 30 fps video one frame in six is never reported, and rf100 drew the one before it in its place. In rf101 the player works out from the reported frames when the next one is on, and copies it then. Zenfone 9, Firefox 162, 360° view, 120 Hz, headphone jack, runs of 5 minutes in the order rf100, rf101, rf101, rf100, and the final build last:

| Run | Mean (spread) | Flashes | A frame late | A frame early |
|---|---|---|---|---|
| rf100 | -12.7 ms (14.6) | 75 | 20 | 0 |
| rf101, trial | -3.2 ms (4.9) | 75 | 1 | 0 |
| rf101, trial | -2.2 ms (7.7) | 75 | 0 | 4 |
| rf100 | -14.4 ms (16.9) | 75 | 25 | 1 |
| rf101, final | -2.4 ms (4.3) | 75 | 0 | 1 |

A flash counts as late or early when it lies more than 15 ms from the median of its run. Together rf101 reads -2.6 ms (5.8) over 225 flashes and rf100 -13.6 ms (15.8) over 150.

The OnePlus 5T at 60 Hz gains less. Firefox 162, 360° view, headphone jack, runs of 5 minutes one after the other on 2027-01-02:

| Run | Mean (spread) | Flashes | A refresh or more late | Early |
|---|---|---|---|---|
| rf101, final | -58.4 ms (13.9) | 76 | 12 | 1 |
| rf100 | -64.4 ms (17.3) | 76 | 21 | 1 |
| rf101, final | -60.0 ms (15.2) | 76 | 12 | 4 |

Together rf101 reads -59.2 ms (14.6) over 152 flashes. About 50 ms of that is the wrong delay Firefox reports on this phone. One flash in six still comes late with rf101. Two traces on the phone without the photodiode (40 and 70 s) compared the time of each drawing in the page with the time SurfaceFlinger put it on the screen. The page drew at every refresh. In the longer trace 19 % of the drawings reached the screen one refresh, 16.7 ms, later than the others, and in the shorter one 0.1 %. They come in stretches of up to a few seconds, which often begin where a refresh got no new picture. The delay therefore arises after the page, which cannot see it.

The Galaxy S25, Firefox 162, 360° view, 120 Hz, Unitek M1204A adapter, the same day and the same order:

| Run | Mean (spread) | Flashes | 15 ms or more late | Early |
|---|---|---|---|---|
| rf101, final | +11.1 ms (9.0) | 76 | 6 | 1 |
| rf100 | +5.2 ms (17.0) | 76 | 18 | 4 |
| rf101, final | +13.5 ms (6.9) | 76 | 1 | 2 |

Together rf101 reads +12.3 ms (8.1) over 152 flashes.

### Copies made at the edge of a frame

The player can read the picture number back from the copy it draws, and on the OnePlus 5T some copies held the frame before or after the one they were made for. Firefox changes the picture of the element by its own clock, between two refreshes, and that moment wandered by up to 8 ms (3300 numbered frames). A copy made close to it can hold the wrong frame. rf102 keeps how far inside a frame's time each copy was made and copies the frame again at the next drawing when that one is further inside. Share of drawings with the right frame, OnePlus 5T, Firefox 162, 360° view, 60 Hz:

| Clip | rf101 | rf102 |
|---|---|---|
| 25 fps | 95.6 % | 100 % |
| 30 fps | 91.8 to 93.6 % | 99.9 to 100 % |
| 60 fps | 82.9 to 84.6 % | 83.1 to 85.4 % |

At 60 fps a frame is on for one drawing only, so there is no second copy.

On the rig, runs of 3 minutes on 2027-01-02. The first six alternated, and the version called trial differs from the final one only in clips with few drawings per frame, such as 60 fps at 60 Hz:

| Run | Mean (spread) | Flashes | Earliest | Flashes more than 25 ms too long or short |
|---|---|---|---|---|
| rf102, trial | -58.3 ms (9.2) | 46 | -78 | 0 |
| rf101 | -61.9 ms (13.1) | 46 | -110 | 4 |
| rf102, trial | -58.2 ms (9.1) | 46 | -79 | 0 |
| rf101 | -63.9 ms (12.7) | 46 | -104 | 2 |
| rf102, trial | -59.9 ms (11.4) | 46 | -83 | 1 |
| rf101 | -60.2 ms (10.8) | 46 | -94 | 5 |
| rf102, final | -57.3 ms (7.3) | 46 | -74 | 0 |
| rf102, final | -57.4 ms (8.7) | 46 | -78 | 1 |

The Zenfone 9 gains as well. Firefox 162, 360° view, 120 Hz, headphone jack, runs of 3 minutes in this order:

| Run | Mean (spread) | Flashes | 15 ms or more early | Flashes more than 25 ms too long or short |
|---|---|---|---|---|
| rf102 | -2.4 ms (2.8) | 45 | 0 | 0 |
| rf101 | -1.5 ms (8.8) | 45 | 3 | 4 |
| rf102 | -4.5 ms (2.5) | 45 | 0 | 0 |
| rf101 | -0.9 ms (7.0) | 45 | 2 | 4 |

So does the Galaxy S25. Firefox 162, 360° view, 120 Hz, Unitek M1204A adapter, runs of 3 minutes in this order:

| Run | Mean (spread) | Flashes | 15 ms or more late | 15 ms or more early | Flashes more than 25 ms too long or short |
|---|---|---|---|---|---|
| rf102 | +8.6 ms (4.7) | 46 | 0 | 0 | 0 |
| rf101 | +14.2 ms (9.1) | 46 | 4 | 1 | 4 |
| rf102 | +8.1 ms (6.2) | 46 | 0 | 0 | 0 |
| rf101 | +16.2 ms (7.4) | 46 | 0 | 2 | 2 |

Together rf102 reads +8.4 ms (5.5) over 92 flashes and rf101 +15.2 ms (8.3) over 92. Both include the adapter's own delay, 12 to 14 ms on the Zenfone. Why the mean also fell by about 7 ms has not been examined.

On the OnePlus the spread is smaller and the mean hardly moves, because most of it is the wrong delay Firefox reports on this phone. The picture is still 15 ms or more late for 26 of the 230 flashes with rf102, and for 22 of the 138 with rf101. These are the drawings that reach the screen a refresh late, described above, and no copy can prevent that.

Longer runs of rf100 on the Zenfone the night before, up to 21 minutes each:

| Browser and view | Mean (spread) | Flashes |
|---|---|---|
| Chrome, 360° | +3.8 ms (5.2) | 307 |
| Chrome, flat | +1.7 ms (10.0) | 307 |
| Firefox, 360° | 0.0 ms (16.3), stopped after 18 minutes | 266 |
| Firefox, 360° | -8.5 ms (15.1) | 308 |
| Firefox, flat | -7.3 ms (5.0) | 308 |

In the flat view in Chrome the first flash came about 42 ms early in 7 of 8 short runs, at 60 and at 120 Hz. The measurement caused it: `FLAT=1` switched to the flat view just after playback had started. On 2027-01-02 ten short runs did so again and ten switched before the start (`FLAT_FIRST=1`), in turn, rf102, 120 Hz:

| Switch to the flat view | First flash | The other flashes, mean (spread) |
|---|---|---|
| after the start | +38 to +40 ms in 5 runs, +7 or +8 ms in 5 | +4.0 ms (9.4), 80 flashes |
| before the start | -11 to -20 ms | +2.0 ms (9.1), 79 flashes |

Short flat runs therefore need `FLAT_FIRST=1`. In long ones the first flash hardly counts.

## Limits of the entries of 2026-11-27 to 2026-12-13

- **Spread between runs, Part 1.** Within a run the ten pairs agree to about 2 ms in Chrome and Firefox (standard deviation 0 to 2 ms) and less well in Safari (up to 9 ms). Between runs they do not: outside Safari there is one run per cell, and single cells sit 20 to 30 ms from their neighbours for no reason this harness can name (Canary `live` at 18 ms, Canary with the empty edit skipped `trim` at 21 ms). Differences under about 30 ms between cells are not results. Safari's two runs near -60 ms are 40 to 50 ms from their neighbours and are described under Reading.
- **Spread, Part 2.** Within a run the ten pairs spread more than in Part 1: a standard deviation of 3 to 15 ms for this player, 4 to 5 ms for the browsers' own playback on the ASUS and in Safari, and 15 to 33 ms for Chrome's own playback on the MacBook (one of those runs has a single pair at +56 ms) and for the bare page on the MacBook and the S25. Where a cell was repeated, the runs agree to about 10 ms. Most cells are one run.
- **Sensor fitted the wrong way round, Part 2.** Every run in Part 2 before the iPhone's had the sensor module's back toward the screen and its potentiometer turned down. Checked against an LED on 2026-12-11, each of the two alone made the light's edge come later, by about 0.8 ms (back toward the light) and 0.5 ms (potentiometer down), and widened its spread; the two together were not measured, and neither was checked against a screen. A later light edge makes the sound read slightly more early than it is, by about a millisecond, against a spread of 3 to 15 ms within a run, so the Part 2 numbers stand. Later runs face the module's front toward the screen with the potentiometer at its maximum.
- **Part 2 covers one clip and four screens.** Only the reference clip was played on the rig, so the edit-list fix itself was verified by the browser's timing alone. The S25 has no reading of Chrome's own playback, and no television has been measured.
- **Beep timing corrected, Part 2.** Until 2026-12-12, `analyze-rig.py` timed each beep 2.5 ms early, because each 5 ms moving average was timed at the start of its window instead of its centre, half a window (2.5 ms) before the step it smooths. Every run here has been analysed again, and each moved by +2.5 ms; the differences between cells did not change. The analyser now reports the sample standard deviation, about 5 % larger than the figures it gave before. `test_analyze_rig.py` checks the analyser against recordings with known offsets. Part 1's analyser uses the same window, but it times its calibration clicks the same way, so the error cancels there.
- **Safari with the display asleep.** The first Safari runs of 2026-11-27 were made between midnight and 6:00 with nobody at the Mac and read -18 to -98 ms on every clip in v1.3.14 by the browser's timing (in v1.3.13, -30 to -40 ms on the three clips its defect does not touch). With the display kept awake the same day they read as in the tables. Run again with the display asleep (confirmed by `system_profiler`), Safari read -34 to -41 ms on four clips of five (`trim` -12), with a wider spread within each run, while Chrome in the same state read -7 and -11 ms. So a sleeping display moves Safari's reading by about 25 ms and not Chrome's. Those runs are in `results.tsv`, marked overnight, and are not in the tables. Run with the display awake.
- **Rig runs that are not used.** In the first S25 runs the sensor module's indicator LED switched on during each flash, next to the photodiode, and moved the measured edge by 15 to 20 ms. It is taped over now. One of those runs (`ctrl`) played with no sound at all: the player's audio feed stayed in "underrun" for the whole playback. It did not recur in eight later runs.
- **The first round's clips were flawed.** On 2026-11-21 and 22 the beeps started 9 and 20 ms late in alternate slots (the tone was switched on per 1024-sample frame), the third flash of every clip started one frame late (a floating-point miss in the flash expression), and the `live` flash was 19 ms late (2.714 s is not on the 30 fps frame grid). Those numbers read about 15 ms too late and are kept only in `results-first-clips.tsv`. They showed the same defect and the same fix.
- **On-demand clips, not the live stream.** The live path serves the same player and the same feed, but this harness plays DASH files it controls. The live list is covered by the `live` clip.
- **Firefox and Safari run through WebDriver**, Chromium through Playwright. The page and the recording are the same.

## References

1. Recommendation ITU-R BT.1359-1, *Relative timing of sound and vision for broadcasting* (1998). [PDF](https://www.itu.int/dms_pubrec/itu-r/rec/bt/R-REC-BT.1359-1-199811-I!!PDF-E.pdf)
2. Apple, *Understanding hitches in your app*, Xcode documentation. [Web page](https://developer.apple.com/documentation/xcode/understanding-hitches-in-your-app)
