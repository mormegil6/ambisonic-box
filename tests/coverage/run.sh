#!/usr/bin/env bash
# Runs the quick Python tests under coverage.py and reports how much of
# telemetry and the SRT gateway they execute.
#   tests/coverage/run.sh [output folder]     default scratch/coverage-report
# PYTHON=<interpreter with coverage installed> picks the Python. Fails when a
# test fails, never because of the figure itself.
set -euo pipefail
cd "$(dirname "$0")/../.."
PYTHON=${PYTHON:-python3}
OUT=${1:-scratch/coverage-report}
mkdir -p "$OUT"
COVERAGE_FILE=$(cd "$OUT" && pwd)/data
export COVERAGE_FILE
FILES=telemetry/collect.py,services/srt-gateway/gateway.py
"$PYTHON" -m coverage erase
failed=0
for t in tests/telemetry/test_*.py tests/projection/test_*.py tests/loudness/test_*.py tests/privacy/test_*.py; do
  if ! "$PYTHON" -m coverage run --append --branch --include="$FILES" "$t" > "$OUT/test.log" 2>&1; then
    failed=1
    echo "FAILED under coverage: $t"
    tail -20 "$OUT/test.log"
  fi
done
"$PYTHON" -m coverage report --format=markdown | tee "$OUT/report.md"
"$PYTHON" -m coverage html -q -d "$OUT/html"
exit "$failed"
