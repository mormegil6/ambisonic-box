#!/usr/bin/env bash
# Reproducible CRF sweep for choosing a delivery CRF.
#
# Encodes one segment of a source at a list of CRF values and reports the
# resulting video bitrate + size, plus the delivery bitrate once the 16-channel
# Opus programme (1536 kbit/s, 96 per channel, mapping_family 255, as earshot
# encodes it) is added. This regenerates the data behind the finding that
# perceived quality is capture-bound, not bitrate-bound, so the raw encodes
# never need to be kept: run it, read the table, record the conclusion,
# delete the out-dir.
#
# Perceptual assessment is manual and in the target player, in the viewport (a
# viewer sees ~1/8 of the equirect frame magnified) - not a VMAF number. The
# capture-bound quality finding was "no perceptible difference across CRF 21-27; the limiting
# artefacts are stitching seams and sensor noise, which no bitrate removes".
# That judgement was made by a single observer, so it is an informal
# assessment in the sense of ITU-R BT.500-15 section 2.5.1, which asks for at
# least 15 observers in a formal one.
#
# Usage: scripts/crf-sweep.sh <source> [out-dir] [crf-list] [encoder] [scale] [seconds] [start]
#   defaults: out=./crf-sweep  crf="21 23 25 27"  encoder=libx264
#             scale=4096:2048   seconds=60         start=0
#   examples:
#     scripts/crf-sweep.sh concert_master.mp4                       # capture-bound quality repro (x264, 4K)
#     scripts/crf-sweep.sh master.webm ./sweep "26 30 34" libsvtav1 7680:3840 30 65
set -euo pipefail

SRC="${1:?usage: crf-sweep.sh <source> [out-dir] [crf-list] [encoder] [scale] [seconds] [start]}"
OUT="${2:-./crf-sweep}"
CRFS="${3:-21 23 25 27}"
ENC="${4:-libx264}"
SCALE="${5:-4096:2048}"
SECS="${6:-60}"
SS="${7:-0}"
OPUS_KBPS=1536                 # 16-ch Opus at 96 kbit/s per channel, mapping_family 255, as earshot encodes it

case "$ENC" in
  libx264|libx265) PRESET="-preset medium" ;;
  libsvtav1)       PRESET="-preset 6" ;;
  *)               PRESET="" ;;
esac

filesize() { stat -f%z "$1" 2>/dev/null || stat -c%s "$1"; }

mkdir -p "$OUT"
echo "source=$SRC  encoder=$ENC $PRESET  scale=$SCALE  segment=${SECS}s @ ${SS}s"
printf "%-5s  %-9s  %-13s  %s\n" "CRF" "size" "video kbit/s" "delivery (+16ch Opus ${OPUS_KBPS}k)"
printf -- "-----  ---------  -------------  ------------------------------\n"
for crf in $CRFS; do
  f="$OUT/crf${crf}.mp4"
  ffmpeg -y -hide_banner -loglevel error -ss "$SS" -i "$SRC" -t "$SECS" \
    -vf "scale=${SCALE}:flags=lanczos" -an \
    -c:v "$ENC" $PRESET -crf "$crf" "$f"
  bytes=$(filesize "$f")
  kbps=$(awk "BEGIN{printf \"%d\", $bytes*8/1000/$SECS}")
  deliv=$(( kbps + OPUS_KBPS ))
  printf "%-5s  %-9s  %-13s  ~%s kbit/s\n" "$crf" "$(du -h "$f" | cut -f1)" "$kbps" "$deliv"
done
echo
echo "Assess perceptually in the player, in the viewport. Then record the finding"
echo "in the publication notes and delete $OUT/ - the numbers, not the files, are the artefact."
