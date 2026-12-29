#!/usr/bin/env bash
# Upgrade and rollback test.
#
# Installs one release the way a new user does (scripts/setup.sh in a fresh
# checkout), leaves the demo loop running, then moves that same folder to a
# newer version exactly as README.md says: check out the release, set
# AMBI_BOX_TAG in .env, docker compose pull, docker compose up -d. Nothing
# else is touched in between: setup is not re-run, no container is restarted
# by hand. Then it goes back to the first release the same way.
#
# After every move it checks, in this order:
#   up        `docker compose up -d` succeeds with the old .env (a new
#             mandatory setting would stop it here)
#   images    every running container runs an image of the expected tag
#   healthy   every service is running, and healthy where it has a check
#   version   /api/live reports the version of the checkout
#   resume    the demo loop's segments come back on their own. The loop pushes
#             through rtmp-ingest, so this also fails when rtmp-ingest keeps
#             relaying to an earshot that no longer exists
#   manifest  the player serves the manifest, and the Opus track it names has
#             16 channels
#   state     every file in the telemetry-data volume is still there, and no
#             .csv history file got shorter
#   stable    no container restarts during SOAK_S seconds
#   pipeline  the checkout's own scripts/test-pipeline.sh passes. It runs
#             last because it restarts rtmp-ingest itself when the relay is
#             stale, which would hide that failure from the resume check
#
# Then a probe of the case docs/TROUBLESHOOTING.md documents: earshot
# recreated on its own, which Compose does not follow with a restart of
# rtmp-ingest, so the relay keeps the old address. That only breaks the
# stream when the new earshot gets a different address, and Docker usually
# hands the old one back, so the probe runs twice: a plain recreate, whose
# outcome is recorded with the address before and after, and one where a
# parked container holds the old address. In the second the stream must stop,
# and `docker compose restart rtmp-ingest`, the documented remedy, must bring
# it back.
#
# Usage: scripts/test-upgrade.sh [--from <tag>] [--to <ref>] [--pull]
#                                [--no-rollback] [--keep]
#   --from <tag>   the release installed first. Default: the release
#                  scripts/setup.sh pins in this checkout, which is what a
#                  fresh install runs
#   --to <ref>     what it is upgraded to. A release tag uses that release's
#                  published images; any other ref (default HEAD) is built
#                  here from that commit and tagged upgrade-test-<sha>. These
#                  images are never pushed anywhere
#   --pull         run `docker compose pull` as README.md says. Without it a
#                  published image that is not already local is a
#                  precondition error, so the test never downloads anything
#                  unless asked to
#   --no-rollback  stop after the upgrade
#   --keep         leave the test stack and its folder in place
#
# The stack runs from a git worktree under scratch/upgrade-test/ as the
# compose project ambi-upgrade-test, with its own volumes and its own random
# keys. It uses the stack's fixed host ports (1935, 8080, 8081, 8090, 8890 and
# 8891), so another stack holding them must be stopped first. Logs go to
# scratch/upgrade-test/logs/, with tokens masked.
#
# Exit codes: 0 PASS, 1 FAIL, 2 precondition error.
set -euo pipefail
cd "$(dirname "$0")/.."
REPO=$PWD

FROM=""
TO=HEAD
PULL=0
ROLLBACK=1
KEEP=0
while [ $# -gt 0 ]; do
    case "$1" in
        --from) FROM=${2:?--from needs a tag}; shift ;;
        --to) TO=${2:?--to needs a git ref}; shift ;;
        --pull) PULL=1 ;;
        --no-rollback) ROLLBACK=0 ;;
        --keep) KEEP=1 ;;
        -h|--help) sed -n '2,/^set -euo pipefail/p' "$0" | sed '$d'; exit 0 ;;
        *) echo "unknown option: $1 (try --help)" >&2; exit 2 ;;
    esac
    shift
done

PROJECT=ambi-upgrade-test
BASE=$REPO/scratch/upgrade-test
WT=$BASE/wt
LOGS=$BASE/logs
REG=ghcr.io/mormegil6/ambisonic-box
HEALTHY_DEADLINE=150
RESUME_DEADLINE=90
SOAK_S=60
PROBE_WAIT_S=45

log()  { printf '[test-upgrade] %s\n' "$*"; }
pre()  { log "ERROR: $*"; exit 2; }
FAILS=0
RESULTS=""
result() {   # result <PASS|FAIL|NOTE> <stage> <check> <detail>
    [ "$1" = FAIL ] && FAILS=$((FAILS + 1))
    RESULTS="${RESULTS}$1	$2	$3	$4
"
    log "$1 [$2] $3: $4"
}
mask() { sed -E -e 's/(token=)[^ &"'"'"',]*/\1***/g' -e 's/(passphrase=)[^ &"'"'"',]*/\1***/g'; }

# Compose and the checkout's own scripts run with a clean environment, as on
# a host where nobody exported anything: the caller's COMPOSE_FILE,
# AMBI_BOX_TAG or PACKAGER would otherwise outrank the test's .env. PWD has to
# be passed by hand, because docker-compose.yml binds ${PWD}/output.
clean_env() {
    env -i HOME="$HOME" PATH="$PATH" PWD="$WT" \
        ${DOCKER_HOST:+DOCKER_HOST="$DOCKER_HOST"} \
        ${DOCKER_CONTEXT:+DOCKER_CONTEXT="$DOCKER_CONTEXT"} \
        ${DOCKER_CONFIG:+DOCKER_CONFIG="$DOCKER_CONFIG"} "$@"
}
dc() { (cd "$WT" && clean_env docker compose "$@"); }

# ------------------------------------------------------------ preconditions
command -v docker >/dev/null || pre "docker not found"
docker compose version >/dev/null 2>&1 || pre "docker compose plugin not found"
command -v python3 >/dev/null || pre "python3 not found"
git rev-parse --verify -q "$TO^{commit}" >/dev/null || pre "--to $TO is not a commit here"
if [ -z "$FROM" ]; then
    FROM=$(sed -n 's/^PIN_TAG="\(.*\)"$/\1/p' scripts/setup.sh)
    [ -n "$FROM" ] || pre "cannot read PIN_TAG from scripts/setup.sh; pass --from"
fi
git rev-parse --verify -q "refs/tags/$FROM" >/dev/null || pre "--from $FROM is not a tag here"
git worktree prune
[ ! -e "$WT" ] || pre "$WT exists (a kept or interrupted run). Remove it: git worktree remove --force scratch/upgrade-test/wt, then docker compose -p $PROJECT down -v"
busy=$(docker ps --format '{{.Names}} {{.Ports}}' | grep -E ':(1935|8080|8081|8090|8890|8891)->' | awk '{print $1}' | tr '\n' ' ' || true)
[ -z "$busy" ] || pre "another stack holds the stack's ports: $busy- stop it first"

# What a ref is upgraded to: a release tag means its published images; any
# other ref means images built here. A tag counts as a release when it looks
# like vX.Y.Z.
img_tag_for() {
    case "$1" in
        v[0-9]*.[0-9]*.[0-9]*) git rev-parse --verify -q "refs/tags/$1" >/dev/null && { echo "$1"; return; } ;;
    esac
    echo "upgrade-test-$(git rev-parse --short=9 "$1^{commit}")"
}
FROM_TAG=$(img_tag_for "$FROM")
TO_TAG=$(img_tag_for "$TO")
# Resolved here, in this checkout: inside the test's worktree a name such as
# HEAD means that worktree's own commit, and the first version of this script
# "upgraded" to the release it was already on.
TO_SHA=$(git rev-parse "$TO^{commit}")
[ "$FROM_TAG" = "$FROM" ] || pre "--from must be a release tag (vX.Y.Z), got $FROM"
SERVICES_IMG="earshot rtmp-ingest hoast-player telemetry srt-gateway"

have_images() {   # have_images <tag>: all five images present locally
    local s
    for s in $SERVICES_IMG; do
        docker image inspect "$REG/$s:$1" >/dev/null 2>&1 || return 1
    done
}

mkdir -p "$LOGS"
STAMP=$(date +%Y%m%d-%H%M%S)
RUNLOG=$LOGS/$STAMP.log
: > "$RUNLOG"
log "from $FROM (images $FROM_TAG) to $TO (images $TO_TAG); log $RUNLOG"

SAMPLER_PID=""
BUILT=0
cleanup() {
    local rc=$?
    [ -n "$SAMPLER_PID" ] && kill "$SAMPLER_PID" 2>/dev/null || true
    docker stop "$PROJECT-parker" >/dev/null 2>&1 || true
    if [ "$KEEP" -eq 0 ] && [ -d "$WT" ]; then
        log "removing the test stack and its worktree"
        dc down -v --remove-orphans >>"$RUNLOG" 2>&1 || true
        git worktree remove --force "$WT" >>"$RUNLOG" 2>&1 || true
        if [ "$BUILT" -eq 1 ]; then
            for s in $SERVICES_IMG; do docker image rm "$REG/$s:$TO_TAG" >/dev/null 2>&1 || true; done
        fi
    elif [ "$KEEP" -eq 1 ]; then
        log "kept: $WT (project $PROJECT)"
    fi
    exit $rc
}
trap cleanup EXIT
trap 'exit 130' INT TERM

# ------------------------------------------------------ images for --to
if [ "$TO_TAG" != "$TO" ] && ! have_images "$TO_TAG"; then
    BUILD=$BASE/build-$STAMP
    log "building the $TO images ($TO_TAG) from a separate worktree"
    git worktree add --detach "$BUILD" "$TO_SHA" >>"$RUNLOG" 2>&1
    # The player bakes hoast360 in and earshot builds from the Earshot fork,
    # both submodules. Each is cloned from this checkout's copy, never from
    # the network, and without touching the shared git config.
    git config -f .gitmodules --get-regexp '^submodule\..*\.path$' | while read -r key path; do
        name=${key#submodule.}; name=${name%.path}
        git -C "$BUILD" -c protocol.file.allow=always -c "submodule.$name.url=$REPO/$path" \
            submodule update --init -- "$path" >>"$RUNLOG" 2>&1 || exit 1
    done || { git worktree remove --force "$BUILD" >/dev/null 2>&1; pre "cannot check out the submodules for $TO from this checkout"; }
    ovl=$BUILD/.upgrade-test-images.yml   # removed with the worktree
    {
        echo "services:"
        for s in $SERVICES_IMG; do printf '  %s:\n    image: %s/%s:%s\n' "$s" "$REG" "$s" "$TO_TAG"; done
    } > "$ovl"
    # The base file refuses to interpolate without the mandatory keys; any
    # value will do for a build.
    t0=$(date +%s)
    if ! (cd "$BUILD" && env -i HOME="$HOME" PATH="$PATH" PWD="$BUILD" \
            RTMP_OWNER_KEY=build LOOP_SOURCE_KEY=build SRT_OWNER_PASSPHRASE=buildbuildbuild \
            ${DOCKER_HOST:+DOCKER_HOST="$DOCKER_HOST"} ${DOCKER_CONTEXT:+DOCKER_CONTEXT="$DOCKER_CONTEXT"} \
            ${DOCKER_CONFIG:+DOCKER_CONFIG="$DOCKER_CONFIG"} \
            docker compose -f docker-compose.yml -f "$ovl" build $SERVICES_IMG) >>"$RUNLOG" 2>&1; then
        git worktree remove --force "$BUILD" >/dev/null 2>&1 || true
        pre "building the $TO images failed; see $RUNLOG"
    fi
    BUILT=1
    git worktree remove --force "$BUILD" >>"$RUNLOG" 2>&1 || true
    log "built in $(( $(date +%s) - t0 )) s"
fi
for t in "$FROM_TAG" "$TO_TAG"; do
    if ! have_images "$t"; then
        [ "$PULL" -eq 1 ] || pre "the $t images are not all local; pass --pull to let the test download them"
    fi
done

# ------------------------------------------------------------ helpers
env_set() {   # env_set <key> <value>: replace or append a line in the test .env
    local f=$WT/.env
    if grep -q "^$1=" "$f"; then
        sed -e "s|^$1=.*|$1=$2|" "$f" > "$f.tmp" && mv "$f.tmp" "$f"
    else
        printf '%s=%s\n' "$1" "$2" >> "$f"
    fi
}

ps_json() { dc ps -a --format json 2>/dev/null || true; }

# Prints one line per container: service, state, health, image, restarts.
containers() {
    local ids
    ids=$(dc ps -aq 2>/dev/null || true)
    [ -n "$ids" ] || return 0
    # shellcheck disable=SC2086
    docker inspect -f '{{index .Config.Labels "com.docker.compose.service"}} {{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}-{{end}} {{.Config.Image}} {{.RestartCount}} {{.State.StartedAt}}' $ids
}

wait_healthy() {   # wait_healthy <stage>
    local t0 bad
    t0=$(date +%s)
    while :; do
        bad=$(containers | awk '$2 != "running" || ($3 != "-" && $3 != "healthy") {print $1 "(" $2 "/" $3 ")"}' | tr '\n' ' ')
        n=$(containers | wc -l | tr -d ' ')
        if [ -z "$bad" ] && [ "$n" -gt 0 ]; then
            result PASS "$1" healthy "$n containers running, all checks healthy after $(( $(date +%s) - t0 )) s"
            return 0
        fi
        if [ $(( $(date +%s) - t0 )) -ge "$HEALTHY_DEADLINE" ]; then
            result FAIL "$1" healthy "after ${HEALTHY_DEADLINE} s: $bad"
            return 1
        fi
        sleep 3
    done
}

check_images() {   # check_images <stage> <tag>
    local wrong
    wrong=$(containers | awk -v want=":$2" -v reg="$REG/" \
        'index($4, reg) != 1 || substr($4, length($4) - length(want) + 1) != want {print $1 "=" $4}' | tr '\n' ' ')
    if [ -z "$wrong" ]; then
        result PASS "$1" images "every container runs a $2 image"
    else
        result FAIL "$1" images "not on $2: $wrong"
    fi
}

api_live() { curl -s -m 5 http://127.0.0.1:8090/api/live 2>/dev/null || true; }

check_version() {   # check_version <stage> <ref>
    local want got t0
    want=$(git show "$2:telemetry/VERSION" 2>/dev/null | tr -d '[:space:]')
    t0=$(date +%s)
    while :; do
        got=$(api_live | python3 -c 'import json,sys
try: print(json.load(sys.stdin).get("version",""))
except Exception: print("")' 2>/dev/null)
        [ -n "$got" ] && break
        [ $(( $(date +%s) - t0 )) -ge 30 ] && break
        sleep 2
    done
    if [ "$got" = "$want" ]; then
        result PASS "$1" version "/api/live reports $got"
    else
        result FAIL "$1" version "/api/live reports '${got:-no answer}', the checkout says $want"
    fi
}

# The sampler records, once a second, the newest programme-audio chunk in the
# test's output folder and its modification time. Stream 1 is the 16-channel
# programme on every path.
start_sampler() {
    python3 - "$WT/output" "$LOGS/$STAMP-samples.tsv" <<'PY' &
import os, sys, time, glob
out, dst = sys.argv[1], sys.argv[2]
with open(dst, "a", buffering=1) as f:
    while True:
        best = ("", 0.0)
        for p in glob.glob(os.path.join(out, "*chunk-stream1-*")):
            try:
                m = os.stat(p).st_mtime
            except OSError:
                continue
            if m > best[1]:
                best = (os.path.basename(p), m)
        f.write("%.3f\t%s\t%.3f\n" % (time.time(), best[0], best[1]))
        time.sleep(1)
PY
    SAMPLER_PID=$!
}

newest_chunk_mtime() {
    python3 - "$WT/output" <<'PY'
import os, sys, glob
ms = []
for p in glob.glob(os.path.join(sys.argv[1], "*chunk-stream1-*")):
    try:
        ms.append(os.stat(p).st_mtime)
    except OSError:
        pass
print("%.3f" % max(ms) if ms else "0")
PY
}

# wait_resume <stage> <since epoch> <deadline s>: a programme chunk written
# after <since> AND after the running earshot container started. The second
# condition matters: the old earshot can still write a segment after <since>,
# while Compose stops it, and that segment says nothing about the new one.
# Prints the seconds from <since> to the chunk; returns 1 on timeout.
earshot_started() {   # epoch seconds, or 0 when there is no earshot container
    local id at
    id=$(dc ps -q earshot 2>/dev/null || true)
    at=$( [ -n "$id" ] && docker inspect -f '{{.State.StartedAt}}' "$id" 2>/dev/null || true)
    python3 - "$at" <<'PY2'
import sys, datetime
s = sys.argv[1].strip()
try:
    # Docker prints nanoseconds; Python reads at most microseconds
    head, _, frac = s.rstrip("Z").partition(".")
    t = datetime.datetime.strptime(head, "%Y-%m-%dT%H:%M:%S").replace(tzinfo=datetime.timezone.utc)
    print("%.3f" % (t.timestamp() + float("0." + (frac or "0"))))
except Exception:
    print("0")
PY2
}
wait_resume() {
    local t0 m e
    t0=$(date +%s)
    while :; do
        m=$(newest_chunk_mtime)
        e=$(earshot_started)
        if python3 -c "import sys; sys.exit(0 if float('$m') > max(float('$2'), float('$e')) else 1)"; then
            python3 -c "print('%.1f' % (float('$m') - float('$2')))"
            return 0
        fi
        [ $(( $(date +%s) - t0 )) -ge "$3" ] && return 1
        sleep 1
    done
}

check_manifest() {   # check_manifest <stage>
    # This checkout's reader for every release under test: it reads the init
    # segment, which is the same whatever a release's packager writes into the
    # manifest about channels.
    local name channels
    name=$(sed -n 's/^DASH_NAME=//p' "$WT/.env" | tail -1)
    name=${name:-hoast_demo}
    channels=$(python3 "$REPO/scripts/lib/programme-channels.py" "http://127.0.0.1:8080/dash/$name.mpd" 2>>"$RUNLOG" || true)
    if [ "$channels" = 16 ]; then
        result PASS "$1" manifest "the player serves /dash/$name.mpd with the 16-channel set"
    else
        result FAIL "$1" manifest "/dash/$name.mpd missing or without a 16-channel set (channels: ${channels:-unknown})"
    fi
}

telemetry_files() {   # name<TAB>lines for every file in the telemetry-data volume
    local img
    img=$(containers | awk '$1 == "telemetry" {print $4}' | head -1)
    [ -n "$img" ] || return 0
    docker run --rm --network none -v "${PROJECT}_telemetry-data:/d:ro" --entrypoint sh "$img" -c \
        'cd /d && for f in *; do [ -f "$f" ] && printf "%s\t%s\n" "$f" "$(wc -l < "$f")"; done' 2>/dev/null | sort
}

check_state() {   # check_state <stage> <before file>
    local after missing shorter
    after=$(telemetry_files)
    missing=$(printf '%s\n' "$after" | awk -F'\t' 'NR == FNR {have[$1] = 1; next} $1 != "" && !($1 in have) {print $1}' - "$2" | tr '\n' ' ')
    shorter=$(printf '%s\n' "$after" | awk -F'\t' 'NR == FNR {n[$1] = $2; next} $1 ~ /\.csv$/ && ($1 in n) && n[$1] + 0 < $2 + 0 {print $1 " " $2 "->" n[$1]}' - "$2" | tr '\n' ' ')
    if [ -z "$missing$shorter" ]; then
        result PASS "$1" state "$(wc -l < "$2" | tr -d ' ') telemetry files kept, no history shortened"
    else
        result FAIL "$1" state "missing: ${missing:-none}; shortened: ${shorter:-none}"
    fi
}

check_stable() {   # check_stable <stage>
    local before after
    before=$(containers | awk '{print $1, $5, $6}' | sort)
    sleep "$SOAK_S"
    after=$(containers | awk '{print $1, $5, $6}' | sort)
    if [ "$before" = "$after" ] && [ -z "$(containers | awk '$2 != "running" {print $1}')" ]; then
        result PASS "$1" stable "no container restarted or stopped in ${SOAK_S} s"
    else
        result FAIL "$1" stable "changed in ${SOAK_S} s: $(diff <(printf '%s\n' "$before") <(printf '%s\n' "$after") | grep '^>' | tr '\n' ' ')"
    fi
}

run_pipeline() {   # run_pipeline <stage>
    local out
    out=$LOGS/$STAMP-pipeline-$1.log
    # with pipefail the pipeline fails when test-pipeline.sh does
    if (cd "$WT" && clean_env bash scripts/test-pipeline.sh) 2>&1 | mask > "$out"; then
        result PASS "$1" pipeline "scripts/test-pipeline.sh: $(grep 'PASS' "$out" | tail -1 | sed 's/^\[test-pipeline\] //')"
    else
        result FAIL "$1" pipeline "scripts/test-pipeline.sh failed; see $out"
    fi
}

# move <stage> <ref> <image tag>: the README's upgrade steps, then the checks
move() {
    local stage=$1 ref=$2 tag=$3 before_state t_up secs
    before_state=$LOGS/$STAMP-state-before-$stage.tsv
    telemetry_files > "$before_state"
    log "[$stage] git checkout $ref, AMBI_BOX_TAG=$tag, docker compose up -d"
    git -C "$WT" checkout -q --detach "$ref" >>"$RUNLOG" 2>&1
    [ "$(git -C "$WT" rev-parse HEAD)" = "$(git rev-parse "$ref^{commit}")" ] \
        || { result FAIL "$stage" checkout "the test folder is not on $ref"; return 0; }
    env_set AMBI_BOX_TAG "$tag"
    if [ "$PULL" -eq 1 ] && ! have_images "$tag"; then
        dc pull >>"$RUNLOG" 2>&1 || result FAIL "$stage" pull "docker compose pull failed"
    fi
    t_up=$(python3 -c 'import time; print("%.3f" % time.time())')
    if dc up -d --pull never 2>&1 | mask >>"$RUNLOG"; then
        result PASS "$stage" up "docker compose up -d with the unchanged .env"
    else
        result FAIL "$stage" up "docker compose up -d failed; see $RUNLOG"
        return 0
    fi
    check_images "$stage" "$tag"
    wait_healthy "$stage" || true
    check_version "$stage" "$ref"
    if secs=$(wait_resume "$stage" "$t_up" "$RESUME_DEADLINE"); then
        result PASS "$stage" resume "the demo loop's first new segment came ${secs} s after up -d started"
    else
        result FAIL "$stage" resume "no new programme segment within ${RESUME_DEADLINE} s of up -d"
    fi
    check_manifest "$stage"
    check_state "$stage" "$before_state"
    check_stable "$stage"
    run_pipeline "$stage"
}

# ------------------------------------------------------------ install FROM
log "[install] git worktree add $FROM, scripts/setup.sh"
git worktree add --detach "$WT" "$FROM" >>"$RUNLOG" 2>&1
# setup prints the owner link with its secret; keep that out of every log
(cd "$WT" && clean_env sh scripts/setup.sh) > /dev/null 2>&1 || pre "scripts/setup.sh failed in the $FROM checkout"
env_set COMPOSE_PROJECT_NAME "$PROJECT"
env_set AMBI_BOX_TAG "$FROM_TAG"
# keep the loop on for the whole test, and fetch nothing
env_set TEL_IDLE_STOP_MIN 0
env_set VOD_ENABLED 0
[ -f "$REPO/content/demo.mp4" ] && cp "$REPO/content/demo.mp4" "$WT/content/demo.mp4"
mkdir -p "$WT/output"
grep -q '^COMPOSE_FILE=' "$WT/.env" || pre "setup.sh in $FROM did not write a pull-mode .env"
if [ "$PULL" -eq 1 ] && ! have_images "$FROM_TAG"; then
    log "[install] docker compose pull ($FROM_TAG)"
    dc pull >>"$RUNLOG" 2>&1 || pre "docker compose pull of the $FROM_TAG images failed; see $RUNLOG"
fi

if dc up -d --pull never 2>&1 | mask >>"$RUNLOG"; then
    result PASS install up "fresh $FROM install started"
else
    result FAIL install up "docker compose up -d failed on the fresh install; see $RUNLOG"
    exit 1
fi
check_images install "$FROM_TAG"
wait_healthy install || exit 1
check_version install "$FROM"
if secs=$(wait_resume install 0 "$RESUME_DEADLINE"); then
    result PASS install resume "the demo loop is producing segments"
else
    result FAIL install resume "no programme segment within ${RESUME_DEADLINE} s"
    exit 1
fi
run_pipeline install
# test-pipeline stops and restarts the loop; let it settle so the move starts
# from a running stream
wait_resume install "$(python3 -c 'import time; print(time.time())')" "$RESUME_DEADLINE" >/dev/null \
    || result FAIL install resume "the loop did not come back after test-pipeline.sh"

start_sampler
move upgrade "$TO_SHA" "$TO_TAG"
if [ "$ROLLBACK" -eq 1 ]; then
    move rollback "$FROM" "$FROM_TAG"
fi

# ------------------------------------------- probe: earshot recreated alone
# rtmp-ingest resolves earshot's name once, so after earshot is recreated on
# its own the relay keeps going only if the new container got the old
# address back. Docker often hands the freed address straight back, so the
# probe runs twice: a plain recreate, recorded as it falls, and one where a
# parked container holds the old address so earshot has to move.
svc_addr() { docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' "$(dc ps -q "$1")" 2>/dev/null | tr -s ' ' | sed 's/ $//'; }
svc_started() { docker inspect -f '{{.State.StartedAt}}' "$(dc ps -q "$1")" 2>/dev/null; }
now() { python3 -c 'import time; print("%.3f" % time.time())'; }
PARKER=$PROJECT-parker

probe() {   # probe <name> <park: 0|1>
    local addr0 addr1 ing0 ing1 t_up secs net img moved restarted
    addr0=$(svc_addr earshot); ing0=$(svc_started rtmp-ingest)
    if [ "$2" -eq 1 ]; then
        net=$(docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' "$(dc ps -q earshot)" | awk '{print $1}')
        img=$(containers | awk '$1 == "telemetry" {print $4}' | head -1)
        log "[probe $1] docker compose rm -sf earshot; park a container on $net; docker compose up -d earshot"
        t_up=$(now)
        dc rm -sf earshot >>"$RUNLOG" 2>&1 || true
        docker run -d --rm --name "$PARKER" --network "$net" --entrypoint sleep "$img" 600 >>"$RUNLOG" 2>&1 || true
        dc up -d --pull never earshot >>"$RUNLOG" 2>&1 || true
    else
        log "[probe $1] docker compose up -d --force-recreate earshot"
        t_up=$(now)
        dc up -d --force-recreate --pull never earshot >>"$RUNLOG" 2>&1 || true
    fi
    addr1=$(svc_addr earshot); ing1=$(svc_started rtmp-ingest)
    if [ "$addr0" = "$addr1" ]; then moved="earshot came back on the same address ($addr1)"; else moved="earshot moved from $addr0 to $addr1"; fi
    if [ "$ing0" = "$ing1" ]; then restarted="rtmp-ingest was not restarted"; else restarted="rtmp-ingest was restarted"; fi
    if secs=$(wait_resume probe "$t_up" "$PROBE_WAIT_S"); then
        if [ "$addr0" = "$addr1" ] || [ "$ing0" != "$ing1" ]; then
            result NOTE "probe $1" relay "the stream came back ${secs} s later: $moved, $restarted"
        else
            result NOTE "probe $1" relay "the stream came back ${secs} s later although $moved and $restarted; docs/TROUBLESHOOTING.md and docker-compose.yml say it cannot, so check them"
        fi
    else
        if [ "$addr0" != "$addr1" ] && [ "$ing0" = "$ing1" ]; then
            result PASS "probe $1" relay "as documented: $moved, $restarted, and no segment came in ${PROBE_WAIT_S} s"
        else
            result FAIL "probe $1" relay "no segment in ${PROBE_WAIT_S} s although $moved and $restarted"
        fi
        t_up=$(now)
        dc restart rtmp-ingest >>"$RUNLOG" 2>&1 || true
        if secs=$(wait_resume probe "$t_up" "$RESUME_DEADLINE"); then
            result PASS "probe $1" remedy "docker compose restart rtmp-ingest brought it back in ${secs} s"
        else
            result FAIL "probe $1" remedy "no segment within ${RESUME_DEADLINE} s of restarting rtmp-ingest"
        fi
    fi
    [ "$2" -eq 1 ] && docker stop "$PARKER" >/dev/null 2>&1 || true
}
probe recreate 0
probe moved 1

# ------------------------------------------------------------ summary
printf '%s' "$RESULTS" > "$LOGS/$STAMP-results.tsv"
log "results: $LOGS/$STAMP-results.tsv, segment samples: $LOGS/$STAMP-samples.tsv"
if [ "$FAILS" -eq 0 ]; then
    log "PASS ($FROM -> $TO$( [ "$ROLLBACK" -eq 1 ] && echo " -> $FROM"))"
    exit 0
fi
log "FAIL: $FAILS check(s) failed"
exit 1
