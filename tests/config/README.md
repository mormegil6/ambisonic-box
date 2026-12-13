# Config: guards that live in nginx and in FFMPEG_FLAGS

Two settings protect the stack only as long as nobody edits them away, and neither shows up in a run that goes well. These tests read the files and fail when a guard is gone. They need no containers.

```bash
python3 tests/config/test_rtmp_callback_guards.py
python3 tests/config/test_keepalive_codec.py
```

`test_rtmp_callback_guards.py` holds the two fixes for a publisher's own text reaching nginx-rtmp (measured 2026-12-07, fixed in v1.4.0). It checks that:

- rtmp-ingest's callback server on :8080 keeps `keepalive_timeout 0`, so a stream key that carries a second HTTP request is never read as one;
- every location there that proxies to telemetry passes no client headers and no body, speaks HTTP/1.0, closes the connection and sends its error log to `/dev/null`;
- every access log on that server is off or uses one of the formats without a query string (`noargs`, `rtmpauth`, `cbfail`), and the http-level one is `noargs`;
- no `exec` argument, in rtmp-ingest or in earshot's nginx confs, starts with an nginx-rtmp variable such as `$name`: nginx-rtmp reads an argument that starts with `<` or `>` as a redirection after filling the variables in, so earshot passes `name=$name`.

`test_keepalive_codec.py` covers the codec of the silent keep-alive track. earshot's entrypoint picks AAC only when `FFMPEG_FLAGS` contains ` -dash_segment_type mp4 ` with single spaces, and Opus otherwise. The test checks that the `docker-compose.yml` default and every `FFMPEG_FLAGS` line in `.env.example` give the same answer under that text match as when the flags are read token by token, and that the entrypoint and `scripts/test-pipeline.sh` still use the same match.

The earshot parts read the `services/earshot/src` submodule and are skipped when it is not checked out. The lint job in [.github/workflows/hygiene.yml](../../.github/workflows/hygiene.yml) checks the submodule out and runs both.
