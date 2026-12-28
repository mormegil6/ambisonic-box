#!/bin/bash
# test_sparse_input.sh [image]: under PACKAGER=gpac a sender with very little
# data (a still picture and silence) gets its segments on time.
#
# GPAC reads its input from a pipe on one thread. Without Earshot's patch
# 13-stdin-non-blocking it waits there for 5000 bytes at a time, and nothing is
# packaged until they have come, which takes many seconds at such a low rate.
# This runs the image's own dash-package.sh as nginx, as nginx-rtmp and socat
# do, for 16 seconds of first-order sound, and counts the segments that exist
# while the encoder is still running.
set -u
IMAGE=${1:-ambi-box-earshot:local}
NAME=earshot-sparse-test-$$
trap 'docker rm -f "$NAME" >/dev/null 2>&1' EXIT

docker run -d --name "$NAME" \
    -e HTTP_PORT=80 -e RTMP_PORT=1935 -e RTMP_AUTH_URL=http://127.0.0.1/auth -e RTMP_AUTH_TOKEN= \
    -e PACKAGER=gpac -e FFMPEG_FLAGS='-c:v copy -seg_duration 2 -window_size 100 -dash_segment_type mp4' \
    "$IMAGE" >/dev/null || { echo "FAIL: the container did not start"; exit 1; }
i=0
until docker exec "$NAME" pidof nginx >/dev/null 2>&1; do
    i=$((i + 1)); [ "$i" -lt 40 ] || { echo "FAIL: nginx is not running"; docker logs --tail 5 "$NAME"; exit 1; }
    sleep 0.5
done

COUNTS=$(docker exec -i -u nginx "$NAME" sh -s <<'IN'
. /usr/local/bin/dash-package.sh
dash_start_packager /opt/data/dash sparse 30 2>/tmp/pack.log || { echo "the packager did not start"; exit 1; }
( sleep 14; for s in 0 1 2; do ls /opt/data/dash | grep -c "chunk-stream$s-"; done | tr '\n' ' ' > /tmp/counts ) &
ffmpeg -hide_banner -loglevel error -nostdin \
    -re -f lavfi -i color=c=0x101010:s=640x320:r=30 -re -f lavfi -i anullsrc=r=48000:cl=4.0 -re -f lavfi -i anullsrc=r=48000:cl=stereo \
    -t 16 -map 0:v -map 1:a -map 2:a -c:v libx264 -preset ultrafast -tune zerolatency -pix_fmt yuv420p -g 60 \
    -c:a:0 libopus -mapping_family:a:0 2 -b:a:0 384k -c:a:1 aac -b:a:1 8k -strict -2 \
    -f mp4 -movflags +frag_keyframe+delay_moov+default_base_moof pipe:1 >"$DASH_FIFO" 2>/tmp/ff.log
wait
cat /tmp/counts
IN
)
# shellcheck disable=SC2086
set -- $COUNTS
for n in "${1:-0}" "${2:-0}" "${3:-0}"; do
    case $n in ''|*[!0-9]*) n=0 ;; esac
    if [ "$n" -lt 4 ]; then
        echo "FAIL: 14 s into the stream the picture, the sound and the keep-alive have ${COUNTS:-no} segments; at least 4 each were due"
        docker exec "$NAME" sh -c 'tail -n 3 /tmp/pack.log /tmp/ff.log' 2>/dev/null
        exit 1
    fi
done
echo "PASS: 14 s into a still, silent stream the picture, the sound and the keep-alive have $COUNTS segments"
