# tests/docs/ - the documents match the code

[`test_documented.py`](test_documented.py) fails when one of these is missing from the docs:

- an option the player page reads from its address (`?dbg`, `?clip=` and the rest): it must be listed in [docs/ENDPOINTS.md](../../docs/ENDPOINTS.md#player-url-flags), and an option listed there must still be read by the player;
- a `${VAR}` in a committed compose file: it must be named in `.env.example` or in a document a user reads (README.md, docs/ except PLAN.md, a service README, .github/CONTRIBUTING.md);
- a committed file in `scripts/`: it must be named in [docs/SCRIPTS.md](../../docs/SCRIPTS.md).

```
python3 tests/docs/test_documented.py
```

Needs the hoast360 submodule checked out, since most player options are read there, and git, which lists the committed files.

[`test_values_agree.py`](test_values_agree.py) compares values that are written in several places with the place that decides them: variable defaults, ports and options in SRT links, the settings and limits of the SRT gateways, the direct-DASH ports, the OBS profiles, the Opus rate, the loudness figures, the live delay, the guest times, the request limits, the health checks, patch counts, versions of base images, dash.js and Shaka Packager, and the lists of tests and workflows. An intended difference, such as a commented line in `.env.example` that shows the other setting, has an entry with its reason in the test's `ALLOWED` table. Prose that describes a measurement or an older release is not compared.

```
python3 tests/docs/test_values_agree.py
```

Its earshot and player parts need the submodules and are skipped without them.

[`test_upstream_rows.py`](test_upstream_rows.py) reads the open rows of [docs/UPSTREAM.md](../../docs/UPSTREAM.md) that belong to a project this repository carries patches for (FFmpeg, GPAC, dash.js, Shaka Packager). Each has to say "Carried in" and an existing patch file, or "Not carried:" and the reason. It also compares the rows with earshot's patches: a patch names the report of its row, no patch is for a report called "Not carried", and every submitted patch is in a row.

```
python3 tests/docs/test_upstream_rows.py
```

Needs both submodules.
