# Damaged streams under memory checks

earshot's FFmpeg and GPAC read what a sender on the network sends. Both are written in C, where a damaged or hostile stream can make a program read or write outside its memory. This check feeds them damaged streams in a build that notices it.

```bash
tests/memcheck/run.sh [first seed] [MPEG-TS inputs] [MP4 inputs]
```

It needs docker. The first run builds both programs from the sources and patches of the earshot image, with [AddressSanitizer](https://clang.llvm.org/docs/AddressSanitizer.html), [UndefinedBehaviorSanitizer](https://clang.llvm.org/docs/UndefinedBehaviorSanitizer.html) and their own asserts switched on. That takes 10 to 30 minutes.

`damage.py` makes three short streams (four audio tracks with H.264, one track with H.264, four tracks with H.265), damages a copy for each seed in one way, for example by cutting it, dropping packets or changing single bits, and sends it through FFmpeg and GPAC. The commands are the ones earshot runs: `record.sh` runs earshot's own scripts with stand-ins for both programs and writes down how they were called. Each input goes through a whole show: the stream, the sender's return in a second Period, and the end.

A part of the inputs is damaged between FFmpeg and GPAC. FFmpeg does not write such files, so these test GPAC harder than a live stream can.

The check fails on a report of one of the sanitizers, a failed assert, a crash, or a program that does not end within 90 seconds. An error message is a correct answer to a damaged stream. The input and the log of each fault go to `scratch/memcheck-out`, and the seed repeats it. Faults that are known are listed in `KNOWN` in `damage.py`, with the reason why each can stay.

CI runs it every night with new seeds ([.github/workflows/memcheck.yml](../../.github/workflows/memcheck.yml)).

The first runs, on 28 December 2026 with 9,000 inputs, found two faults, both fixed by patches earshot carries: FFmpeg's `join` filter did not end when the four audio tracks ended unevenly, and GPAC crashed on a track that never sent its codec configuration.
