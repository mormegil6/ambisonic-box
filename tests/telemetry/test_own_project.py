#!/usr/bin/env python3
"""The compose project name telemetry acts on.

telemetry starts, stops and lists containers by the compose project label, so
it must find its OWN project, read from its container's labels, and fall back
to COMPOSE_PROJECT_NAME only when Docker cannot say. From 2026-07-25 to
2026-12-13 the lookup ran before the helper it calls was defined, the error
was swallowed, and the fallback was used every time: a stack started with
`docker compose -p <name>` could not control its own loop source.

Run:  python3 tests/telemetry/test_own_project.py
"""
import importlib.util
import os
import shutil
import subprocess
import tempfile
import unittest

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TMP = tempfile.mkdtemp(prefix="project-test-")
os.environ.update(TEL_DATA=TMP, TEL_DASH=TMP, COMPOSE_PROJECT_NAME="from-env")


def load_with(docker_answer):
    """Import collect.py with every shell command answered by docker_answer
    (None: the command fails), and return the module."""
    real = subprocess.run

    def fake(cmd, *a, **k):
        if docker_answer is None:
            return subprocess.CompletedProcess(cmd, 1, "", "no such object")
        return subprocess.CompletedProcess(cmd, 0, docker_answer, "")

    subprocess.run = fake
    try:
        spec = importlib.util.spec_from_file_location("collect", os.path.join(REPO, "telemetry/collect.py"))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        return mod
    finally:
        subprocess.run = real


class OwnProject(unittest.TestCase):
    def test_the_label_wins_over_the_env_var(self):
        self.assertEqual(load_with("renamed-stack\n").PROJECT, "renamed-stack")

    def test_no_answer_from_docker_falls_back_to_the_env_var(self):
        self.assertEqual(load_with(None).PROJECT, "from-env")

    def test_a_container_without_the_label_falls_back_too(self):
        self.assertEqual(load_with("<no value>\n").PROJECT, "from-env")


if __name__ == "__main__":
    try:
        unittest.main(verbosity=1)
    finally:
        shutil.rmtree(TMP, ignore_errors=True)
