#!/usr/bin/env bash
# Builds the DASH clip the player-audio tests play: 16-channel Opus (mapping
# family 255, 96 kb/s per channel, 20 ms frames, 2 s segments, fMP4), the shape
# earshot sends, beside a tiny H.264 video set, because the player reads the
# audio and video sets as a pair from the manifest.
#
# Channel c carries a sine at 200 + 100*c Hz, gated on for 0.45 s of every
# 0.75 s. With 2 s segments that puts some segment boundaries in the middle of
# a tone and some in silence just before an onset, the two places where a
# decoder started cold mid-stream goes wrong: a dip under continuous sound, a
# thud after silence.
#
# Usage: tests/player-audio/make-fixture.sh <out-dir> [timeline|duration] [seconds]
#   timeline  SegmentTimeline addressing (what earshot and the VOD clips use)
#   duration  @duration addressing (the other path the player supports)
set -euo pipefail
out="${1:?usage: make-fixture.sh <out-dir> [timeline|duration] [seconds]}"
mode="${2:-timeline}"
secs="${3:-30}"
case "$mode" in
    timeline) tl=1 ;;
    duration) tl=0 ;;
    *) echo "mode must be timeline or duration" >&2; exit 2 ;;
esac
exprs=""
for c in $(seq 0 15); do
    f=$((200 + 100 * c))
    e="0.3*sin(2*PI*${f}*t)*gt(mod(t+0.01*${c},0.75),0.3)"
    exprs="${exprs:+${exprs}|}${e}"
done
rm -rf "$out"; mkdir -p "$out"
ffmpeg -hide_banner -loglevel error -nostdin \
    -f lavfi -i "aevalsrc=exprs='${exprs}':s=48000:d=${secs}" \
    -f lavfi -i "color=c=gray:s=64x32:r=25:d=${secs}" \
    -map 1:v -map 0:a \
    -c:v libx264 -preset ultrafast -g 50 -keyint_min 50 -sc_threshold 0 -pix_fmt yuv420p \
    -c:a libopus -b:a 1536k -mapping_family 255 -frame_duration 20 \
    -f dash -seg_duration 2 -use_timeline "$tl" -use_template 1 -dash_segment_type mp4 \
    -init_seg_name 'init-stream$RepresentationID$.m4s' \
    -media_seg_name 'chunk-stream$RepresentationID$-$Number%05d$.m4s' \
    "$out/manifest.mpd"
