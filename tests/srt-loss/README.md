# SRT sessions that lose data

A 3rd-order SRT session carries its 16 channels as four AAC tracks, and ffmpeg's `join` puts them together by counting samples. A frame that the network loses from one track would therefore move its four channels against the other twelve until the session ends. Earshot's direct listener and the SRT gateway's republish route fill each track to its own timestamps first, and this test holds them to it.

```bash
python3 tests/srt-loss/test_join_alignment.py
```

It needs docker and the two images, and skips a case whose image is missing. `EARSHOT_IMAGE` and `GATEWAY_IMAGE` name other images; `REQUIRE_IMAGES=1` makes a missing one a failure. It gives all 16 channels one signal, cuts packets out of the transport stream, runs the filter graph read from the script under test, and checks that:

- without losses the four tracks are equal and the sound has its full length;
- after three packets of one track are lost they are equal again at the end, and the sound is as long as it was sent;
- with 2 % lost in bursts, earshot's transcode reaches the end.

CI runs it on the images it has just built ([.github/workflows/build.yml](../../.github/workflows/build.yml)).
