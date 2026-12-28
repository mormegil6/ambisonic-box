#!/usr/bin/env bash
# Do the test suites actually assert anything?
#
# WHY THIS EXISTS. On 2026-08-10 three assertions in this repo were found to be
# passing while checking nothing:
#   - test-guest-endpoint.sh IN-input pushed a hostile name over RTMP, which the
#     client refuses to send, so the case could never go live and never ran;
#   - its CSV assertion read `tail -1` before the row was written and validated
#     a DIFFERENT test's row;
#   - test-srt-ingest.sh's hostile-streamid case grepped a log line that only the
#     accept branch emits, in a position where the caller is always refused, so
#     it matched an earlier step's own line.
# All three were green in CI. More tests would not have found them, because the
# tests WERE the problem. What was missing is the question this script asks:
# break the thing on purpose, and check the suite notices.
#
# It found a fourth on its first real run, 2026-08-11: test-srt-ingest.sh's
# 32-character cap assertion could not fail, because its hostile streamid
# sanitised to 31 characters. Nothing was wrong with the assertion; its INPUT
# never reached the boundary it guarded. That is a shape code review does not
# catch, and it is why this script exists.
#
# Each entry mutates PRODUCT code, never test code - a test that only fails when
# you break the test proves nothing.
#
# SLOW and DISRUPTIVE by nature: every entry is a rebuild plus a full suite run,
# and while it runs the stack is deliberately broken. Nightly or on demand, not
# per push. Never point it at a deployment that is serving anyone.
#
# Usage:
#   ./scripts/verify-tests-can-fail.sh            all entries
#   ./scripts/verify-tests-can-fail.sh play       entries whose id matches
#   LIST=1 ./scripts/verify-tests-can-fail.sh     print the table and exit
# Exit: 0 every mutation was caught, 1 one or more were NOT, 2 precondition.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2

FILTER="${1:-}"

# id | file@@expr[;;file@@expr...] | service[,service...] | suite | what the suite must say
#
# Several pairs are allowed because some invariants are defended in more than one
# layer, and a single-file mutation then proves nothing: the 32-character cap on
# a guest name is applied by BOTH the gateway and telemetry, so removing either
# alone leaves the other enforcing it and the suite stays green. That is defence
# in depth rather than a defect, but it means the honest mutation is "remove the
# invariant everywhere" - otherwise the entry reports a miss that is really a
# redundancy.
#
# The rewrite runs as: text = <expr>, with `t` bound to the original text.
# Keep each mutation MINIMAL and obviously wrong; a subtle one that the suite
# legitimately cannot see teaches nothing.
# Restore one mutated file. `git checkout -- path` FAILS for anything inside a
# submodule: the superproject tracks only the gitlink, so the pathspec matches
# nothing, and with the error swallowed the mutation stays on disk, the rebuild
# below bakes it into the image, and every later entry stacks on top of it.
# services/earshot/src has been a submodule since 2026-08-18, so all three
# earshot entries hit this. Dispatch on which repository actually tracks it.
restore_file() {
    _rf_path="$1"
    case "$_rf_path" in
        services/earshot/src/*)
            git -C services/earshot/src checkout -- "${_rf_path#services/earshot/src/}" 2>/dev/null || true
            ;;
        *)
            git checkout -- "$_rf_path" 2>/dev/null || true
            ;;
    esac
}

ENTRIES=(
"play|services/rtmp-ingest/nginx.conf.template@@t.replace('            deny play all;\n', '')|rtmp-ingest|./scripts/test-pipeline.sh|UNAUTHENTICATED PLAY SUCCEEDED"
# Drops ONLY the length cap, leaving the character allowlist intact. The first
# version of this entry neutered the whole sanitiser, which put raw URL syntax
# into the RTMP republish target: the republish then failed, the session died
# with "no playable output", and the suite went red on a tone-ladder error
# instead of on the assertion under test. The harness reported that honestly as
# CAUGHT FOR THE WRONG REASON, which is what sent me here. A mutation must break
# exactly one thing, or it proves nothing about the assertion aimed at it.
"cap|services/srt-gateway/gateway.py@@t.replace('name or \"\")[:32]', 'name or \"\")');;telemetry/collect.py@@t.replace('name or \"\")[:32])', 'name or \"\"))')|srt-gateway,telemetry|./scripts/test-srt-ingest.sh|sanitised streamid is"
# The guest suite's IN-input asserts the name shown on /api/live, which is
# TELEMETRY's sanitiser (collect.py _guest_sanitize) - IN-input drives the
# notify path directly, so the gateway is not involved at all. Removing that
# cap must make it fail.
#
# Its CSV assertion is NOT separately provable and that is a property of the
# system, not an omission: collect.py writes _guest["name"], the same already
# sanitised value, so no product mutation can make the CSV disagree with
# /api/live while leaving /api/live correct. What that assertion really proves
# is that the persisted row is THIS session's, which is worth having and is
# what it was rewritten for on 2026-08-11.
"guestcap|telemetry/collect.py@@t.replace('name or \"\")[:32]) or \"guest\"', 'name or \"\")) or \"guest\"')|telemetry|./scripts/test-guest-endpoint.sh|/api/live name is"
# ---- SAMPLE, 2026-08-11: are the OTHER assertions real? ----------------------
# 126 `fail` calls exist across the suites; before this, three were proven able
# to fail. Four of the handful anyone had actually examined turned out to assert
# nothing. These three sample the most load-bearing claims left - the ones the
# product is actually about - to see whether that rate holds.

# The three entries below edit the ffmpeg line of earshot's RTMP-path
# transcode. Since Earshot e386202 (2026-10-03) that line is the exec at the end
# of nginx-transcoder/rtmp-transcode.sh, which both nginx.conf and
# nginx-no-ssl.conf call, so one edit there reaches the transcode whichever of
# the two the container runs. Before that it sat inline in nginx-no-ssl.conf,
# and these entries still pointed there: the text was gone, the guard below
# reported each as stale, and a run counted them as three misses. Each search
# string occurs exactly once in rtmp-transcode.sh, on that exec line.

# THE central product claim: 16 channels arrive in their own slots. Swaps ch0
# and ch1 in earshot's RTMP-path transcode, naming all sixteen outputs so the
# other fourteen are untouched and the failure is an ORDER fault rather than
# fourteen silent channels. -filter:a:0, not -af: since the keep-alive track
# the line carries two audio streams, and an unscoped -af would also turn the
# stereo silence into sixteen channels, breaking a second thing. The double
# quotes land in a shell script, so sh removes them and ffmpeg receives the
# pan graph as one argument.
"order|services/earshot/src/nginx-transcoder/rtmp-transcode.sh@@t.replace('-c:a:0 libopus', '-filter:a:0 \"pan=16c' + chr(124) + chr(124).join(['c0=c1','c1=c0','c2=c2','c3=c3','c4=c4','c5=c5','c6=c6','c7=c7','c8=c8','c9=c9','c10=c10','c11=c11','c12=c12','c13=c13','c14=c14','c15=c15']) + '\" -c:a:0 libopus')|earshot|./scripts/test-pipeline.sh|channel order did NOT survive"

# The codec policy the whole project is named for. The script's own
# -b:a:0 "$rate" stays after the swap. That is 96 kb/s a channel, or 1024k in
# all when the probe finds no count (64 kb/s a channel at 16 channels, 256 at
# 4). Every one of those is below the 6144 bits a channel per frame (288 kb/s
# at 48 kHz) that FFmpeg 9.1's native AAC encoder allows (libavcodec/aacenc.c,
# "Bitrate limiting"; above it the encoder clamps, it does not refuse), so the
# transcode still runs and only the codec changes. The channelmap is what lets
# it run at all: the 16 channels arrive from the ingest's PCE as an unnamed
# "16 channels" layout, which the AAC encoder refuses ("Unsupported channel
# layout"), and without the retag the suite failed on "no manifest+chunk"
# instead of on the codec (first real run, 2026-12-10). The retag is to
# "ambisonic 3", the only 16-channel layout FFmpeg 9.1's AAC encoder takes
# (it refuses hexadecagonal, which 7.1 needed here). The pipeline test
# pushes 16 channels only, so the map is written for 16.
"opus|services/earshot/src/nginx-transcoder/rtmp-transcode.sh@@t.replace('-c:a:0 libopus -mapping_family:a:0 \"\$family\"', '-filter:a:0 \"channelmap=map=' + chr(124).join(str(i) for i in range(16)) + ':channel_layout=ambisonic 3\" -c:a:0 aac')|earshot|./scripts/test-pipeline.sh|manifest lacks Opus audio"

# The keep-alive track that stops WebKit suspending a backgrounded player.
# Widens it from stereo to 16 channels rather than swapping its codec: the
# codec is container-dependent (Opus already, on the WebM opt-in), so a codec
# swap is a no-op there and the harness would report a false NOT CAUGHT. The
# channel count is asserted on every path, so this mutation bites on all of
# them, and it breaks exactly the property the track exists for.
"keepalive|services/earshot/src/nginx-transcoder/rtmp-transcode.sh@@t.replace('-ac:a:1 2', '-ac:a:1 16')|earshot|./scripts/test-pipeline.sh|lacks the silent stereo keep-alive set"

# A SECURITY property: with the arbiter down, a guest publish must be REFUSED,
# and the assertion lives in test-guest-endpoint.sh. Aimed first at
# test-direct-session.sh, which has no fail-closed case at all, so the suite
# passed with the product broken and the harness reported NOT CAUGHT - correctly
# for what it was told, and uselessly. An entry naming the wrong suite looks
# exactly like a hollow assertion; only checking which suite owns the claim
# tells them apart.
# not admitted. guest-http.conf already has @guest_tolerate for the update path,
# where tolerating a 502 is correct; pointing publish at it too turns fail-closed
# into fail-open, changing exactly one behaviour.
"failclosed|services/rtmp-ingest/guest-http.conf@@t.replace('    proxy_read_timeout 15s;    # on_publish is held during loop handover\n}', '    proxy_read_timeout 15s;    # on_publish is held during loop handover\n    error_page 502 504 = @guest_tolerate;\n}', 1)|rtmp-ingest|./scripts/test-guest-endpoint.sh|guest accepted while telemetry down"
)

if [ -n "${LIST:-}" ]; then
    printf '%-10s %-46s %s\n' ID MUTATES SUITE
    for e in "${ENTRIES[@]}"; do
        IFS='|' read -r id muts _ suite _ <<<"$e"
        files=$(printf '%s' "$muts" | awk '{gsub(/;;/,"\n"); print}' | sed 's/@@.*//' | paste -sd, -)
        printf '%-10s %-46s %s\n' "$id" "$files" "$suite"
    done
    exit 0
fi

command -v docker >/dev/null || { echo "docker required" >&2; exit 2; }
docker compose ps >/dev/null 2>&1 || { echo "compose stack not reachable" >&2; exit 2; }

# A dirty tree makes "restore" ambiguous: this script cannot tell its own
# mutation from an edit in progress, and restoring the wrong one loses work.
if [ -n "$(git status --porcelain -- services/ 2>/dev/null)" ]; then
    echo "services/ has uncommitted changes; commit or stash first so restore is unambiguous" >&2
    exit 2
fi

# Every mutation reaches the stack through `docker compose build <service>`.
# A service that compose pulls instead of building (docker-compose.pull.yml,
# the default a fresh .env selects) keeps running its published image, so the
# mutation never reaches it and every suite fails or passes for reasons that
# have nothing to do with the entry: on 2026-12-12 a run in pull mode reported
# all seven mutations "caught for the wrong reason". Refuse up front instead.
unbuilt=""
for s in $(for e in "${ENTRIES[@]}"; do IFS='|' read -r _ _ svc _ _ <<<"$e"; echo "$svc" | tr ',' '\n'; done | sort -u); do
    if ! docker compose config "$s" 2>/dev/null | awk -v s="$s" '
            $0 == "  " s ":" {in_s=1; next}
            in_s && /^  [^ ]/ {in_s=0}
            in_s && /^    build:/ {found=1}
            END {exit !found}'; then
        unbuilt="$unbuilt $s"
    fi
done
if [ -n "$unbuilt" ]; then
    echo "compose does not build:$unbuilt (pulled images?), so a mutation of their source would never reach the stack." >&2
    echo "run with the stack built from this tree, e.g. COMPOSE_FILE=docker-compose.yml:docker-compose.override.yml" >&2
    exit 2
fi

RESTORE=()
restore_all() {
    for f in "${RESTORE[@]}"; do
        restore_file "$f"
    done
    [ ${#RESTORE[@]} -gt 0 ] && echo "  [restored ${#RESTORE[@]} file(s); rebuilding to match]"
    for s in $(printf '%s\n' "${REBUILT[@]:-}" | sort -u); do
        [ -n "$s" ] && docker compose build "$s" >/dev/null 2>&1 && \
            docker compose up -d --no-deps "$s" >/dev/null 2>&1
    done
    return 0
}
REBUILT=()
trap restore_all EXIT

await_guest_slot() {
    local st g
    for _ in $(seq 1 40); do
        st=$(docker compose exec -T rtmp-ingest wget -qSO- --timeout=5 \
            "http://telemetry:8090/rtmp/guest/publish?app=guest&name=canfailprobe&addr=203.0.113.251" 2>&1 \
            | awk '/HTTP\//{print $2; exit}')
        if [ "$st" = "201" ]; then
            docker compose exec -T rtmp-ingest wget -qO- --timeout=5 \
                "http://telemetry:8090/rtmp/guest/done?app=guest&name=canfailprobe&addr=203.0.113.251" >/dev/null 2>&1
            # RELEASING IS NOT FREEING: /done opens GUEST_GRACE_S during which
            # the slot is still reserved for this probe to reconnect.
            g=$(curl -s --max-time 5 http://127.0.0.1:8090/api/live \
                | python3 -c 'import json,sys;print((json.load(sys.stdin).get("endpoint") or {}).get("grace_s") or 120)' 2>/dev/null)
            echo "  guest slot claimable; waiting out its ${g:-120}s grace"
            sleep $(( ${g:-120} + 25 ))
            return 0
        fi
        sleep 15
    done
    echo "  WARNING: guest slot never became claimable; the run below may fail for that reason"
    return 1
}

PASS=0; MISS=0
for e in "${ENTRIES[@]}"; do
    IFS='|' read -r id muts svcs suite expect <<<"$e"
    [ -n "$FILTER" ] && case "$id" in *"$FILTER"*) ;; *) continue ;; esac

    echo "=== $id: mutating $(printf '%s' "$muts" | awk '{gsub(/;;/,"\n"); print}' | sed 's/@@.*//' | paste -sd, -), expecting $suite to fail ==="

    applied=1
    # ';;' as the pair separator: the mutation expressions contain commas, and
    # splitting on those produced a mangled listing on the first attempt.
    #
    # Split with parameter expansion, NOT `sed 's/;;/\n/g'`. BSD sed does not
    # turn \n in the replacement into a newline, so on macOS that silently
    # yielded ONE pair and the second layer was never mutated - which the
    # harness then reported as NOT CAUGHT, blaming the assertion for a bug in
    # itself. These scripts run on the Mac too.
    PAIRS=(); rest=$muts
    while [ -n "$rest" ]; do
        case "$rest" in
            *";;"*) PAIRS+=("${rest%%;;*}"); rest=${rest#*;;} ;;
            *)      PAIRS+=("$rest"); rest= ;;
        esac
    done
    for pair in "${PAIRS[@]}"; do
        file=${pair%%@@*}; expr=${pair#*@@}
        [ -f "$file" ] || { echo "  SKIP: $file missing"; applied=0; break; }
        RESTORE+=("$file")
        python3 - "$file" "$expr" <<'PY' || { applied=0; break; }
import pathlib, sys
p = pathlib.Path(sys.argv[1]); t = p.read_text()
out = eval(sys.argv[2], {"t": t})
if out == t:
    sys.stderr.write("  MUTATION DID NOT APPLY: the target text was not found. "
                     "The product changed and this entry is stale.\n")
    sys.exit(3)
p.write_text(out)
PY
    done
    if [ "$applied" -ne 1 ]; then
        echo "  FAIL: could not apply the mutation (stale entry) - counted as a miss"
        MISS=$((MISS+1))
        for pair in "${PAIRS[@]}"; do restore_file "${pair%%@@*}"; done
        continue
    fi

    IFS=',' read -ra SVCS <<<"$svcs"
    for s in "${SVCS[@]}"; do
        REBUILT+=("$s")
        docker compose build "$s" >/dev/null 2>&1 && docker compose up -d --no-deps "$s" >/dev/null 2>&1
    done
    sleep 8

    # A suite that claims the guest slot cannot start while the slot is held,
    # and "held" is invisible in the obvious places: endpoint.state reads free
    # while both a cooldown AND a reconnect grace can still be armed. Four
    # attempts at an unrelated proof died on this in one day. Probe by actually
    # claiming, then wait out the grace that releasing the probe creates.
    case "$suite" in
        *guest-endpoint*|*srt-ingest*) await_guest_slot ;;
    esac

    out=$($suite 2>&1); rc=$?
    for pair in "${PAIRS[@]}"; do restore_file "${pair%%@@*}"; done
    for s in "${SVCS[@]}"; do
        docker compose build "$s" >/dev/null 2>&1 && docker compose up -d --no-deps "$s" >/dev/null 2>&1
    done

    if [ "$rc" -eq 0 ]; then
        echo "  *** NOT CAUGHT: $suite passed with the product deliberately broken."
        echo "      The assertion for '$expect' is not doing anything."
        MISS=$((MISS+1))
    elif printf '%s' "$out" | grep -F "$expect" >/dev/null; then
        echo "  caught, and for the right reason ($expect)"
        PASS=$((PASS+1))
    else
        echo "  *** CAUGHT FOR THE WRONG REASON: the suite failed, but not with"
        echo "      '$expect'. It may be failing on collateral damage rather than"
        echo "      on the assertion this entry is testing. Last lines:"
        printf '%s\n' "$out" | tail -4 | sed 's/^/      /'
        MISS=$((MISS+1))
    fi
    sleep 5
done

echo
echo "================ can-fail report ================"
echo "  assertions proven able to fail: $PASS"
echo "  mutations NOT caught:           $MISS"
[ "$MISS" -eq 0 ] || echo "  A mutation that is not caught means the assertion is decoration."
[ "$MISS" -eq 0 ]
