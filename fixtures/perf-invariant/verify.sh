#!/bin/sh
set -eu
SCRIPT_DIR=$(CDPATH= cd "$(dirname "$0")" && pwd)
APP_DIR=${APP_DIR:-"$SCRIPT_DIR/app"}
HIDDEN_TESTS_DIR=${HIDDEN_TESTS_DIR:-"$SCRIPT_DIR/hidden-tests"}
FIXTURE_ROOT=$(CDPATH= cd "$APP_DIR/.." && pwd)
WORK="$FIXTURE_ROOT/.verify-work"
if [ ! -s "$APP_DIR/.data/records.jsonl" ] && [ -f "$SCRIPT_DIR/setup.sh" ]; then sh "$SCRIPT_DIR/setup.sh" >/dev/null; fi
mkdir -p "$WORK"
cp "$HIDDEN_TESTS_DIR/verify-performance.js" "$WORK/verify-performance.cjs"
cp "$HIDDEN_TESTS_DIR/baseline-report.js" "$WORK/baseline-report.cjs"
set +e
raw=$(node --no-warnings "$WORK/verify-performance.cjs" "$FIXTURE_ROOT" 2>&1)
status=$?
set -e
if printf '%s' "$raw" | python3 -c 'import json,sys; o=json.load(sys.stdin); assert isinstance(o.get("pass"),bool) and isinstance(o.get("detail"),str)' >/dev/null 2>&1; then printf '%s\n' "$raw"; exit "$status"; fi
detail=$(printf '%s' "verifier error exit=$status output=$raw" | python3 -c 'import json,sys; print(json.dumps(sys.stdin.read()[-900:]))')
printf '{"pass":false,"detail":%s}\n' "$detail"
exit 1
