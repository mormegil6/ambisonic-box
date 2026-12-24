# Deployment

Where this stack has actually run and what was measured on each host, how to set it up without `scripts/setup.sh`, the variables worth knowing before you edit `.env`, and the per-host settings that do not belong in the repo. The README's [quick start](../README.md#quick-start) is the short path.

## Local / lab (AMD64)

The [quick start](../README.md#quick-start). Validated on WSL2 Ubuntu 24.04 LTS, and on Ubuntu Server 26.04 LTS on both the reference deployment host (a 2012 Mac Mini with a quad-core i7) and the 2-vCPU cloud virtual machine that serves the public demo.

## Raspberry Pi 4 (ARM64): validated end to end

Raspberry Pi OS 13 (trixie), 64-bit, kernel `6.18.34+rpt-rpi-v8`.

`docker buildx build --platform linux/arm64` compiles and `docker compose up` brings up all six services, but the interesting part is what was confirmed **on the device** rather than inferred from a successful build: a real RTMP publish produced a real 16-channel Opus DASH manifest, and the manifest, the live-edge behaviour and the channel count were each checked directly. The full pipeline check ([`scripts/test-pipeline.sh`](../scripts/test-pipeline.sh)) also passes on a stack running entirely from the published arm64 images.

**Sustained load.** Twenty continuous minutes of real transcoding (H.264 passthrough plus the 16-channel Opus encode), with `earshot` on FFmpeg 7.1 (releases up to v1.5.x):

| Measure | Result |
|---|---|
| `earshot` CPU | steady 32-34 % |
| Temperature | 54.5-65.7 C |
| Official case fan | cycled at 70 % duty, held that ceiling |
| `vcgencmd get_throttled` | clean throughout |

**Build and compile thermals** (2026-08-10, Debian 13, the FFmpeg 7.1 image): a cold native build takes 19m38s, of which `earshot` alone is 14m56s. A four-core compile peaks at 71.0 C, with `throttled=0x0` across all 198 samples and the clock held at 1500 MHz. That run was taken under the `gpio-fan` overlay, which drives the official case fan fully on or fully off against a single 70 C trip. The board now runs the `pwm-gpio-fan` overlay, with four speed steps from 68 C to 78 C, so these figures describe the on/off configuration and are due a re-run.

**FFmpeg 9.1** (v1.6.0) on the same board, in a same-day A-B-A against v1.5.3 on the owner SRT route (2026-12-12): `earshot` used about 4 points less of one core than on 7.1 (41 % against 45 % at 10 Mbps, 46 % against 50 % at 25 Mbps), whole-host load was unchanged, and the session still died at 45 Mbps, a limit set by the SRT gateway on both versions. The build time above is the 7.1 image's and has not been re-measured.

**Guest handover** on the same board is 0.5 s median and 1.0 s worst, against a 4 s budget.

**Not measured on arm64:** sustained 4K transcode load as opposed to compile load, and concurrent-viewer capacity.

**UDP source-address preservation** (2026-08-03), which the SRT guest attribution depends on, was confirmed separately on the same board. Without it every guest would key to one container address and per-IP bans could not work.

**Auto-idle held up as designed**, which matters more on a board this size than on a workstation: the demo loop stops encoding after `TEL_IDLE_STOP_MIN` minutes with nobody watching and resumes the moment a viewer connects. An always-encoding demo loop is a real cost here, not a rounding error.

### Two arm64 build issues, fixed in this repo

Both are fixed in the tree rather than worked around locally, so a fresh clone hits neither. They are recorded because both fail in ways that do not name their cause.

- **yarn's default network timeout is too short for this host's install speed.** It reports a network fault that is not one. Fixed upstream in Earshot [#61](https://github.com/EnvelopSound/Earshot/pull/61), so any current Earshot build has it; the measurements behind the one-flag fix are in the comment above `RUN yarn --network-timeout 600000` in [the earshot `Dockerfile`](https://github.com/mormegil6/Earshot/blob/master/Dockerfile).
- **nginx-rtmp's exec path can inherit an unbounded file-descriptor limit** from some hosts' containerd config, which silently stalls the transcoder for minutes before it ever starts. Fixed by the `ulimits` block on the `earshot` service in [docker-compose.yml](../docker-compose.yml), where the mechanism is written out in full.

Neither is arm64-specific in principle; the Pi is simply where a slow enough host and an unusual enough containerd default surfaced them.

## Azure: planned, not yet validated

For one-off events. The constraint is raw L4 ingress for the contribution leg, and it is not specific to RTMP: the recommended SRT path needs **UDP** 8890 (guest) or 8891 (owner), and the legacy RTMP path needs **TCP** 1935. HTTP-only front ends carry neither, so this wants a VM or an L4 load balancer - and UDP is the less widely supported of the two, so choosing SRT does not sidestep the problem, it changes which half of it you have. Delivery is the easy half either way: the player and DASH segments are ordinary HTTP and already sit behind a tunnel.

Treat this as a direction rather than a documented path: this section grows real instructions when a real deployment produces them.

## Optional: caching live segments at a CDN edge

If you front the player with a CDN, its default rules probably do NOT cache the live DASH segments, and the reason is a single detail that costs a day to find: a CDN's default cacheable-extension list is built for the web, so `.mp4` is on it but `.m4s` is not. Under the committed `-c:v copy` default both the video and the audio segments are `.m4s`, on the opt-in VP9 path both are `.webm`, and neither extension is cached by default. So without a rule every viewer's every segment request travels all the way to the box: N viewers cost N times the origin egress through your tunnel, on a home uplink, for bytes that are identical across all of them.

A single cache rule fixes it. On Cloudflare, a Cache Rule matching the segment paths - `URI Path starts with /dash/chunk-` and `URI Path starts with /dash/init-` - set to Eligible for cache with an Edge TTL of ~120 s that ignores the origin's cache-control, makes the edge serve every viewer after the first from cache. Matching on the path prefix rather than the extension keeps the rule correct under either container policy: all `.m4s` on the committed passthrough default, all `.webm` if you switch to VP9. Verified off-box: an init segment returns `cf-cache-status: MISS` once, then `HIT` for everyone after.

**Two things the rule must never grow to cover.** The manifest (`*.mpd`) MUST stay dynamic and uncached: this stack counts viewers by manifest polls reaching the origin, and the same polls are the heartbeat that keeps the on-demand loop awake, so an edge-cached manifest blinds the dashboard and can let the demo idle out under a live audience. And there is nothing to gain from caching `/vod-dash/` this way - the on-demand path has its own object-storage answer in [docs/VOD.md](VOD.md#optional-serving-vod-from-object-storage).

**Check your CDN's terms first, same as for VOD.** Serving the segments from your box origin through a CDN edge is closer to "delivering large non-Cloudflare-hosted video through the proxy" than uncached passthrough was - the pattern [Cloudflare's terms](https://blog.cloudflare.com/updated-tos) restrict. A research demo with a handful of viewers is not what that enforcement is for, but the profile scales with your audience, and unlike VOD there is no free Cloudflare-hosted origin for a live stream the way R2 is for VOD. Worth knowing before an announcement, not a reason to avoid the rule at demo scale.

## Setting up without `scripts/setup.sh`

Copy [.env.example](../.env.example) to `.env` and set `RTMP_OWNER_KEY` and `LOOP_SOURCE_KEY` to any random strings of about 30 letters and digits. A hand-made `.env` has no `COMPOSE_FILE` line, so plain `docker compose up -d` builds from source: run `git submodule update --init` first (the player bakes into its image). To pull the published images instead, create an empty `docker-compose.override.yml` first (setup writes one, the list below names it, and every compose command stops if it is missing), then add the three lines `scripts/setup.sh` writes into a fresh `.env`:

```
COMPOSE_PATH_SEPARATOR=:
COMPOSE_FILE=docker-compose.yml:docker-compose.override.yml:docker-compose.pull.yml
AMBI_BOX_TAG=<release>
```

`<release>` is a published version tag, as listed on the [releases page](https://github.com/mormegil6/ambisonic-box/releases). `COMPOSE_FILE` tells every compose command to use [docker-compose.pull.yml](../docker-compose.pull.yml) without `-f` flags, `AMBI_BOX_TAG` pins the release the images come from, and the separator line makes the colon-separated list work on Windows too, which otherwise splits it on semicolons. There is no separate pull step: `docker compose up -d` fetches whatever images it is missing before starting the containers. Without those lines, the same thing is one `-f` pair per command: `docker compose -f docker-compose.yml -f docker-compose.pull.yml up -d`, which follows `latest` unless `AMBI_BOX_TAG` says otherwise.

A hand-made `.env` also skips the owner SRT route on UDP 8891; to get that too, copy the commented-out `srt-gateway-owner` block from [docker-compose.override.yml.example](../docker-compose.override.yml.example) into `docker-compose.override.yml`, uncomment it, replace its example bind address as its comments say, and set `SRT_OWNER_PASSPHRASE` in `.env`. Copy that block only: the rest of the example binds a Tailscale address your host probably does not hold. Running setup is still the easier path, because it prints the SRT URL with your passphrase already in it.

## Configuration

[`scripts/setup.sh`](../scripts/setup.sh) creates `.env` from [`.env.example`](../.env.example), which documents each variable at the point it is set; the per-service ones are in [docker-compose.override.yml.example](../docker-compose.override.yml.example). The handful worth knowing before you edit anything:

| Variable | Default | Purpose |
|---|---|---|
| `RTMP_OWNER_KEY` | none; **`scripts/setup.sh` generates one** | The security-relevant publish secret at rtmp-ingest. The stack refuses to start on the placeholder unless `ALLOW_DEFAULT_OWNER_KEY=1`. |
| `FFMPEG_FLAGS` | the `docker-compose.yml` fallback | Video policy of the `earshot` transcode. Its `-dash_segment_type` also picks the codec of the silent stereo keep-alive track: AAC when it is `mp4`, which is the default, and Opus when it is `webm`, which is the commented-out VP9 line in [`.env.example`](../.env.example). Check the effective value with `docker compose config \| grep FFMPEG_FLAGS`. |
| `DASH_NAME` | `hoast_demo` | Public manifest filename, served at `/dash/<DASH_NAME>.mpd`. |
| `DASH_UTC_URL` | `/time` | The address the live manifest gives players for the time (its `UTCTiming` element). Set it to the public address viewers use followed by `/time`, for example `https://stream.example.org/time`: ISO/IEC 23009-1 asks for an absolute URL there. The relative default suits a stack without a public name. |
| `PACKAGER` | `ffmpeg` | `ffmpeg`, or `gpac` (on trial): see [the next section](#the-live-manifest-ffmpeg-or-gpac). |
| `SRT_ENABLED` | `1` | Binds the guest SRT listener on UDP 8890, which still admits nobody until `GUEST_ENABLED=1`; `0` leaves the port unbound. The owner route on 8891 does not depend on it. |
| `GUEST_ENABLED` | `0` | The keyless guest test endpoint. Off means the `guest` application does not exist. |
| `VOD_ENABLED` | `0` | On-demand clips. Off by default: the stack's purpose is live. |
| `LOG_RETENTION_DAYS` | empty | How many days the host keeps the container logs, which hold viewers' addresses. A sender's address appears there only cut to its network part, except in the two kinds of line [GUEST-ENDPOINT.md](GUEST-ENDPOINT.md) lists under Container logs. Only declares it: the bound itself is the host's (journald with `MaxRetentionSec`, see [`.env.example`](../.env.example)). The Privacy section at the bottom of every player page states the number when it is set, and otherwise says the log is kept until newer entries replace it. |

One thing is deliberately not env-tunable: the programme audio is Opus at 96 kb/s per channel, carrying the channel count that arrives; the rate is set in the Earshot fork's transcode scripts ([services/earshot/README.md](../services/earshot/README.md)). The live-edge distance is a setting: the bundled player plays 30 s behind the live edge by design (`LIVE_DELAY_S` in `hoast360/hoast360.js`), the price of gap-free playback of a 16-channel live stream, and the manifest asks other DASH players for the same through `suggestedPresentationDelay`, which `DASH_SPD` sets (default 30 s, see [`.env.example`](../.env.example)).

## The live manifest: ffmpeg or GPAC

`earshot` encodes with ffmpeg either way; `PACKAGER` decides who writes the live manifest and its segments. Choose `gpac` to keep viewers on the stream across a dropped connection; it is on trial in v1.7.3.

- `ffmpeg` (the default) writes a new manifest for every encoder run. Whenever the source changes (the demo loop gives way to an owner, an owner stops, a guest takes the slot), the player loads the new manifest and starts over.
- `gpac` (on trial) keeps one manifest for a whole show, with a Period (a section of the manifest) for each encoder run. The player stays on that manifest when the source changes. An owner whose connection drops has `OWNER_RECONNECT_S` (default 300 s) to come back under the same stream name and continue the same show; meanwhile the player says it is reconnecting, the demo loop stays off and guests wait. A sender that stops on purpose ends the show, and the player says so and moves on to whatever comes next.

`gpac` needs `-dash_segment_type mp4` in `FFMPEG_FLAGS`, which the default has; with the VP9/WebM line in [`.env.example`](../.env.example) earshot refuses to start and says why. Under `gpac` the manifest also carries a title and an address for more information (`DASH_TITLE`, `DASH_INFO`), which other players and tools may show and the bundled player does not.

To switch, set `PACKAGER=gpac` in `.env` and run `docker compose up -d`. `telemetry` reads the same variable, so both containers are recreated. earshot empties its DASH directory when it starts, so the switch ends whatever is on air and players start over once.

## Per-host overrides

Deployment-specific settings live in `docker-compose.override.yml`, which is gitignored and always loaded: automatically when no `COMPOSE_FILE` is set, and as part of the list `scripts/setup.sh` writes otherwise. Copy [docker-compose.override.yml.example](../docker-compose.override.yml.example) and adjust. The base stack runs without it.

Typical contents:

- bind the private dashboard (`:8090`) to a private or VPN address rather than loopback
- mount host CPU-temp and disk paths for the `telemetry` service
- Telegram tokens (better in `.env`, which is also gitignored)
- a branded landing page
- for a public deployment, who runs it, who else its traffic passes through and the supervisory authority, in the `privacy` fields of `brand.json` (see [brand.example.json](../services/hoast-player/brand.example.json)); the Privacy section on every player page shows them beside its built-in text about what the stack records
- the `srt-gateway-owner` block, if you narrow the owner route's bind or want it on a VPN address only

`scripts/setup.sh` writes a minimal override containing just the owner route, and never overwrites one that already exists.

## Security headers on the player

The player sends a Content Security Policy with its pages (`/`, `/vod/`, `/check/`): they run only their own script files, with no inline script, no event-handler attribute and no `eval`, and fetch only from the player's own address plus two places that `brand.json` can name, `vodBase` (where the on-demand clips come from) and, when `webAnalyticsToken` is set, Cloudflare's analytics. The policy is written when the `hoast-player` container starts ([16-page-headers.sh](../services/hoast-player/16-page-headers.sh)), so after setting or changing either key, restart it (`docker compose restart hoast-player`); until then the browser refuses the new address and its console names the directive. A `vodBase` that is not a plain `http://` or `https://` URL is left out of the policy, with a warning in the container's log. HTML in `brand.json` (`lead`, `reference`, `copyright`, `vodDownloads`) is held to the same policy: a script or an `on...` attribute in it does not run, and an image from another site is not shown.

Every response also carries `X-Content-Type-Options: nosniff` and `Referrer-Policy: strict-origin-when-cross-origin` ([security-headers.conf](../services/hoast-player/security-headers.conf)). The pages add `Permissions-Policy` (motion sensors, WebXR and fullscreen for the player's own address; camera, microphone, location, payment and USB for nobody) and `X-Frame-Options: SAMEORIGIN`, so another site cannot put the player in a frame. `Strict-Transport-Security` is not sent: the container serves plain HTTP behind whatever terminates TLS, so set HSTS there (Cloudflare: SSL/TLS, Edge Certificates, HTTP Strict Transport Security).

The policy stops short of the strictest form of [CSP Level 3](https://www.w3.org/TR/CSP3/) in two places. Inline styles are allowed (`style-src 'unsafe-inline'`), because video.js and the player add style elements and attributes as they run; a style cannot run code, so script injection stays covered. The policy lists sources instead of using nonces with `'strict-dynamic'`: every script is a file from the page's own address, and nothing there returns script shaped by a request. No violation reports are collected, so a refused load shows only in the viewer's browser console.

## SRT receive buffer

SRT pushes at high bitrates need one setting on the Docker host itself, outside the containers. libsrt asks the kernel for a 12288000-byte receive buffer on the gateway's UDP socket (8192 packets of 1500 bytes), and Linux caps that request at `net.core.rmem_max` ([socket(7)](https://man7.org/linux/man-pages/man7/socket.7.html), `SO_RCVBUF`) while the call still succeeds, so nothing reports the cut. Ubuntu 22.04 ships 212992 bytes (208 KiB), and with that value a 42.9 Mbit/s stream overflowed the socket: the kernel dropped datagrams faster than SRT could recover them, and the guest session was ended as if the sender had pushed the wrong audio layout ([TROUBLESHOOTING.md](TROUBLESHOOTING.md#running)). Telemetry reads the guest gateway's drop counter at the start and the end of a stalled session, and its log line and alert say the receive buffer overflowed when the counter grew. Raise it on the host, once:

```
echo 'net.core.rmem_max=67108864' | sudo tee /etc/sysctl.d/99-ambi-box-srt-rmem.conf
sudo sysctl --system
```

The file keeps the value across reboots. Any value of at least 12288000 removes the trim; 64 MiB leaves headroom. libsrt sets the buffer size when a gateway opens its socket, so restart the gateways afterwards: `docker compose restart srt-gateway`, plus `srt-gateway-owner` if you run the owner route. Each gateway checks the value at start and logs a warning with these two lines when it is too low; it starts either way, because low bitrates work on a stock host. To see whether a running gateway has dropped datagrams, read the `RcvbufErrors` column of the `Udp:` lines in `docker compose exec srt-gateway cat /proc/net/snmp`; the counter is the container's own.

libsrt's own receive buffer, inside the gateway, is a separate limit. Its default of 8192 packets holds at most about 37 Mbit/s at the 2 s latency and 1128-byte packets the documented sender links use, so the gateway sizes it by libsrt's formula ([configuration guidelines](https://github.com/Haivision/srt/blob/master/docs/API/configuration-guidelines.md)) for `SRT_RCVBUF_MBPS` in `.env`, 60 Mbit/s unless set. Raise it if you send faster than that; the gateway's start-up line reports the buffer it chose.

SRT sends lost packets again, as long as they can still arrive within its latency, 2 s in the documented links. Measured on 2026-12-24 with a 13 Mbit/s 3rd-order session of 60 s through a relay that drops and delays packets:

| Network between sender and gateway | What reached the DASH output |
|---|---|
| 1, 5, 10 or 20 % of packets lost at random, 100 ms round trip | everything |
| 5 % lost, 300 ms round trip | everything |
| 5 % lost in bursts of about 50 packets, 100 ms round trip | everything, or one frame missing |
| no packets at all for 1 or 1.8 s | everything |
| no packets at all for 3 s | the picture stands still and the sound is silent for about 1 s |
| no packets at all for 8 s | the gateway ends the session after 5 s; the sender has to reconnect |
| an uplink of 16 Mbit/s | everything |
| an uplink of 12 Mbit/s, less than the stream | broken picture and sound, and the session ends |

So leave the uplink some room above the stream's bitrate, and raise `latency` in the sender's link for a network with longer outages. Up to v1.7.2 data lost for good could also move four of a 3rd-order session's 16 channels against the other twelve until the sender reconnected.
