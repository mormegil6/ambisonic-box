# Tests

Automated checks that pass or fail. Each folder has a README saying what it checks and how to run it. The end-to-end check of the whole stack is [`scripts/test-pipeline.sh`](../scripts/test-pipeline.sh), and every script is listed in [docs/SCRIPTS.md](../docs/SCRIPTS.md). The measurements are in [studies/](../studies/README.md).

| Folder | What it checks | Run |
|---|---|---|
| [player-audio](player-audio/README.md) | the player's sound engine, sample for sample, through a simulated browser | `node tests/player-audio/run.mjs` |
| [player-page](player-page/README.md) | that the player page's scripts carry cache keys that match their files | `python3 tests/player-page/test_script_keys.py` |
| [privacy](privacy/README.md) | that the container logs hold only shortened addresses and stream names | `python3 tests/privacy/test_log_masking.py` |
| [projection](projection/README.md) | the picture shape a sender declares, through the SRT gateway and telemetry | `python3 tests/projection/test_projection.py` |
| [telemetry](telemetry/README.md) | the dashboard, the alerts and what the guest logs keep | one command per file, listed in its README |
