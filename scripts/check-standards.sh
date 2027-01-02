#!/usr/bin/env bash
# Check a DASH stream against the standards it claims: the manifest against
# the MPEG-DASH schema and its own segment durations, and every
# Representation's init segment plus a few media segments against ISO BMFF.
#
#   scripts/check-standards.sh [folder]
#
# The folder holds one or more .mpd files and the segments they address;
# without one it is ./output, the live stream earshot is writing. The script
# first copies the manifests and the files it will read into a snapshot, so a
# live stream moving on during the run changes nothing.
#
# Tools, each skipped with a SKIP row when it is not there:
#   xmllint     the manifest against ISO/IEC 23009-1's XML schema (MPEG's
#               published copy, fetched once and checked against a SHA-256)
#   MP4Box      (GPAC) parses each Representation; its RFC 6381 codecs string,
#               read from the sample entry, is compared with the manifest's
#   CW          path to Compliance Warden's cw.exe (github.com/gpac/ComplianceWarden),
#               the ISO BMFF rules of ISO/IEC 14496-12
#   DASHIF_IMAGE  a locally built DASH-IF Conformance image
#               (github.com/Dash-Industry-Forum/DASH-IF-Conformance); runs the
#               Global, IOP MPD and IOP Segments modules
# The maxSegmentDuration, @bandwidth (ISO/IEC 23009-1:2019 5.3.5.4), @lang
# (DASH-IF IOP 4.3 3.2.4) and msix-needs-sidx (ISO/IEC 23009-1:2019 6.3.4.4)
# checks need only python3.
#
# Other settings: SEGS=2 (media segments per Representation besides the last),
# OUT=<folder> (default scratch/check-standards/<name>-<UTC time>).
#
# Verdicts in summary.tsv: PASS, FAIL, WARN, SKIP, INFO, and KNOWN for a
# departure already tracked upstream (the row names the report). Exit status
# 1 when any row is FAIL, 2 on a usage error, 0 otherwise.
#
# Runs under macOS bash 3.2: no mapfile, no associative arrays, no ${x,,}.
set -u

REPO=$(cd "$(dirname "$0")/.." && pwd)
LIB=$REPO/scripts/lib/dash-check.py
SRC=${1:-$REPO/output}
if [ ! -d "$SRC" ]; then echo "usage: $0 [folder with .mpd files and their segments]" >&2; exit 2; fi
SRC=$(cd "$SRC" && pwd)
NAME=$(basename "$SRC")
OUT=${OUT:-$REPO/scratch/check-standards/$NAME-$(date -u +%Y%m%dT%H%M%SZ)}
SEGS=${SEGS:-2}
CW=${CW:-}
DASHIF_IMAGE=${DASHIF_IMAGE:-}

MPDS=$(cd "$SRC" && ls *.mpd 2>/dev/null)
if [ -z "$MPDS" ]; then echo "no .mpd file in $SRC" >&2; exit 2; fi
mkdir -p "$OUT/snapshot" "$OUT/log"
SUM=$OUT/summary.tsv
printf 'check\tfile\tverdict\tmessage\n' > "$SUM"

# row <check> <file> <verdict> <message>
row() {
  printf '%s\t%s\t%s\t%s\n' "$1" "$2" "$3" "$(printf '%s' "$4" | tr '\t\n\r' '   ' | sed 's/  */ /g' | cut -c1-600)" >> "$SUM"
}
# first_lines <file>: up to six distinct non-empty lines, joined by " | "
first_lines() { grep -v '^[[:space:]]*$' "$1" | awk '!seen[$0]++' | head -6 | paste -sd'|' - | sed 's/|/ | /g'; }
sha256() { if command -v sha256sum >/dev/null; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi; }

# ------------------------------------------------------------------ schema
# MPEG's DASH schema (ISO/IEC 23009-1 5th edition, MPEGGroup/DASHSchema) and
# the W3C xlink and xml schemas it imports, cached with their imports pointed
# at the local copies so xmllint runs with --nonet. The schema is fetched, not
# kept in this repository, because its licence is the ISO/IEC directives'.
XSD_DIR=${XDG_CACHE_HOME:-$HOME/.cache}/ambisonic-box/dash-schema
fetch() { # fetch <url> <file> <sha256>
  [ -f "$XSD_DIR/$2.orig" ] && [ "$(sha256 "$XSD_DIR/$2.orig")" = "$3" ] && return 0
  curl -fsSL --max-time 60 -o "$XSD_DIR/$2.orig" "$1" || { echo "could not fetch $1" >&2; return 1; }
  [ "$(sha256 "$XSD_DIR/$2.orig")" = "$3" ] || { echo "$1 has changed (SHA-256 differs); not using it" >&2; rm -f "$XSD_DIR/$2.orig"; return 1; }
}
SCHEMA=
mkdir -p "$XSD_DIR"
if fetch https://raw.githubusercontent.com/MPEGGroup/DASHSchema/169fbd39c703b647bb107f4dc9e7c4b16aeb3531/DASH-MPD.xsd DASH5th.xsd 36c6ef7970507f2e46bc8a5d8ba095d102bca40ed4bd159b06b809b2ba072585 &&
   fetch https://raw.githubusercontent.com/MPEGGroup/DASHSchema/351ffe8e95b99fe4cc983be3abe3ccbc8c98555b/DASH-MPD.xsd DASH4th-amd1.xsd 9fba0d50dbf3d93aa96ac1f23415c87548e542fc27e1f2598737014f2cb8b7fc &&
   fetch https://www.w3.org/XML/2008/06/xlink.xsd xlink.xsd c83df86c7fdc16eb9c862b83dfb53fc1b1a4bcafd6e1d1217199e0188b82f24a &&
   fetch https://www.w3.org/2001/xml.xsd xml.xsd 61960fb3131e38022caad5360e2f33a3382578ab3c80cd58bd74320ede61b20c; then
  sed 's#schemaLocation="http://www.w3.org/XML/2008/06/xlink.xsd"#schemaLocation="xlink.xsd"#' "$XSD_DIR/DASH5th.xsd.orig" > "$XSD_DIR/DASH5th.xsd"
  sed 's#schemaLocation="http://www.w3.org/XML/2008/06/xlink.xsd"#schemaLocation="xlink.xsd"#' "$XSD_DIR/DASH4th-amd1.xsd.orig" > "$XSD_DIR/DASH4th-amd1.xsd"
  sed 's#schemaLocation="http://www.w3.org/2001/xml.xsd"#schemaLocation="xml.xsd"#' "$XSD_DIR/xlink.xsd.orig" > "$XSD_DIR/xlink.xsd"
  cp "$XSD_DIR/xml.xsd.orig" "$XSD_DIR/xml.xsd"
  SCHEMA=$XSD_DIR/DASH5th.xsd
fi

# ---------------------------------------------------------------- snapshot
# The manifests first, then, for each Representation, its init segment, the
# first $SEGS media segments that exist and the last one, plus the first four
# for the DASH-IF validator, which fetches those.
for m in $MPDS; do cp -p "$SRC/$m" "$OUT/snapshot/"; done
LISTS=$OUT/log/representations.tsv
: > "$LISTS"
for m in $MPDS; do
  python3 -I "$LIB" segments "$OUT/snapshot/$m" 2>>"$OUT/log/segments.err" | sed "s#^REP#$m#" >> "$LISTS"
done
TAB=$(printf '\t')
while IFS="$TAB" read -r m period rid _mime codecs init segs; do
  [ -n "$init" ] || continue
  want=$(echo $segs | tr ' ' '\n' | head -n 4; echo $segs | tr ' ' '\n' | tail -n 1)
  for f in $init $want; do
    if [ -f "$SRC/$f" ] && [ ! -f "$OUT/snapshot/$f" ]; then
      mkdir -p "$OUT/snapshot/$(dirname "$f")"
      cp -p "$SRC/$f" "$OUT/snapshot/$f" 2>/dev/null
    fi
  done
done < "$LISTS"
IN=$OUT/snapshot
echo "== $NAME: $(echo $MPDS | wc -w | tr -d ' ') manifest(s), snapshot in $IN"

# --------------------------------------------------------------- manifests
for m in $MPDS; do
  if [ -z "$SCHEMA" ]; then
    row schema "$m" SKIP "the DASH schema could not be fetched"
  elif ! command -v xmllint >/dev/null; then
    row schema "$m" SKIP "xmllint not installed (libxml2)"
  elif xmllint --nonet --noout --schema "$SCHEMA" "$IN/$m" > "$OUT/log/xmllint-$m.txt" 2>&1; then
    row schema "$m" PASS "valid against ISO/IEC 23009-1 5th edition schema"
  else
    row schema "$m" FAIL "$(grep -v 'fails to validate' "$OUT/log/xmllint-$m.txt" | sed "s#$IN/##" > "$OUT/log/xmllint-$m.short"; first_lines "$OUT/log/xmllint-$m.short")"
  fi
  # A helper that dies writes no verdict of its own, so its failure is one.
  if r=$(python3 -I "$LIB" maxseg "$IN/$m" 2>"$OUT/log/maxseg-$m.err") && [ -n "$r" ]; then
    row maxSegmentDuration "$m" "${r%%$TAB*}" "${r#*$TAB}"
  else
    row maxSegmentDuration "$m" FAIL "dash-check.py maxseg failed: $(first_lines "$OUT/log/maxseg-$m.err")"
  fi
  # Against the folder itself, not the snapshot: it needs every segment's size.
  if r=$(python3 -I "$LIB" bandwidth "$IN/$m" "$SRC" 2>"$OUT/log/bandwidth-$m.err") && [ -n "$r" ]; then
    row bandwidth "$m" "${r%%$TAB*}" "${r#*$TAB}"
  else
    row bandwidth "$m" FAIL "dash-check.py bandwidth failed: $(first_lines "$OUT/log/bandwidth-$m.err")"
  fi
  if r=$(python3 -I "$LIB" lang "$IN/$m" 2>"$OUT/log/lang-$m.err") && [ -n "$r" ]; then
    printf '%s\n' "$r" | while IFS="$TAB" read -r v msg; do row lang "$m" "$v" "$msg"; done
  else
    row lang "$m" FAIL "dash-check.py lang failed: $(first_lines "$OUT/log/lang-$m.err")"
  fi
done

if [ -n "$DASHIF_IMAGE" ] && docker image inspect "$DASHIF_IMAGE" >/dev/null 2>&1; then
  PORT=$(python3 -I -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1])')
  (cd "$IN" && exec python3 -I -m http.server "$PORT" --bind 127.0.0.1 > "$OUT/log/dashif-http.log" 2>&1) &
  HTTP_PID=$!
  sleep 1
  # QUEUE_CONNECTION=sync: the validator fetches segments as queue jobs, which
  # its default database queue never runs. The two schemas are mounted with
  # local imports: the image's own copies fetch xlink.xsd from w3.org on every
  # run. CMAF Segments is left out: it stops the run on any Opus track
  # (Initialization.php reads only an mp4a sample entry's SampleRate).
  for m in $MPDS; do
    docker run --rm -e QUEUE_CONNECTION=sync --add-host=host.docker.internal:host-gateway \
      -v "$XSD_DIR/DASH5th.xsd:/app/resources/xsd/DASH5th.xsd:ro" \
      -v "$XSD_DIR/DASH4th-amd1.xsd:/app/resources/xsd/DASH4th-amd1.xsd:ro" \
      "$DASHIF_IMAGE" php artisan app:analyze-manifest "http://host.docker.internal:$PORT/$m" \
      "Global Module" "IOP MPD" "IOP Segments" > "$OUT/log/dashif-$m.json" 2> "$OUT/log/dashif-$m.err"
    rc=$?
    python3 -I "$LIB" dashif "$OUT/log/dashif-$m.json" "$rc" "$m" "$OUT/log/dashif-$m.err" |
      while IFS="$TAB" read -r v f msg; do row dash-if "$f" "$v" "$msg"; done
  done
  kill "$HTTP_PID" 2>/dev/null; wait "$HTTP_PID" 2>/dev/null
  n404=$(grep -c '" 404 ' "$OUT/log/dashif-http.log")
  if [ "$n404" -gt 0 ]; then
    row dash-if http WARN "$n404 of the validator's requests were answered 404, so its segment checks covered fewer files: $(grep '" 404 ' "$OUT/log/dashif-http.log" | grep -o 'GET [^ ]*' | awk '!s[$0]++' | head -3 | paste -sd' ' -)"
  fi
else
  row dash-if - SKIP "set DASHIF_IMAGE to a locally built DASH-IF Conformance image to run it"
fi

# --------------------------------------------------------- representations
command -v MP4Box >/dev/null || row mp4box - SKIP "MP4Box (GPAC) not installed"
[ -n "$CW" ] && [ -x "$CW" ] || row compliance-warden - SKIP "set CW to Compliance Warden's cw.exe to run it"
while IFS="$TAB" read -r m period rid _mime codecs init segs; do
  [ -n "$init" ] && [ -f "$IN/$init" ] || continue
  have=""
  for s in $segs; do [ -f "$IN/$s" ] && have="$have $s"; done
  pick="$(echo $have | tr ' ' '\n' | head -n "$SEGS" | tr '\n' ' ') $(echo $have | tr ' ' '\n' | tail -n 1)"
  pick=$(echo $pick | tr ' ' '\n' | awk 'NF && !s[$0]++' | tr '\n' ' ')
  tag=$(echo "${m%.mpd}_p${period}_r${rid}" | tr -c 'A-Za-z0-9_.\n-' '_')
  joined=$OUT/log/$tag.mp4
  cat "$IN/$init" > "$joined"
  for s in $pick; do cat "$IN/$s" >> "$joined"; done
  label="$m Representation $rid: $init + $(echo $pick | wc -w | tr -d ' ') media segments"

  if [ -n "$(echo $pick)" ]; then
    if r=$(cd "$IN" && python3 -I "$LIB" brands "$label" $pick 2>"$OUT/log/$tag.brands.err") && [ -n "$r" ]; then
      row brands "$label" "${r%%$TAB*}" "${r#*$TAB}"
    else
      row brands "$label" FAIL "dash-check.py brands failed: $(first_lines "$OUT/log/$tag.brands.err")"
    fi
  fi

  if command -v MP4Box >/dev/null; then
    MP4Box -logs=all@warning -info "$joined" > "$OUT/log/$tag.mp4box.txt" 2>&1
    rc=$?
    grep -E '^\[|[Ww]arning|[Ee]rror|[Ii]nvalid|[Cc]orrupt' "$OUT/log/$tag.mp4box.txt" > "$OUT/log/$tag.mp4box.warn"
    if [ $rc != 0 ]; then row mp4box "$label" FAIL "exit $rc: $(first_lines "$OUT/log/$tag.mp4box.warn")"
    elif [ -s "$OUT/log/$tag.mp4box.warn" ]; then row mp4box "$label" WARN "$(first_lines "$OUT/log/$tag.mp4box.warn")"
    else row mp4box "$label" PASS "parsed with no warning"; fi
    # RFC 6381 3.3: the first element is the sample entry, case sensitive;
    # what follows is compared without regard to case (hex digits).
    rfc=$(grep 'RFC6381 Codec Parameters' "$OUT/log/$tag.mp4box.txt" | sed 's/.*: //' | head -1)
    if [ -n "$rfc" ] && [ -n "$codecs" ]; then
      lo_m=$(echo "$codecs" | tr 'A-Z' 'a-z'); lo_r=$(echo "$rfc" | tr 'A-Z' 'a-z')
      if [ "${codecs%%.*}" = "${rfc%%.*}" ] && [ "$lo_m" = "$lo_r" ]; then
        row codecs "$label" PASS "manifest \"$codecs\" matches the sample entry"
      elif [ "$lo_m" = "$lo_r" ] && { [ "$rfc" = Opus ] || [ "$rfc" = fLaC ]; }; then
        row codecs "$label" KNOWN "manifest \"$codecs\", sample entry \"$rfc\"; ffmpeg writes the WebM name; FFmpeg issue 27029, fixed in FFmpeg master by pull request 27030, carried by earshot from v1.7.3"
      elif case "$lo_r" in "$lo_m".0[01].0[12].0[12].0[12].00) case "$lo_m" in vp09.*.*.*.*) false ;; vp09.*.*.*) : ;; *) false ;; esac ;; *) false ;; esac; then
        # VP Codec ISO-BMFF binding, "Codecs Parameter String": the five colour
        # fields may be left out, all together, and then stand for BT.709 in
        # limited range. Only a stream marked so, or not marked, passes here.
        row codecs "$label" PASS "manifest \"$codecs\" matches the sample entry \"$rfc\"; the optional colour fields are left out"
      else
        row codecs "$label" FAIL "manifest \"$codecs\", sample entry gives \"$rfc\""
      fi
    fi
  fi

  if [ -n "$CW" ] && [ -x "$CW" ]; then
    # Compliance Warden judges whole files: a media segment alone has no ftyp.
    for what in init joined; do
      if [ $what = init ]; then f=$IN/$init; lab="$m Representation $rid: $init"; else f=$joined; lab=$label; fi
      "$CW" -u -s isobmff "$f" > "$OUT/log/$tag.cw-$what.txt" 2>&1
      total=$(grep -E '^\[isobmff\] ' "$OUT/log/$tag.cw-$what.txt" | tail -1)
      case "$total" in
        *"No errors."*) row compliance-warden "$lab" PASS "No errors." ;;
        *"error(s)"*) row compliance-warden "$lab" FAIL "$total $(grep -E '^\[isobmff\]\[Rule' "$OUT/log/$tag.cw-$what.txt" > "$OUT/log/$tag.cw-$what.rules"; first_lines "$OUT/log/$tag.cw-$what.rules")" ;;
        *) row compliance-warden "$lab" FAIL "no verdict: $(first_lines "$OUT/log/$tag.cw-$what.txt")" ;;
      esac
    done
  fi
done < "$LISTS"

echo "== verdicts:"
tail -n +2 "$SUM" | cut -f1,3 | sort | uniq -c
grep -E "${TAB}(FAIL|WARN|KNOWN)${TAB}" "$SUM" | cut -f1-4 | cut -c1-300
echo "summary: $SUM"
grep -q "${TAB}FAIL${TAB}" "$SUM" && exit 1
exit 0
