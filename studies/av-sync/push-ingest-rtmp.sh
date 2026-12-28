#!/bin/bash
# push-ingest-rtmp.sh <out dir> [x264 options]: push 25 s of flash and beep to a running stack's rtmp-ingest as
# the owner, the way OBS Music Edition does, and copy the DASH output of that run to <out dir>.
#
# Runs from the repository root of a stack that is up (docker compose). The owner key is read from .env and
# handed to the container in its environment, so it is not on any command line, and ffmpeg's messages are
# printed with the key masked. Nothing else may be publishing as the owner. The sender is earshot's ffmpeg encoding the
# same lavfi flash and beep as make-sources.sh: H.264 at 30 fps, -g 60, and the 1 kHz beep on four AAC
# channels (4.0). Pass -bf 0 for a stream without B-frames; libx264 veryfast otherwise writes two.
set -eu -o pipefail
out=$1; shift
cd "$(git rev-parse --show-toplevel)"
key=$(sed -n 's/^RTMP_OWNER_KEY=//p' .env | tail -1)
[ -n "$key" ] || { echo "no RTMP_OWNER_KEY in .env" >&2; exit 2; }
img=$(docker inspect -f '{{.Config.Image}}' "$(docker compose ps -q earshot)")
net=$(docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' "$(docker compose ps -q rtmp-ingest)" | cut -d' ' -f1)
newest_run() { find output -maxdepth 1 -name 'run[0-9]*' | sed -n 's|^output/\(run[0-9]*\).*|\1|p' | sort -u | tail -1; }
before=$(newest_run || true)
AVSYNC_KEY=$key docker run --rm -e AVSYNC_KEY --network "$net" --entrypoint sh "$img" -c \
  'exec ffmpeg "$@" "rtmp://rtmp-ingest:1935/owner/avsync?token=$AVSYNC_KEY"' sh -hide_banner -loglevel error -re \
  -f lavfi -i "color=black:size=640x320:rate=30,drawbox=enable='between(mod(t,2),1,1.1)':color=white:t=fill" \
  -f lavfi -i "aevalsrc='if(between(mod(t,2),1,1.1),0.5*sin(2*PI*1000*t),0)':s=48000" \
  -filter_complex "[1:a]asplit=4[a][b][c][d];[a][b][c][d]join=inputs=4:channel_layout=4.0[o]" \
  -map 0:v -map "[o]" -c:v libx264 -preset veryfast -pix_fmt yuv420p -b:v 2M -g 60 -keyint_min 60 "$@" \
  -c:a aac -b:a 256k -ar 48000 -t 25 -f flv 2>&1 | sed -E 's/(token=)[^ &"]*/\1***/g' >&2
sleep 8
after=$(newest_run || true)
mkdir -p "$out"
if [ -n "$after" ]; then
  [ "$after" != "$before" ] || { echo "no new run in output/ (before $before)" >&2; exit 1; }
  cp output/"$after"-* "$out"/
else
  cp output/init-stream* output/chunk-stream* output/*.mpd "$out"/   # the ffmpeg packager writes no run prefix
fi
echo "$(find "$out" -maxdepth 1 -name '*chunk-stream1*' | wc -l | tr -d ' ') audio segments in $out"
