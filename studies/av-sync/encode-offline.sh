#!/bin/bash
# encode-offline.sh <src.flv> <out.mp4> <movflags>: run earshot's own encode line (16-channel Opus programme at
# 96 kb/s per channel, the silent AAC keep-alive, video copied) on a file instead of a live stream, with the
# given -movflags, so what the encoder writes can be read on its own, before any packager.
#
# The live encode writes fragmented MP4 into the GPAC packager's FIFO. With +frag_keyframe+empty_moov the moov is
# written before any sample, without edit lists, and both the Opus pre-skip and the video's composition delay are
# lost; +delay_moov writes it after the first fragment, with them. IMG picks the earshot image.
set -eu
in=$(cd "$(dirname "$1")" && pwd)/$(basename "$1"); out=$(cd "$(dirname "$2")" && pwd)/$(basename "$2")
docker run --rm -v "$(dirname "$in"):/i:ro" -v "$(dirname "$out"):/o" --entrypoint ffmpeg "${IMG:-ambi-box-earshot:periods}" \
  -hide_banner -loglevel error -y -analyzeduration 10M -i "/i/$(basename "$in")" \
  -f lavfi -i anullsrc=r=48000:cl=stereo -map 0:v:0 -map 0:a:0 -map 1:a:0 -strict -2 \
  -c:a:0 libopus -mapping_family:a:0 2 -b:a:0 384k -shortest -c:v copy -c:a:1 aac -b:a:1 8k -ac:a:1 2 \
  -f mp4 -movflags "$3" "/o/$(basename "$out")"
