#!/usr/bin/env bash
# Headphones minus W by ambisonic order, on the six recordings in in/ (from prepare.sh): each cut to its first 4, 9
# and 16 channels, rendered by scripts/binaural-peak.sh (the player's decoder, facing front, BS.1770 loudness of the
# stereo render), against ffmpeg's ebur128 on W (channel 0) alone. Writes order-offsets.txt.
#   ./order-offsets.sh
set -euo pipefail
cd "$(dirname "$0")"; ROOT=../..; export LC_ALL=C
lufs() { ffmpeg -nostats -hide_banner -i "$1" -af "$2ebur128" -f null - 2>&1 | sed -n 's/^ *I: *\(-*[0-9.][0-9.]*\) LUFS$/\1/p' | tail -1; }
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
{
  echo "# headphone (binaural-peak.sh model, facing front) minus W, LU; six recordings truncated to order 1, 2, 3"
  printf 'item\tW\to1_bin\to1_off\to2_bin\to2_off\to3_bin\to3_off\to1_peak\to2_peak\to3_peak\n'
  for f in in/earshot-loop.wav in/music-*.wav; do
    n=$(basename "$f" .wav); w=$(lufs "$f" "pan=mono|c0=c0,"); row="$n\t$w"; peaks=""
    for ch in 4 9 16; do
      map=$(seq 0 $((ch - 1)) | sed 's/.*/c&=c&/' | paste -sd'|' -)
      if [ "$ch" = 16 ]; then cp "$f" "$tmp/cut.wav"   # the whole third-order file (swr cannot pan to a 16-ch ambisonic layout)
      else ffmpeg -v error -y -i "$f" -af "pan=ambisonic $(( ch == 4 ? 1 : 2 ))|$map" -c:a pcm_f32le "$tmp/cut.wav"; fi
      out=$("$ROOT/scripts/binaural-peak.sh" "$tmp/cut.wav" || true)
      bin=$(printf '%s\n' "$out" | sed -n 's/^loudness: *\(-*[0-9.]*\) LUFS.*/\1/p')
      pk=$(printf '%s\n' "$out" | sed -n 's/^worst: *\(-*[0-9.]*\) dBFS.*/\1/p')
      row="$row\t$bin\t$(awk -v b="$bin" -v w="$w" 'BEGIN { printf "%.1f", b - w }')"; peaks="$peaks\t$pk"
    done
    printf "$row$peaks\n"
  done
} > order-offsets.txt
cat order-offsets.txt
