#!/usr/bin/env python3
"""Every program built from pinned source is named where a reader looks for it.

The images build six programs from source pinned in a Dockerfile rather than
installing them as distribution packages: FFmpeg, nginx and nginx-rtmp-module
(earshot, and rtmp-ingest for the last two), GPAC (earshot), libsrt (srt-gateway)
and Shaka Packager (the tools-only shaka image). Each pin is stated again in prose: the licence
table in README.md, the security policy (.github/SECURITY.md), the comment in
.github/workflows/security.yml that tells a maintainer which versions Trivy
cannot see, and services/earshot/README.md, which describes the fork's build.
Those copies are where the pins drift: GPAC first entered the earshot image without
reaching any of them, and the earshot README went on saying that the build
carries no patch to FFmpeg after two were added.

Run:  python3 tests/config/test_pinned_sources.py

Checks:
  - every program pinned in a Dockerfile (an ARG <NAME>_VERSION or
    <NAME>_COMMIT) is named in README.md's licence table;
  - every program pinned in an image this project publishes (all but shaka)
    is named in .github/SECURITY.md and in security.yml, since Trivy sees
    only distribution packages and a security release of a pinned program
    means moving the pin by hand;
  - a version the licence table, the security policy or the earshot README
    gives for a pinned program is the pinned one (the policy also names old
    versions, in sentences that start with "Up to");
  - every directory of patches under services/earshot/src/patches/ is named
    in services/earshot/README.md, and that README does not say the build
    carries no patch to a program it patches.

A gap that is known and scheduled to be closed is listed in KNOWN with the
place that records it; it is reported as an expected failure. Once it is
closed the test reports an unexpected success and fails, so the entry has to
be removed in the same commit.

The earshot parts read the services/earshot/src submodule and are skipped when
it is not checked out.
"""
import os
import re
import unittest

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
EARSHOT = os.path.join(REPO, "services", "earshot", "src")

# Dockerfile ARG prefix -> how the documents name the program. The patterns are
# matched case-insensitively and must not match a longer name (nginx must not
# be satisfied by nginx-rtmp-module alone).
PROGRAMS = {
    "FFMPEG": ("FFmpeg", r"\bffmpeg\b"),
    "NGINX": ("nginx", r"\bnginx\b(?!-rtmp)"),
    "NGINX_RTMP": ("nginx-rtmp-module", r"\bnginx-rtmp(?:-module)?\b"),
    "GPAC": ("GPAC", r"\bgpac\b"),
    "SRT": ("libsrt", r"\blibsrt\b"),
    "SHAKA": ("Shaka Packager", r"\bshaka packager\b"),
}

# Dockerfiles whose image is published (ghcr-publish.yml); shaka's is not.
DOCKERFILES = {
    "services/rtmp-ingest/Dockerfile": True,
    "services/earshot/src/Dockerfile": True,
    "services/srt-gateway/Dockerfile": True,
    "services/shaka/Dockerfile": False,
}

# (check, program) -> where the gap is recorded. Remove an entry when the gap
# is closed; the test then passes.
KNOWN = {}


def read(rel):
    with open(os.path.join(REPO, rel), encoding="utf-8") as f:
        return f.read()


# Pins found in a Dockerfile with no entry in PROGRAMS. A new pinned program
# must be added there (name and pattern), or it would pass every check below
# without being named in any document.
UNKNOWN = set()


def pins():
    """-> {prefix: (version or commit, published?)} over the Dockerfiles present."""
    out = {}
    for rel, published in DOCKERFILES.items():
        path = os.path.join(REPO, rel)
        if not os.path.exists(path):
            continue
        for name, value in re.findall(r"^ARG ([A-Z0-9_]+?)_(?:VERSION|COMMIT)=(\S+)", read(rel), re.M):
            if name not in PROGRAMS:
                UNKNOWN.add(f"{name} in {rel}")
            else:
                prev = out.get(name)
                if prev and prev[0] != value:
                    raise AssertionError(f"{name} is pinned to {prev[0]} and to {value} in different Dockerfiles")
                out[name] = (value, published or (prev[1] if prev else False))
    return out


def licence_table():
    text = read("README.md")
    m = re.search(r"^\| Component \| License \|\n((?:\|.*\n)+)", text, re.M)
    assert m, "README.md has no '| Component | License |' table"
    return m.group(1)


def security_workflow_comment():
    """The comment block above the Trivy image scan: the sentence a maintainer reads."""
    text = read(".github/workflows/security.yml")
    m = re.search(r"((?:^[ \t]*#.*\n)+)[ \t]*- name: scan the images we control", text, re.M)
    assert m, "security.yml: no comment above 'scan the images we control'"
    return m.group(1)


def security_policy_today():
    """The policy without its sentences about older releases ("Up to v1.5.x it was ...")."""
    return re.sub(r"\bUp to v\d.*?\.(?=\s+[A-Z])", "", read(".github/SECURITY.md"))


def earshot_present():
    return os.path.exists(os.path.join(EARSHOT, "Dockerfile"))


class PinnedSources(unittest.TestCase):
    pass


def add(check, program, fn):
    name = "test_" + re.sub(r"\W+", "_", f"{check} {program}").lower()
    if (check, program) in KNOWN:
        fn = unittest.expectedFailure(fn)
        fn.__doc__ = f"{check}: {program} (known gap, {KNOWN[(check, program)]})"
    else:
        fn.__doc__ = f"{check}: {program}"
    setattr(PinnedSources, name, fn)


def build():
    try:
        found = pins()
    except AssertionError as e:
        def disagree(self, e=e):
            self.fail(str(e))
        add("pins agree", "all Dockerfiles", disagree)
        return
    def every_pin_known(self):
        self.assertFalse(UNKNOWN, "pinned in a Dockerfile but not listed in PROGRAMS: " + ", ".join(sorted(UNKNOWN)))
    add("every pin", "listed in PROGRAMS", every_pin_known)

    for prefix, (pinned, published) in sorted(found.items()):
        label, pattern = PROGRAMS[prefix]

        def in_table(self, pattern=pattern, label=label):
            self.assertRegex(licence_table(), re.compile(pattern, re.I), f"README.md licence table does not name {label}")
        add("licence table", label, in_table)

        if prefix in ("FFMPEG", "NGINX", "NGINX_RTMP", "SRT"):
            # The documents that describe the images give a version;
            # it must be the pinned one. Only release-style pins (not commits).
            def versions(self, pattern=pattern, label=label, pinned=pinned):
                for rel, text in (("README.md licence table", licence_table()),
                                  (".github/SECURITY.md", security_policy_today()),
                                  ("services/earshot/README.md", read("services/earshot/README.md"))):
                    # the name can be a link: [libsrt](https://...) 1.5.7
                    for v in re.findall(pattern + r"(?:\]\([^)]*\))?(?:[ -]|[ -]v| version )(\d+\.\d+(?:\.\d+)?)\b", text, re.I):
                        self.assertEqual(v, pinned, f"{rel} gives {label} {v}, the pin is {pinned}")
            add("stated version", label, versions)

        if published:
            def in_policy(self, pattern=pattern, label=label):
                self.assertRegex(read(".github/SECURITY.md"), re.compile(pattern, re.I),
                                 f".github/SECURITY.md does not name {label}, built from pinned source in a published image")
            add("security policy", label, in_policy)

            def in_workflow(self, pattern=pattern, label=label):
                self.assertRegex(security_workflow_comment(), re.compile(pattern, re.I),
                                 f"security.yml does not say {label} is outside Trivy's view and watched through its pin")
            add("security workflow", label, in_workflow)

    patches = os.path.join(EARSHOT, "patches")
    if os.path.isdir(patches):
        for d in sorted(os.listdir(patches)):
            full = os.path.join(patches, d)
            if not (os.path.isdir(full) and any(f.endswith(".patch") for f in os.listdir(full))):
                continue

            def named(self, d=d):
                text = read("services/earshot/README.md")
                self.assertIn(f"patches/{d}/", text, f"services/earshot/README.md does not mention patches/{d}/")
                self.assertNotRegex(text, re.compile(r"\bnone to " + re.escape(d) + r"\b", re.I),
                                    f"services/earshot/README.md says the build carries no patch to {d}")
            add("earshot README patches", d, named)


build()

if __name__ == "__main__":
    if not earshot_present():
        print("services/earshot/src is not checked out: FFmpeg, GPAC and the patch directories are not checked")
    unittest.main(verbosity=2)
