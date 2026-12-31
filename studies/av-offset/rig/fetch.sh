#!/bin/bash
# Move a recording from the Pi to this computer: copy it, compare the two by checksum, and only then remove the Pi's.
# usage: fetch.sh <[user@]pi> <file on the Pi> <file here>
set -euo pipefail
PI=$1 from=$2 to=$3
case $from in *[!A-Za-z0-9._/+-]*) echo "fetch.sh: unexpected character in $from" >&2; exit 1;; esac
scp -q "$PI:$from" "$to"
there=$(ssh "$PI" "sha256sum '$from'" | cut -d' ' -f1)
here=$(shasum -a 256 "$to" | cut -d' ' -f1)
if [ -z "$here" ] || [ "$here" != "$there" ]; then echo "fetch.sh: $to differs from $PI:$from, both kept" >&2; exit 1; fi
ssh "$PI" "rm -- '$from'"
