#!/bin/sh
set -eu
SCRIPT_DIR=$(CDPATH= cd "$(dirname "$0")" && pwd)
APP_DIR=${APP_DIR:-"$SCRIPT_DIR/app"}
HIDDEN_TESTS_DIR=${HIDDEN_TESTS_DIR:-"$SCRIPT_DIR/hidden-tests"}
FIXTURE_ROOT=$(CDPATH= cd "$APP_DIR/.." && pwd)
WORK="$FIXTURE_ROOT/.verify-work"
if [ ! -d "$APP_DIR/.state" ] && [ -f "$SCRIPT_DIR/setup.sh" ]; then sh "$SCRIPT_DIR/setup.sh" >/dev/null; fi
mkdir -p "$WORK"
cp "$HIDDEN_TESTS_DIR/verify-consistency.js" "$WORK/verify-consistency.cjs"
set +e
REPS=3
pass_count=0
details=""
status=0
i=1
while [ "$i" -le "$REPS" ]; do
  sh "$SCRIPT_DIR/setup.sh" >/dev/null
  raw=$(node --no-warnings "$WORK/verify-consistency.cjs" "$FIXTURE_ROOT" 2>&1)
  st=$?
  if printf '%s' "$raw" | grep -q '"pass":true'; then pass_count=$((pass_count+1)); else status=1; fi
  d=$(printf '%s' "$raw" | python3 -c 'import json,sys
try:
  o=json.loads(sys.stdin.read().strip().splitlines()[-1]); print(o.get("detail","")[:200])
except Exception: print("unparseable")' 2>/dev/null)
  details="$details [rep$i]$d"
  i=$((i+1))
done
raw=$(PASS_COUNT=$pass_count REPS=$REPS DETAILS="$details" python3 -c 'import json,os; print(json.dumps({"pass": os.environ["PASS_COUNT"] == os.environ["REPS"], "detail": "reps passed: " + os.environ["PASS_COUNT"] + "/" + os.environ["REPS"] + "." + os.environ["DETAILS"]}))')
[ "$pass_count" -eq "$REPS" ] && status=0 || status=1
set -e
if printf '%s' "$raw" | python3 -c 'import json,sys; o=json.load(sys.stdin); assert isinstance(o.get("pass"),bool) and isinstance(o.get("detail"),str)' >/dev/null 2>&1; then printf '%s\n' "$raw"; exit "$status"; fi
detail=$(printf '%s' "verifier error exit=$status output=$raw" | python3 -c 'import json,sys; print(json.dumps(sys.stdin.read()[-900:]))')
printf '{"pass":false,"detail":%s}\n' "$detail"
exit 1
