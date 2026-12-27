#!/bin/bash
# test_restart_state.sh [image]: a restarted earshot container (a reboot of the
# host, docker restart) begins without the packager's state of the last start.
#
# Under PACKAGER=gpac the state file holds the show's availabilityStartTime. If
# it survives a restart, the next show begins on the old one's time and players
# ask for segments that do not exist. The container drops every capability but
# those docker-compose.yml adds, so root may not write in a folder that belongs
# to nginx: this has to be tested with the same capabilities, read from there.
set -u
cd "$(dirname "$0")/../.." || exit 1
IMAGE=${1:-ambi-box-earshot:local}
NAME=earshot-restart-test-$$
trap 'docker rm -f "$NAME" >/dev/null 2>&1' EXIT

CAPS=$(awk '/^  earshot:/ {svc=1; next}
    svc && /^  [a-z]/ {exit}
    svc && /^    cap_add:/ {
        if ($0 ~ /\[/) { gsub(/.*\[|\].*|,/, " "); for (i=1; i<=NF; i++) print "--cap-add " $i; exit }
        list=1; next }
    list && /^ +- / {print "--cap-add " $2; next}
    list && /^    [a-z]/ {exit}' docker-compose.yml | tr '\n' ' ')
[ -n "$CAPS" ] || { echo "FAIL: no cap_add list for earshot in docker-compose.yml"; exit 1; }

# shellcheck disable=SC2086
docker run -d --name "$NAME" --cap-drop ALL $CAPS --security-opt no-new-privileges:true \
    -e HTTP_PORT=80 -e RTMP_PORT=1935 -e RTMP_AUTH_URL=http://127.0.0.1/auth -e RTMP_AUTH_TOKEN= \
    -e PACKAGER=gpac -e FFMPEG_FLAGS='-c:v copy -seg_duration 2 -window_size 100 -dash_segment_type mp4' \
    "$IMAGE" >/dev/null || { echo "FAIL: the container did not start"; exit 1; }

up() { # waits up to 20 s for nginx
    i=0
    while [ "$i" -lt 40 ]; do
        docker exec "$NAME" pidof nginx >/dev/null 2>&1 && return 0
        sleep 0.5; i=$((i + 1))
    done
    echo "FAIL: nginx is not running $1"; docker logs --tail 5 "$NAME"; exit 1
}
up "after the first start"
docker exec -u nginx "$NAME" sh -c 'cd /var/lib/earshot && echo old > state.xml && echo 57 > run && mkfifo run0057.fifo' \
    || { echo "FAIL: nginx cannot write the state"; exit 1; }
docker restart -t 2 "$NAME" >/dev/null
up "after the restart"
LEFT=$(docker exec "$NAME" ls -A /var/lib/earshot | tr '\n' ' ')
[ -z "$LEFT" ] || { echo "FAIL: state of the last start is still there: $LEFT"; exit 1; }
docker exec -u nginx "$NAME" sh -c 'echo new > /var/lib/earshot/state.xml' \
    || { echo "FAIL: nginx cannot write the state after the restart"; exit 1; }
echo "PASS: the packager's state is gone after a restart, and nginx can write a new one"
