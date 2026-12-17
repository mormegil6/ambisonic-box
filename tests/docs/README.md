# tests/docs/ - what a user can set or run is documented

[`test_documented.py`](test_documented.py) fails when one of these is missing from the docs:

- an option the player page reads from its address (`?dbg`, `?clip=` and the rest): it must be listed in [docs/ENDPOINTS.md](../../docs/ENDPOINTS.md#player-url-flags), and an option listed there must still be read by the player;
- a `${VAR}` in a committed compose file: it must be named in `.env.example` or in a document a user reads (README.md, docs/ except PLAN.md, a service README, .github/CONTRIBUTING.md);
- a committed file in `scripts/`: it must be named in [docs/SCRIPTS.md](../../docs/SCRIPTS.md).

```
python3 tests/docs/test_documented.py
```

Needs the hoast360 submodule checked out, since most player options are read there, and git, which lists the committed files.
