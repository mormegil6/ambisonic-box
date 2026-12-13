# Projection: the picture shape a sender declares

A sender declares the picture's projection in the link (`360-2d`, `360-3d`, `180-2d` or `180-3d`). Two programs read it: the SRT gateway ([services/srt-gateway/gateway.py](../../services/srt-gateway/gateway.py)) and telemetry ([telemetry/collect.py](../../telemetry/collect.py)), which reports it to the player page through `/api/live`. This test runs both end to end, without containers.

```bash
python3 tests/projection/test_projection.py
```

Both programs are imported as they are. The gateway's GStreamer import is stubbed, since nothing here needs it. Telemetry's side effects (Docker, the demo loop, Telegram) are replaced with no-ops, and its state files go to a temporary folder. The route tests start telemetry's own HTTP server on a free loopback port. One test probes a real video file and needs `ffmpeg` and `ffprobe`; it is skipped without them.

The gateway and telemetry must read the same link the same way, and a test compares their two parsers on the same inputs. The values and their spellings are described in the main README, [A picture that is not a flat 360°](../../README.md#a-picture-that-is-not-a-flat-360); test clips for all four are made by [`scripts/make-projection-clips.py`](../../scripts/make-projection-clips.py) ([docs/PROJECTION-TEST-CLIPS.md](../../docs/PROJECTION-TEST-CLIPS.md)). CI runs this test on every push to main and on every release tag.
