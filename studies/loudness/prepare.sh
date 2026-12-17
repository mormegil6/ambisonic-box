#!/usr/bin/env bash
# The fifteen measured items, into in/ (16-channel ACN/SN3D, 48 kHz):
#   music-*      the five 30 s excerpts of the codec studies, studies/opus-compression/work/<name>_ref.wav
#                (made by that study's own scripts; Zylia ZM-1 concerts and an outdoor VR shoot)
#   earshot-loop Earshot's test loop, content/vod-sources/directions-bed_16ch.wav, resampled from 44.1 kHz
#   probe-*      nine pink-noise probes made by loud.py: one plane wave from eight directions, and a diffuse field
# and items.tsv, which pairs each input with its binaural render in bin/ (made by render.mjs).
#   ./prepare.sh      (needs ffmpeg and Python with numpy, scipy, soundfile)
set -euo pipefail
cd "$(dirname "$0")"; ROOT=../..; PY=${PYTHON:-python3}
mkdir -p in
for x in carnival deusexmachina orchestra piano quarry; do
  src=$ROOT/studies/opus-compression/work/${x}_ref.wav
  [ -f "$src" ] || { echo "missing $src: run the opus-compression study's preparation first" >&2; exit 1; }
  cp "$src" "in/music-$x.wav"
done
ffmpeg -v error -y -i "$ROOT/content/vod-sources/directions-bed_16ch.wav" -ar 48000 -c:a pcm_f32le in/earshot-loop.wav
"$PY" loud.py probes in
: > items.tsv
for f in in/*.wav; do n=$(basename "$f" .wav); printf '%s\t%s\t%s\n' "$n" "$f" "bin/$n.wav" >> items.tsv; done
echo "$(ls in | wc -l | tr -d ' ') items in in/"
