"""_show_end asks earshot to end the show only under PACKAGER=gpac.

The mark is asked from the owner's and the guest's publish callbacks, inside
nginx's 3 s budget for an answer. Under the default PACKAGER=ffmpeg
earshot's dash-end.sh does nothing, so telemetry must not spend that budget
on `docker ps` and `docker exec` for it. Under gpac it runs, and the mark's
exec is cut at 2 s so the callback can still answer in time.

An end that comes back without a word from dash-end.sh did not run and is
asked once more.
"""
import importlib.util
import os
import shutil
import tempfile
import unittest

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TMP = tempfile.mkdtemp(prefix="show-end-packager-test-")


def load(packager):
    os.environ.update(TEL_DATA=TMP, TEL_DASH=TMP, PACKAGER=packager)
    spec = importlib.util.spec_from_file_location("collect_" + packager,
                                                  os.path.join(REPO, "telemetry/collect.py"))
    tel = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(tel)
    seen = []
    tel.docker_ps = lambda: seen.append("ps") or [{"Names": "x-earshot-1"}]
    tel.container_named = lambda ps, svc: "x-earshot-1"
    tel.run = lambda cmd, t=0: seen.append((cmd, t)) or (True, "")
    return tel, seen


class ShowEnd(unittest.TestCase):
    def tearDown(self):
        os.environ.pop("PACKAGER", None)

    def test_ffmpeg_runs_no_docker(self):
        tel, seen = load("ffmpeg")
        tel._show_end(mark=True, why="owner takes over")
        tel._show_end(why="sender stopped")
        self.assertEqual(seen, [])

    def test_gpac_mark_is_bounded(self):
        tel, seen = load("gpac")
        tel._show_end(mark=True, why="owner takes over")
        execs = [c for c in seen if c != "ps"]
        self.assertEqual(len(execs), 1)
        cmd, t = execs[0]
        self.assertIn("dash-end.sh --mark", cmd)
        self.assertLess(t, 3, "the mark's exec must end inside nginx's 3 s callback budget")

    def test_gpac_end_waits(self):
        tel, seen = load("gpac")
        tel._show_end(why="sender stopped")
        cmd, t = [c for c in seen if c != "ps"][0]
        self.assertNotIn("--mark", cmd)
        self.assertGreater(t, 25)

    def ends(self, *answers, mark=False):
        """How many times dash-end.sh is run when earshot answers so."""
        tel, _ = load("gpac")
        left = list(answers)
        ran = []
        tel.run = lambda cmd, t=0: ran.append(cmd) or left.pop(0)
        tel._show_end(mark=mark, why="sender stopped")
        return len(ran)

    def test_a_silent_end_is_asked_once_more(self):
        done = (True, "[packager] the show ended after run0062\n")
        self.assertEqual(self.ends(done), 1)
        self.assertEqual(self.ends((True, ""), done), 2)
        self.assertEqual(self.ends((True, ""), (True, "")), 2, "never more than twice")
        self.assertEqual(self.ends((False, "")), 1, "a failed or timed-out exec may still be running")

    def test_a_mark_says_nothing_and_is_asked_once(self):
        self.assertEqual(self.ends((True, ""), mark=True), 1)


if __name__ == "__main__":
    try:
        unittest.main()
    finally:
        shutil.rmtree(TMP, ignore_errors=True)
