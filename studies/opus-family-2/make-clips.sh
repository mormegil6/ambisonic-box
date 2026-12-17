#!/usr/bin/env bash
# The test clips: 6 s at 48 kHz, channel c a sine at 200 + 100 c Hz, libopus at 96 kb/s per channel, 2 s fMP4 DASH
# segments (init.m4s, chunk-00001.m4s ...), in clips/<name>/:
#   f2-16, f255-16   16 channels (third order), Opus channel mapping family 2 and 255
#   f2-4,  f255-4     4 channels (first order), the same
#   f0-2              2 channels, family 0, the control
# Needs ffmpeg with libopus (measured with 9.1).   ./make-clips.sh
set -euo pipefail
cd "$(dirname "$0")"
make() { # name channels family layout
  local name=$1 n=$2 fam=$3 layout=$4 expr="" c
  for ((c = 0; c < n; c++)); do expr+="${expr:+|}0.25*sin(2*PI*$((200 + 100 * c))*t)"; done
  rm -rf "clips/$name"; mkdir -p "clips/$name"
  ffmpeg -v error -y -f lavfi -i "aevalsrc=${expr}:s=48000:d=6:c=${layout}" \
    -c:a libopus -b:a "$((96 * n))k" -mapping_family "$fam" \
    -f dash -dash_segment_type mp4 -seg_duration 2 -use_template 1 -use_timeline 1 \
    -init_seg_name init.m4s -media_seg_name 'chunk-$Number%05d$.m4s' "clips/$name/m.mpd"
  echo "$name: $(ls "clips/$name" | wc -l | tr -d ' ') files"
}
make f2-16 16 2 'ambisonic 3'
make f255-16 16 255 'ambisonic 3'
make f2-4 4 2 'ambisonic 1'
make f255-4 4 255 'ambisonic 1'
make f0-2 2 0 stereo
