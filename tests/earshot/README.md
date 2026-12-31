# Tests of the earshot image

All four need docker and an earshot image, `ambi-box-earshot:local` unless you name another, and CI runs them on the image it has just built ([.github/workflows/build.yml](../../.github/workflows/build.yml)).

## A restarted container

Under `PACKAGER=gpac` earshot keeps the running show in a state file, which holds the show's start time. A restart of the container, for example after a reboot of the host, begins a new show, so that file must be gone by then. If it stays, the next show carries the old start time and players ask for segments that do not exist.

```bash
tests/earshot/test_restart_state.sh [image]
```

It starts the container with the capabilities [docker-compose.yml](../../docker-compose.yml) gives it, because the fault it guards against appears only with those, leaves a state behind, restarts the container, and checks that the state is gone and that nginx's user can write a new one. It takes a few seconds.

## A still, silent stream

A still picture with silence is very little data. GPAC must package it as it arrives, but as released it waits for 5000 bytes at a time when it reads from standard input, and players get no segments for many seconds. Earshot carries a patch for GPAC that ends the wait (`13-stdin-non-blocking.patch`).

```bash
tests/earshot/test_sparse_input.sh [image]
```

It runs the image's own `dash-package.sh` on 16 seconds of a still picture with first-order silence and counts the segments that are there after 14 seconds. It takes about 20 seconds.

## A picture that begins after the sound

An encoder rarely starts picture and sound at the same moment, and players put each track where its segments say it begins. As released, GPAC loses the distance: it takes the start of the picture for the start of the show, and the picture plays early by that much. Earshot carries a patch for GPAC that keeps it (`19-period-start-skipped-samples.patch`).

```bash
tests/earshot/test_start_offset.sh [image]
```

It packages four streams whose picture begins 0, 33, 300 and 2000 ms after the sound, and compares the manifest and the first segments with that. It needs python3 as well and takes a few seconds.

## The parts of GPAC

GPAC reads and writes many formats the packager never uses. The image's build leaves them out, so a fault in one of them is not in the image either. The build stops on a feature name GPAC does not know, but a new GPAC version can bring a part that `--disable-all` does not cover, and this test finds it.

```bash
tests/earshot/test_gpac_parts.sh [image]
```

It compares the parts `gpac` lists with the nine expected ones. It takes about a second.
