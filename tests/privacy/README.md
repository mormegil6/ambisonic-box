# Privacy: what the logs keep

A sender's full address and stream name stay in telemetry's session log and dashboard for `GUEST_RETENTION_DAYS`, as the privacy notice says. A container log has no such clock, so it may hold only the shortened forms: the network part of the address and the first and last character of the name. This test holds the SRT gateway and telemetry to that.

```bash
python3 tests/privacy/test_log_masking.py
```

It checks that:

- the SRT gateway's copies of the masking functions agree with telemetry's on every test input (the gateway is its own image and cannot import them);
- the gateway hides credentials in the output of the programs it starts, and shortens the address and the stream name there;
- no log call in either program writes an address or a name without passing it through a masking function (read from the source, so a new log line that forgets the mask fails here);
- rtmp-ingest's line for an unanswered callback prints the shortened address; only the failed-key line that fail2ban reads keeps the full one.

What telemetry keeps after the retention window is tested in [tests/telemetry](../telemetry/README.md) (`test_retention.py`). CI runs both on every push to main and on every release tag ([.github/workflows/hygiene.yml](../../.github/workflows/hygiene.yml)).
