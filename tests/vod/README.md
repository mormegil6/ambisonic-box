# tests/vod/ - manifests of the on-demand clips

Checks [`scripts/lib/vod-manifest.py`](../../scripts/lib/vod-manifest.py), which finishes the manifest GPAC writes for a clip ([docs/VOD.md](../../docs/VOD.md#two-codecs-one-manifest)), and the `bandwidth` check of [`scripts/lib/dash-check.py`](../../scripts/lib/dash-check.py):

- `@bandwidth` comes out as the lowest rate that keeps every segment on time from any starting segment, for a minimum buffer of one segment and of two;
- with an AV1 and an H.264 set, AV1 gets `selectionPriority` 2 and H.264 1, and the sound gets none;
- a missing segment stops the step and leaves the manifest as it was;
- the check fails a clip whose declared rate is too low, passes what the step wrote, and only warns on a live stream.

```
python3 tests/vod/test_vod_manifest.py
```

The packages are plain files of known sizes, so it needs neither GPAC nor docker.
