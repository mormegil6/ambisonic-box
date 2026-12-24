#!/bin/bash
# push-srt.sh <file.ts> <out dir>: push an MPEG-TS file in real time to a running stack's SRT gateway as a guest,
# the route stock OBS takes, and copy the DASH output of that run to <out dir>.
#
# Runs from the repository root of a stack that is up. The gateway remuxes the stream straight into earshot
# (GUEST_SRT_DIRECT=1, the default). make-sources.sh writes the srt/fb-bf{0,2}.ts this study pushed.
set -eu
src=$(cd "$(dirname "$1")" && pwd)/$(basename "$1"); out=$2
cd "$(git rev-parse --show-toplevel)"
img=$(docker inspect -f '{{.Config.Image}}' "$(docker compose ps -q srt-gateway)")
net=$(docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' "$(docker compose ps -q srt-gateway)" | cut -d' ' -f1)
before=$(ls output | grep -o '^run[0-9]*' | sort -u | tail -1 || true)
docker run --rm --network "$net" -v "$(dirname "$src"):/w:ro" --entrypoint ffmpeg "$img" -hide_banner -loglevel error \
  -re -i "/w/$(basename "$src")" -map 0 -c copy -f mpegts "srt://srt-gateway:8890?mode=caller&streamid=avsync&latency=2000000"
sleep 10
after=$(ls output | grep -o '^run[0-9]*' | sort -u | tail -1 || true)
mkdir -p "$out"
if [ -n "$after" ]; then
  [ "$after" != "$before" ] || { echo "no new run in output/ (before $before)" >&2; exit 1; }
  cp output/"$after"-* "$out"/
else
  cp output/* "$out"/   # the ffmpeg packager writes no run prefix
fi
echo "$(ls "$out" | grep -c 'chunk-stream1') audio segments in $out"
