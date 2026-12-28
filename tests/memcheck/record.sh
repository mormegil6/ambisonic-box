#!/bin/bash
# record.sh <folder>: run earshot's own scripts with stand-ins for ffmpeg and
# gpac that write down how they were called. damage.py repeats those calls, so
# the check always uses the commands that ship.
set -eu
REC=$1; BIN=$REC/bin; mkdir -p "$BIN" /etc/earshot /opt/data/dash
cat > /etc/earshot/packager.env <<'ENV'
PACKAGER=gpac
DASH_SEGDUR=2
DASH_TSB=200
DASH_TITLE='Test: a show'
DASH_INFO='https://example.org/a?x=1:2'
DASH_UTC_URL='https://example.org/time'
ENV
# the channel map as entrypoint.sh builds it
eval "$(grep -E '^[[:space:]]*JOIN_MAP=\$\(' /usr/local/share/entrypoint.sh)"
[ -n "$JOIN_MAP" ] || { echo "no channel map" >&2; exit 1; }
export JOIN_MAP DASH_NAME=live DASH_END_DELAY=0 SOCAT_PEERADDR=127.0.0.1
# shellcheck disable=SC2016  # the stand-ins expand their own variables
{
printf '#!/bin/sh\necho 127.0.0.1 "$2"\n' > "$BIN/getent"
printf '#!/bin/sh\nprintf "%%s\\0" ffmpeg "$@" > "$REC/ffmpeg-$PORT"\necho x\n' > "$BIN/ffmpeg"
printf '#!/bin/sh\nprintf "%%s\\0" gpac "$@" > "$REC/gpac-${WHAT:-run}"\n[ "${WHAT:-run}" = end ] || cat > /dev/null\n' > "$BIN/gpac"
}
chmod +x "$BIN"/*
export REC PORT PATH="$BIN:$PATH"
for PORT in 9100 9101 9102; do
    sh /usr/local/bin/direct-dash-gate.sh "$PORT" < /dev/null
done
# shellcheck source=/dev/null
. /usr/local/bin/dash-package.sh
run=$(printf 'run%04d' "$(cat "$DASH_STATE_DIR/run")")
i=0; while [ ! -s "$REC/gpac-run" ] && [ $i -lt 50 ]; do sleep 0.1; i=$((i + 1)); done
for n in 0 1 2; do echo x > "/opt/data/dash/$run-init-stream$n.mp4"; done
echo 'type="static"' > /opt/data/dash/live.mpd; echo x > "$DASH_STATE_DIR/state.xml"
WHAT=end; export WHAT
set +e  # as in earshot, whose scripts do not stop at a grep that finds nothing
_dash_finish_show 2> /dev/null
for f in ffmpeg-9100 ffmpeg-9101 ffmpeg-9102 gpac-run gpac-end; do
    [ -s "$REC/$f" ] || { echo "earshot's scripts made no call for $f" >&2; exit 1; }
done
echo "$run" > "$REC/run"
