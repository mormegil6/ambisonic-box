#!/usr/bin/env bash
# Write the standards report that goes with a release: check-standards.sh on
# the live stream of the running stack, under each packager, as one Markdown
# file to attach to the GitHub release.
#
#   scripts/release-report.sh [folder]      default scratch/release-report
#
# Needs the stack running from the images to report on, with a show on air (the
# demo loop is enough). It restarts earshot twice, once for each packager, and
# at the end starts it as docker compose has it configured. Do not run it on a
# host with viewers. Tools and settings (CW, DASHIF_IMAGE, SEGS) are
# check-standards.sh's; a tool that is missing shows as SKIP in the report.
#
# Exit status 1 when a check failed or a packager wrote no stream. The report
# is written either way.
#
# Runs under macOS bash 3.2.
set -u
cd "$(dirname "$0")/.." || exit 2
OUT=${1:-scratch/release-report}
mkdir -p "$OUT" || exit 2
OUT=$(cd "$OUT" && pwd)
V=$(docker compose exec -T telemetry python3 -c 'import json,urllib.request as u; print(json.load(u.urlopen("http://127.0.0.1:8090/api/live", timeout=5)).get("version", ""))' 2>/dev/null | tr -d '\r')
[ -n "$V" ] || { echo "the stack does not answer: start it first (docker compose up -d)" >&2; exit 2; }
R=$OUT/standards-report-v${V#v}.md
rc=0

# shellcheck disable=SC2329 # called by the trap
restore() { docker compose up -d --no-build earshot >/dev/null 2>&1; }
trap restore EXIT
trap 'exit 130' INT TERM

{
  echo "# Standards report, Ambisonic Box v${V#v}"
  echo
  echo "Made on $(date -u +%Y-%m-%d) by [\`scripts/release-report.sh\`](https://github.com/mormegil6/ambisonic-box/blob/main/scripts/release-report.sh) from the live stream of a running stack, once with each packager. [docs/STANDARDS.md](https://github.com/mormegil6/ambisonic-box/blob/main/docs/STANDARDS.md) says which standards the stream claims and where it departs from them."
  echo
  echo "earshot image: \`$(docker inspect --format '{{.Config.Image}} {{.Image}}' "$(docker compose ps -q earshot)")\`"
} > "$R"

for p in ffmpeg gpac; do
  echo "== PACKAGER=$p"
  S=$OUT/$p
  if [ -e "$S" ]; then mv "$S" "$S-before-$(date -u +%Y%m%dT%H%M%SZ)"; fi
  touch "$OUT/.started"
  PACKAGER=$p docker compose up -d --no-build --force-recreate earshot >/dev/null 2>&1 || { echo "earshot did not start with PACKAGER=$p" >&2; rc=1; continue; }
  # Only files written since: earshot empties ./output when it starts, but the
  # previous run's stream is still there for the first second or two.
  n=0; m=0
  for _ in $(seq 1 60); do
    n=$(find output -newer "$OUT/.started" -name '*stream0*' ! -name '*init*' ! -name '*.tmp' 2>/dev/null | wc -l)
    m=$(find output -newer "$OUT/.started" -name '*.mpd' 2>/dev/null | wc -l)
    if [ "$n" -ge 6 ] && [ "$m" -ge 1 ]; then break; fi
    sleep 2
  done
  printf '\n## Packager %s\n\n' "$p" >> "$R"
  if [ "$n" -lt 6 ] || [ "$m" -lt 1 ]; then
    echo "No stream within two minutes." | tee -a "$R"; rc=1; continue
  fi
  OUT=$S scripts/check-standards.sh > "$OUT/$p.log" 2>&1 || rc=1
  python3 - "$S/summary.tsv" >> "$R" <<'PY'
import csv, collections, sys
rows = list(csv.DictReader(open(sys.argv[1]), delimiter='\t', quoting=csv.QUOTE_NONE))
n = collections.Counter(r['verdict'] for r in rows)
print(', '.join(f'{n[v]} {v}' for v in ('PASS', 'KNOWN', 'WARN', 'FAIL', 'SKIP', 'INFO') if n[v]) + '\n')
print('| Check | On | Verdict | Message |\n|---|---|---|---|')
for r in rows:
    print('| ' + ' | '.join((r[k] or '').replace('|', '\\|') for k in ('check', 'file', 'verdict', 'message')) + ' |')
PY
done
echo "$R"
exit $rc
