#!/bin/bash
# make-sources.sh <data dir>: write the flash and beep files the study pushes, and check each reads 0 ms.
#
# Every file has a one-frame-long white flash and a 1 kHz beep that start together every 2 s on a black picture.
#   out-src/src-bf{0,2}.flv  12 s, 640x320 at 30 fps H.264 (-g 60, with no or two B-frames) and the beep on four
#                            AAC channels (4.0): what the RTMP pushes send, as a file
#   srt/fb-bf{0,2}.ts        40 s, 1280x720 at 30 fps H.264 and four 4.0 AAC tracks (16 channels in all), the shape a
#                            16-channel OBS send has: what push-srt.sh sends
#   obs/flashbeep.mov        120 s, 2048x1024 at 30 fps H.264 without B-frames and stereo PCM: what OBS's Media Source plays
# Encoded with the ffmpeg in earshot's image (IMG, default the local stack's earshot image), so the AAC encoder is the
# one the stack runs; the .mov needs only a stock ffmpeg and uses the host's.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$1"; d=$(cd "$1" && pwd); mkdir -p "$d/out-src" "$d/srt" "$d/obs"
IMG=${IMG:-ambi-box-earshot:periods}
V="color=black:size=%s:rate=30,drawbox=enable='between(mod(t,2),1,1.1)':color=white:t=fill"
A="aevalsrc='if(between(mod(t,2),1,1.1),0.5*sin(2*PI*1000*t),0)':s=48000"
for b in 0 2; do
  docker run --rm -v "$d/out-src:/o" --entrypoint ffmpeg "$IMG" -hide_banner -loglevel error -y \
    -f lavfi -i "$(printf "$V" 640x320)" -f lavfi -i "$A" \
    -filter_complex "[1:a]asplit=4[a][b][c][d];[a][b][c][d]join=inputs=4:channel_layout=4.0[o]" \
    -map 0:v -map "[o]" -c:v libx264 -preset veryfast -pix_fmt yuv420p -b:v 2M -g 60 -keyint_min 60 -bf $b \
    -c:a aac -b:a 256k -ar 48000 -t 12 -f flv /o/src-bf$b.flv
  m=""; t=""
  for i in 0 1 2 3; do
    m="${m}[a$((4*i))][a$((4*i+1))][a$((4*i+2))][a$((4*i+3))]amerge=inputs=4,pan=4.0|c0=c0|c1=c1|c2=c2|c3=c3[t$i];"
    t="$t -map [t$i]"
  done
  # shellcheck disable=SC2086
  docker run --rm -v "$d/srt:/o" --entrypoint ffmpeg "$IMG" -hide_banner -loglevel error -y \
    -f lavfi -i "$(printf "$V" 1280x720)" -f lavfi -i "$A" \
    -filter_complex "[1:a]asplit=16$(for i in $(seq 0 15); do printf '[a%d]' $i; done);${m%;}" \
    -map 0:v $t -c:v libx264 -preset veryfast -pix_fmt yuv420p -g 60 -keyint_min 60 -bf $b \
    -c:a aac -b:a 384k -t 40 -f mpegts /o/fb-bf$b.ts
done
ffmpeg -v error -y -f lavfi -i "$(printf "$V" 2048x1024)" \
  -f lavfi -i "aevalsrc='if(between(mod(t,2),1,1.1),0.5*sin(2*PI*1000*t),0)|if(between(mod(t,2),1,1.1),0.5*sin(2*PI*1000*t),0)':s=48000" \
  -c:v libx264 -preset veryfast -pix_fmt yuv420p -g 30 -bf 0 -c:a pcm_s16le -t 120 "$d/obs/flashbeep.mov"
for f in out-src/src-bf0.flv out-src/src-bf2.flv srt/fb-bf0.ts srt/fb-bf2.ts obs/flashbeep.mov; do
  printf '%-22s ' "$f"; (cd "$d" && python3 "$here/measure.py" file "$f")
done
