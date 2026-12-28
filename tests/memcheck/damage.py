#!/usr/bin/env python3
"""Damaged streams through earshot's FFmpeg and GPAC built with memory checks.

damage.py <first seed> <MPEG-TS inputs> <MP4 inputs>, inside the image that
run.sh builds. Each seed takes one of three short streams, damages it in one
way, and sends it through the commands earshot uses: FFmpeg, then GPAC for the
stream itself, for the sender's return in a second Period, and for the end of
the show. The MP4 inputs are damaged between the two programs. FFmpeg does not
write such files, so they test GPAC harder than the live path does.

A fault is a report of AddressSanitizer or UndefinedBehaviorSanitizer, a
failed assert, a signal, or a program that does not end. An error message and
an exit status of 1 are a correct answer to a damaged stream."""
import collections
import concurrent.futures
import os
import random
import re
import shutil
import subprocess
import sys
import tempfile

OUT = "/out"
REC = "/tmp/rec"
LIMIT_S = 90
ENV = dict(os.environ, UBSAN_OPTIONS="print_stacktrace=1",
           ASAN_OPTIONS="detect_leaks=0:exitcode=99:allocator_may_return_null=1")
# name: listener port, audio tracks, video encoder
STREAMS = {"a4": (9100, 4, "libx264"), "a1": (9101, 1, "libx264"), "h4": (9102, 4, "libx265")}
# Faults that are known and looked at. Everything else fails the run.
KNOWN = {
    "assert stbl_RemoveDTS": "GPAC, debug builds only: an assert on MP4 files with sample durations of zero. "
                             "Without asserts, as in earshot, the same files run without a memory error.",
}


def recorded(name):
    """A call earshot made, for a work folder that has its two folders, dash and state, side by side."""
    with open(f"{REC}/{name}", "rb") as f:
        args = f.read().decode().split("\0")[:-1]
    return [a.replace("/opt/data/dash/", "../dash/").replace("/var/lib/earshot/", "") for a in args]


def ffmpeg_command(port, src, dst):
    swap = {"pipe:0": src, "pipe:1": dst}
    args = [swap.get(a, a) for a in recorded(f"ffmpeg-{port}")]
    return [args[0], "-y", *args[1:]]


def gpac_commands():
    """The three GPAC calls of a show: a first Period, a second one, the end."""
    with open(f"{REC}/run") as f:
        run = f.read().strip()
    live = [a.replace("timeout=86400000", "timeout=20000") for a in recorded("gpac-run")]
    first = [a.replace(run, "run0001") for a in live]
    second = [a.replace(f"#Period={run}", "#Period=run0002:#PStart=25.500").replace(run, "run0002") for a in live]
    end = [a.replace(run, "run0002") for a in recorded("gpac-end")]
    return first, second, end


def run(cmd, cwd, stdin=None, limit=LIMIT_S):
    with open(stdin or os.devnull, "rb") as f:
        p = subprocess.Popen(cmd, cwd=cwd, env=ENV, stdin=f, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        try:
            err = p.communicate(timeout=limit)[1]
            status = p.returncode
        except subprocess.TimeoutExpired:
            p.kill()
            err, status = p.communicate()[1], "timeout"
    return status, re.sub(r"\x1b\[[0-9;]*m", "", err.decode("utf-8", "replace"))


def make_streams(folder):
    for name, (port, tracks, encoder) in STREAMS.items():
        ts = f"{folder}/{name}.ts"
        cmd = ["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=s=640x320:r=30:d=8"]
        for i in range(tracks):
            tones = "|".join(f"0.1*sin(2*PI*{(4 * i + c + 1) * 100}*t)" for c in range(4))
            cmd += ["-f", "lavfi", "-i", f"aevalsrc={tones}:c=4.0:s=48000:d=8"]
        cmd += ["-map", "0:v"] + [x for i in range(tracks) for x in ("-map", f"{i + 1}:a")]
        cmd += ["-c:v", encoder, "-preset", "veryfast", "-bf", "2", "-g", "60", "-b:v", "600k", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-f", "mpegts", ts]
        for c in (cmd, ffmpeg_command(port, ts, f"{folder}/{name}.mp4")):
            status, err = run(c, folder, limit=400)
            if status != 0 or faults(status, err):
                sys.exit(f"the undamaged stream {name} failed: {status} {faults(status, err)}\n{err[-2000:]}")


def boxes(data):
    found, todo = [], [(0, len(data))]
    while todo:
        at, end = todo.pop()
        while at + 8 <= end:
            size, kind = int.from_bytes(data[at:at + 4], "big"), data[at + 4:at + 8]
            if size < 8 or at + size > end:
                break
            if kind != b"mdat":
                found.append((at, size))
            if kind in (b"moov", b"trak", b"mdia", b"minf", b"stbl", b"mvex", b"moof", b"traf", b"edts", b"dinf"):
                todo.append((at + 8, at + size))
            at += size
    return found


def damage(data, rng, kind):
    b, n = bytearray(data), len(data)
    what = rng.choice(["cut", "flip 1", "flip 20", "flip 300", "drop", "zero", "repeat", "noise"]
                      + (["box"] * 3 + ["box type"] if kind == "mp4" else ["packets"] * 2 + ["header"]))
    at = rng.randrange(n)
    if what == "cut":
        del b[at:]
    elif what.startswith("flip"):
        for _ in range(int(what.split()[1])):
            b[rng.randrange(n)] ^= 1 << rng.randrange(8)
    elif what == "drop":
        del b[at:at + rng.randrange(1, 20000)]
    elif what == "zero":
        size = min(n - at, rng.randrange(1, 20000))
        b[at:at + size] = bytes(size)
    elif what == "repeat":
        b[at:at] = b[max(0, at - rng.randrange(1, 20000)):at]
    elif what == "noise":
        size = min(n - at, rng.randrange(1, 2000))
        b[at:at + size] = rng.randbytes(size)
    elif what == "packets":
        for _ in range(rng.randrange(1, 40)):
            p = rng.randrange(len(b) // 188) * 188
            del b[p:p + 188 * rng.randrange(1, 8)]
    elif what == "header":
        for _ in range(rng.randrange(1, 60)):
            b[rng.randrange(n // 188) * 188 + rng.randrange(1, 40)] = rng.randrange(256)
    else:
        found = boxes(data)
        for _ in range(rng.randrange(1, 4)):
            p, size = rng.choice(found)
            if what == "box type":
                b[p + 4 + rng.randrange(4)] = rng.randrange(256)
            elif size > 8 and rng.random() < .8:
                b[p + 8 + rng.randrange(min(size - 8, 64))] = rng.choice([0, 1, 0x7f, 0x80, 0xff, rng.randrange(256)])
            else:
                b[p:p + 4] = rng.choice([0, 1, 7, 8, size - 1, size + 1, 2**31, 2**32 - 1, rng.randrange(1, 2**20)]).to_bytes(4, "big")
    return bytes(b), what


def faults(status, err):
    found = set()
    for m in re.finditer(r"([\w./-]+:\d+):\d+: runtime error: (.*)", err):
        found.add(f"undefined behaviour {'/'.join(m[1].split('/')[-2:])} " + re.sub(r"-?\d{3,}|0x\w+", "N", m[2])[:120])
    m = re.search(r"ERROR: AddressSanitizer:? (\S+)", err)
    if m:
        f = re.search(r"#\d+ \S+ in (?!__|mem|str|malloc|free|realloc|calloc)(\S+) (\S+)", err[m.start():])
        found.add(f"memory {m[1]}" + (f" {f[1]} {f[2].split('/')[-1]}" if f else ""))
    m = re.search(r"(\w+): Assertion [`'].*' failed", err)
    if m:
        found.add(f"assert {m[1]}")
    if status == "timeout":
        found.add(f"no end after {LIMIT_S} s")
    elif not found and (status == 99 or status < 0):
        found.add(f"exit status {status}")
    return found


def one(job):
    kind, seed, src = job
    rng = random.Random(f"{kind}{seed}")
    top, found = tempfile.mkdtemp(dir="/tmp"), set()
    work, dash = f"{top}/state", f"{top}/dash"
    os.mkdir(work)
    os.mkdir(dash)
    name = rng.choice(sorted(STREAMS))
    with open(f"{src}/{name}.{kind}", "rb") as f:
        data, what = damage(f.read(), rng, kind)
    with open(f"{work}/in.{kind}", "wb") as f:
        f.write(data)
    shutil.copy(f"{REC}/program.opt", work)
    ends = collections.Counter()

    def step(label, cmd, stdin=None):
        status, err = run(cmd, work, stdin)
        ends[f"{label} {status}"] += 1
        bad = faults(status, err)
        if bad:
            with open(f"{OUT}/{kind}-{seed}-{label.replace(' ', '-')}.log", "w") as f:
                f.write(err[:200000])
        found.update(f"{label}: {b}" for b in bad)

    if kind == "ts":
        step("ffmpeg", ffmpeg_command(STREAMS[name][0], "in.ts", "in.mp4"))
    first, second, end = gpac_commands()
    if os.path.exists(f"{work}/in.mp4") and os.path.getsize(f"{work}/in.mp4"):
        step("gpac", first, f"{work}/in.mp4")
        step("gpac return", second, f"{src}/{name}.mp4")
        inits = [f"{dash}/run0002-init-stream{i}.mp4" for i in range(3)]
        if all(os.path.exists(i) for i in inits):
            for i in inits:
                shutil.copy(i, work)
            step("gpac end", end)
            with open(f"{dash}/live.mpd", encoding="utf-8") as f:
                ends["show ended" if 'type="static"' in f.read() else "show not ended"] += 1
        else:
            found.add("gpac return: no init segments")
    if found:
        with open(f"{OUT}/{kind}-{seed}.{kind}", "wb") as f:
            f.write(data)
    shutil.rmtree(top)
    return seed, kind, what, ends, found


def main():
    first, n_ts, n_mp4 = (int(a) for a in sys.argv[1:4])
    subprocess.run(["bash", "/memcheck/record.sh", REC], check=True, env=ENV)
    shutil.copy("/var/lib/earshot/program.opt", REC)
    src = tempfile.mkdtemp(dir="/tmp")
    make_streams(src)
    jobs = [("ts", first + i, src) for i in range(n_ts)] + [("mp4", first + i, src) for i in range(n_mp4)]
    ends, kinds, tally = collections.Counter(), collections.Counter(), collections.defaultdict(list)
    with concurrent.futures.ThreadPoolExecutor(int(os.environ.get("JOBS") or os.cpu_count())) as pool:
        for seed, kind, what, e, found in pool.map(one, jobs):
            ends.update(e)
            kinds[f"{kind} {what}"] += 1
            for f in found:
                tally[f].append(f"{kind} {seed}")
    print(f"{n_ts} damaged MPEG-TS and {n_mp4} damaged MP4 inputs from seed {first}")
    print("damage:", ", ".join(f"{k} {v}" for k, v in sorted(kinds.items())))
    print("exit status:", ", ".join(f"{k}: {v}" for k, v in sorted(ends.items())))
    if not ends["show ended"]:
        sys.exit("FAIL: no input was packaged to the end, so nothing was checked")
    new = 0
    for fault, seeds in sorted(tally.items(), key=lambda x: -len(x[1])):
        why = next((v for k, v in KNOWN.items() if k in fault), None)
        new += why is None
        print("KNOWN" if why else "FAULT", len(seeds), "x", fault, "| seeds:", ", ".join(seeds[:5]), f"| {why}" if why else "")
    print(f"FAIL: {new} new kinds of fault" if new else "PASS")
    sys.exit(1 if new else 0)


if __name__ == "__main__":
    main()
