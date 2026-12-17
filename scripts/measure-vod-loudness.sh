#!/usr/bin/env bash
# Measures an on-demand clip's loudness for the player's loudness
# normalisation (docs/LOUDNESS.md) and writes it as loudness.json, which the
# player fetches from beside the clip's manifest.
#
#   lufs       the clip as the player plays it on headphones, facing front:
#              HOAST360's binaural render, measured as stereo under
#              BS.1770-5 (scripts/binaural-peak.sh)
#   peak_dbfs  the loudest sample of that render over eight headings; the
#              player raises a quiet clip only until this reaches -1 dBFS
#   w_lufs     the W channel alone, the figure a live programme is measured by
#   order      the ambisonic order
#
# Usage: scripts/measure-vod-loudness.sh AUDIO OUT_JSON
#   AUDIO: the clip's ambisonic audio, e.g. content/vod/ladder-<clip>/audio_16ch.webm
# scripts/package-vod-dash.sh runs it on every package.
set -euo pipefail
export LC_ALL=C
[ $# -eq 2 ] || { echo "usage: scripts/measure-vod-loudness.sh AUDIO OUT_JSON" >&2; exit 2; }
AUDIO=$1 OUT=$2
# binaural-peak.sh exits 1 when the clip clips on headphones; that is a
# finding to report, not a reason to stop measuring
rc=0
res=$("$(dirname "$0")/binaural-peak.sh" "$AUDIO") || rc=$?
[ "$rc" -le 1 ] || exit "$rc"
printf '%s\n' "$res"
lufs=$(printf '%s\n' "$res" | sed -n 's/^loudness: *\(-*[0-9.][0-9.]*\) LUFS.*/\1/p')
peak=$(printf '%s\n' "$res" | sed -n 's/^worst: *\(-*[0-9.][0-9.]*\) dBFS on headphones (order \([0-9]\)).*/\1 \2/p')
w=$(ffmpeg -nostdin -hide_banner -nostats -i "$AUDIO" -map 0:a:0 -af 'pan=mono|c0=c0,ebur128' -f null - 2>&1 \
    | sed -n 's/^ *I: *\(-*[0-9.][0-9.]*\) LUFS$/\1/p' | tail -1)
[ -n "$lufs" ] && [ -n "$peak" ] && [ -n "$w" ] || { echo "could not read the measurements" >&2; exit 2; }
set -- $peak
printf '{"lufs": %s, "peak_dbfs": %s, "w_lufs": %s, "order": %s, "measured": "%s"}\n' \
    "$lufs" "$1" "$w" "$2" "$(date -u +%Y-%m-%d)" > "$OUT"
echo "loudness: $OUT"; cat "$OUT"
[ "$rc" -eq 0 ] || echo "WARNING: this clip peaks above 0 dBFS on headphones; the player's limiter will catch it, but re-mastering it lower is the fix" >&2
