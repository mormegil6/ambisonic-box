# Player page: its scripts' cache keys

The player page ([services/hoast-player/index.html](../../services/hoast-player/index.html)) loads its own code from [services/hoast-player/js/](../../services/hoast-player/js/), in the order [shared.js](../../services/hoast-player/js/shared.js) describes. nginx serves that folder with no Cache-Control, so a browser may keep an old copy of a script without asking. The `?v=` on each `<script src="/js/...">` is what makes it fetch a changed file: the first 8 hex digits of the file's sha256 (`shasum -a 256 services/hoast-player/js/live.js | cut -c1-8`, or `sha256sum` on Linux). This test fails when a key no longer matches its file.

```bash
python3 tests/player-page/test_script_keys.py
```

It checks that:

- every `/js/` script the page loads carries a `?v=` key, and the key matches the file's sha256; a failure prints the key to set;
- every file in `services/hoast-player/js/` is loaded by the page, once;
- the image's Dockerfile copies the folder to `/usr/share/nginx/html/js/`.

The player bundle's own key (`/dist/hoast360.bundle.js?v=`, an md5) is checked by the player-key job in [.github/workflows/hygiene.yml](../../.github/workflows/hygiene.yml), which runs this test too.
