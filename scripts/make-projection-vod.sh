#!/usr/bin/env bash
# Build the four projection clips of the on-demand page (/vod/?clip=projection-<value>)
# from the projection test clips: each picture with the 16-channel sound that
# follows the ring, looped to 2 min, encoded into both ladders and packaged as
# DASH under content/vod/dash/projection-<value>/.
#
# The inputs are the files scripts/make-projection-clips.py writes, which are
# also on the vod-clips release (docs/PROJECTION-TEST-CLIPS.md):
#   <value>_<WxH>_video-only.mp4                 one per value
#   projection-audio_16ch_follows-the-ring.wav   the same sound for all four
# Both are exactly 24 s (720 frames at 30 fps, 1152000 samples at 48 kHz), which
# is what lets encode-vod-ladder.sh loop the picture and the sound in separate
# runs without them drifting apart.
#
# Writes, for each value (all under content/, which is gitignored):
#   content/vod/masters/projection-<value>_16ch.mov   the picture and the sound in one file
#   content/vod/ladder-projection-<value>/            the AV1 and H.264 ladders
#   content/vod/dash/projection-<value>/              the packaged clip
#
# Needs ffmpeg with libsvtav1, libx264 and libopus, and the patched Shaka image
# (docker compose --profile tools build shaka), as package-vod-dash.sh says.
#
# Usage: scripts/make-projection-vod.sh [--in DIR] [VALUE ...]
#   --in DIR   where the test clips are (default content/vod/masters)
#   VALUE      360-2d, 360-3d, 180-2d or 180-3d (default all four)
set -euo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
IN="$REPO/content/vod/masters"
if [ "${1:-}" = "--in" ]; then IN="$(cd "${2:?--in needs a directory}" && pwd)"; shift 2; fi
VALUES="${*:-360-2d 360-3d 180-2d 180-3d}"
VOD="$REPO/content/vod"
SOUND="$IN/projection-audio_16ch_follows-the-ring.wav"
LOOP_S=120

[ -f "$SOUND" ] || { echo "missing $SOUND (scripts/make-projection-clips.py, or the vod-clips release)" >&2; exit 1; }
mkdir -p "$VOD/masters" "$VOD/dash"

for v in $VALUES; do
  case "$v" in 360-2d|360-3d|180-2d|180-3d) ;; *) echo "unknown value $v (360-2d, 360-3d, 180-2d or 180-3d)" >&2; exit 1 ;; esac
  pic=""
  for f in "$IN/${v}"_*_video-only.mp4; do [ -e "$f" ] && pic="$f"; done
  [ -n "$pic" ] || { echo "missing $IN/${v}_<WxH>_video-only.mp4" >&2; exit 1; }
  clip="projection-$v"
  master="$VOD/masters/${clip}_16ch.mov"
  ladder="$VOD/ladder-$clip"
  echo "=== $clip from ${pic##*/}"
  # One file with both, because encode-vod-ladder.sh reads the picture and the
  # sound from the same master. Stream copy: nothing is re-encoded here.
  ffmpeg -y -hide_banner -loglevel error -i "$pic" -i "$SOUND" \
    -map 0:v:0 -map 1:a:0 -c copy "$master"
  rm -rf "$ladder"
  CODEC=av1  "$REPO/scripts/encode-vod-ladder.sh" "$master" "$ladder" "" "" "$LOOP_S"
  CODEC=h264 "$REPO/scripts/encode-vod-ladder.sh" "$master" "$ladder" "" "" "$LOOP_S"
  rm -rf "$VOD/dash/$clip"
  "$REPO/scripts/package-vod-dash.sh" "$ladder" "$VOD/dash/$clip" "$clip"
done
