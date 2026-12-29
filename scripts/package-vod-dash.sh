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
started="$(mktemp)"; trap 'rm -f "$started"' EXIT

# One AdaptationSet per codec (#ASID): left alone, GPAC puts the AV1 and the
# H.264 rungs in one set, and the capability filter works on whole sets.
args=()
have_h264=0
for f in "$LADDER"/v_*.mp4 "$LADDER"/h_*.mp4; do
  [ -e "$f" ] || continue          # h_* is optional; a clip may be AV1 only
  b="$(basename "$f")"; set_id=1
  case "$b" in h_*) have_h264=1; set_id=2 ;; esac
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
  "${args[@]}" -o "/dash/$MPD:profile=live:segdur=2:stl:template=\$File\$_\$Number\$:initext=m4s:title=$(basename "$DASH")"
[ -s "$DASH/$MPD" ] || { echo "ERROR: GPAC wrote no $DASH/$MPD" >&2; exit 1; }
[ "$DASH/$MPD" -nt "$started" ] || { echo "ERROR: GPAC left the old $DASH/$MPD" >&2; exit 1; }
# Repackaging into the same folder: segments of the package before this one
# that this one has no file for would otherwise stay, and be uploaded with it.
find "$DASH" -maxdepth 1 -name '*.m4s' ! -newer "$started" -exec rm -f {} +

# selectionPriority, WITHOUT WHICH THE SECOND LADDER IS A DOWNGRADE. GPAC has
# no option for the attribute, so it is written here. dash.js defaults
# selectionModeForInitialTrack to highestSelectionPriority and reads this off
# the AdaptationSet, defaulting to 1 when absent; with both ladders at the
# default it picked avc1 over av01, which would have silently dropped every
# AV1-capable device from the 8K rungs to the 4K H.264 ones. Marking AV1 as 2
# keeps those devices where they were, while a device that cannot decode AV1
# never sees that set at all because the capability filter removed it first.
if [ "$have_h264" = "1" ]; then
  python3 - "$DASH/$MPD" <<'PYMPD'
import re, sys
p = sys.argv[1]
s = open(p, encoding='utf-8').read()
# Decide per AdaptationSet block, by the codecs of the Representations inside
# it: the packager writes codecs on the Representation, not on the set.
out, pos, written = [], 0, 0
for m in re.finditer(r'<AdaptationSet[^>]*>.*?</AdaptationSet>', s, re.S):
    block = m.group(0)
    out.append(s[pos:m.start()])
    if 'contentType="video"' in block or 'mimeType="video/' in block:
        val = '2' if 'codecs="av01' in block else '1'
        block, n = re.subn(r'<AdaptationSet', '<AdaptationSet selectionPriority="' + val + '"', block, count=1)
        written += n
    out.append(block)
    pos = m.end()
out.append(s[pos:])
if written < 2:
    # Never report success without checking. An earlier version of this step
    # printed a confident message while a corrupted pattern matched nothing,
    # which would have shipped a manifest where dash.js picks avc1 over av01 and
    # every AV1-capable device silently loses the 8K rungs.
    sys.exit('ERROR: expected 2 video AdaptationSets to mark, marked %d' % written)
open(p, 'w', encoding='utf-8').write(''.join(out))
print('  selectionPriority written: av01=2, avc1=1 (%d sets marked)' % written)
PYMPD
fi

echo "packaged: $DASH/$MPD"; ls -lh "$DASH"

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
