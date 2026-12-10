# tests/player-audio/ - listening test for the player's sound engine

Plays the player's audio feed ([SegmentAudioFeed.js](https://github.com/mormegil6/hoast360/blob/master/dependencies/SegmentAudioFeed.js), the code that fetches, decodes and schedules the ambisonic audio on Safari and decodes it on Chromium) through a simulated browser, and compares every sample that reaches the simulated speakers with what should be there. Runs in Node in about 30 seconds, with no browser, no network and no sound card.

```
node tests/player-audio/run.mjs                    # every scenario
node tests/player-audio/run.mjs late               # scenarios whose name contains "late"
node tests/player-audio/run.mjs --rev 8f9a085      # the feed as of a hoast360 commit
node tests/player-audio/run.mjs seek --log         # everything the feed did, with times
node tests/player-audio/run.mjs --wav /some/dir    # write what was heard and what was expected
```

Exit status 0 means every scenario passed, 1 that one or more failed, 2 a fault in the test itself. Needs Node 20 or later and an ffmpeg with libopus and libx264 on the PATH. The first run builds the test clip with [make-fixture.sh](make-fixture.sh) and keeps it in the system temporary folder; a change to that script builds a new one.

## What it plays

A 40-second DASH clip in the shape earshot sends: 16-channel Opus at 96 kb/s per channel in 2-second fMP4 segments, beside a small H.264 video. Each channel carries its own tone, on for 0.45 s of every 0.75 s, so segment boundaries fall both inside a tone and in silence just before one starts. Those are the two places where a decoder started in the middle of a stream goes wrong: a dip under continuous sound, and a thud after silence. The clip is built twice, once addressed by a SegmentTimeline (what earshot and the VOD clips use) and once by `@duration`.

## What it compares against

The same audio decoded in one continuous pass by ffmpeg's libopus decoder. The demuxer is ffmpeg's rather than the player's, and the placement below is the harness's own, but both sides decode with libopus (the player's WASM decoder is libopus compiled to WASM), so a fault in libopus itself would appear in the reference too. Each sample of that is placed at the media time the manifest gives it: every segment's decoded samples end where the manifest says the segment ends. That is the rule the player follows, and the one a player has to follow, because packagers disagree about where the Opus pre-skip sits in the timeline (ffmpeg's SegmentTimeline is in presentation time, its `@duration` grid and Shaka's timeline run 6.5 and 7.5 ms later). How far sound and picture then sit apart in absolute terms is measured end to end by the [lip-sync harness](../../lip-sync-test/RESULTS.md), not here.

The simulated picture logs which media time it shows at every moment, through plays, pauses, seeks and loop rewinds. The expected output at each moment is the reference sample for that media time.

## How it judges

The output is cut into 10 ms windows. A window passes when every sample in it is within 0.002 of the expected one, on four of the sixteen channels. That is fifty times the largest difference measured between two libopus builds on this clip, and far below anything audible as a fault. A failing window is named:

- **silent**: nothing played where there should be sound
- **shifted**: the right sound at the wrong time, with the lag (searched up to 25 ms)
- **loud**: clearly louder than the stream there, as a thud is
- **quiet**: the right place, turned down, as a fade cutting into real sound is
- **wrong**: anything else

Some silence is allowed, and nothing else is:

- after the picture starts (1.5 s unless a scenario says otherwise), after a seek (1.5 s) and after a loop comes round (0.5 s), and then 0.3 s for the fade-in once sound starts;
- inside a span a scenario declares lost, such as a segment that never arrives, plus 0.3 s after it. A span can be limited to the first pass, for a segment that is damaged only the first time it is fetched. Even there, **loud** is a failure.

When the picture stops, the sound must stop within 0.12 s. Every start, seek and loop must produce sound within its limit.

Where nothing can be decoded at all, the sound is not judged. The run checks instead that the feed hands the sound over to the media element within the scenario's limit, as it must when the decoder is broken.

A scenario can be marked open: a question about how the player should behave that is not decided yet. It runs and its verdict is printed as OPEN, but it does not make the suite fail.

## The scenarios

Listed with what each one does in [scenarios.mjs](scenarios.mjs). They cover late segments that still arrive in time, a failed request retried, segments that never arrive or arrive too late, damaged segments (always, or only on the first fetch), a decoder that cannot decode anything, a slow device, seeks forwards and back, pause and resume, a looping clip, joining mid-stream, an unreliable network, both addressing modes, and the Chromium route (dash.js loads the audio, the platform decodes it) beside the Safari route (the feed fetches the audio itself and decodes it in WASM). A new failure seen in the field should become a scenario here before it is fixed.

## What it cannot see

It simulates a browser, so it cannot catch a fault that lies in a real browser's own behaviour: Safari's media element, the iPhone's audio output, or how the page's buttons drive the element. Those need the real thing. What it does catch is any fault in the feed's own decisions about what to fetch, what to decode, and where to place the result, in conditions that are hard to arrange on a real network.

## Files

- [run.mjs](run.mjs): builds the clip, loads the feed and the WASM decoder, runs each scenario, prints the verdicts
- [sim.mjs](sim.mjs): the simulated clock, Web Audio graph, media element, document and network
- [reference.mjs](reference.mjs): the continuous ffmpeg decode
- [judge.mjs](judge.mjs): the comparison and the rules above
- [scenarios.mjs](scenarios.mjs): what happens in each run
- [make-fixture.sh](make-fixture.sh): the test clip
