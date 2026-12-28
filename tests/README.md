# Tests

Automated checks that pass or fail. Each folder has a README saying what it checks and how to run it. The end-to-end check of the whole stack is [`scripts/test-pipeline.sh`](../scripts/test-pipeline.sh), and every script is listed in [docs/SCRIPTS.md](../docs/SCRIPTS.md). The measurements are in [studies/](../studies/README.md).

| Folder | What it checks | Run |
|---|---|---|
| [config](config/README.md) | that the nginx guards against a publisher's own text stay in place, that the shipped FFMPEG_FLAGS give the keep-alive codec they ask for, that both images build nginx-rtmp with the same frame-rate patch and ingest also with the end-reason patch, that rtmp-ingest drops a publisher that has gone quiet, and that the documents name every program built from pinned source | `python3 tests/config/test_rtmp_callback_guards.py`, `python3 tests/config/test_keepalive_codec.py`, `python3 tests/config/test_nginx_rtmp_patch.py`, `python3 tests/config/test_idle_publisher.py`, `python3 tests/config/test_pinned_sources.py` |
| [player-audio](player-audio/README.md) | the player's sound engine, sample for sample, through a simulated browser | `node tests/player-audio/run.mjs` |
| [player-page](player-page/README.md) | that the player page's scripts carry cache keys that match their files, that it turns away before Start only the browsers the player cannot serve, that it takes the ambisonic order from the Opus header, that the pages carry no inline script and every location sends the security headers, and that the player follows a live stream whose sender disconnects and returns | `python3 tests/player-page/test_script_keys.py`, `python3 tests/player-page/test_playability.py`, `python3 tests/player-page/test_hoa_order.py`, `python3 tests/player-page/test_security_headers.py`, `python3 tests/player-page/test_live_shows.py` |
| [privacy](privacy/README.md) | that the container logs hold only shortened addresses and stream names | `python3 tests/privacy/test_log_masking.py` |
| [docs](docs/README.md) | that every player URL option, compose variable and file in `scripts/` is documented, and that a value written in several places is the same in all of them | `python3 tests/docs/test_documented.py`, `python3 tests/docs/test_values_agree.py` |
| [loudness](loudness/README.md) | the player's loudness rule, telemetry's target and meter reading, and earshot's live loudness meter | `python3 tests/loudness/test_loudness.py` |
| [srt-loss](srt-loss/README.md) | that the 16 channels of an SRT session stay on one sample when the network loses part of it | `python3 tests/srt-loss/test_join_alignment.py` |
| [earshot](earshot/README.md) | that a restarted earshot container begins without the show state of its last start, and that a still, silent stream gets its segments on time | `tests/earshot/test_restart_state.sh`, `tests/earshot/test_sparse_input.sh` |
| [projection](projection/README.md) | the picture shape a sender declares, through the SRT gateway and telemetry | `python3 tests/projection/test_projection.py` |
| [telemetry](telemetry/README.md) | the dashboard, the alerts and what the guest logs keep | one command per file, listed in its README |
