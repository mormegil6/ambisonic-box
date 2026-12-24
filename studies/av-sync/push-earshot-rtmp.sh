#!/bin/bash
# push-earshot-rtmp.sh <out dir> [x264 options]: start a standalone earshot container writing DASH into <out dir>,
# push 25 s of flash and beep straight into its RTMP input, stop it, and print each init segment's edit lists.
#
# No rtmp-ingest and no telemetry: this isolates earshot's transcode and packager. IMG picks the earshot image
# (default the local build ambi-box-earshot:periods), PACKAGER the packager (ffmpeg or gpac). EXTRA_ARGS is passed to
# docker run, for example to mount a changed rtmp-transcode.sh over the image's. Pass -bf 0 for no B-frames.
set -u
mkdir -p "$1"; D=$(cd "$1" && pwd); shift; chmod 777 "$D"
IMG=${IMG:-ambi-box-earshot:periods}
docker network create avsyncnet >/dev/null 2>&1
# shellcheck disable=SC2086
docker run -d --rm --name avsync-earshot --network avsyncnet \
  -e HTTP_PORT=80 -e HTTPS_PORT=443 -e RTMP_PORT=1935 -e SSL_ENABLED=false -e RTMP_AUTH_TOKEN= \
  -e RTMP_AUTH_URL=http://127.0.0.1:80/auth -e DASH_NAME=hoast_demo -e DASH_SPD=30 -e LOUDNESS_METER=0 \
  -e SRT_DIRECT_LISTENERS=0 -e PACKAGER="${PACKAGER:-ffmpeg}" \
  -e "FFMPEG_FLAGS=-window_size 100 -seg_duration 2 -max_muxing_queue_size 1000 -c:v copy -dash_segment_type mp4" \
  -v "$D":/opt/data/dash ${EXTRA_ARGS:-} "$IMG" >/dev/null
sleep 6
docker run --rm --network avsyncnet --entrypoint ffmpeg "$IMG" -hide_banner -loglevel error -re \
  -f lavfi -i "color=black:size=640x320:rate=30,drawbox=enable='between(mod(t,2),1,1.1)':color=white:t=fill" \
  -f lavfi -i "aevalsrc='if(between(mod(t,2),1,1.1),0.5*sin(2*PI*1000*t),0)':s=48000" \
  -filter_complex "[1:a]asplit=4[a][b][c][d];[a][b][c][d]join=inputs=4:channel_layout=4.0[o]" \
  -map 0:v -map "[o]" -c:v libx264 -preset veryfast -pix_fmt yuv420p -b:v 2M -g 60 -keyint_min 60 "$@" \
  -c:a aac -b:a 256k -ar 48000 -t 25 -f flv rtmp://avsync-earshot:1935/live/hoast_demo
sleep 3
docker stop avsync-earshot >/dev/null
for i in "$D"/*init-stream*.m4s "$D"/*init-stream*.mp4; do
  [ -e "$i" ] || continue
  echo "$(basename "$i"): $(MP4Box -diso "$i" -out /dev/stdout 2>/dev/null | grep -oE '<EditListEntry [^>]*' | tr '\n' ' ')"
done
