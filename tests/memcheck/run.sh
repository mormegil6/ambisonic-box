#!/usr/bin/env bash
# Feed damaged streams to earshot's FFmpeg and GPAC built with memory checks.
#
#   tests/memcheck/run.sh [first seed] [MPEG-TS inputs] [MP4 inputs]
#
# Defaults: 1, 200 and 400. The same seed gives the same input, so a fault can
# be repeated. Needs docker; the first run builds both programs, which takes
# 10 to 30 minutes. OUT=<folder> keeps the inputs and logs of the faults
# (default scratch/memcheck-out), IMAGE=<name> uses an image that is there.
set -euo pipefail
cd "$(dirname "$0")/../.."
HERE=$PWD/tests/memcheck
EARSHOT=services/earshot/src
OUT=${OUT:-$PWD/scratch/memcheck-out}
IMAGE=${IMAGE:-}
if [ -z "$IMAGE" ]; then
    IMAGE=ambi-box-memcheck:local
    args=()
    for name in GPAC_COMMIT GPAC_SHA256 FFMPEG_VERSION FFMPEG_SHA256; do
        value=$(sed -nE "s/^(ARG|ENV) ${name}[= ]([0-9a-z.]+).*/\2/p" "$EARSHOT/Dockerfile" | head -n 1)
        [ -n "$value" ] || { echo "no $name in $EARSHOT/Dockerfile" >&2; exit 1; }
        args+=(--build-arg "$name=$value")
    done
    docker build -t "$IMAGE" -f "$HERE/Dockerfile" "${args[@]}" "$EARSHOT"
fi
flags=$(sed -nE 's/.*FFMPEG_FLAGS=\$\{FFMPEG_FLAGS:-(.*)\}.*/\1/p' docker-compose.yml | head -n 1)
[ -n "$flags" ] || { echo "no FFMPEG_FLAGS default in docker-compose.yml" >&2; exit 1; }
mkdir -p "$OUT"
exec docker run --rm --network none -v "$HERE:/memcheck:ro" -v "$OUT:/out" -e "FFMPEG_FLAGS=$flags" \
    ${JOBS:+-e "JOBS=$JOBS"} "$IMAGE" python3 -I /memcheck/damage.py "${1:-1}" "${2:-200}" "${3:-400}"
