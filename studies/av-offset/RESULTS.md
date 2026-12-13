# Sound against picture in the player: by the browser's timing, and at the screen

Date: 2026-11-27; the iPhone runs 2026-12-12 and 13

Player: the HOAST360-based player of this repository on its on-demand page, `stream.bmroz.eu/vod/`, releases v1.3.13 and v1.3.14, playing the test clips below; on the iPhone, releases v1.5.5 and v1.6.0, deployed in turn that day with the same player (hoast360 2760859), and a test build with finer drift correction (hoast360 b8d24d6, not yet released)

Screens: a MacBook Pro (14-inch, M3 Max), an external monitor, a Galaxy S25 and an iPhone XS

An MP4 video track carries an edit list (`elst`) with up to two kinds of entry: an empty edit, which delays the track's start, and a trim, which drops the first part of the decoded video. Browsers differ in which of these they apply when the video arrives through Media Source Extensions.

Result:

1. By the browser's timing, v1.3.13 played the sound about 60 ms late against video whose edit list is an ordinary trim, and about 500 ms late against a 0.5 s trim, in the browsers that ignore an empty edit. v1.3.14 removes that error: every clip reads within about 20 ms of zero in Chrome 157, Chrome Canary 160, Safari 27.2 and Firefox, except that 2 of 30 Safari runs read about 60 ms early. This compares builds, clips and browsers on one machine. It is not the offset a viewer gets.
2. At the screen, timed by a photodiode, the sound came before the picture on every screen and in every browser tried. The browsers' own playback of a plain MP4 read 14 to 58 ms early, and this player with its 360° picture 34 to 78 ms early, depending on the screen and the browser. The one exception was the iPhone with the player showing the video as a plain rectangle instead of the 360° sphere: there sound and picture met within 8 ms (-1 to +8 ms). On the MacBook and the S25 the browser's timing does not include this delay and gives the page no value to read it from; the iPhone was not checked for that.
3. Over 20 minutes on the iPhone, the player before v1.6.1 let the sound drift 16 ms earlier, because the phone's audio clock ran fast. A test build that corrects drift in small steps held it still (0.4 ppm), and so did the v1.6.1 player (0.2 ppm).

## The question

The player decodes the 16-channel Opus audio itself and schedules it on the page's audio clock (the audio feed, below), because no browser decodes it natively everywhere. The picture comes from the browser's own video pipeline. They line up only if the page shifts the audio by the offset the browser does not apply to the picture, and that depends on how the browser reads the edit list. A check that reads only the page's own clocks cannot see an error here, because those clocks agree with each other however the edit list is read.

Offset everywhere on this page = time of the beep minus time of the flash, in milliseconds. **Positive means the audio is late**, negative that the sound comes first. Ten flash and beep pairs per run, unless a run says otherwise.

## The two instruments

| | Browser timing (Part 1) | Photodiode rig (Part 2) |
|---|---|---|
| Picture timed by | the browser's report of when each frame is shown (`requestVideoFrameCallback`) | a photodiode taped to the screen |
| Sound timed by | a recording of the system output through a loopback device, linked to the page's clock by calibration clicks | the headphone output, recorded on the same sound card as the photodiode |
| Trusts the device for | the frame's display time | nothing |
| Good for | differences between builds, clips and browsers larger than about 30 ms; the ten pairs of one run agree to a few ms | the offset a viewer gets on one screen |
| Runs | all five clips, six browser configurations, two builds | the reference clip, four screens |

## Part 1: the edit-list defect, by the browser's timing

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

## Part 2: at the screen, by the photodiode rig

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

### The iPhone: the 360° picture against the flat one

On 2026-12-12 an iPhone XS (iOS 18.7, Safari 18.7) played the reference clip in the released player, three times with the 360° picture and three times with the same video shown flat, alternating. Flat means the player's own `<video>` element shown as a plain rectangle, with the WebGL sphere hidden; the sound path is the same (the rig driver's `--flat` option). The sensor was left in place. Earlier that day it ran Safari's own playback of the plain MP4 and the bare page, three times each.

| On the iPhone | Sound against light (ms) |
|---|---|
| This player, 360° picture | -49, -49, -51 |
| This player, picture shown flat | +8, -1, -1 |
| Safari's own playback of a plain MP4 | -17, -19, -18 |
| Bare page | -41, -42, -41 |

The player schedules the sound the same way with either picture, so the 50 ms between them comes from the picture. With the 360° picture the page draws each video frame into WebGL itself, as the bare page paints its flash, and the two read 41 to 51 ms early. Shown flat, the video is a `<video>` element that the system composites, and sound and picture met within 8 ms. Safari's own playback is also a composited `<video>` element, yet it read 17 to 19 ms early; there Safari plays the sound itself, while the player schedules it by the output latency the browser reports, so the difference may lie on the sound's side. Apple's description of the render loop puts three refreshes, 50 ms at 60 Hz, between an app drawing a frame and the frame reaching the display [2], which would account for the WebGL path. The stages were not measured separately here, and no published measurement of this difference was found. The own-playback and bare-page runs were made about four hours before the player's, and the sensor may have moved a little in between.

### The iPhone over 20 minutes

On the evening of 2026-12-12 the iPhone played a 20-minute copy of the reference clip with the 360° picture while the player logged its own state. The offset drifted from -52 ms in the first two minutes to -68 ms in the last two, a trend of 15 ppm by the rig. The player's log put the phone's audio clock 17 ppm fast against the video, so the sound moved earlier by about 1 ms a minute. The player corrects nothing until its own drift reading passes 20 ms, and then steps the sound back by 5 ms. That happened 57 s before the end: the 15 pairs after the step had a median of -66 ms, against -68 ms in the minute before.

A later build of the player also corrects drift inside that 20 ms band: where two decoded audio chunks join, it moves the next chunk by up to 8 samples inside their crossfade (hoast360 commits 7d99928 and b8d24d6, released in v1.6.1). In the simulated listening test ([tests/player-audio](../../tests/player-audio/README.md)), the `clock-fast` and `clock-slow` scenarios run the audio clock 40 ppm off the picture's and keep the sound within 1 ms of it.

On 2026-12-13 the same phone ran the same 20 minutes with a test build of that player (hoast360 b8d24d6). The sensor sat 9 px lower in the 166 px player box than the day before; the first two minutes read -49 ms against -52 ms, within the spread between runs, so the move does not explain the difference. The offset held still (every other 2-minute block shown; each run's summary row is in [rig-results.tsv](rig-results.tsv)):

| 2-minute block | 0-2 | 4-6 | 8-10 | 12-14 | 16-18 | 18-20 |
|---|---|---|---|---|---|---|
| 2026-12-12, player before v1.6.1 (ms) | -51.6 | -56.0 | -58.1 | -60.9 | -66.0 | -67.7 |
| 2026-12-13, test build (ms) | -49.3 | -49.5 | -50.6 | -50.0 | -49.9 | -49.0 |
| 2026-12-13, v1.6.1 player (ms) | -48.6 | -49.4 | -49.9 | -48.6 | -47.8 | -50.7 |

Each cell is the median of about 30 pairs. Over the whole run the offset drifted at 0.4 ppm, about 0.5 ms in 20 minutes, against 15 ppm the day before. The player made 110 small corrections, a net 624 samples (13 ms), which puts this run's clock difference at about 11 ppm, against 17 ppm the day before, so the same phone's clock difference varies between runs. The player needed neither its 5 ms step nor a full restart of the audio, and its own drift reading stayed within 0.1 ms of zero as a 2-minute median (within 1.8 ms second by second).

Later that day the phone ran the same 20 minutes again with the player as released in v1.6.1 (hoast360 2fa6363, the bundle the stack serves), to check the release itself rather than the test build. The sensor sat about 10 px higher and 19 px further right than in the test build's run, still inside the player box. The offset again held still: it drifted at -0.2 ppm, and every 2-minute block's median lay between -47.8 and -50.7 ms. The player made 124 small corrections, a net 656 samples (14 ms), a clock difference of about 11 ppm as in the test build's run, and again needed neither its 5 ms step nor a restart of the audio.

## Against the broadcast recommendation

Recommendation ITU-R BT.1359-1 [1] puts the detectability thresholds for sound relative to picture at about +45 ms to -125 ms, and the acceptability thresholds at about +90 ms to -185 ms, on the average, where a positive value means the sound is advanced. This page counts the other way (positive means the sound is late), so in this page's sign the detectability window is -45 ms to +125 ms and the acceptability window is -90 ms to +185 ms.

- At the screen (Part 2), every reading is inside the acceptability window. The browsers' own playback is inside the detectability window on the ASUS (-14, -20) and on the iPhone (-17 to -19), and outside it in Safari on the MacBook (-58). This player read past the -45 ms detectability limit in Chrome on all three screens where Chrome was tried and in Firefox (-54 to -78). On the iPhone with the 360° picture it read -49 to -51 in three runs, 4 to 6 ms past the limit. That is less than the spread between repeated runs elsewhere, but every iPhone run with the 360° picture on either day read past it, and over 20 minutes the player before v1.6.1 drifted to -68 ms. The Safari readings of the player on the Mac (-44 on the MacBook, -34 on the ASUS) and Chrome's own playback on the MacBook (-34, -38) lie 1 to 11 ms inside the limit, about the spread between repeated runs, so they cannot be placed firmly on either side. On the iPhone the flat picture read -1 to +8 ms, well inside the window.
- The v1.3.13 defect (Part 1) moved the sound 60 ms later for the ordinary 67 ms trim and 500 ms later for the 0.5 s trim. v1.3.13 was never measured at the screen. If the two effects add, the 67 ms trim would have landed near zero on the MacBook, and the 0.5 s trim about 440 ms late, far outside the acceptability limit.

The thresholds come from subjective tests on television material (a newsreader, Appendix 2 of the recommendation), so they are a scale for the numbers here; no listening test of this player has been run.

## Limits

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

## Files

- `offsets.png`, `offsets.svg`, `plot-offsets.py`: the figure above and the script that draws it.
- `results.tsv`: one line per run by the browser's timing, the raw record behind Part 1. The `player` column says which build was tested.
- `results-first-clips.tsv`: the first round, measured with the flawed clips and timed by the first callback.
- `rig-offsets.png`, `rig-offsets.svg`, `plot-rig.py`: the Part 2 figure and the script that draws it.
- `rig-results.tsv`: the photodiode rig's runs, the raw record behind Part 2, with the LED check. Every run was analysed again on 2026-12-13 with the corrected beep timing.
- `analyze-rig.py`, `test_analyze_rig.py`: the rig's analyser and the test that checks it against recordings with known offsets. `analyze-targeted.py` times a recording too dim for the analyser (the six short iPhone player runs). `analyze-skew.py` measures the timing difference between two of the sound card's inputs, a check of the rig.
- How to run it: [README.md](README.md).

## References

1. Recommendation ITU-R BT.1359-1, *Relative timing of sound and vision for broadcasting* (1998). [PDF](https://www.itu.int/dms_pubrec/itu-r/rec/bt/R-REC-BT.1359-1-199811-I!!PDF-E.pdf)
2. Apple, *Understanding hitches in your app*, Xcode documentation. [Web page](https://developer.apple.com/documentation/xcode/understanding-hitches-in-your-app)
