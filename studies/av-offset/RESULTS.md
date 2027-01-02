# Sound against picture in the player

State on 2026-12-16, player release v1.6.3; v1.7.6 is under [The player of v1.7.6](#the-player-of-v176). Every measurement behind it, by date and with its method, is in [HISTORY.md](HISTORY.md).

## The question

The player decodes the 16-channel Opus audio itself and schedules it on the page's audio clock, because no browser decodes it natively everywhere. The picture comes from the browser's own video pipeline. The two line up only if the page knows when each frame really reaches the screen, and the page's own clocks cannot tell it: they agree with each other whatever the screen does. So the offset is measured at the screen, with a photodiode taped over the picture and the device's sound output recorded on the same sound card ([README.md](README.md#the-photodiode-rig)).

Offset on this page = time of the beep minus time of the flash, in milliseconds. **Positive means the sound is late**, negative that it comes first. Each run is ten flash and beep pairs of one test clip.

## Where it stands

| Screen | Browser | This player, 360° | This player, flat | Browser's own playback | Player measured |
|---|---|---|---|---|---|
| ASUS Zenfone 9, headphone jack, 120 Hz | Chrome 158 | +3 to +10, median 7 (11 runs) | -3 to +8, median 6 (11) | -5 to -12 (4) | v1.6.3 |
| ASUS Zenfone 9, headphone jack, 60 Hz | Chrome 158 | +1 to +10 (4) | +1 to +17 (4) | -6, -1, +15 | v1.6.3 |
| OnePlus 5T, headphone jack, 60 Hz | Chrome 159 | -16 to -30, median -20 (6) | +5 to +22, median 16 (6) | -2 to 0 (4) | v1.6.3 |
| Galaxy S25, USB-C audio adapter (Unitek M1204A) | Chrome 159 | +20 to +32 (12) | -25 to +37 (12) | +2, +154, +160 | v1.6.2 |
| iPhone XS, 60 Hz, Apple's Lightning adapter (A1749) | Safari 18.7 | -46 to -52 (11) | -5 to 0 (12) | -17 to -19 (3) | v1.6.1 |
| MacBook Pro, built-in, 120 Hz | Chrome 159 | -41 to -49 (12) | -32 to -52 (12) | -34, -38 (Chrome 157) | v1.6.2 |
| MacBook Pro, built-in, 120 Hz | Safari 27.2 | -39 to -41 (4) | -25 to -29 (4) | -58 | v1.6.2 |
| ASUS VA24EQSB monitor, 75 Hz | Chrome 157 / Safari 27.2 | -66, -78 / -34 | | -14 / -20 | v1.3.14 |

![Sound against picture at the screen for each screen: this player with the 360° picture and shown flat, and the browser's own playback](current-offsets.png)

*Each dot is one run of ten pairs, from the same runs as the table. The dashed line is the BT.1359 detectability limit for sound ahead of picture. The two S25 runs of Chrome's own playback that came 154 and 160 ms late are off the scale, at the arrow. On the Mac, Chrome's own playback is Chrome 157. [`plot-current.py`](plot-current.py) draws it from `rig-results.tsv`, as PNG and SVG.*

Only the Zenfone and the OnePlus have been measured on v1.6.3 itself. The other rows are the newest player measured on that screen. The v1.6.2 rows were measured on 14 December with the build released the next day as v1.6.2, before one last change to how it starts: it scheduled 12 s of sound ahead from the beginning, where the release schedules 2 s until its frame-time estimate settles. That affects only the first seconds of a session: on the Zenfone, pairs in a run's first 12 s sat 10.9 ms from the picture on average with the change, against 18.2 without it. v1.6.3 then changed only the 360° view on Android (the canvas, below). In Safari, v1.6.2 and v1.6.3 behave like v1.6.1.

- **Android, through the headphone jack: the sound within about 30 ms of the picture.** Since v1.6.2 the player times the sound in Chrome by the display time Chrome reports for each frame (`requestVideoFrameCallback`), plus a fixed 27 ms on Android for what that time leaves out. Before, the sound came 32 to 71 ms ahead of the picture on all three phones. On v1.6.3 the Zenfone reads 0 to 17 ms late in either view; the OnePlus reads 5 to 22 ms late flat and 16 to 30 ms early in 360° (next point but one).
- **What the 27 ms stands for.** Traces of Chrome and SurfaceFlinger, put on one clock with the photodiode, show two delays. Chrome's `expectedDisplayTime` leaves out the time the frame waits in the system compositor: 15.7 ms on the Zenfone on every flash, and 0, 33 or 67 ms on the S25, by the depth at which SurfaceFlinger queues the frame, which can change during playback. Chrome knows this wait to within 1 ms internally, but passes it to the page only for WebRTC video. The rest is the panel's own delay: 13.8 ms on the Zenfone, 6.4 ms on the S25. The fixed 27 ms stands in for the sum, 29.5 ms on the Zenfone, and no fixed value fits the S25. If Chrome gave normal video the time it gives WebRTC, only the panel's delay would be left to allow for. Reported as [Chromium 597427358](https://issues.chromium.org/issues/597427358).
- **The 360° view's canvas adds its own delay on Android.** v1.6.2 drew the view on Chrome's low-latency canvas, which tore while the view was dragged, so v1.6.3 went back to the normal canvas and plays the sound 7 ms later while it is shown. That fits the Zenfone (8 ms measured). On the OnePlus the same canvas costs 38 ms, and v1.6.3 measured there bears it out: 360° moved from 12 to 21 ms late on v1.6.2 to 16 to 30 ms early, while flat stayed late. Traces on the OnePlus show where the time goes: about 14 ms waiting for the page's next animation frame and the display frame after it, and about 21 ms more because the 360° frame is composited on the GPU while the flat video goes to the display as an overlay. Drawing at pixel ratio 1 instead of the phone's 2.625 changed nothing, so it is the path, not the load ([HISTORY.md](HISTORY.md#2026-12-16-where-the-360-views-delay-goes-on-the-oneplus-5t)). A fixed allowance for the canvas has the same problem as the 27 ms: it is a per-device delay.
- **The Galaxy S25 plays the sound late, and so does Chrome's own playback there.** v1.6.2 read 20 to 37 ms late. Chrome's own playback of a plain MP4 put the sound about 160 ms late in two of three runs on 13 December and in every traced run since, while the Zenfone stayed in step through the same USB-C adapter. Whether Chrome is told the output delay of the S25's USB audio is the next check.
- **iPhone: the 360° picture is 50 ms behind, the flat one in step.** The 360° view is drawn through WebGL, and on the iPhone that path showed the picture 50 ms later than the system's own video layer, about three refreshes at 60 Hz. Safari reports frame times on another clock under MSE ([WebKit 336220](https://bugs.webkit.org/show_bug.cgi?id=336220)), so the player cannot use them there. Since v1.6.1 the sound holds still over 20 minutes (drift 0.2 to 0.4 ppm, against 15 ppm before).
- **Mac: about 40 to 50 ms early in 360°.** The Android allowance does not apply on the Mac, and nothing yet measures the Mac's screen delay from the page.
- **Silent sessions are gone since v1.6.2.** Up to v1.6.1, when Chrome refused the page a WebGL context, the picture played on in silence (13 of 52 sessions on Android with an earlier player tab still open). Since v1.6.2 the page plays the plain video with sound instead.
- **The browser's timing alone cannot see any of this.** Measured by the browser's own frame reports and a loopback recording, the player reads within about 20 ms of zero on the Mac, while the photodiode on the same Mac reads it 44 to 61 ms early ([HISTORY.md](HISTORY.md#2026-11-27-part-1-the-edit-list-defect-by-the-browsers-timing-v1313-and-v1314)). The browser timing is still how the edit-list fix of v1.3.14 was proved.

## The player of v1.7.6

In v1.7.6 the 360° view holds the sound 120 ms behind the video element and draws the frame that belongs to the sound being heard. Each number is one 21-minute run, the phones with a headphone jack on 2026-12-31 and the iPhone on 2027-01-01:

| Phone | v1.7.5, 360° | v1.7.6, 360° | v1.7.5, flat | v1.7.6, flat |
|---|---|---|---|---|
| ASUS Zenfone 9, 120 Hz | +21.5, +23.4 ms | +3.3, +2.9 ms | +10.4, +10.3 ms | +1.7, +1.5 ms |
| OnePlus 5T, 60 Hz | -13.2, -15.3 ms | -0.2, +0.6 ms | +11.1, +10.9 ms | +2.3, +2.3 ms |
| iPhone XS, 60 Hz, Lightning adapter | -53.6 ms | +0.2, -0.3 ms | | -4.2 ms |

Later builds read the same on 2027-01-01: +0.2 ms in 360° and +3.1 ms flat on the OnePlus, +2.7 and +1.1 ms on the Zenfone (10 minutes each).

Chrome reports when a drawing reaches the screen, and the player follows it. Safari does not, so a fixed 34 ms is used there. That value comes from one iPhone XS; other iPhones have not been measured. On a MacBook's own screen it gives a good result too, but only because two errors there nearly cancel: the picture comes about 16 ms later than the 34 ms allow for, and Safari's sound comes 12 ms late.

The Galaxy S25, through its USB-C adapter, read +16.0 ms in 360° over 21 minutes on 2027-01-01, steady. About 12 ms of that is probably the adapter, going by what it added on the Zenfone. Flat, the S25 moves the picture by a whole video frame when its screen changes the refresh rate: the sound was 30 ms early at 30 Hz and mostly 38 ms late at 120 Hz. The page is not told, so the player cannot correct it yet.

**On a Mac** (2027-01-01, headphone jack, 360°, runs of 30 to 40 s; the number of flashes in brackets):

| Screen | Browser | v1.7.5 | v1.7.6 |
|---|---|---|---|
| MacBook Pro, built-in, 120 Hz | Safari 27.3.1 | -44.3 ms (26) | +6.2 ms (28) |
| MacBook Pro, built-in, 120 Hz | Chrome 159 | -34.2 ms (25) | -18.7 ms (25) |
| MacBook Pro, built-in, 120 Hz | Chrome Canary 162 | | -20.1 ms (21) |
| MacBook Pro, built-in, 120 Hz | Firefox 163 | -49.1 ms (21) | -12.4 ms (21) |
| ASUS VA24EQSB, 75 Hz | Safari 27.3.1 | | +20.5 ms (21) |
| ASUS VA24EQSB, 75 Hz | Chrome 159 | | -5.6 ms (28) |

The first Firefox figure is a development build of v1.7.6 that still played Firefox's sound through the video element, as v1.7.5 did. The second is the build before the last change to Firefox's sound (rf99b), and the MacBook has not been measured again since.

Two things are left over there. The MacBook's own screen lights up one refresh later than macOS says, which the ASUS does not do; a small test program without any browser sees the same. At 120 Hz Chrome's own reported time is one more refresh early. Together that is the 17 ms between the two screens, and a page cannot tell which screen it is on, so the player does not correct it. And Safari's sound leaves the headphone jack 12 ms later than Safari says. Shown flat on the MacBook the sound is early, -32 ms in Safari and -40 in Chrome, because the browser's own picture comes late there and the player does not correct that.

**Firefox on Android** (2027-01-01 and 02, Firefox 162, 360°, headphone jack, on the S25 the Unitek USB-C adapter). Before v1.7.6 Firefox played the sound through the video element, where the player could not hold it back. The number of flashes is in brackets. "Before" is again the development build that still played that way:

| Phone | Before | v1.7.6 |
|---|---|---|
| Zenfone 9, 120 Hz | -38.1 ms (20) | -2.6 ms (225) |
| Zenfone 9, set to 60 Hz | | -9.0 ms (22) |
| OnePlus 5T, 60 Hz | -48.5 ms (22) | -59.2 ms (152) |
| Galaxy S25, 120 Hz, USB-C adapter | | +12.3 ms (152) |

On the OnePlus the sound is still early, and the player cannot correct it. Firefox reports 80 ms from the page to the headphone jack there, and the recording shows 28. On Android 11 and older Firefox asks Android for the delay of music in general, which on this phone describes another output than the one Firefox plays on ([Mozilla 1612093](https://bugzilla.mozilla.org/show_bug.cgi?id=1612093)). The player from before read a little better only because its late picture hid part of the error.

Firefox tells a page of at most about 25 video frames a second ([Mozilla 1935256](https://bugzilla.mozilla.org/show_bug.cgi?id=1935256), being fixed). When it did not report the frame that starts a flash, the 360° view drew that flash one frame late, and it read 20 to 40 ms early. The player of v1.7.6 finds these frames itself: on the Zenfone 1 flash of 225 came a frame late, against 45 of 150 with the build before, and on the S25 7 of 152 against 18 of 76, in runs of 5 minutes. The Zenfone at 60 Hz is measured with the build just before that change.

About 12 of the 12.3 ms on the S25 are probably the USB-C adapter's, as in Chrome.

**The original HOAST360** (May 2021) on the same phones, 360°, 10 minutes each: -58.0 ms on the OnePlus, moving between -35 and -82 ms, and -22.9 ms on the Zenfone, between -38 and -13. It does nothing to bring the two together, so its offset is whatever the phone makes of it.

Method and limits are in [HISTORY.md](HISTORY.md#2026-12-31-the-sound-held-behind-the-picture-the-player-for-v176).

## Against the broadcast recommendation

Recommendation ITU-R BT.1359-1 [1] puts the detectability thresholds for sound relative to picture at about 45 ms with the sound ahead and 125 ms with it behind, and the acceptability thresholds at about 90 and 185 ms. In this page's sign the detectability window is -45 to +125 ms.

- In Chrome on Android through the headphone jack the current player sits well inside the detectability window. Firefox does too on the Zenfone; on the OnePlus 5T it is past the -45 ms limit (-59), by Firefox's own fault described above.
- In 360° the players before v1.7.6 are past the -45 ms limit, or within a few ms of it, on the iPhone (-46 to -52) and in Chrome on the Mac (-41 to -49); v1.7.6 is well inside on both. Shown flat, the iPhone is well inside.
- Every run of the player since v1.3.14 in which sound reached the output is inside the acceptability window.

The thresholds come from subjective tests on television material, so they are a scale for these numbers. No listening test of this player has been run.

## Limits

- **Few runs per cell, one clip.** Most cells are 3 to 12 runs of the reference clip. Repeated cells agree to about 10 ms, and the pairs within a run spread by a standard deviation of 3 to 15 ms.
- **The current release is measured on two phones.** The S25, the Mac and the iPhone have not run v1.6.3.
- **One audio route per phone.** The S25 has no headphone jack, so its sound goes through a USB-C adapter. On the Zenfone the same adapter widened the spread to 30 ms within a cell.
- **The rig's own delay is 0.2 ms**, measured against an LED switched by the Pi. The traces' clock link adds about ±2 ms per run over Wi-Fi, ±0.3 ms over USB.
- **No television** and no Windows machine has been measured.

## Files

- [HISTORY.md](HISTORY.md): every measurement by date, with its method, tables and limits.
- `rig-results.tsv`: the photodiode rig's runs, one line each, the raw record behind both files. Every run was analysed again on 2026-12-13 with the corrected beep timing.
- `current-offsets.png`, `current-offsets.svg`, `plot-current.py`: the figure above and the script that draws it.
- `rig-offsets.png`, `rig-offsets.svg`, `plot-rig.py`: the figure of the rig's runs up to 2026-12-12 and the script that draws it.
- `results.tsv`, `results-first-clips.tsv`, `offsets.png`, `offsets.svg`, `plot-offsets.py`: the browser-timing record and its figure.
- `analyze-rig.py`, `test_analyze_rig.py`: the rig's analyser and the test that checks it against recordings with known offsets. `analyze-targeted.py` times a recording too dim for the analyser. `analyze-skew.py` measures the timing difference between two of the sound card's inputs, a check of the rig.
- How to run it: [README.md](README.md).

## References

1. Recommendation ITU-R BT.1359-1, *Relative timing of sound and vision for broadcasting* (1998). [PDF](https://www.itu.int/dms_pubrec/itu-r/rec/bt/R-REC-BT.1359-1-199811-I!!PDF-E.pdf)
