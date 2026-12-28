# Contributing

Thanks for looking. This is a research project from a university department rather than a product, so the bar is "does it work and is it honest about what it does", not anything ceremonial.

## Where to file things

**GitHub is the canonical repository.** You may find a copy at `git.pg.edu.pl`; that is a mirror, it is pushed to automatically, and issues or merge requests opened there will not be seen. Everything happens here.

Report a bug or suggest a change as an issue. To propose code or documentation, fork the repository and open a pull request against `main`; for anything large, open an issue first.

For security problems, do not open an issue. See [SECURITY.md](SECURITY.md).

## Getting it running

```bash
git clone https://github.com/mormegil6/ambisonic-box.git && cd ambisonic-box
git submodule update --init      # the patched HOAST360 player; nothing works without it
./scripts/setup.sh --source      # writes .env and generates YOUR OWN publish key
docker compose up -d --build
```

**`--source` is what makes your own code run.** Without it, setup writes a `.env` pinned to the published release, every service resolves to a `ghcr.io` image, and `--build` becomes a no-op: the stack you test is the last release, not your change. Users want that default; contributors do not. If you already have a `.env` from a normal setup, delete its `COMPOSE_FILE` line to switch it over.

On Windows, run `.\setup.cmd --source` in place of `./scripts/setup.sh --source` (cmd.exe and PowerShell alike), and split the first line at the `&&`, which Windows PowerShell does not accept. `setup.cmd` is a launcher for that same `scripts/setup.sh` rather than a second implementation of it; the README's quick start has the detail.

Two things that catch people:

- **The submodule is not optional.** `hoast-player` builds from the repository root because it needs `hoast360/dist`. Skip `submodule update` and the build fails in a way that does not obviously say why.
- **`setup.sh` is not optional either.** `RTMP_OWNER_KEY` and `LOOP_SOURCE_KEY` are declared mandatory in `docker-compose.yml`, so without an `.env` compose refuses to create anything and says why on your terminal. With an `.env` that still carries the placeholders committed to this repository, `rtmp-ingest` refuses to start instead, because port 1935 is published on all interfaces and both values are public. Both errors name the fix.

You do not need media to start: with `DEMO_CONTENT=1` (the default) `loop-source` synthesises a spherical test loop in-container.

## Running the tests

```bash
./scripts/test-pipeline.sh                            # ~3 min, the documented smoke test
GUEST_ENABLED=1 ./scripts/test-guest-endpoint.sh      # ~12 min, ten full cycles plus the cases listed in its header
```

`test-pipeline.sh` is the one to run for almost any change. The guest suite is long and drives a live stack, so CI runs it nightly rather than per push; run it yourself if you touch the arbiter, the gateway, or anything in the guest path.

A change that adds a feature or fixes a bug comes with an automated test: for a bug, one that fails on the old code. [tests/README.md](../tests/README.md) lists what is covered and how each test runs. If a change can only be checked by ear, by eye or on a device, say in the pull request how you checked it.

These scripts run on the maintainer's macOS machine as well as in CI, and macOS ships **bash 3.2**. Avoid `mapfile`/`readarray`, associative arrays and `${var,,}`: they are bash 4+, and `bash -n` will not catch them because a missing builtin fails at runtime.

## Working directories: `output/` and `scratch/`

Two gitignored directories at the repo root, with opposite guarantees.

`output/` is **`earshot`'s** working directory: the DASH volume is bind-backed by it, and `earshot`'s entrypoint clears that directory on every container start so each run begins a fresh timeline. Anything you leave in `output/` is deleted by the next `docker compose up`. That is intended for segments, and a trap for everything else.

`scratch/` is mounted alongside at `/opt/data/scratch` and is never touched by `earshot`, which only ever clears `.../dash`. Put anything that has to survive a restart here: test harnesses, probe captures written from inside the container, one-off files. Because it sits inside the repo, Node also resolves the root `node_modules` from it, so browser-based harnesses run without extra path setup.

## What CI will check

Four workflows check a change (`hygiene`, `build`, `integration` and `security`), all described in [docs/CI.md](../docs/CI.md). The checks most likely to surprise a first contribution:

- **shell, python and yaml must parse**, and `shellcheck` must be clean at error level.
- **Retired identifiers must not come back.** A rename in 2026 left stragglers behind three manual sweeps, so a gate now refuses them. It matches uses rather than mentions, so writing about an old name in a comment is fine.
- **The docs must agree with the code.** `docker-compose.yml`'s `FFMPEG_FLAGS` fallback is the single source of truth for video codec policy; README and `.env.example` must not contradict it. They drifted apart once and the shipped stack failed its own test as a result.
- **Every image must build on `linux/arm64`.** A Raspberry Pi 4 is a supported target, so `build` builds every image natively on arm64 as well as amd64, and an amd64-only base image or package fails the pull request that brings it in.
- **Version metadata must agree.** `telemetry/VERSION` is what a running stack reports on `/api/live`, and `CITATION.cff` must say the same thing. Do not edit either by hand: `./scripts/set-version.sh` writes both, and the gate fails a push where they have drifted.

A docs-only push skips the expensive workflows; a pull request runs them whatever it changes.

## Things that are not ours to change

- **`services/earshot/src`** and **`hoast360/`** are both submodules - the first a fork of [Envelop Earshot](https://github.com/EnvelopSound/Earshot) (GPL-2.0), the second a fork of the HOAST360 player. Fixes go in the fork, not here: a PR against this repo can only bump the pinned commit, never edit source inside either directory. If upstream is unresponsive and a fix cannot wait, it lives in the fork, deliberately and recorded there.
- Check [docs/UPSTREAM.md](../docs/UPSTREAM.md) first. It lists what has already been reported or fixed upstream, in Earshot, HOAST360, and their dependencies, so you do not duplicate work that is already merged, open, or waiting on something outside this repo.

## Style

- Comments and commit messages explain **why**, not what. The code already says what. A comment that records the failure a line prevents is worth more than one restating it.
- If you find a comment or a document that is wrong, fix it in the same change. Stale prose is treated as a defect here, not as cosmetics, because someone eventually acts on it.
- Markdown is unwrapped: one line per paragraph, no manual line breaks.
- No em-dashes in shipped text.

## Licensing

Configuration and orchestration are Apache 2.0. The Earshot fork is GPL-2.0, the HOAST360 player is GPLv3, and the reference media clips are CC BY 4.0 with one documented exception. If a contribution mixes these, say so.
