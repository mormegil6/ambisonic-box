[![Version](https://img.shields.io/github/v/release/mormegil6/ambisonic-box?label=version&sort=semver&color=2ea44f)](https://github.com/mormegil6/ambisonic-box/releases/latest) [![End-to-end test](https://img.shields.io/github/actions/workflow/status/mormegil6/ambisonic-box/integration.yml?branch=main&label=end-to-end%20test)](https://github.com/mormegil6/ambisonic-box/actions/workflows/integration.yml) [![Ambisonics](https://img.shields.io/badge/Ambisonics-3rd%20order%2C%2016ch-8A2BE2.svg)](docs/AMBISONIC-ORDER.md) [![Live demo](https://img.shields.io/badge/live%20demo-stream.bmroz.eu-1F6FEB.svg)](https://stream.bmroz.eu/) [![License: Apache 2.0](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](LICENSE) [![OpenSSF Best Practices](https://www.bestpractices.dev/projects/18925/badge)](https://www.bestpractices.dev/projects/18925)

# ambisonic-box: live 360 video and third-order Ambisonics over MPEG-DASH

Self-hosted live 360° video with third-order Ambisonics: one setup script and `docker compose up`, on anything from a cloud server down to a Raspberry Pi 4. Viewers need only a web browser.

Containerised toolchain for live streaming 360 video with Higher-Order Ambisonics audio, 1st to 3rd order (3OA, 16ch is the canonical configuration): SRT or RTMP in from OBS, MPEG-DASH (multichannel Opus, fMP4) out, rendered binaurally in the browser by a [patched HOAST360](https://github.com/mormegil6/hoast360) player that picks the ambisonic order up from the stream.

*Why "Ambisonic Box"? It ships as a Docker container (a box) - which was built and tested on a 2012 Mac Mini (a small box) and a Raspberry Pi 4 (a smaller box). Ambisonic audio, in a box, in a box, in a box. It's boxes all the way down.*

- **Live demo:** <https://stream.bmroz.eu/>
- **Project page:** <https://bmroz.eu/projects/ambisonic-box/>
- **Send your own stream to the demo:** [no server needed](#to-the-public-demo-no-server-needed)
- **Is the sound in step with the picture?** [Measurements on phones and in desktop browsers](docs/AV-SYNC.md)

<a id="what-it-looks-like-running"></a>

## See it working

The [live demo](https://stream.bmroz.eu/) plays whatever is on air, and two on-demand reference clips are published beside it: [`directions`](https://stream.bmroz.eu/vod/?clip=directions), a 360 orientation test with spoken direction reads panned in third-order Ambisonics, and [`colortones`](https://stream.bmroz.eu/vod/?clip=colortones), a colour-and-tone A/V-sync pattern. A 77-second screen recording from an iPhone Xs, the live stream and then the 360° 2D clip, is [on YouTube](https://youtu.be/i3sEmUE9XoM). Listen on headphones: the sound is binaural. Four more show one scene in each picture projection a sender can declare: [360° 2D](https://stream.bmroz.eu/vod/?clip=projection-360-2d), [360° 3D](https://stream.bmroz.eu/vod/?clip=projection-360-3d), [180° 2D](https://stream.bmroz.eu/vod/?clip=projection-180-2d) and [180° 3D](https://stream.bmroz.eu/vod/?clip=projection-180-3d). On your own box the on-demand page is off by default; [docs/VOD.md](docs/VOD.md) says how to turn it on and package the clips.

<div align="center"> <img src="docs/images/directions-energy-frame.png" width="70%" alt="A frame of the directions reference clip: the equirectangular 360 test card with a bright energy-visualisation glow sitting over the wall labelled RIGHT, at the moment the word right is spoken"> </div>

<p align="center"><em>One frame of the <a href="https://stream.bmroz.eu/vod/?clip=directions"><code>directions</code></a> clip. The glow, rendered from the ambisonic sound and baked into the picture, marks where the spoken word should come from: here, <em>right</em>.</em></p>

<div align="center"> <img src="docs/images/quest3-browser-capability.jpg" width="85%" alt="The VOD page open in a Meta Quest 3 browser at stream.bmroz.eu/vod/?dbg, showing the 360 test card rendered with the ambisonic energy overlay, and a diagnostic panel reporting that 2-, 16- and 25-channel Opus all decoded"> </div>

<div align="center">
<table>
  <tr>
    <td valign="center"><img src="docs/images/iphone-xs-safari-vod.jpeg" height="380" alt="The Directions on-demand clip playing on an iPhone Xs in Safari, showing the 360 test card and the on-screen indicator confirming reads are panned in 3rd-order Ambisonics, 16 channels"></td>
    <td valign="center"><img src="docs/images/macos-safari27-live.jpeg" height="290" alt="The live stream playing in macOS Safari 27, with the About Safari dialog open over it confirming the version"></td>
  </tr>
</table>
</div>

<p align="center"><em>The on-demand page in a Meta Quest 3 browser, whose <code>?dbg</code> probe reports 2-, 16- and 25-channel Opus decoding on the headset itself (<a href="docs/AMBISONIC-ORDER.md">what that means for ambisonic order</a>); a clip on an iPhone Xs; the live stream in macOS Safari 27.</em></p>

## Limits

- Live audio goes up to 3rd order (16 channels). 4th order is verified on demand only, with a synthetic clip ([why](docs/AMBISONIC-ORDER.md)).
- Viewers join about 30 s behind the live edge, by design: that is what gap-free playback of a 16-channel stream costs.
- No Safari decodes 16-channel Opus itself, so there the player decodes the audio in WebAssembly ([details](docs/IOS-SAFARI.md)).
- On an iPhone, the sound stops when Safari goes to the background; the lock-screen player resumes it.

## Quick start

You need Docker with the compose plugin (`docker compose`). On Windows, Docker Desktop also needs **WSL2** (`wsl --install`, then reboot) and **CPU virtualisation enabled in the BIOS/UEFI**.

```bash
git clone https://github.com/mormegil6/ambisonic-box.git
cd ambisonic-box
./scripts/setup.sh
docker compose up -d
```

On Windows, run `.\setup.cmd` (or double-click it in Explorer) in place of `./scripts/setup.sh`; the other three lines are the same.

Setup writes `.env` with your own publish key and SRT passphrase. They stay in `.env` on your host and reach the containers when they start; they never enter an image. Setup also pins the stack to the pre-built linux/amd64 and linux/arm64 images of a published release, so `docker compose up -d` downloads them instead of compiling anything. To upgrade, move this folder to the newer release as well, because the compose files and the settings they pass to the containers come from here, not from the images: `git fetch --tags --force` and `git checkout <release>` (the newest is on the [releases page](https://github.com/mormegil6/ambisonic-box/releases/latest); `--force` lets a clone older than July 2026 replace two tags that were rewritten then). Then set `AMBI_BOX_TAG` in `.env` to the same release and run `docker compose pull`, then `docker compose up -d`. Going back to an older release works the same way, and the folder and the tag must move together here too: from v1.6.2 the compose files hand earshot the relay token from `.env`, and with images older than v1.6.2 under them earshot refuses every relayed stream, so nothing plays. Setting up without the script is in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#setting-up-without-scriptssetupsh).

Open <http://localhost:8090>, the dashboard. It links to the other two addresses in its top-right corner:

| | Address | What it is |
|---|---|---|
| **Dashboard** | <http://localhost:8090> | service health, stream detail, and links to the other two |
| Player | <http://localhost:8080> | the 360 viewer, binaural in the browser |
| Earshot monitor | <http://localhost:8081/webtools> | the 16 individual channel faders and live DASH detail |

<div align="center">
<table>
  <tr>
    <td width="48%" valign="center"><img src="docs/images/telemetry-dashboard.png" width="100%" alt="The telemetry dashboard: a services row showing srt-gateway, rtmp-ingest, earshot, hoast-player and telemetry all healthy; reachability chips for the tunnel, the VOD origin and the backup; stream detail (resolution, bitrate, egress, RTMP links, segment age); host load, memory, disk and uptime; and three-hour history sparklines for viewers, CPU temperature and stream liveness."></td>
    <td width="52%" valign="center"><img src="docs/images/earshot-webtools.png" width="100%" alt="Earshot's own built-in debug monitor at :8081/webtools, showing the live 360 video preview of the demo concert recording, server and video representation info (4096x2048, avc1 H.264 passthrough), the DASH stream info panel, and an individual gain slider for each of the 16 ambisonic audio channels, all at zero"></td>
  </tr>
</table>
</div>

<p align="center"><em>The telemetry dashboard on <code>:8090</code>: service health, reachability, stream detail, host load and three-hour history (details in <a href="telemetry/README.md">telemetry/README.md</a>). Earshot's own monitor on <code>:8081</code>, where the 16 individual audio channels and the live DASH representation details are visible.</em></p>

The player is already showing something: on first start the stack synthesises its own demo loop, a spherical test pattern with a 440 Hz source orbiting the listener in 3rd-order Ambisonics, so looking around audibly works with nothing supplied. To loop your own recording instead, [docs/DEMO-CONTENT.md](docs/DEMO-CONTENT.md) says what `content/demo.mp4` must be and how to make one.

**Nothing of yours is visible to anyone else.** The player, the dashboard and the Earshot monitor bind to `127.0.0.1`, and the stack makes no outbound connection to publish anywhere. Three inbound contribution ports listen on all interfaces (`1935/tcp`, `8890/udp`, and `8891/udp` once setup has run), each gated by a key, a passphrase or `GUEST_ENABLED`; [docs/ENDPOINTS.md](docs/ENDPOINTS.md#am-i-broadcasting-to-the-internet-right-now) goes through every port the stack opens. `docker compose down` stops everything.

If setup or the first `docker compose up` fails, the exact error messages and their fixes are in [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md#first-run).

### Building from source (for development)

For working on the stack, or tracking `main` between releases: the published images move only when a version is tagged, while a build always matches the tree you are standing on. `./scripts/setup.sh --source` writes a `.env` that makes compose build everything from this tree; on an existing `.env`, delete its `COMPOSE_FILE` line instead. The first build compiles `earshot`'s nginx-rtmp and FFmpeg from source and leaves about 2 GB of images: minutes on a fast amd64 host, about twenty minutes on a Raspberry Pi 4 (measured with the FFmpeg 7.1 image of v1.5.x and earlier). Multi-arch builds also need buildx. The commands are in [.github/CONTRIBUTING.md](.github/CONTRIBUTING.md#getting-it-running).

## Stream your own content

A playing demo loop proves the delivery half only (the transcode, 16-channel Opus, DASH segmenting, the player and the binaural render): `loop-source` publishes from inside the stack with a token the stack gave itself, so your encoder, your channel layout, your network path and your credentials are still untested, and that is where first-time setups fail.

Two ways in. **SRT is the recommended one**: stock OBS, no patched fork, the same recipe on macOS and Windows. RTMP is the legacy route and needs [OBS Studio Music Edition](https://github.com/pkviet/obs-studio/releases/), a Windows-only fork, because RTMP carries only one audio track. The per-OS guides show the exact OBS steps for SRT, screenshots included, together with the one genuinely OS-specific part, routing four 4-channel sources into OBS's audio tracks:

- **[docs/obs-macos.md](docs/obs-macos.md)** - a multichannel Core Audio device ([BlackHole](https://github.com/ExistentialAudio/BlackHole))
- **[docs/obs-windows.md](docs/obs-windows.md)** - ASIO, via [REAPER](https://www.reaper.fm/)'s ReaRoute and the [atkAudio plugin](https://obsproject.com/forum/resources/atkaudio-plugin.2099/)

Follow them literally: each obvious-looking alternative to their settings fails without any error. The core settings, the same on both:

| Setting | Value |
|---|---|
| Settings > Audio > Channels | **`4.0`** |
| Output Mode | **Advanced**, then the **Recording** tab |
| Type / Output Type | **Custom Output (FFmpeg)** / **Output to URL** |
| Container Format | **mpegts** |
| Audio Encoder | plain **`aac`**, not `aac_at` (tick "Show all codecs" if hidden) |
| Audio Track | tick **1, 2, 3, 4** (only **1** for 1st order) |
| Start it with | **Start Recording**, not Start Streaming |

Custom Output (FFmpeg) lives on the *Recording* tab even though it streams to a URL, so Start Recording is the button that pushes.

The audio is 4 channels (1st order) or 16 (3rd order). Over SRT that is one 4-channel track or four, detected from the stream; over RTMP, one AAC track of 4 or 16 channels. A 2nd-order source must be zero-padded to 16 by the sender, and stereo or mono produces no output at all. Bitrate guidance is in [docs/BITRATE.md](docs/BITRATE.md).

Every link below ends its `streamid` or Stream Key with `,projection=360-2d`, which says the picture is a full sphere. With a 180° camera or a 3D picture, write another value there: see [A picture that is not a flat 360°](#a-picture-that-is-not-a-flat-360).

### To your own box

[`./scripts/setup.sh`](scripts/setup.sh) ([`.\setup.cmd`](setup.cmd) on Windows) generated your key and passphrase and **printed the full SRT link with the passphrase already filled in**: paste that, with no space in front, rather than retyping it. Lost it? `docker compose exec srt-gateway-owner printenv SRT_OWNER_PASSPHRASE`.

- **SRT:** `srt://<box>:8891?streamid=owner,projection=360-2d&passphrase=…`
- **RTMP:** Server `rtmp://<box>:1935/owner`, Stream Key `<any-name>?token=<RTMP_OWNER_KEY>,projection=360-2d` (the token goes in the Stream Key field, not after the Server address; `<RTMP_OWNER_KEY>` is the `RTMP_OWNER_KEY` value setup wrote into `.env`)

The stream plays in the player at <http://localhost:8080>, about 30 s after it arrives. Its manifest is `/dash/<DASH_NAME>.mpd` (default `hoast_demo`), which does not move when you rotate a key.

<a id="guest-test-endpoint-the-guest-application"></a>

### To the public demo, no server needed

Anyone with an ambisonic microphone rig and OBS can test their stream against the public demo without standing up a server. Set OBS up as in the guides above and use this link as it is, no key needed (any name can replace `my-test`):

`srt://ingest.bmroz.eu:8890?streamid=my-test,projection=360-2d&latency=2000000&pkt_size=1128`

Your stream then plays at <https://stream.bmroz.eu/>, starting about 30 s after it arrives, so keep sending for at least a minute: a shorter test never shows. One guest at a time, three hours per session. If the stream is refused for its audio layout or its `projection` value, the reason is shown on that page for ten minutes. Behind a NAT, VPN or proxy that rewrites source addresses, read the address-keyed rules in [docs/GUEST-ENDPOINT.md](docs/GUEST-ENDPOINT.md) first.

The full session rules, and how to run the same endpoint on your own box, are in [docs/GUEST-ENDPOINT.md](docs/GUEST-ENDPOINT.md). On your own box it is off by default: set `GUEST_ENABLED=1` in `.env` to opt in.

<a id="a-picture-that-is-not-a-full-360"></a>

### A picture that is not a flat 360°

The `projection` field at the end of the link says how the picture is laid out: `360-2d` (a full sphere, also what a link without the field means), `360-3d` (a full sphere for each eye, left eye on top), `180-2d` (a half sphere) or `180-3d` (a half sphere for each eye, side by side). On SRT it goes at the end of the `streamid`, as in `streamid=owner,projection=180-3d`; on RTMP at the end of the Stream Key. [docs/PROJECTION.md](docs/PROJECTION.md) has the exact spellings for both routes, why a stream is refused, and what the player page shows.

## Architecture

<div align="center"> <img src="docs/architecture/architecture.png" width="80%" alt="HOA 360 stream architecture: stock OBS sends SRT to srt-gateway, which hands the stream straight to earshot; OBS Music Edition and the demo loop feed rtmp-ingest instead; earshot transcodes to 16-channel Opus DASH into the dash-output volume, hoast-player serves it to the viewer browser, with shaka packager and telemetry attached to the volume"> </div>

<p align="center"><em>The data path only. <a href="docs/architecture/README.md">docs/architecture/</a> describes each service and lists what the drawing leaves out.</em></p>

<!-- Diagram source + generator: docs/architecture/ (edit architecture.mmd, run ./build.sh). -->

Your encoder sends AAC audio and H.264 video (H.265 also works over SRT, on the default direct route; from x265, send closed GOPs with `open-gop=0`, because Safari cannot decode x265's default open-GOP stream, while Apple's hardware encoder needs no change). From the `earshot` service on, the programme audio is Opus and is never downmixed: the channel count that arrives is the count delivered, 16 for 3rd order (ACN/SN3D) and 4 for 1st. Over SRT the tracks go straight to `earshot`, which joins them and encodes Opus in one pass, so the audio is compressed once on the way in.

**Video codec.** `docker-compose.yml`'s `FFMPEG_FLAGS` fallback sets it, currently **H.264 passthrough** (`-c:v copy`): the picture goes out as the encoder sent it. VP9 is the codec policy, shipped as an opt-in line in [`.env.example`](.env.example) rather than as the running default, because at 4K on a 2012 Mac Mini it costs roughly fifteen times the CPU of passthrough (measured with FFmpeg 7.1, the image up to v1.5.x). `docker compose config | grep FFMPEG_FLAGS` shows what yours runs.

## Measurements

Studies that justify a decision the stack made ship here with their raw data, one folder each under [studies/](studies/README.md). In each folder, README.md says how to repeat the measurement and RESULTS.md what it found. Papers built on these studies, and on the stack itself, are in preparation.

- [studies/segment-duration/RESULTS.md](studies/segment-duration/RESULTS.md): segment duration does not affect A/V sync (a structural 0 ms offset at 0.5, 1, 2 and 4 s); it trades bitrate against buffer depth, which is why 2 s is the default
- [studies/av-offset/RESULTS.md](studies/av-offset/RESULTS.md): the offset between sound and picture, measured at the screen with a photodiode. On a Zenfone 9 and a OnePlus 5T through the headphone jack, v1.7.6 keeps the sound within 4 ms of the picture on average over 21 minutes, where it came 32 to 71 ms ahead before v1.6.2. In the 360° view an iPhone XS is as close, and on a MacBook Pro's own screen the sound comes 6 ms late in Safari and 19 ms early in Chrome. Before v1.7.6 the sound came 34 to 54 ms early on both. Part of the delay Chrome reports to no page: its display time leaves out the time a frame waits in the system compositor (15.7 ms on a Zenfone 9, 0 to 67 ms on a Galaxy S25). The dated record of every measurement is in [HISTORY.md](studies/av-offset/HISTORY.md)
- [studies/opus-compression/RESULTS.md](studies/opus-compression/RESULTS.md): leave libopus `-compression_level` unset on 16-channel ambisonics; there is no meaningful CPU to reclaim (0.9 % of a core)
- [studies/aac-bitrate/RESULTS.md](studies/aac-bitrate/RESULTS.md): the contribution leg's 96 kbit/s per channel is not a measured knee, judged with [AMBIQUAL](https://github.com/QxLabIreland/Ambiqual) and, as a second opinion, [BAM-Q](https://doi.org/10.1109/TASLP.2019.2904850); building the binaural render for BAM-Q also found and fixed a defect in HOAST360's decoding-filter loading
- [studies/rotator/RESULTS.md](studies/rotator/RESULTS.md): the original HOAST360 rotator got pitch and roll backwards. The fix ships since v1.4.0 and is offered upstream; in a blind headset test on a Quest 3 the fixed rotator was heard the right way in 6 of 6 trials and the original the wrong way in 6 of 6

## Documentation

Sending a stream:

- [docs/obs-macos.md](docs/obs-macos.md) / [docs/obs-windows.md](docs/obs-windows.md): OBS step by step, for each OS
- [docs/fixtures/README.md](docs/fixtures/README.md): ready-made REAPER projects and OBS profiles
- [docs/BITRATE.md](docs/BITRATE.md): what bitrate to send
- [docs/PROJECTION.md](docs/PROJECTION.md): 180° and 3D pictures
- [docs/PROJECTION-TEST-CLIPS.md](docs/PROJECTION-TEST-CLIPS.md): a test clip for each projection
- [docs/GUEST-ENDPOINT.md](docs/GUEST-ENDPOINT.md): the guest rules in full

Running a box:

- [.env.example](.env.example): every setting the stack reads
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md): setting up by hand, and where the stack has run
- [docs/ENDPOINTS.md](docs/ENDPOINTS.md): every port and address, public and private
- [docs/LOUDNESS.md](docs/LOUDNESS.md): how the player evens out loudness, and how to set the level
- [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md): error messages and their fixes
- [docs/DEMO-CONTENT.md](docs/DEMO-CONTENT.md): the demo loop, and looping your own file
- [docs/VOD.md](docs/VOD.md): the on-demand clips and the 360 test card
- [telemetry/README.md](telemetry/README.md): the dashboard and the alerts

How it works:

- [docs/architecture/README.md](docs/architecture/README.md): the services and the diagram
- [docs/STANDARDS.md](docs/STANDARDS.md): the standards the stream and the player follow, and where they depart. From v1.7.4 every [release](https://github.com/mormegil6/ambisonic-box/releases) has a standards report attached, the results of the validators on its live stream
- [docs/AV-SYNC.md](docs/AV-SYNC.md): sound against picture at each stage, from the sender to the viewer's screen
- [docs/AMBISONIC-ORDER.md](docs/AMBISONIC-ORDER.md): why the live path stops at 3rd order
- [services/earshot/README.md](services/earshot/README.md): the transcoder, a fork of Envelop Earshot
- [docs/IOS-SAFARI.md](docs/IOS-SAFARI.md): how Safari plays 16 channels anyway
- [docs/CHROME-MULTICHANNEL-OPUS.md](docs/CHROME-MULTICHANNEL-OPUS.md): a Chrome experiment that broke multichannel Opus
- [docs/UPSTREAM.md](docs/UPSTREAM.md): bugs found here and sent upstream

Measurements and development:

- [docs/SCRIPTS.md](docs/SCRIPTS.md): the test and measurement scripts
- [studies/](studies/README.md): the measurement studies, each with its question, its answer and how to repeat it
- [services/shaka/README.md](services/shaka/README.md): the patched Shaka Packager
- [.github/CONTRIBUTING.md](.github/CONTRIBUTING.md): working on the stack
- [docs/CI.md](docs/CI.md): the CI checks and why each exists

## Feedback and contributing

Report a bug or suggest a change in [GitHub issues](https://github.com/mormegil6/ambisonic-box/issues). Pull requests are welcome; the [contributing guide](.github/CONTRIBUTING.md) says how. For a security problem, follow the [security policy](.github/SECURITY.md) instead of opening an issue.

## License

Compose files, service configs and scripts in this repository: **Apache 2.0**. The published media is licensed separately, and everything bundled or built keeps its own license:

| Component | License |
|---|---|
| **Reference clips and media** shipped as [release assets](https://github.com/mormegil6/ambisonic-box/releases/tag/vod-clips): the `directions` and `colortones` clips, the projection test clips, the 8K 360 test card, and the caption sidecars | **[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)** - reuse, remix and redistribute freely, including commercially, with attribution (one disclosed exception in [docs/VOD.md](docs/VOD.md#licence)) |
| [HOAST360](https://github.com/mormegil6/hoast360) (patched fork, git submodule) | GPL-3.0-or-later |
| [Envelop Earshot](https://github.com/EnvelopSound/Earshot) (submodule at `services/earshot/src`, tracking [a fork](https://github.com/mormegil6/Earshot)) | GPL-2.0 |
| FFmpeg 9.1 (the release source with eight fixes not yet in an FFmpeg release, `services/earshot/src/patches/ffmpeg/`, built inside the `earshot` image; every release attaches the tarball and the patches) | GPL v3 (built with `--enable-gpl --enable-version3`). The default build (`ENABLE_NONFREE=0`) is redistributable; only an explicit `ENABLE_NONFREE=1` build carries the non-redistributable `--enable-nonfree` stamp (the switch is in [`.env.example`](.env.example)) |
| [nginx-rtmp-module](https://github.com/arut/nginx-rtmp-module) | BSD-2-Clause |
| [GPAC](https://github.com/gpac/gpac) (a pinned commit with patches, `services/earshot/src/patches/gpac/`, built inside the `earshot` image and used with `PACKAGER=gpac`; every release attaches the source and the patches) | LGPL-2.1-or-later |
| [libsrt](https://github.com/Haivision/srt) 1.5.7 (the unmodified release source, built inside the `srt-gateway` image; every release attaches the tarball) | MPL-2.0 |
| GStreamer and FFmpeg from Debian packages, in the `srt-gateway` image | LGPL-2.0-or-later and GPL-2.0-or-later |
| [Shaka Packager](https://github.com/shaka-project/shaka-packager) (built with one patch for VOD packaging, `tools` profile only, in no published image) | BSD-3-Clause |
| nginx, Alpine and Debian packages | BSD-2-Clause / various |

## Citation

This repository is the containerised successor of the toolchain described in the paper below. If you use this work in research, please cite it:

```bibtex
@inproceedings{mroz2023toolchain,
  title     = {A Commonly-Accessible Toolchain for Live Streaming Music Events
               with Higher-Order Ambisonic Audio and 4K 360 Vision},
  author    = {Mr{\'o}z, Bart{\l}omiej and Odya, Piotr and Danowski,
               Przemys{\l}aw and Kabaci{\'n}ski, Marek},
  booktitle = {Proceedings of the AES International Conference on Spatial and
               Immersive Audio},
  publisher = {Audio Engineering Society},
  month     = aug,
  year      = {2023},
  url       = {https://www.aes.org/e-lib/browse.cfm?elib=22204}
}
```

## Acknowledgments

- Thomas Deppisch and Nils Meyer-Kahlen, [HOAST360](https://github.com/thomasdeppisch/hoast360), the higher-order Ambisonics 360 player this project patches and serves
- [Envelop](https://envelop.us), Earshot, the multichannel RTMP-to-DASH transcoder
- The [OBS Project](https://obsproject.com/), OBS Studio - the recommended sender needs no fork at all
- pkviet, [OBS Studio Music Edition](https://github.com/pkviet/obs-studio) and the PCE-capable FFmpeg fork, which carry the 16-channel RTMP route
- Existential Audio, [BlackHole](https://github.com/ExistentialAudio/BlackHole), the macOS multichannel loopback driver the macOS recipe routes through
- atkAudio, [its OBS plugin](https://obsproject.com/forum/resources/atkaudio-plugin.2099/), which is what gets ASIO into OBS on Windows
- [Shaka project](https://github.com/shaka-project), Shaka Packager
- [AmbisonicEnergyRenderer](https://github.com/mormegil6/AmbisonicEnergyRenderer), which renders the directional-energy overlay in the `directions` clip from the raw ACN/SN3D signal (spherical-harmonic decode onto a t-design, k-NN inverse-distance gridding, streamed straight into ffmpeg)
- Gdańsk University of Technology: its [Department of Multimedia Systems](https://multimed.org/index_en.html), which houses the reference machine (a 2012 Mac Mini), and its computing centre, [CI TASK](https://task.gda.pl/en), whose cloud runs the public demo

## Contact

Bartłomiej Mróz · bartlomiej.mroz@pg.edu.pl · Department of Multimedia Systems, Gdańsk University of Technology · [bmroz.eu](https://bmroz.eu)
