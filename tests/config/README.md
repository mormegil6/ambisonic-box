# Config: guards that live in nginx, in FFMPEG_FLAGS, in the nginx-rtmp build and in the documents that name the pinned programs

Four settings protect the stack only as long as nobody edits them away, and none of them shows up in a run that goes well. These tests read the files and fail when a guard is gone. They need no containers.

```bash
python3 tests/config/test_rtmp_callback_guards.py
python3 tests/config/test_keepalive_codec.py
python3 tests/config/test_nginx_rtmp_patch.py
python3 tests/config/test_idle_publisher.py
python3 tests/config/test_pinned_sources.py
```

`test_rtmp_callback_guards.py` holds the two fixes for a publisher's own text reaching nginx-rtmp (measured 2026-12-07, fixed in v1.4.0). It checks that:

- rtmp-ingest's callback server on :8080 keeps `keepalive_timeout 0`, so a stream key that carries a second HTTP request is never read as one;
- every location there that proxies to telemetry passes no client headers and no body, speaks HTTP/1.0, closes the connection and sends its error log to `/dev/null`;
- every access log on that server is off or uses one of the formats without a query string (`noargs`, `rtmpauth`, `cbfail`), and the http-level one is `noargs`;
- no `exec` argument, in rtmp-ingest or in earshot's nginx confs, starts with an nginx-rtmp variable such as `$name`: nginx-rtmp reads an argument that starts with `<` or `>` as a redirection after filling the variables in, so earshot passes `name=$name`.

`test_keepalive_codec.py` covers the codec of the silent keep-alive track. earshot's entrypoint reads `FFMPEG_FLAGS` word by word and takes the word after the last `-dash_segment_type`: AAC when it is `mp4`, Opus otherwise. The test checks that the `docker-compose.yml` default and every `FFMPEG_FLAGS` line in `.env.example` name `-dash_segment_type` explicitly, that the entrypoint and `scripts/test-pipeline.sh` still read the flags word by word, and runs the rule on spellings an older text match got wrong.

`test_nginx_rtmp_patch.py` covers the frame rate. nginx-rtmp v1.2.2 stores a stream's frame rate as an integer and rebuilds the metadata it hands on from it, so 29.97 fps reached the transcoder as 29 and the manifest said `frameRate="29/1"`. Both rtmp-ingest and earshot therefore build the module from the same pinned source with `nginx-rtmp-frame-rate.patch`. The relay and the transcoder each rebuild the metadata, so the patch has to be in both. The test checks that the two copies of the patch are identical, that both Dockerfiles pin the same nginx and nginx-rtmp sources and apply the patch, and that ingest no longer installs Alpine's `nginx-mod-rtmp`. It also covers rtmp-ingest's second patch, `nginx-rtmp-end-reason.patch`, which adds `reason=stop` or `reason=disconnect` to the done callbacks so telemetry can tell a sender that stopped from one that crashed or lost its network: the test checks that ingest applies it after the frame-rate patch, that the reason is written ahead of the publisher's own arguments, and that both the owner and the guest callbacks pass it on to telemetry.

`test_idle_publisher.py` checks that both publishing applications on rtmp-ingest, owner and guest, carry `drop_idle_publisher` (10 s). nginx-rtmp v1.2.2's keepalive ping counts its own successful send as a sign of life, so a sender whose network vanished without closing the connection was never dropped: measured 2026-12-20, the owner stayed on air for over 17 minutes, holding the owner slot and keeping the demo loop down. With the line the session ends 10 s after the last data, and a sender that stalls for 8 s and resumes carries on.

`test_pinned_sources.py` covers the prose copies of the source pins. FFmpeg, nginx, nginx-rtmp-module, GPAC, libsrt and Shaka Packager are built from source pinned in a Dockerfile, and each pin is repeated in documents: the licence table in README.md, [.github/SECURITY.md](../../.github/SECURITY.md), the comment in [security.yml](../../.github/workflows/security.yml) that names what Trivy cannot see, and [services/earshot/README.md](../../services/earshot/README.md). GPAC entered the earshot image without reaching any of them. The test checks that every pinned program is in the licence table; that every program pinned in a published image (all but Shaka) is in the security policy and the security.yml comment; that a release version given in the licence table, the security policy or the earshot README is the pinned one (the policy names older versions only in sentences about older releases, which the test skips); and that every patch directory under `services/earshot/src/patches/` is named in the earshot README, which must not say the build carries no patch to that program. A gap that is known and scheduled is listed in the test's `KNOWN` table with where it is recorded and reported as an expected failure; when it is closed the test fails until the entry is removed.

The earshot parts read the `services/earshot/src` submodule and are skipped when it is not checked out. The lint job in [.github/workflows/hygiene.yml](../../.github/workflows/hygiene.yml) checks the submodule out and runs all five.
