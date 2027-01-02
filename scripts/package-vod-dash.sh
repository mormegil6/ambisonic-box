#!/usr/bin/env bash
# Package the ABR ladders (from scripts/encode-vod-ladder.sh) into on-demand
# MPEG-DASH with GPAC, the packager inside the earshot image.
#
# BOTH LADDERS GO INTO ONE MANIFEST: v_*.mp4 is the AV1 ladder, h_*.mp4 the
# H.264 one, each in an AdaptationSet of its own. That is the whole point. No
# iPhone below an A17 Pro decodes AV1, and dash.js removes an AdaptationSet the
# device cannot decode, so an AV1-only manifest leaves those devices with no
# video track at all. With both present the same filter picks the ladder the
# device can actually play.
#
# Usage: scripts/package-vod-dash.sh <ladder-dir> <dash-out-dir> [mpd-basename]
# The segments go into a folder of their own inside <dash-out-dir>, named after
# the moment of packaging, with the manifest beside it.
#   EARSHOT_IMAGE=<image>   the earshot image to use, v1.7.0 or later (default:
#                           the one docker compose runs here)
set -euo pipefail
LADDER="$(cd "${1:?ladder dir}" && pwd)"
DASHARG="${2:?dash out dir}"
MPD="${3:-vod}.mpd"
REPO="$(cd "$(dirname "$0")/.." && pwd)"
AUDIO="$LADDER/audio_16ch.mp4"
if [ ! -f "$AUDIO" ]; then
    echo "ERROR: no $AUDIO" >&2
    echo "Write it with AUDIO_ONLY=1 scripts/encode-vod-ladder.sh <master> $LADDER, with the frame rate and loop length the ladder was made with. Ladders made before v1.7.5 have the sound as WebM, which GPAC in this image does not read." >&2
    exit 1
fi
IMAGE="${EARSHOT_IMAGE:-$(cd "$REPO" && docker compose config --images earshot | head -n 1)}"
if ! docker run --rm --network none --entrypoint gpac "$IMAGE" -h >/dev/null 2>&1; then
    echo "ERROR: no GPAC in the image '$IMAGE' (or no such image). EARSHOT_IMAGE=<image> picks another; it has to be v1.7.0 or later." >&2
    exit 1
fi
mkdir -p "$DASHARG"
DASH="$(cd "$DASHARG" && pwd)"
# A segment name is never used twice. Browsers keep segments for as long as the
# server's Cache-Control allows, and a package made anew can differ inside under
# the same names: the sound's timescale went from 1000000 (Shaka) to 48000
# (GPAC). A viewer coming back would play a mixture of the two.
RUN="$(date -u +%Y%m%dT%H%M%SZ)"
[ ! -e "$DASH/$RUN" ] || { echo "ERROR: $DASH/$RUN is already there" >&2; exit 1; }

# One AdaptationSet per codec (#ASID): left alone, GPAC puts the AV1 and the
# H.264 rungs in one set, and the capability filter works on whole sets.
args=()
for f in "$LADDER"/v_*.mp4 "$LADDER"/h_*.mp4; do
  [ -e "$f" ] || continue          # h_* is optional; a clip may be AV1 only
  b="$(basename "$f")"; set_id=1
  case "$b" in h_*) set_id=2 ;; esac
  args+=(-i "/ladder/$b:#ASID=$set_id")
done
[ "${#args[@]}" -gt 0 ] || { echo "ERROR: no v_*.mp4 or h_*.mp4 in $LADDER" >&2; exit 1; }
# zxx: the sound has no language of its own to name (ISO 639-2, "no linguistic
# content"), and the manifest has to say something.
args+=(-i "/audio.mp4:#ASID=3:#Language=zxx")

# SEGMENTED, and it has to stay so. Safari cannot let dash.js carry this audio:
# its CapabilitiesFilter drops the 16-channel Opus set, so the player fetches
# and decodes it itself, segment by segment, through the SegmentTemplate. A
# single-file on-demand package has none, and packaged that way the clips
# played nowhere in Safari.
#
# stl (a SegmentTimeline) is needed too. With a fixed @duration the Period came
# out 6.5 ms longer than the video, and dash.js asked for a segment that does
# not exist and stalled at the end.
#
# --user: without it every file lands root-owned in the bind mount, which nginx
# and rclone both trip over.
docker run --rm --network none --user "$(id -u):$(id -g)" -e HOME=/tmp \
  -v "$LADDER:/ladder:ro" -v "$AUDIO:/audio.mp4:ro" -v "$DASH:/dash" --entrypoint gpac "$IMAGE" -logs=ncl -p=0 \
  "${args[@]}" -o "/dash/$RUN.mpd:profile=live:segdur=2:stl:template=$RUN/\$File\$_\$Number\$:initext=m4s:title=$(basename "$DASH")"
[ -s "$DASH/$RUN.mpd" ] || { echo "ERROR: GPAC wrote no manifest" >&2; exit 1; }
# @bandwidth from the real segment sizes, and selectionPriority, without which
# the H.264 ladder replaces the AV1 one: see the top of the script it runs.
python3 -I "$REPO/scripts/lib/vod-manifest.py" "$DASH/$RUN.mpd"
# The new package is complete: put its manifest in place, then drop the segments
# of the one before, in its own folder or, up to v1.7.6, beside the manifest.
mv "$DASH/$RUN.mpd" "$DASH/$MPD"
find "$DASH" -maxdepth 1 -name '*.m4s' -exec rm -f {} +
for d in "$DASH"/2[0-9][0-9][0-9][0-9][0-9][0-9][0-9]T[0-9][0-9][0-9][0-9][0-9][0-9]Z; do
  [ "$d" = "$DASH/$RUN" ] || [ ! -d "$d" ] || rm -rf "$d"
done

echo "packaged: $DASH/$MPD"; du -sh "$DASH/$RUN"

# The clip's loudness, for the player's loudness normalisation: loudness.json
# beside the manifest (docs/LOUDNESS.md). Measured on the ladder's audio, which
# is what the package carries.
"$(dirname "$0")/measure-vod-loudness.sh" "$AUDIO" "$DASH/loudness.json"

# Caption sidecars, if the clip has any. These are NOT packaged into the MPD
# (side-loaded native text tracks are used deliberately),
# so nothing else copies them, and a repackage into an existing directory
# would otherwise leave the PREVIOUS clip's captions in place. That is exactly
# what happened on the 2026-08-05 six-direction rebuild: the manifest and every
# rendition were new, the captions still said front/right/left/top.
CLIP_BASE="$(basename "$DASH")"
for _vtt in "$(dirname "$LADDER")"/masters/*"${CLIP_BASE}"*_captions_*.vtt; do
    [ -e "$_vtt" ] || continue
    _lang="${_vtt##*_captions_}"; _lang="${_lang%.vtt}"
    cp "$_vtt" "$DASH/captions_${_lang}.vtt"
    echo "  captions: $(basename "$_vtt") -> captions_${_lang}.vtt"
done
