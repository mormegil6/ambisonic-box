# `earshot` submodule - a fork of Envelop Earshot

`src/` is a git submodule pointing at [mormegil6/Earshot](https://github.com/mormegil6/Earshot), a fork of [EnvelopSound/Earshot](https://github.com/EnvelopSound/Earshot), GPL licensed (see `src/LICENSE`).

It was a hand-vendored copy until 2026-08-18. Vendoring existed only because there was no push access to Earshot until 2026-08-08; once maintainer status was live, the reason for vendoring was gone and the fork+submodule pattern already proven by `hoast360` (see the top-level `.gitmodules`) applied equally here: fix in the fork, bump the pointer, no `branch =` pin. One concrete cost of the vendored years is now gone too - the ~180 Dependabot alerts attached to `webtools/yarn.lock` (a 2020 npm tree on a `node:12` base) no longer show up in this repo's own Security tab, since submodule content isn't part of this repo's dependency graph. They didn't vanish; they moved to the fork, which is where they're actually actionable.

## Relationship to upstream

The fork tracks `EnvelopSound/Earshot`'s `master` directly (real GitHub fork relationship, `git fetch origin && git merge --ff-only origin/master` when catching up, same as any fork). General-purpose fixes are contributed upstream as PRs from the fork's own branches; the full history of what was sent where and its current status (merged / open / not yet upstreamable) is tracked centrally in [docs/UPSTREAM.md](../../docs/UPSTREAM.md), not duplicated here.

## What's still genuinely local to the fork

Everything that has no upstream analogue lives directly in the fork's own commit history, with the rationale in the code itself (each patch carries a comment explaining the WHY, often with real measurements) rather than repeated here. As of the fork's `1b73055`:

| file | what, briefly |
|---|---|
| `Dockerfile` | the build itself: FFmpeg 9.1 on Alpine 3.25 with nginx 1.30.9 and nginx-rtmp 1.2.2, each pinned by SHA-256, with no patch to FFmpeg (upstream Earshot builds 7.1 on Alpine 3.11 with a one-line DASH muxer patch, which this fork carried too up to `14a9f45`); `socat` and the `direct-dash-gate.sh` `COPY` for the SRT direct-DASH listeners, the `rtmp-transcode.sh` `COPY` for the RTMP ingress, the web tools stage built once on the build platform (`FROM --platform=$BUILDPLATFORM`) and copied into every architecture's image, so a cross-build never runs Node under emulation |
| `nginx-transcoder/nginx.conf` / `nginx-no-ssl.conf` | the RTMP exec line, which hands each published stream to `rtmp-transcode.sh` as `name=$name`, so a publisher's stream name that starts with `<` or `>` can no longer be read as a file redirection, and above it the rationale for the silent stereo keep-alive output. The error log is at notice rather than info, because nginx-rtmp writes every publish's stream name and arguments at info, and that text is the sender's own (on some setups a stream key). The `dashName` field on `/nginxInfo` was also local until it went upstream in [#84](https://github.com/EnvelopSound/Earshot/pull/84) |
| `nginx-transcoder/rtmp-transcode.sh` | new file: the RTMP ingress's ffmpeg command. It strips the `name=` prefix, probes the stream's channel count, refuses fewer than four channels (which the guest stall guard turns into "no playable output"), encodes the programme at 96 kb/s per channel (1536k for 16, 384k for 4), and it carries the keep-alive output that gives the live manifest its third AdaptationSet: the `anullsrc` input, the explicit `-map`s, the per-stream `:a:0`/`:a:1` options, `-shortest` and `-c:a:1 ${KEEPALIVE_CODEC} -b:a:1 8k -ac:a:1 2`; and `-utc_timing_url /time`, which names the live manifest's clock (DASH UTCTiming, `http-xsdate`) that the player's nginx answers; and `-suggested_presentation_delay`, from `DASH_SPD` |
| `nginx-transcoder/entrypoint.sh` | the SRT direct-DASH listener block (~150 lines: `socat` gate on `:9100` to `:9103`, `JOIN_MAP` derivation, the log-permission workaround) - this deployment's owner-SRT route bypasses RTMP entirely, which stock Earshot has no model for at all - and the `KEEPALIVE_CODEC` derivation from `FFMPEG_FLAGS`, exported once so the three exec sites cannot disagree about the keep-alive track's codec; the transcoder log's rotation, at start and daily, keeping one previous file, because the log holds publishers' stream names; and `DASH_SPD`, the manifest's `suggestedPresentationDelay` in whole seconds (default 30, 0 for ffmpeg's own value, the segment duration), validated once and handed to all three exec sites |
| `nginx-transcoder/direct-dash-gate.sh` | new file: the peer-IP admission gate for the direct-DASH listeners, and their ffmpeg commands, which carry the same `-utc_timing_url /time` and `-suggested_presentation_delay` |
| `webtools/src/Webtools.jsx` | `probeDirectStream()` and the `dashName`/`directStream` state pair - the client half of the same direct-DASH detection |
| `.dockerignore` | new file: an explicit allowlist, because a submodule checkout is the whole repo tree rather than the curated subset a vendored copy had, so the build context has to be narrowed deliberately. It also keeps out a local `webtools/node_modules`, which the allowlist would otherwise copy in ahead of the image's own `yarn` |

The SRT direct-DASH work is not upstreamable on its own terms: it is architecture specific to this deployment, not a generic Earshot fix. None of the rest has been offered upstream yet: the move to FFmpeg 9.1 and Alpine 3.25, `DASH_SPD`, the keep-alive output and `rtmp-transcode.sh`, the `.dockerignore` allowlist and the build-platform web tools stage are all fork-only. [docs/UPSTREAM.md](../../docs/UPSTREAM.md) records what has been offered and where it stands.

## What this service does in the stack

`earshot` takes contribution two ways, and which one carries your stream depends on how it arrived.

**The direct listeners, which the default routes use.** `SRT_DIRECT_LISTENERS` (default 1, `docker-compose.yml`) arms four compose-internal sockets. The port carries both the audio shape and the video codec, because the MP4 codec tag cannot be deferred to ffmpeg: `:9100` and `:9102` join four 4-channel tracks to 16 channels, `:9101` and `:9103` pass a single 4-channel track through, with the first of each pair tagging H.264 (`avc1`) and the second H.265 (`hvc1`). Both SRT gateways hand raw MPEG-TS to them - the owner route since 2026-08-09, guests since 2026-08-21 - so nothing on that path touches RTMP or the AAC re-encode. `direct-dash-gate.sh` admits only a gateway holding a claimed session.

**The RTMP ingress**, which serves the legacy contribution route (OBS Music Edition, the demo loop, and guests with `GUEST_SRT_DIRECT=0`): nginx-rtmp accepts the relayed stream from `rtmp-ingest` on :1935 (internal only) and runs `rtmp-transcode.sh` per published stream, which probes the stream's channel count and then becomes this ffmpeg command, with `<rate>` 96 kb/s per channel and `<family>` the Opus channel mapping family: 2 ([RFC 8486](https://www.rfc-editor.org/rfc/rfc8486.html), ambisonics) for 4, 9 or 16 channels, 255 for any other count, which libopus refuses under family 2:

```
ffmpeg -analyzeduration 10M -i rtmp://127.0.0.1/live/$name \
  -f lavfi -i anullsrc=r=48000:cl=stereo \
  -map 0:v:0 -map 0:a:0 -map 1:a:0 -strict -2 \
  -c:a:0 libopus -mapping_family:a:0 <family> -b:a:0 <rate> -shortest \
  -utc_timing_url /time -suggested_presentation_delay ${DASH_SPD} ${FFMPEG_FLAGS} \
  -c:a:1 ${KEEPALIVE_CODEC} -b:a:1 8k -ac:a:1 2 \
  -f dash /opt/data/dash/${DASH_NAME}.mpd
```

That command belongs to the RTMP ingress; the direct listeners run their own ffmpeg from `direct-dash-gate.sh`. Its canonical copy is [`nginx-transcoder/rtmp-transcode.sh`](https://github.com/mormegil6/Earshot/blob/master/nginx-transcoder/rtmp-transcode.sh), whose header says why the rate and the family follow the channel count (libopus refuses more than 256 kb/s per channel, so no single literal serves both orders). The direct listeners encode family 2 at 1536k (16 channels) or 384k (4). `DASH_SPD` (default 30 seconds, validated in `entrypoint.sh`) is the manifest's `suggestedPresentationDelay`. The rationale for keeping `$name` on `-i` and for the silent stereo keep-alive output (the `anullsrc` input, the explicit `-map`s, the per-stream `:a:0`/`:a:1` scoping and `-shortest`) is in the comment block above the exec line in [`nginx-transcoder/nginx-no-ssl.conf`](https://github.com/mormegil6/Earshot/blob/master/nginx-transcoder/nginx-no-ssl.conf), rather than repeated here. `nginx.conf` (the `SSL_ENABLED=true` variant) must carry the identical exec line, so diff the two whenever either changes: if they drift, an SSL deployment runs an audio configuration nothing has tested.

The programme audio is Opus at 96 kb/s per channel, in the channel count that arrives (16 or 4), set in the fork's `rtmp-transcode.sh` and `direct-dash-gate.sh`; the video codec policy comes from the `FFMPEG_FLAGS` env var (see [`.env.example`](../../.env.example) at the repo root - `-c:v copy` passthrough by default, VP9 realtime documented as the opt-in codec policy). Every live path also emits a third AdaptationSet alongside the video and the Opus programme: a silent stereo keep-alive at 8 kb/s, whose codec follows the container the same `FFMPEG_FLAGS` chooses (AAC in fMP4, Opus on the WebM opt-in). On disk that means `init-stream0/1/2` and `chunk-stream{0,1,2}-NNNNN`. The live MPEG-DASH segmentation happens *here*, not in the shaka service (shaka cannot ingest a 16-channel live stream and is a `tools`-profile utility for VOD packaging only).

HTTP :80 (mapped to host :8081 in dev) serves the webtools monitoring UI at `/webtools`, `rtmp_stat` at `/stat`, a health endpoint at `/` and the raw DASH output at `/dash` (the player normally serves it from the shared volume instead).

<div align="center"> <img src="../../docs/images/earshot-webtools.png" width="85%" alt="Earshot's own built-in debug monitor at :8081/webtools, showing the live 360 video preview of the demo concert recording, server and video representation info (4096x2048, avc1 H.264 passthrough), the DASH stream info panel, and an individual gain slider for each of the 16 ambisonic audio channels, all at zero"> </div>

<p align="center"><em>Earshot's own built-in monitor on <code>:8081</code>, which is where the 16 individual audio channels and the live DASH representation details are actually visible.</em></p>
