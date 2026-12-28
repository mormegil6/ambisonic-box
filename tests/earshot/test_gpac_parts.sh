#!/bin/bash
# test_gpac_parts.sh [image]: the image's GPAC carries the parts the packager
# uses and no others.
#
# A new GPAC version can bring a part that --disable-all does not cover, which
# would put a reader for another format into the binary without any error. The
# last three on the list have no switch in GPAC; dvbin is only its help text
# here.
set -u
IMAGE=${1:-ambi-box-earshot:local}
WANT="dasher fin fout mp4dmx mp4mx pin dvbin scte35dec seiload"

have=$(docker run --rm --entrypoint gpac "$IMAGE" -p=0 -h filters 2>&1 \
    | sed $'s/\033\\[[0-9;]*m//g' | sed -n 's/^\([a-z0-9]*\): .*/\1/p' | sort)
want=$(echo "$WANT" | tr ' ' '\n' | sort)
if [ -z "$have" ]; then
    echo "FAIL: gpac listed no parts"; exit 1
fi
if [ "$have" != "$want" ]; then
    echo "FAIL: GPAC's parts are not the expected ones (< expected, > in the image)"
    diff <(echo "$want") <(echo "$have")
    exit 1
fi
echo "PASS: GPAC carries $(echo "$have" | wc -l | tr -d ' ') parts, as expected"
