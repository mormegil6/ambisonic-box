#!/bin/bash
# obs-run-mac.sh <out dir>: one OBS push on macOS and the DASH output of that run copied to <out dir>.
#
# OBS must have a profile and a scene collection named avsync-test (PROFILE and COLLECTION override the names):
# the profile streams to the stack's SRT gateway, the collection holds one scene with a Media Source playing
# flashbeep.mov from make-sources.sh. OBS is started with --startstreaming, quit after 50 s, and the newest run in
# output/ (the GPAC packager names each run's files runNNNN-) is copied.
set -eu
out=$1
cd "$(git rev-parse --show-toplevel)"
newest_run() { find output -maxdepth 1 -name 'run[0-9]*' | sed -n 's|^output/\(run[0-9]*\).*|\1|p' | sort -u | tail -1; }
before=$(newest_run || true)
open -n -a OBS --args --profile "${PROFILE:-avsync-test}" --collection "${COLLECTION:-avsync-test}" \
  --startstreaming --disable-shutdown-check --minimize-to-tray
sleep 50
osascript -e 'quit app "OBS"'
sleep 12
if pgrep -x OBS >/dev/null; then echo "OBS is still running" >&2; fi
after=$(newest_run || true)
[ -n "$after" ] && [ "$after" != "$before" ] || { echo "no new run in output/ (before $before)" >&2; exit 1; }
mkdir -p "$out"; cp output/"$after"-* "$out"/
echo "$(find "$out" -maxdepth 1 -name '*chunk-stream1*' | wc -l | tr -d ' ') audio segments in $out"
