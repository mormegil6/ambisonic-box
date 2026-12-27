# A restarted earshot container

Under `PACKAGER=gpac` earshot keeps the running show in a state file, which holds the show's start time. A restart of the container, for example after a reboot of the host, begins a new show, so that file must be gone by then. If it stays, the next show carries the old start time and players ask for segments that do not exist.

```bash
tests/earshot/test_restart_state.sh [image]
```

It needs docker and an earshot image, `ambi-box-earshot:local` unless you name another. It starts the container with the capabilities [docker-compose.yml](../../docker-compose.yml) gives it, because the fault it guards against appears only with those, leaves a state behind, restarts the container, and checks that the state is gone and that nginx's user can write a new one. It takes a few seconds.

CI runs it on the image it has just built ([.github/workflows/build.yml](../../.github/workflows/build.yml)).
