# tests/player-audio/ - listening test for the player's sound engine

Plays the player's audio feed ([SegmentAudioFeed.js](https://github.com/mormegil6/hoast360/blob/master/dependencies/SegmentAudioFeed.js), the code that fetches, decodes and schedules the ambisonic audio on Safari and decodes it on Chromium) through a simulated browser, and compares every sample that reaches the simulated speakers with what should be there. Runs in Node in about a minute, with no browser, no network and no sound card.

```
node tests/player-audio/run.mjs                    # every scenario
node tests/player-audio/run.mjs late               # scenarios whose name contains "late"
node tests/player-audio/run.mjs --rev 8f9a085      # the feed as of a hoast360 commit
node tests/player-audio/run.mjs --feed /some/dir   # the feed from a directory, such as a patched copy
node tests/player-audio/run.mjs seek --log         # everything the feed did, with times
node tests/player-audio/run.mjs --wav /some/dir    # write what was heard and what was expected
node tests/player-audio/run.mjs --strict           # an expected failure that passes fails the run
```

Exit status 0 means every scenario passed (or failed only as expected, see below), 1 that one or more failed, 2 a fault in the test itself. Needs Node 20 or later and an ffmpeg with libopus and libx264 on the PATH. The first run builds the test clips with [make-fixture.sh](make-fixture.sh) and keeps them in the system temporary folder; a change to that script builds new ones.

## What it plays

DASH clips in the shape earshot sends: 16-channel Opus at 96 kb/s per channel in 2-second fMP4 segments, beside a small H.264 video. There are two signals.

- **tones**: each channel carries its own tone, on for 0.45 s of every 0.75 s, so segment boundaries fall both inside a tone and in silence just before one starts. Built twice, once addressed by a SegmentTimeline (what earshot and the VOD clips use) and once by `@duration`.
- **bursts**: each channel carries its own pink noise in 165 ms bursts twice a second, at the level of the shipped projection test clips, and every segment starts on a burst after a third of a second of silence. A decoder started cold on one of these segments, without the segment before it, decodes the burst's start far too loud, and its output stays further than the judge's tolerance from the continuous decode for the first 150 to 160 ms: the thud the player's cold-start guard exists for. The tones do not provoke it. Every time the bursts clip is built, the run decodes three of its segments both ways and stops with exit status 2 if the cold decode is no longer at least four times as loud.

A live stream is played from the same kind of clip by a simulated origin (see below).

## What it compares against

The same audio decoded in one continuous pass by ffmpeg's libopus decoder. Both sides decode with libopus (the player's WASM decoder is libopus compiled to WASM), so a fault in libopus itself would appear in the reference too.

Where each reference sample belongs is read from the file itself, not from the manifest and not by the player's rules: every media segment carries its decode time (`tfdt`) and the duration of each of its samples, and the audio init segment's edit list says how decode time becomes presentation time. Section 4.4 of the [Opus encapsulation in ISO BMFF](https://opus-codec.org/docs/opus_in_isobmff.html) requires an edit list, and its example sets `media_time` to the number of priming samples; section 4.3.2 calls the `dOps` PreSkip field informative only. So this is the placement the stream's own packager declared. The boxes are read by the test's own reader, which shares no code with the player's demuxer. How many samples ffmpeg's decode drops at the start (the Opus pre-skip) is measured on each clip by finding the reference inside a decode that drops nothing; if it differs from `dOps` PreSkip, the run stops with exit status 2.

The player places audio differently: each segment's decoded samples end where the manifest says the segment ends. Each clip's first line in the output says where the two placements disagree. On ffmpeg's SegmentTimeline clips they agree everywhere except the last 6.5 ms of the stream (the end padding of the last packet). On ffmpeg's `@duration` clip they disagree by 6.5 ms throughout, because the `@duration` grid starts every segment exactly on the 2-second mark while the container starts it 312 samples earlier. One scenario (`duration-container-time`) judges that clip by the container and is expected to fail; the two other `@duration` scenarios are judged by the manifest, so that any other fault on that path still shows.

How far sound and picture then sit apart on a real screen is measured end to end by the [lip-sync harness](../../lip-sync-test/RESULTS.md), not here.

The simulated picture logs which media time it shows at every moment, through plays, pauses, seeks, loop rewinds and live encoder restarts. The expected output at each moment is the reference sample for that media time.

## How it judges

The output is cut into 10 ms windows. A window passes when every sample in it is within 0.002 of the expected one, on four of the sixteen channels. That is fifty times the largest difference measured between two libopus builds on this clip, and far below anything audible as a fault. A failing window is named:

- **silent**: nothing played where there should be sound
- **shifted**: the right sound at the wrong time, with the lag (searched up to 25 ms)
- **loud**: clearly louder than the stream there, as a thud is
- **quiet**: the right place, turned down, as a fade cutting into real sound is
- **wrong**: anything else

Some silence is allowed, and nothing else is:

- after the picture starts (1.5 s unless a scenario says otherwise), after a seek or a jump to a new timeline (1.5 s) and after a loop comes round (0.5 s), and then 0.3 s for the fade-in once sound starts;
- inside a span a scenario declares lost, such as a segment that never arrives, plus 0.3 s after it. A span can be limited to the first pass, for a segment that is damaged only the first time it is fetched. Even there, **loud** is a failure.
- where the scenario says so (every scenario with a lost span does, because the segment after it may have to be decoded cold), the 0.3 s after the span allow only silence and then a fade-in of the right sound: in each window the output must be the expected sound under a gain that only rises (fitted by isotonic regression, any fade shape), within the same tolerance. A cold Opus decoder's output differs from the continuous decode for a while (on the bursts clip by more than the tolerance for the first 150 to 160 ms), and none of that difference may reach the speakers, faded or not. Silencing it and then fading in passes; a fade over it fails. A scenario can also name a point where a segment is decoded cold with nothing lost before it: the same rule holds from that point on, and the sound must be right up to it.

When the picture stops, the sound must stop within 0.12 s. Every start, seek and loop must produce sound within its limit. A scenario can also check what the feed did besides the sound, such as not taking a live window's slide for an encoder restart. One such check runs in every scenario: what has failed to decode must never be given to the decoder again. On the Safari route, whose decoder says which bytes failed, a segment whose own bytes failed is never decoded again from them, whatever is in front of it; on the Chromium route, where a failed pair decode does not say which of its two segments could not be read, the same input is never decoded again. Damaged audio is downloaded again, and only new bytes are decoded. A second check also runs in every scenario: the feed keeps one record per segment, whose phase may change only along a written table (`PHASES` in the feed), and it refuses and counts any other change, and it checks after every pump what each phase requires of the record's other fields (`_recordFault`), counting every breach; a run with one refused change or one breach fails. A scenario's own check is also given every pump that is not the feed's timer tick, so it can tell a feed that keeps waking itself.

Where nothing can be decoded at all, the sound is not judged. The run checks instead that the feed hands the sound over to the media element within the scenario's limit, as it must when the decoder is broken.

Two marks keep a known problem from failing the run while it is still visible:

- **open** (printed OPEN): a question about how the player should behave that is not decided yet.
- **expected to fail** (XFAIL): the scenario exposes a known defect, named in the scenario, and fails until the defect is fixed.

Every marked scenario also carries a bound, measured when the mark was set: for each kind of problem the failure may have, how many runs of it, the longest run, and for **loud** how far over the loud threshold the loudest window went; and optionally a moment before which nothing may be wrong at all (the live restart scenarios use it for the 21 s before the picture moves to the new encoder run). A failure with any other kind of problem, more runs, a longer run, a louder window, or a problem before that moment is a real failure: the defect has got worse. A failing scenario prints what it measured in the same form. The present bounds were measured on hoast360 14a0ccc. For example, duration-container-time may fail only as silent in at most 13 runs of 10 ms and as shifted in at most 87 runs of up to 490 ms; one more run, a longer one or any other kind of problem fails the suite. When a scenario marked this way passes, the run prints XPASS and asks for the mark to be removed; `--strict` makes that a failure.

A scenario that throws, or that takes more than 60 s of real time (a feed that keeps re-arming a timer for the moment it is already at never lets the simulated clock move), fails with the reason.

## The scenarios

Listed with what each one does in [scenarios.mjs](scenarios.mjs). They cover late segments that still arrive in time, a failed request retried, segments that never arrive or arrive too late, damaged segments (always, or only on the first fetch), a decoder that cannot decode anything, a slow device, seeks forwards and back, pause and resume, a looping clip, joining mid-stream, an unreliable network, both addressing modes, the cold-start thud after a lost or damaged segment, a seek that lands just after a segment starts, with the segment before it answering first, after it, late enough to miss the picture's start, or never (the sound may start only where nothing of a cold decode's discarded front is played), a decoder that fails once on good bytes (the segment is decoded again after the one before it, so nothing is lost), damaged audio downloaded again (once from the same URL, and past a shared cache when the damaged copy came out of one), damage that parses but that the decoder refuses, a `decodeAudioData` decode that stops short of its end without failing (behind its predecessor, and with none in front), two adjacent segments damaged once, an audio init segment that cannot be read, a decoder that never answers (on both routes), an outage that stops the feed and the way back from it (see below), damage just after an encoder restart, a busy main thread, a live stream whose window slides, a live encoder restart, and the Chromium route (dash.js loads the audio, the platform decodes it) beside the Safari route (the feed fetches the audio itself and decodes it in WASM). A new failure seen in the field should become a scenario here before it is fixed.

### Damaged audio and the decoder

Damage comes in two forms. Garbage replaces a segment's bytes with bytes no demuxer can read, different for each segment, as damage to different segments is. A refused copy keeps the segment's boxes and packet sizes and changes every Opus packet so that libopus refuses it, as a payload damaged in transit would be refused: it parses, and fails only when decoded. A plan is given each request's URL, query included, and can answer with response headers, such as the `Age` a shared cache adds to a stored copy.

On the Chromium route the platform's decoder is stood in for by the same libopus build, and a segment it cannot decode makes `decodeAudioData` reject with an `EncodingError`, as the Web Audio API specifies. A scenario can also make the WASM decoder fail on good bytes (`decodeFault`, asked per segment and attempt, and with the simulated time of the decode, so the decoder can be broken for a while and then work again) or never answer (`decodeHang`). On the Chromium route `decodeShort` makes every decode of a file ending with a given segment return that many seconds less than it holds, without failing, as a `decodeAudioData` that reads up to damage in the last segment and returns what it has may do, and `decodeTrimsMore` makes every decode trim that many samples more from its front, as a platform that applies both the Opus pre-skip and the edit list would. The simulated element can also wait for data while playing (`stallFor`): its clock holds still, `waiting` fires, and it plays on with `playing`.

`decodeMs` sets how long one decode takes. A failed decode on the Safari route costs the time of the packets the decoder actually ran: a segment that does not parse costs next to nothing, and a refused copy costs a whole decode. An earlier version charged every failure a whole decode; with that charge the review's slow-device trace (first sound 26.5 s after the play, with garbage near the start) was reproduced at 24.52 s, and without it the same feed gives 12.54 s.

### The way back from the element path

Three segments given up in a row stop the feed (the breaker opens). The sound it has already scheduled plays on, and the feed probes: it tries one segment a little ahead of the picture, after 2 s, then 4, 8, 16 and at most every 30 s, and goes on when a probe decodes. Only when the sound in hand runs out first does it hand the sound over to the page's element path, and then takes it back once a probe decodes. Each hand-over is given to the page as a context time and a fade length; the feed fades out and the page fades the element path in over that span (and the other way on the return).

A scenario can put the element path into the simulated graph (`fallback: 'element'`): a gain that the harness ramps exactly as the page does, carrying the stream's own sound in time with the picture, which the judge adds to what the feed played. A return placed wrongly is then heard as doubled sound (**loud**) or as a gap (**silent**). `fallbackSilent` names the spans the element cannot play either, such as damage at the origin. What it does not model: the Chromium skew of the element's own sound, and the page's default path, which mutes and unmutes the element outside the graph.

Beyond the sound these scenarios check how often the feed handed over and took back, that the status it reports to the page went in order (`fallback`, `recovering`, `feed`; or `feed` throughout while the breaker opened and closed), how many probes it made, and, for a permanent outage, that the feed stays handed over without a busy loop: after the hand-over no more audio segments are downloaded than there are probes and no more than two decodes made per probe (the second when a probe's pair decode fails behind a predecessor that may be the damaged one, and its chunk is decoded alone), and probes come at least 2 s apart, each wait at least as long as the one before, up to 30 s. The scenarios: an outage shorter than the sound in hand (nothing handed over), an outage of ten segments with no element path and with one (handed over and taken back), a permanent outage on both routes, a decoder that fails on good bytes for 8 s and for 16 s, an outage whose breaker opens before the first sound plays (the sound already scheduled must play whole), a loop wrap while the sound is handed over (the next pass must play whole after the return), an outage on the Chromium route that ends on the segment before a probe's target (the probe must decode its own segment alone and bring the feed back), and a seek and a pause while the breaker holds. Where the feed takes the sound back is bounded by the time measured on the present feed: a later return fails, but those bounds do not say whether the present return is timely, which the probe pacing decides.

### A busy main thread

A slow phone's main thread is modelled in two ways: every timer and callback (fetch results, decode results, media and audio events) runs a set time late, or long tasks block it for spans during which none of them runs at all. The audio clock, the audio already scheduled and the picture carry on meanwhile, as they do in a browser. Not modelled: a picture that itself stalls or drops frames, a `currentTime` that is stale within a task, and the decode worker competing with the page for processor cores.

The three contention scenarios combine a busy main thread with slow decodes, because in this model contention alone does not break a start: long tasks or late callbacks with a fast decode passed even with the start rule cut to 0.3 s. As they are, all three fail with the start rule at 0.3 s and pass at 1.2 s and at the shipped 3.5 s. So they catch a start rule cut far too short; they cannot settle whether 1.2 s would do, which is what the start rule's own history is about.

### A live stream

A simulated origin serves a clip as an encoder writing it live: the manifest is `type="dynamic"`, its SegmentTimeline grows at the live edge and keeps a fixed window of segments (earshot's `-window_size`), a segment answers 404 until it has been written and some time after it leaves the window, and an encoder restart begins a second run whose numbering and timeline start from zero again and whose sound differs, so audio from the wrong run is caught. The picture joins 30 s behind the edge, as the player's live delay sets it.

What dash.js would do is not modelled: where it joins, catching up by playback rate, and above all how it moves the picture onto a restarted encoder's timeline. Each restart scenario states that explicitly: a seek with the usual events, or a jump without events (as the page's in-place recovery does, followed by its call to `reanchor()`), and whether dash.js delivers the new run's video initialization segment. Also not modelled: availability times on the wall clock, Periods, and reading a segment while it is still being written.

## What it cannot see

It simulates a browser, so it cannot catch a fault that lies in a real browser's own behaviour: Safari's media element, the iPhone's audio output, how dash.js handles a live stream, or how the page's buttons drive the element. Those need the real thing. What it does catch is any fault in the feed's own decisions about what to fetch, what to decode, and where to place the result, in conditions that are hard to arrange on a real network.

## Files

- [run.mjs](run.mjs): builds the clips, reads their boxes, works out where each reference sample belongs, loads the feed and the WASM decoder, runs each scenario, prints the verdicts
- [sim.mjs](sim.mjs): the simulated clock (with main-thread contention), Web Audio graph, media element, document, network and live origin
- [reference.mjs](reference.mjs): the continuous ffmpeg decode
- [judge.mjs](judge.mjs): the comparison and the rules above
- [scenarios.mjs](scenarios.mjs): what happens in each run
- [make-fixture.sh](make-fixture.sh): the test clips
