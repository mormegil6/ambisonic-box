# Endpoints & ports

Every address the stack exposes, what serves it, and whether it is meant to be public or private. Ports below are the Compose host-published ports; a deployment maps them to real addresses/domains in `docker-compose.override.yml` (the [committed example](../docker-compose.override.yml.example) shows the blocks) and (for anything public) a reverse proxy or tunnel.

## Am I broadcasting to the internet right now?

Nothing of yours is visible to anyone else. The player, the operations dashboard and the Earshot monitor all bind to `127.0.0.1` only, so nothing outside your own machine can watch, and the stack makes no outbound connection to publish anywhere. Making a demo public is a separate, deliberate act: a reverse proxy or a tunnel you set up yourself.

Three ports do listen on all interfaces: `1935/tcp` (RTMP contribution), `8890/udp` (SRT), and `8891/udp` if you ran `scripts/setup.sh`, which writes the owner route. All three are inbound, for you, or a guest you have enabled, to send a stream in, and each has its own lock: `rtmp-ingest` refuses to start at all while its keys are the placeholders committed to the repository, the owner SRT route is useless without your passphrase, and the guest port admits nobody unless you set `GUEST_ENABLED=1`. They are reachable from your LAN, and from the internet only if you forward them yourself.

The table below goes port by port. If you want certainty rather than reasoning, `docker compose down` stops everything.

## Container-published ports

| Port | Service | Serves | Exposure intent |
|---|---|---|---|
| 1935/tcp | `rtmp-ingest` | RTMP contribution `rtmp://<host>:1935/owner/<any-name>?token=<RTMP_OWNER_KEY>,projection=360-2d` (`projection=360-2d` says the picture is a full sphere, on this route and on the two SRT routes below; with a 180° camera or a 3D picture write another value, see [A picture that is not a flat 360°](../README.md#a-picture-that-is-not-a-flat-360)) | public only if you run open ingest; else LAN/VPN |
| 8890/udp | `srt-gateway` | SRT contribution `srt://<host>:8890?streamid=<name>,projection=360-2d` (native OBS multitrack; one 4-channel track for 1st order, four for 3rd, detected from the stream), the recommended ingest; bound by default, but admits nobody unless `GUEST_ENABLED=1` (`SRT_ENABLED=0` unbinds it) | public if you run the SRT guest endpoint. The gateway is privilege-separated (no docker socket, no volumes, no `RTMP_OWNER_KEY`/`LOOP_SOURCE_KEY`, read-only rootfs) because it terminates hostile pre-auth internet bytes. Only the separate owner instance below carries `RTMP_OWNER_KEY` |
| 8891/udp | `srt-gateway-owner` | SRT contribution for the OPERATOR's own stream: `srt://<box-address>:8891?streamid=owner,projection=360-2d&passphrase=<SRT_OWNER_PASSPHRASE>`. By default (`SRT_DIRECT=1`) remuxes straight into `earshot`'s direct-DASH listener, bypassing `rtmp-ingest` and the guest arbiter; with `SRT_DIRECT=0` it republishes into the token-authed `owner` application instead. Needs no `GUEST_ENABLED` either way. Not in the base compose: `scripts/setup.sh` writes it into `docker-compose.override.yml` | as public as you bind it. `setup.sh` binds all interfaces, matching 1935 and 8890; the mandatory `SRT_OWNER_PASSPHRASE` is the gate (SRT derives from it the key that wraps the connection's encryption key, so a caller without it is refused at the handshake; the 192 random bits `setup.sh` generates are what make it strong, since one captured handshake lets anyone test guesses offline). Narrow the bind to loopback or a VPN address for less exposure. Unlike the guest gateway this instance DOES carry `RTMP_OWNER_KEY`, which is why it is a separate service |
| 8080/tcp | `hoast-player` | player `/`, DASH `/dash/<DASH_NAME>.mpd`, the manifest's clock `/time`, public status `/status/status.json`, `telemetry` proxy `/api/live` (GET), `/api/start` (POST, rate-limited 6r/m burst 3) and `/api/guest/report` (POST, 1r/m burst 3) | **public** (front with TLS / a tunnel) |
| 8081/tcp | `earshot` | dev monitor `/webtools`, `/stat`, `/dash`. On an owner-direct stream the panel discovers the stream from the DASH manifest rather than the RTMP stat page, and marks the resulting `Num Clients 0` as expected | **private**: debug only. `docker-compose.yml` binds `127.0.0.1:8081:80` (loopback only). Note Compose appends port entries, so a plain override list can widen but not narrow a base mapping (narrowing needs `!override`/`!reset` on the key). Edit the base file, or filter the port in iptables' `DOCKER-USER` chain: Docker writes its own rules for published ports ahead of a host firewall such as UFW, so a UFW rule does not stop them ([Docker: Packet filtering and firewalls](https://docs.docker.com/engine/network/packet-filtering-firewalls/)) |
| 8090/tcp | `telemetry` | dashboard `/`, `/stats.json`, `/viewers.csv`, and its buttons and the other services' callbacks ([routes](#what-the-dashboard-port-answers-8090)) | **private**: bind localhost/VPN only, never `0.0.0.0` |

### If you bind a private port to a VPN or floating address

Binding these private ports to a VPN interface address (Tailscale, WireGuard, a keepalived VIP) instead of loopback lets you reach them from your own devices only. It has one sharp edge worth knowing before a power cut finds it for you.

At boot, the container runtime generally starts once the VPN's *service* is active, and at that moment the address may not be assigned yet, because the client is still authenticating. Publishing a port to an address that does not exist yet fails with `cannot assign requested address`, and the container exits immediately. A `restart: unless-stopped` policy does not recover this, because the failure happens while Docker sets up the container's networking, before any process runs, so the container stays dead until something restarts it by hand. Services bound to `0.0.0.0` come up normally in the same boot, and the stack looks half-working, which is easy to miss.

Two mitigations, independent of each other; use both:

- `net.ipv4.ip_nonlocal_bind = 1` (via `/etc/sysctl.d/`) lets the bind succeed regardless of when the address appears; traffic flows once it does. This prevents the failure.
- A boot-time script that waits for the address, brings the stack up, then checks that the private endpoints answer and recreates any service whose port is not bound. This recovers from it.

Order matters on the way back up: `rtmp-ingest`'s nginx resolves `earshot` once when it loads its config, so it must start (or be restarted) after `earshot` is healthy, or it crash-loops on `host not found in url earshot:1935/live`.

The failure mode that makes this worth automating is not the downtime, it is the silence: `telemetry` is the alerting path, so if it is one of the services that failed to bind, nothing reports the outage, its own included. A boot-recovery script should therefore send its own notification, independently of `telemetry`, on success as well as failure.

Internal-only, never published: `earshot`'s RTMP relay + `on_publish` callback (1935 / 80 inside the network), `rtmp-ingest`'s health port (8080 internal), the `srt-gateway` status/health port (8091 internal; discloses the active caller IP, so same loopback-only reasoning as `earshot`'s `/stat`), `earshot`'s direct-DASH listeners (9100 to 9103, one per audio shape and video codec: 4x4 or 1x4, H.264 or H.265; armed by `SRT_DIRECT_LISTENERS`, fed by both SRT gateways by default, while `SRT_DIRECT=0` sends the owner's streams over RTMP instead and `GUEST_SRT_DIRECT=0` the guests'; the listener refuses any connection that is not a gateway holding a claimed session), and the `dash-output` / `status-public` volumes.

### Control routes proxied on 8080

`hoast-player` reverse-proxies exactly three `telemetry` routes to the public port (`/api/live`, `/api/start`, `/api/guest/report`), all three as exact-match `location =` blocks, so nothing else on 8090 is reachable from outside:

| Route | Method | Proxies to | Notes |
|---|---|---|---|
| `/api/live` | GET | `telemetry:8090/api/live` | readiness poll while a visitor waits out a cold start |
| `/api/start` | POST | `telemetry:8090/api/start` | starts the loop source; `limit_req` zone `startreq`, 6r/m, burst 3 |
| `/api/guest/report` | POST | `telemetry:8090/api/guest/report` | viewer's abuse report against the live guest session; `limit_req` zone `reportreq`, 1r/m, burst 3, keyed on `$viewer_ip`, the visitor's own address, since behind a tunnel every request arrives from the tunnel's address (`$binary_remote_addr`) and would share one bucket. nginx passes the reporter's IP and country as `X-Viewer-IP` / `X-Viewer-CC` for the moderation alert |

nginx answers `/time` itself: it returns the current time with milliseconds (for example `2026-12-10T09:13:04.204+00:00`, never cached), and the live manifest names it in a `UTCTiming` element (`urn:mpeg:dash:utc:http-xsdate:2014`) as the address in `DASH_UTC_URL` (a public deployment's own, such as `https://stream.example.org/time`; by default the relative URL `/time`), so a player sets its clock from this server. Without that element dash.js asks `time.akamai.com`. `earshot`'s own HTTP port answers `/time` the same way, so its manifest served directly finds a clock under the relative default; with an absolute `DASH_UTC_URL` the players ask that address instead.

`/api/stop` stays on `telemetry`'s own port, bound to 127.0.0.1, because a visitor could use it to stop the demo for everyone else.

`telemetry` starts and stops the loop source through the Docker socket, which it mounts read-write. Whatever can send commands down that socket controls every container, and in practice the host. The three routes above are the only part of `telemetry` the internet can reach, and none of them puts text from the request into a docker command: `/api/start` starts the same container whatever the visitor sends. If you add a route to this list, keep it that way. A route that took, say, a container name from the request and passed it to docker would let any visitor run docker commands on your host. (The private `/api/restart` does take a service name from the request, and checks it against a fixed list before it reaches docker.)

### What the dashboard port answers (8090)

All of this is private: reachable on whatever address 8090 is bound to, and the callback routes only from the containers that make the callbacks (any other container gets 404). `telemetry` refuses a POST that the browser marks as sent from another site, so a web page cannot press the dashboard's buttons through your browser.

| Route | Method | Called by | What it does |
|---|---|---|---|
| `/`, `/stats.json`, `/viewers.csv` | GET | the dashboard | the page, the latest readings and the viewer history; no other file is served |
| `/api/live` | GET | the player, through 8080 | whether the stream is ready, and the version, projection and loudness the page needs |
| `/api/start` | POST | the dashboard, and the player through 8080 | starts the loop source |
| `/api/stop` | POST | the dashboard | stops the loop source |
| `/api/restart?svc=<name>` | POST | the dashboard | restarts one service; the name must be one in `RESTARTABLE` in [`telemetry/collect.py`](../telemetry/collect.py) |
| `/api/probe` | POST | the dashboard | runs the tunnel and VOD-origin reachability probes now instead of at the next check |
| `/api/guest/kill` | POST | the dashboard | ends the current guest session |
| `/api/guest/ban` | POST | the dashboard | bans the current guest's address and ends the session |
| `/api/guest/unban?ip=<address>` | POST | the dashboard | lifts a ban |
| `/api/guest/report` | POST | the player, through 8080 | a viewer's report against the live guest |
| `/rtmp/owner/notify`, `/rtmp/owner/done`, `/rtmp/guest/<action>` | GET | `rtmp-ingest`'s publish callbacks and the SRT gateways | admit or refuse a publisher, and follow its stream until it ends ([GUEST-ENDPOINT.md](GUEST-ENDPOINT.md)) |
| `/gw/session/<claim, beat, done or reject>` | GET | the SRT gateways | the direct route's session protocol ([`scripts/test-direct-session.sh`](../scripts/test-direct-session.sh)) |

With `GUEST_ENABLED=0` the guest routes change nothing.

### Player URL flags

Options written after the player page's address. Several combine, for example `/vod/?clip=directions&nolimiter`. Only the first group is meant for viewers; the rest exist for testing and measurement, and normal playback needs none of them.

**For viewers**

`?clip=<name>` on `/vod/` picks the on-demand clip: `directions` (the default), `colortones`, `projection-360-2d`, `projection-360-3d`, `projection-180-2d` or `projection-180-3d` ([VOD.md](VOD.md)).

`?projection=360-2d`, `?projection=360-3d`, `?projection=180-2d` or `?projection=180-3d` sets how this viewer's page maps the picture onto the sphere, and outranks what the sender declared in the stream link ([A picture that is not a flat 360°](../README.md#a-picture-that-is-not-a-flat-360)). An unknown value is ignored, and the page says so.

`?audioDelay=40` plays the sound 40 ms later against the picture; a negative value plays it earlier, and the page holds it to 250 ms either way. Screens show the picture after the sound reaches the ear, by 0 to 80 ms on the screens measured ([studies/av-offset/RESULTS.md](../studies/av-offset/RESULTS.md)), and this flag is for measuring a screen and for trying a value; it is in no menu. It works on the segment audio feed (described below) and does nothing where the `<video>` element plays the sound, as with `?legacyaudio`.

**Diagnosis**

`?dbg` shows a small on-page diagnostic badge: the build tag, live delay, the video element / drawing buffer / decoded video-frame dimensions, aspect, and `gl.MAX_TEXTURE_SIZE`, and beside it the results of the browser capability probes from the `/check/` page. It is a read-only overlay for debugging render and sizing issues, and because it needs no dev console it is the way to read that state on a phone. It does not affect playback and is off by default.

<div align="center"> <img src="images/player-dbg-badge.png" width="85%" alt="The player with ?dbg on the directions clip in desktop Chrome: at the top left the badge with the build tag rf67, live delay 30 s, frame rate, pixel ratio, element, drawing buffer and video sizes, aspect, gl.max and the motion sensor state; at the top right the capability probes, reporting that 2-, 16- and 25-channel Opus all decoded"> </div>

*The values differ by build and device: this is desktop Chrome 159 on the `directions` clip, player build rf67.*

**Audio path**

The player can get its audio in one of two ways. The simple one is to let the `<video>` element play it ("element audio"). The other fetches the audio segments itself and schedules them in Web Audio (the "segment audio feed"). Every browser takes the feed, because only then can the player hold the sound until the 360° picture is on the screen ([A/V offset](../studies/av-offset/RESULTS.md)). Firefox did not before v1.7.6, and its sound was 49 ms early in the 360° view. Chromium and Firefox decode with the platform's Opus decoder. Chromium needs the feed for a second reason: Chromium before version 159 ignores a timing offset in the video track that would otherwise put picture and sound out of step (the empty edit list: [Chromium 537235698](https://issues.chromium.org/issues/537235698), reproducible at [mse-edit-list-repro](https://mormegil6.github.io/mse-edit-list-repro/explained.html)). The feed measures at page load whether the browser applies that offset and corrects only for what it ignores, so it is right on both sides of the fix. It measures a list that is only a trimming edit separately, because Chrome 157 and Safari 27.2 skip a list with an empty edit but still apply a trim on its own. Safari takes the feed with a WebAssembly Opus decoder, because its own decoders refuse 16-channel Opus. Each browser gets the right path automatically; the flags below override that choice for testing. (The engine-by-engine behaviour, and where each vendor stands on it, is in [docs/UPSTREAM.md](UPSTREAM.md).)

- `?legacyaudio` uses element audio anywhere, to compare the two side by side.
- `?wasmaudio` decodes the sound with the player's WebAssembly Opus decoder in any browser, the decoder Safari always gets, to compare it with the browser's own.
- `?capture` (Chromium) passes the element's sound into Web Audio, as the player used to, instead of keeping the element muted beside the feed, for A/B measurement.
- `?keepalive=0` keeps the element muted in Safari even when all it carries is the silent keep-alive track. Test harnesses use it, because headless WebKit refuses to play an unmuted element.
- `?nolimiter` leaves out the safety limiter at the end of the audio chain ([LOUDNESS.md](LOUDNESS.md#the-limiter)).

**Earlier behaviour, kept for comparison**

- `?legacynorm` keeps the levels from before the player converted the stream's SN3D to the N3D its decoding filters expect, which raised the higher-order channels.
- `?legacyrot` puts back the head rotation from before the pitch and roll sign fix, to compare by ear in a headset.
- `?legacydpr` draws the 360° view at pixel ratio 1, as the player used to, to compare sharpness on a device not yet checked.

**iOS Safari experiments** ([IOS-SAFARI.md](IOS-SAFARI.md))

- `?noclose=1` stops the player closing its audio context when the page is left.
- `?nobfcache=1` asks Safari not to keep the page in its back-forward cache.
- `?forcemms=1` makes a browser that has both MediaSource and ManagedMediaSource (macOS Safari) use ManagedMediaSource, the only one an iPhone has, so that route can be tested on a desktop with a debugger.

## What `telemetry` itself polls (the monitoring inputs)

- `earshot /stat` → `<publishing/>`, `<nclients>`: is an RTMP publisher live? An owner SRT session on the direct route does not appear here (it bypasses nginx-rtmp entirely); `telemetry` ORs in the gateway's own owner latch, so judge that route by segment freshness and the dashboard, not by `/stat`.
- newest `chunk-stream*` segment (`.webm`/`.m4s`/`.mp4`) mtime in the dash volume: segment freshness
- docker container health + the `hoast-player` access log: viewers + countries
- `/sys/class/thermal/thermal_zone0/temp`, `df /`, uptime, load: host health

## What to watch from outside

| Check | Healthy |
|---|---|
| `GET <player-public-url>/` | 200 |
| `GET <player-public-url>/status/status.json` | 200; `live:true` while streaming |
| `GET <player-public-url>/dash/<DASH_NAME>.mpd` | 200 while streaming |
| dashboard (:8090) | reachable **only** on your private/VPN address |
| tunnel / edge (if used) | active |

## Your deployment (fill in; keep OUT of git)

Record the real addresses in a local ops note or in `docker-compose.override.yml`:

- Host / SSH: `<hostname>` / `<vpn-ip>` (+ any port-forward)
- Player public URL: `https://<your-domain>`
- Telemetry dashboard: `http://<vpn-ip>:8090`
- Ingest: `rtmp://<host-or-public-ip>:1935/owner/<any-name>?token=<key>,projection=360-2d`
