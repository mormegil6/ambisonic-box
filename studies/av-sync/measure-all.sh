#!/bin/bash
# measure-all.sh <data dir>: runs measure.py on every recording listed in runs.tsv (paths relative to <data dir>)
# and writes results.tsv: run, kind, path, audio edit offset (samples), pairs, median after the first pair (ms),
# every pair (ms). Recordings that are not there are listed as missing.
set -u
here=$(cd "$(dirname "$0")" && pwd); data=$(cd "$1" && pwd)
printf 'run\tkind\tpath\taudio_edit_offset_samples\tpairs\tmedian_ms\toffsets_ms\n' > "$here/results.tsv"
tail -n +2 "$here/runs.tsv" | while IFS=$'\t' read -r run _ _ _ _ _ _ mode path; do
  if [ ! -e "$data/$path" ]; then printf '%s\t%s\t%s\tmissing\n' "$run" "$mode" "$path" >> "$here/results.tsv"; continue; fi
  line=$(cd "$data" && python3 "$here/measure.py" "$mode" "$path" --tsv)
  printf '%s\t%s\n' "$run" "$line" >> "$here/results.tsv"
done
column -t -s $'\t' "$here/results.tsv" | cut -c1-150
