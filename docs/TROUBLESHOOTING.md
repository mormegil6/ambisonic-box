# Troubleshooting

Symptoms, causes and fixes, by the message or behaviour you see. Port questions (what is listening, what is public) are in [ENDPOINTS.md](ENDPOINTS.md); a sender that connects but produces nothing is covered in the OBS guides' "If it does not work" sections ([macOS](obs-macos.md#if-it-does-not-work), [Windows](obs-windows.md#if-it-does-not-work)).

## First run

| Symptom | Cause | Fix |
|---|---|---|
| `docker compose up` refuses with `required variable LOOP_SOURCE_KEY is missing a value`, or the same message naming `RTMP_OWNER_KEY` | Setup has not run: there is no `.env`, or it has no value for that key | Run `./scripts/setup.sh` (`.\setup.cmd` on Windows) and try again. The check happens before anything is pulled, built or created, so there is nothing to clean up first |
| `dependency failed to start: container ambi-box-rtmp-ingest-1 is unhealthy` | An `.env` that exists but still carries a placeholder key committed to this repository. `rtmp-ingest` refuses to serve it, because port 1935 is published on all interfaces and both values are public. Compose swallows the reason; `docker compose logs rtmp-ingest` prints it | Re-run setup: it repairs an existing `.env` in place, without touching a key you chose yourself |
| On Windows, `bash scripts/setup.sh` hangs, opens an unfamiliar Linux shell, or reports no WSL distro | Git for Windows puts `cmd\` on PATH and not `bin\`, so `bash` there is the WSL launcher in `System32` rather than Git Bash | Run `.\setup.cmd` instead. It is a launcher for the same `scripts/setup.sh`: it looks for Git Bash in the usual places, then in the registry, then follows `git` on your PATH, and failing all of those runs the script in a container |
| On Windows, setup fails with `set: -: invalid option` or `bash\r: No such file or directory` | The clone predates the `.gitattributes` that pins line endings, so the shell scripts are checked out with CRLF | `git add --renormalize .` then `git checkout -- .`, as two separate commands (`&&` is not valid in Windows PowerShell), or clone again |

## Running

| Symptom | Cause | Fix |
|---|---|---|
| RTMP relay `Connection refused`, or an RTMP sender accepted with nothing reaching the player, after `earshot` was recreated or restarted on its own: `docker compose up -d earshot` (with or without `--force-recreate`), `docker restart earshot`, or the container runtime restarting it after a crash | `rtmp-ingest` resolves `earshot`'s address once, at startup, and keeps pushing to the old one. Compose restarts `rtmp-ingest` along with `earshot` on `docker compose restart earshot` and on a `docker compose up -d` that recreates `earshot` (`restart: true` under its `depends_on` in `docker-compose.yml`), but not when `earshot` is named alone in `up -d`, and not when anything outside Compose restarts it | `docker compose restart rtmp-ingest` |
| A guest SRT session at a high bitrate ends about 45 s after it starts with a `no playable output` message, although the layout is right | The host's `net.core.rmem_max` is too small for the SRT socket's kernel buffer, so datagrams are dropped faster than SRT can recover them. The gateway logs a `net.core.rmem_max` warning at start, telemetry's log line and alert for the ended session say the SRT receive buffer overflowed when it could read the gateway's counter, and the `RcvbufErrors` column of the `Udp:` lines in `docker compose exec srt-gateway cat /proc/net/snmp` (or `srt-gateway-owner`) climbs | Raise it on the host and restart the gateways: [DEPLOYMENT.md, SRT receive buffer](DEPLOYMENT.md#srt-receive-buffer) |
| Segments longer than `-seg_duration` (e.g. 3.34 s) | GOP duration does not divide the segment target, so no keyframe lands on the boundary and the muxer closes at the next one (`-g 50` at 29.97 fps is a 1.668 s GOP, so the first keyframe at or after 2 s falls at 3.336 s) | set `-g` so the segment duration is an integer multiple of the GOP (`-g 60` @ 29.97/30, `-g 50` @ 25); equality is the preferred default for the live encode |
| Browser loops `PIPELINE_ERROR_DECODE` | full-range (pc) VP9 source breaks the dash.js/MSE path | re-encode to limited range: `-vf scale=in_range=pc:out_range=tv -color_range tv` |
| `loop-source` idle although `demo.mp4` exists | file presence is checked once at startup | `docker compose restart loop-source` |
| Publisher dies seconds into a 4K push | RTMP message limit smaller than 4K keyframes | keep `max_message 10M` in the nginx-rtmp configs (already set here) |
