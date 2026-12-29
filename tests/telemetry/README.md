# Telemetry

Tests for the `telemetry` service ([telemetry/collect.py](../../telemetry/collect.py)): the private dashboard on :8090, the collector and the Telegram alerter. Each file runs on its own, with nothing outside the process touched: Docker, Telegram and the actions behind the dashboard's buttons are stubbed.

```bash
python3 tests/telemetry/test_alert_delivery.py
python3 tests/telemetry/test_dashboard_http.py
python3 tests/telemetry/test_encoder_rate.py
python3 tests/telemetry/test_end_codes.py
python3 tests/telemetry/test_guest_grace.py
python3 tests/telemetry/test_health_and_state_writes.py
python3 tests/telemetry/test_own_project.py
python3 tests/telemetry/test_owner_reconnect.py
python3 tests/telemetry/test_owner_session.py
python3 tests/telemetry/test_retention.py
python3 tests/telemetry/test_viewers_waiting.py
python3 tests/telemetry/test_start_in_flight.py
python3 tests/telemetry/test_show_sender.py
python3 tests/telemetry/test_show_end_packager.py
python3 tests/telemetry/test_timeline_span.py
python3 tests/telemetry/test_channel_count.py
```

| File | What it checks |
|---|---|
| `test_alert_delivery.py` | An alert that Telegram did not accept is sent again on the next poll, and so is the recovery message. A send refused for flood control waits as long as Telegram asks. |
| `test_dashboard_http.py` | The :8090 server refuses a POST that the browser marks as sent from another site, and lets the guest scripts through on the routes they call. GET serves the dashboard page, `stats.json` and `viewers.csv`, and nothing else from the data folder. A request line it cannot parse gets a 400, not a crash in the handler. |
| `test_encoder_rate.py` | The encoder rate the "behind realtime" alert is decided on: realtime reads 1.0, a stall is behind, and a pair of polls with an ffmpeg restart between them gives no rate, so a restart cannot raise a false alert. A new process that stalls at once is still caught. |
| `test_end_codes.py` | Every way a guest session ends reaches the player page as a code it has a sentence for: telemetry's own endings and the SRT gateway's refusals, through the real HTTP route, with the track and channel counts for a wrong audio layout. An unknown code is dropped and the page shows the reason as it came. A state file from before the codes gets one at start, and an operator kill whose publisher leaves before the next ping still ends as a kill. |
| `test_guest_grace.py` | The guest grace period ends on time even when the wall clock has been stepped back a little. How a stream ended, stopped or connection lost, is logged for the owner and the guest on both routes: rtmp-ingest's done callback and the SRT gateway's, which tells the two apart by the time from the caller's last packet to its removal. |
| `test_health_and_state_writes.py` | A service still inside its health-check start period is not reported down. A restart does not fire alerts on counts saved before it. No write to the alert state or the guest logs is lost when two threads write at once. |
| `test_own_project.py` | telemetry finds the compose project it belongs to from its own container's labels, so a stack started under another project name (`docker compose -p`) still controls its loop source. `COMPOSE_PROJECT_NAME` is used only when Docker cannot say. |
| `test_owner_reconnect.py` | A sender that stops on purpose ends its show at once; one whose connection was lost keeps it open: the owner for `OWNER_RECONNECT_S`, with the demo loop off and guests refused meanwhile, a guest for its grace. The owner back under the same stream name continues the show, another owner starts a new one, and a window that runs out ends it. `/api/live` reports the time left as `reconnect_s`. |
| `test_owner_session.py` | A late beat or end message from a direct SRT owner session whose latch has already ended neither keeps alive nor ends the owner who latched next. |
| `test_retention.py` | Past `GUEST_RETENTION_DAYS` the guest logs keep only the network part of an address and a masked stream name, as the privacy notice promises. The Telegram messages it checks, which leave the box, carry only the masked forms. |
| `test_viewers_waiting.py` | A page still open after a guest's stream ended counts as waiting for the demo loop to come back: its `/api/live` polls count (live.js marks them `?page=live`), as manifest polls did already, so the loop resumes at the end of the guest's grace. The one `/api/live` every page asks at load, the on-demand page's too, does not count. They count as nothing else; the audience figures stay the pages that fetched the stream. A failed poll or another `/api/` call does not count. |
| `test_start_in_flight.py` | `/api/live` reports the demo loop as starting from a start until the loop is on air or stopped; a guest or an owner taking over ends it at once, so a takeover never shows "starting · demo". It is also true from the moment a guest's grace or an owner's reconnect window runs out, or an owner stops (under PACKAGER=ffmpeg also when its connection is lost), until the loop's return is decided, so `/api/live` never says for one poll that nothing is coming. The loop's return is counted, and a lost owner's reconnect window opened, under the lock that clears the owner's latch. |
| `test_show_sender.py` | `/api/live`'s `show_by` names who sent the show it reports: whoever held the slot when that show began. During a takeover the new sender is on air while the show is still the old sender's, and `show_by` keeps naming the old sender. |
| `test_show_end_packager.py` | Telemetry asks earshot to end a show (`dash-end.sh`) only under PACKAGER=gpac. Under the default ffmpeg packager the script does nothing, and the takeover mark is asked inside the publish callback, which nginx gives 3 s, so telemetry makes no docker call for it. Under gpac the mark's `docker exec` is cut at 2 s, and an end that comes back without a word from the script is asked once more. |
| `test_timeline_span.py` | The depth of the live timeline, which a player pinned to a live delay waits for, over one Period and several. A last `S` element with a negative `@r` counts to the next `S@t`, the end of the Period, or now in an open one, where it used to count as nothing. |
| `test_channel_count.py` | The programme's channel count on the dashboard and in the end-to-end scripts comes from the Opus header in the init segment, not from the manifest's `AudioChannelConfiguration`, which holds the code of a loudspeaker layout and is left out for ambisonics. Runs both readers on manifests of both packagers, with the element and without it. |

What reaches the container logs is tested in [tests/privacy](../privacy/README.md). CI runs all of these on every push to main and on every release tag ([.github/workflows/hygiene.yml](../../.github/workflows/hygiene.yml)).
