#!/usr/bin/env python3
"""A service still inside its start period is not down, a restart does not
fire on old debounce counts, and no write to alert_state.json or the guest
CSVs is lost to another thread.

Health: Docker reports `health: starting` until a check passes or `retries`
counted failures make it unhealthy, and a failure counts only if its check
started at or after the healthcheck's start_period. A container is down for
the alert only once it is still `starting` after the latest moment a counted
check can have finished: start + interval + timeout with no start_period,
start + start_period + interval + 2 x timeout with one (daemon/health.go).

Debounce: the first poll after telemetry starts drops the counts saved in
alert_state.json, whatever they are, because they may have been taken before
a reboot or a stack restart (often while the containers were stopping) and
would make that first poll fire at once. Later polls carry their counts as
before, and the delivered-alert latch survives the restart.

Concurrency: alert_state.json is read, changed and rewritten by the collector
loop and by other threads, and the 30-day redaction rewrites
guest_sessions.csv and guest_reports.csv while sessions and reports append to
them. Each file has one lock that its writers hold, and every rewrite goes
through a temporary file and a rename, so a reader never sees a file empty or
half written. The hammer tests run two writers against each other and check
that nothing was lost.

Run:  python3 tests/telemetry/test_health_and_state_writes.py
"""
import importlib.util
import json
import os
import tempfile
import threading
import time
import unittest
from datetime import datetime, timedelta, timezone

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TMP = tempfile.mkdtemp(prefix="robustness-test-")
os.environ.update(TEL_DATA=TMP, TEL_DASH=TMP, TEL_HOST="test-host",
                  GUEST_ENABLED="1", GUEST_RETENTION_DAYS="30")

spec = importlib.util.spec_from_file_location("collect", os.path.join(REPO, "telemetry/collect.py"))
tel = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tel)
for fn in ("source_stop", "_resume_after_guest", "_refresh_pub_endpoint"):
    setattr(tel, fn, lambda *a, **k: None)
tel.publisher_label = lambda: "the demo loop"
tel.expected_services = lambda: ()
tel.geo_cc = lambda ip: "--"

N = 2000          # updates per writer in the hammer tests


def docker_time(seconds_ago):
    """A State.StartedAt value as Docker writes it: UTC, nanoseconds, Z."""
    t = datetime.now(timezone.utc) - timedelta(seconds=seconds_ago)
    return t.strftime("%Y-%m-%dT%H:%M:%S.%f") + "123Z"


def ps_row(cid, service, status):
    return {"ID": cid, "State": "running", "Status": status,
            "Labels": f"com.docker.compose.service={service},com.docker.compose.oneoff=False"}


class StartPeriod(unittest.TestCase):
    """services() against canned `docker ps` rows and `docker inspect` output."""

    def setUp(self):
        self.real_sh, self.inspect = tel.sh, {}

        def fake_sh(cmd, t=12):
            if cmd.startswith("docker inspect"):
                return "".join(self.inspect[c] + "\n" for c in self.inspect if c in cmd)
            return ""
        tel.sh = fake_sh

    def tearDown(self):
        tel.sh = self.real_sh

    def health(self, cid, started_s_ago, start_period_s, interval_s, timeout_s=3):
        hc = {"Test": ["CMD", "true"]}
        if interval_s is not None:
            hc["Interval"] = int(interval_s * 1e9)
        if timeout_s is not None:
            hc["Timeout"] = int(timeout_s * 1e9)
        if start_period_s is not None:
            hc["StartPeriod"] = int(start_period_s * 1e9)
        self.inspect[cid] = f"{cid} {docker_time(started_s_ago)} {json.dumps(hc)}"

    def row(self, cid, service):
        rows = tel.services([ps_row(cid, service, "Up 8 seconds (health: starting)")])
        self.assertEqual(len(rows), 1)
        return rows[0]

    def test_starting_inside_start_period_is_not_down(self):
        self.health("aaa111", started_s_ago=8, start_period_s=20, interval_s=15)
        r = self.row("aaa111", "earshot")
        self.assertEqual(r["health"], "starting", "the pill still says starting")
        self.assertTrue(r["healthy"], "inside start_period it is not down")

    def test_starting_past_the_first_counted_check_is_down(self):
        # start_period 20 + interval 15 + 2 x timeout 3 = 41 s: the last check
        # inside the period may start at 19.9 s and run 3 s, the next starts
        # 15 s later and is cut off 3 s after that.
        self.health("bbb222", started_s_ago=40, start_period_s=20, interval_s=15)
        self.assertTrue(self.row("bbb222", "earshot")["healthy"])
        self.health("bbb222", started_s_ago=42, start_period_s=20, interval_s=15)
        self.assertFalse(self.row("bbb222", "earshot")["healthy"])

    def test_no_start_period_waits_for_the_first_check_to_finish(self):
        # rtmp-ingest's healthcheck: no start_period (Docker's default 0 s),
        # interval 10 s, timeout 3 s. The first check starts at 10 s and may
        # run until 13 s; while it runs nothing has failed yet.
        self.health("ccc333", started_s_ago=6, start_period_s=None, interval_s=10)
        self.assertTrue(self.row("ccc333", "rtmp-ingest")["healthy"])
        self.health("ccc333", started_s_ago=11, start_period_s=None, interval_s=10)
        self.assertTrue(self.row("ccc333", "rtmp-ingest")["healthy"],
                        "the first check is still running, not failed")
        self.health("ccc333", started_s_ago=14, start_period_s=None, interval_s=10)
        self.assertFalse(self.row("ccc333", "rtmp-ingest")["healthy"])

    def test_docker_defaults_when_the_healthcheck_names_none(self):
        # Docker's defaults: interval 30 s, timeout 30 s, start_period 0 s.
        self.health("ddd444", started_s_ago=55, start_period_s=None, interval_s=None, timeout_s=None)
        self.assertTrue(self.row("ddd444", "hoast-player")["healthy"])
        self.health("ddd444", started_s_ago=65, start_period_s=None, interval_s=None, timeout_s=None)
        self.assertFalse(self.row("ddd444", "hoast-player")["healthy"])

    def test_an_unanswered_inspect_counts_starting_as_down(self):
        # No timing known: a failed probe must not hide a service that never
        # comes up, so this is the old rule.
        self.assertFalse(self.row("eee555", "earshot")["healthy"])

    def test_unhealthy_is_down_at_once(self):
        self.health("fff666", started_s_ago=2, start_period_s=60, interval_s=10)
        rows = tel.services([ps_row("fff666", "earshot", "Up 2 seconds (unhealthy)")])
        self.assertFalse(rows[0]["healthy"])


def snapshot(temp_c=50):
    return {"services": [], "system": {"disk_used_pct": 10, "temp_c": temp_c},
            "stream": {"publishing": False, "segment_age_s": None},
            "encoder": {"behind": False, "speed_now": 1.0, "speed": 1.0}}


class StaleCounts(unittest.TestCase):
    """The first evaluate_alerts after a start, against persisted counts."""

    def setUp(self):
        self.sent = []
        self.real = tel.telegram
        tel.telegram = lambda msg, when=None: self.sent.append(msg) or True
        tel._alerts_started = [False]          # as after a telemetry restart

    def tearDown(self):
        tel.telegram = self.real

    def persist(self, fired=None):
        tel.STATE.write_text(json.dumps({
            "_counts": {"overheat": 1}, "_fired": fired or {}, "_since": {},
            "_worst": {}, "_ended": {}}))

    def test_saved_counts_do_not_fire_the_first_poll(self):
        self.persist()
        tel.evaluate_alerts(snapshot(temp_c=101))
        self.assertEqual(self.sent, [], "a count from before the restart fired the first poll")
        tel.evaluate_alerts(snapshot(temp_c=101))
        self.assertEqual(len(self.sent), 1, "two fresh polls still fire")
        self.assertIn("🔴", self.sent[0])

    def test_the_delivered_latch_survives_the_restart(self):
        # The operator was told before the restart; the condition holds on,
        # so nothing is sent again, and the episode is still open.
        self.persist(fired={"overheat": True})
        tel.evaluate_alerts(snapshot(temp_c=101))
        tel.evaluate_alerts(snapshot(temp_c=101))
        self.assertEqual(self.sent, [], "a restart re-sent an alert already delivered")
        self.assertTrue(json.loads(tel.STATE.read_text())["_fired"].get("overheat"))

    def test_a_first_poll_that_fails_leaves_the_drop_to_the_next(self):
        # Had the first poll marked itself done before saving, the old counts
        # still on disk would reach the second poll and fire it.
        self.persist()
        with self.assertRaises(KeyError):
            tel.evaluate_alerts({"services": []})
        self.assertFalse(tel._alerts_started[0])
        tel.evaluate_alerts(snapshot(temp_c=101))
        self.assertEqual(self.sent, [])

    def test_only_the_first_poll_drops(self):
        tel.STATE.unlink(missing_ok=True)
        tel.evaluate_alerts(snapshot())               # the first poll
        st = json.loads(tel.STATE.read_text())
        st["_counts"] = {"overheat": 1}
        tel.STATE.write_text(json.dumps(st))
        tel.evaluate_alerts(snapshot(temp_c=101))
        self.assertEqual(len(self.sent), 1, "a later poll threw its counts away")


class AlertStateRace(unittest.TestCase):
    """The collector's evaluate_alerts against idle_state from another thread."""

    def test_the_delivered_latch_survives_concurrent_writers(self):
        self.sent, real = [], tel.telegram
        tel.telegram = lambda msg, when=None: self.sent.append(msg) or True
        tel._alerts_started = [True]
        tel.STATE.write_text(json.dumps({
            "_counts": {"overheat": 5}, "_fired": {"overheat": True},
            "_since": {"overheat": time.time()}, "_worst": {}, "_ended": {}}))
        bad_reads, stop = [], threading.Event()

        def alerts():
            for _ in range(N):
                tel.evaluate_alerts(snapshot(temp_c=101))

        def idle():
            for i in range(N):
                tel.idle_state(idle_accum=float(i))

        def reader():
            while not stop.is_set():
                try:
                    st = json.loads(tel.STATE.read_text())
                    if not st.get("_fired", {}).get("overheat"):
                        bad_reads.append("latch missing")
                except (ValueError, OSError) as e:
                    bad_reads.append(type(e).__name__)

        try:
            ts = [threading.Thread(target=f) for f in (alerts, idle)]
            rd = threading.Thread(target=reader)
            rd.start()
            for t in ts:
                t.start()
            for t in ts:
                t.join()
            stop.set()
            rd.join()
        finally:
            tel.telegram = real
        st = json.loads(tel.STATE.read_text())
        self.assertTrue(st["_fired"].get("overheat"), "the delivered latch was dropped")
        self.assertEqual(self.sent, [], "a dropped latch sent the alert again")
        self.assertEqual(st.get("_idle_accum"), float(N - 1), "an idle_state update was lost")
        self.assertEqual(bad_reads[:5], [], f"{len(bad_reads)} reads saw an empty, partial or unlatched file")


    def test_the_idle_increment_is_one_locked_step(self):
        # auto_idle adds INTERVAL through idle_state(add_idle=). Read and
        # written back as two steps, an update another thread made in between
        # (a reset from _resume_after_guest) was overwritten.
        tel.STATE.write_text(json.dumps({"_idle_accum": 0.0}))

        def add():
            for _ in range(N):
                tel.idle_state(add_idle=1.0)
        ts = [threading.Thread(target=add) for _ in range(2)]
        for t in ts:
            t.start()
        for t in ts:
            t.join()
        self.assertEqual(tel.idle_state()[1], float(2 * N), "an increment was lost")


def old_iso():
    return (datetime.now().astimezone() - timedelta(days=40)).isoformat(timespec="seconds")


class RedactionRace(unittest.TestCase):
    """The 30-day redaction against the appenders it shares a file with.

    Every appended row is dated past the retention window, so each redaction
    pass finds work and rewrites the file while the appender keeps going.
    """

    def setUp(self):
        self.real_now = tel.now_iso
        tel.now_iso = old_iso
        self.real_tg = tel.telegram
        tel.telegram = lambda msg, when=None: True
        for p in (tel.GUESTCSV, tel.REPORTCSV):
            p.unlink(missing_ok=True)

    def tearDown(self):
        tel.now_iso = self.real_now
        tel.telegram = self.real_tg

    def race(self, append):
        done = threading.Event()

        def redact():
            while not done.is_set():
                tel._guest_log_expire_ips()

        r = threading.Thread(target=redact)
        r.start()
        try:
            for i in range(N):
                append(i)
        finally:
            done.set()
            r.join()
        tel._guest_log_expire_ips()

    def test_no_session_row_is_lost(self):
        tel._guest.update(state="live", name="kowalski-live", addr="198.51.100.7",
                          start=time.time() - 60)

        def append(i):
            with tel._guest_lock:          # _guest_end_locked's caller holds it
                tel._guest_log(f"r{i}")
        self.race(append)
        rows = tel.GUESTCSV.read_text().splitlines()
        self.assertEqual(len(rows), N, f"{N - len(rows)} session rows lost")
        self.assertEqual(sorted(r.split(",")[5] for r in rows), sorted(f"r{i}" for i in range(N)))
        self.assertTrue(all(",198.51.100.x," in r and ",k***e," in r for r in rows))

    def test_no_report_row_is_lost(self):
        tel._guest.update(state="live", name="kowalski-live", addr="198.51.100.7",
                          start=time.time() - 60, reports=0, last_report_alert=time.time())
        tel._reporters.clear()

        def append(i):
            code, _ = tel.guest_report(f"10.{i // 65536}.{i // 256 % 256}.{i % 256}", "PL")
            self.assertEqual(code, 200)
        self.race(append)
        rows = tel.REPORTCSV.read_text().splitlines()
        self.assertEqual(len(rows), N, f"{N - len(rows)} report rows lost")
        self.assertTrue(all(r.split(",")[4].endswith(".x") for r in rows))


if __name__ == "__main__":
    unittest.main(verbosity=2)
