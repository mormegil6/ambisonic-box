# Security policy

## Reporting a vulnerability

**Please do not open a public issue for a security problem.** Use GitHub's [private vulnerability reporting](https://github.com/mormegil6/ambisonic-box/security/advisories/new), which is enabled on this repository, or email bartlomiej.mroz@pg.edu.pl.

Useful things to include, roughly in order of how much they help:

- which route is affected: RTMP owner (`:1935/owner`), the guest application (`:1935/guest`), SRT guest (`:8890`), SRT owner (`:8891`), the direct-to-DASH listeners, the player, or `telemetry`
- whether it needs a credential, and if so which one
- whether it is reachable from outside the host, or only from inside the compose network
- the smallest way to reproduce it, and what you saw versus what you expected

This is a single-maintainer academic project, not a vendor with an on-call rota. Expect an acknowledgement within a few days rather than a few hours. If something is being actively exploited against a live deployment, say so in the first line and I will treat it that way.

## What is in scope

The parts of this repository that face untrusted input:

- **`rtmp-ingest`** publish authentication and the two applications it serves. The owner application is key-authed; the guest application is deliberately keyless and gated by the arbiter instead.
- **The guest arbiter in `telemetry`**: admission, the single-slot rule, session cap, cooldown, reconnect grace, the ban list, and the kick lever. Anything that lets a guest bypass one of those, hold a slot indefinitely, or act as another guest.
- **`srt-gateway`**, which parses hostile pre-authentication bytes off the internet by design. It runs privilege-separated (read-only rootfs, all capabilities dropped, no Docker socket) precisely because of that, so a way to escape those constraints is interesting. Since v1.7.3 libsrt, the library that reads those bytes, is built from its pinned release source (1.5.7): Debian 13's package lacks the fix for [GHSA-m96h-3rc9-xx6h](https://github.com/Haivision/srt/security/advisories/GHSA-m96h-3rc9-xx6h), which has no CVE number, so no scanner reports it. The pin is in `services/srt-gateway/Dockerfile`.
- **The direct-to-DASH listeners** and the gateway session protocol (`/gw/session/claim|beat|done|reject`), including anything that lets an unadmitted peer reach a listener or impersonate a gateway.
- **`telemetry`'s HTTP surface**, particularly the `/rtmp/*` callback routes and which peers may call them, and the three `/api` routes that `hoast-player` proxies to the public port.
- **`hoast-player`**, the only service intended to face the public internet directly.

## What is out of scope

Not because these do not matter, but because a report here cannot fix them:

- **`services/earshot/src`** is a submodule pointing at a fork of [Envelop Earshot](https://github.com/EnvelopSound/Earshot), which is a separate project under GPL-2.0. Report defects in Earshot itself upstream. The same applies to the [patched HOAST360 player](https://github.com/mormegil6/hoast360), also a submodule.

  **earshot is the largest attack surface here.** From v1.6.0 `earshot`'s runtime image is `alpine:3.25`, and the programs that matter in it are built from source pinned by SHA-256: the FFmpeg 9.1 release with seven fixes not yet in an FFmpeg release (two of them since v1.7.3, the third from v1.7.4, the other four from v1.7.5; `services/earshot/src/patches/ffmpeg/`), nginx 1.30.9 with nginx-rtmp-module 1.2.2, and since v1.7.3 a pinned GPAC commit with the patches in `services/earshot/src/patches/gpac/`, which runs only with `PACKAGER=gpac`. From v1.7.4 GPAC is built with only the parts the packager uses (the DASH segmenter, the MP4 reader and writer, file and pipe input and output), so its readers for AVI, Ogg, WAV and other formats are not in the image. Up to v1.5.x it was `alpine:3.11`, end of life since November 2021, with `nginx 1.15.1` from 2018. The toolchain is `node:24-alpine3.25`, a *build* stage that contributes only static files and is absent from the shipped image. `earshot` is also the container that decodes contributor-supplied media, and the least confined one in the stack: it holds capabilities the others drop and cannot run with a read-only root filesystem. Trivy scans it in CI and fails the job on a fixable HIGH or CRITICAL finding, as it does for the other images. Trivy sees only Alpine's packages, though: FFmpeg, nginx and GPAC are not Alpine packages in this image, so their versions are watched through the pins in `services/earshot/src/Dockerfile`, and a security release of any of them means moving the pin.

  What actually bounds it: `earshot` publishes exactly one host port, loopback-only - the `webtools` admin UI on `127.0.0.1:8081` - while its RTMP relay, its `on_publish` callback and the direct-DASH listeners stay inside the compose network. A report that a pinned FFmpeg or nginx has fallen behind a security release is useful, since the pins live in the fork this repository builds from; a way to reach `earshot` from outside the compose network is very much a finding.
- **The placeholder credentials that ship in `.env.example`** are published on purpose. `rtmp-ingest` refuses to start while `RTMP_OWNER_KEY` or `LOOP_SOURCE_KEY` is still one of them, and `scripts/setup.sh` generates both. A report that the committed placeholder is public is expected rather than a finding. A route by which one of them still *works* is not: until 2026-08-10 this list named only `RTMP_OWNER_KEY`, and the omission was the bug, because `LOOP_SOURCE_KEY` is checked inside the owner application and `setup.sh` never replaced it.
- **Running with `ALLOW_DEFAULT_OWNER_KEY=1`.** That flag exists for a host nobody can reach, warns on every boot, and disables the guard deliberately.
- **`services/earshot/src/nginx-transcoder/certs/example.com.key`.** Upstream's self-signed example, expired in 2019, never presented (the stack ships `SSL_ENABLED=false`). It is recorded in `.gitleaksignore` with that reasoning.
- Anything requiring an attacker to already have shell access to the host or the Docker socket.

## Supported versions

Only the current `main` and the most recent tag receive fixes. There are no maintained release branches, and no backports to earlier tags.

## What is encrypted in transit, and what is not

- **SRT with a passphrase** (the owner route) is encrypted with AES, 128 bits by default; the protocol has no shorter key. libsrt does the encryption in counter mode, the only mode it offers when built with GnuTLS, as it is here. This mode hides the content but does not detect a packet changed on the way. There is also no forward secrecy: someone who recorded a session and later learns the passphrase can decrypt the recording. Where that matters, send the stream through a VPN such as WireGuard or Tailscale.
- **SRT without a passphrase** is not encrypted. That is the default for guests; `SRT_GUEST_PASSPHRASE` turns encryption on for them.
- **RTMP** is not encrypted at all, and the stream key travels with it in readable form. Use it on a network you trust or through a VPN, and prefer SRT.
- **The player and the dashboard** are served over plain HTTP. For access from outside, put a reverse proxy or a tunnel with HTTPS in front of the player, and keep the dashboard private.

## What this project already does

Stated so a reporter can tell a real gap from a deliberate choice:

- The guest endpoint is **off by default** (`GUEST_ENABLED=0`), and binding its port admits nobody on its own.
- Telemetry's dashboard binds to loopback, and its `/rtmp/*` callback routes are peer-authenticated.
- `rtmp-ingest` logs failed publish authentication, without the credential, so brute force leaves a trace. No `fail2ban` jail ships with the stack: the owner key and the SRT passphrase that `scripts/setup.sh` generates are each 192 bits of randomness, so neither is a guessing target. That holds for the passphrase only because it is long and random: SRT derives from it (PBKDF2) the key that wraps the connection's encryption key, and one captured handshake lets anyone test guesses offline, where no lockout can reach. The guest endpoint is keyless by design. The log is there to be read, and its `rtmp-auth-denied` lines carry the full client address so that a `fail2ban` jail on the host can ban by them; the `telemetry` alerter does not read them.
- Every image is scanned for known CVEs in CI, and a fixable HIGH or CRITICAL finding fails the job.
- Secrets are scanned across full git history weekly.
