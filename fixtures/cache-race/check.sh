#!/bin/sh
set -eu
SCRIPT_DIR=$(CDPATH= cd "$(dirname "$0")" && pwd)
APP_DIR=${APP_DIR:-"$SCRIPT_DIR/app"}
run_with_timeout() {
 seconds="$1"; shift
 if command -v timeout >/dev/null 2>&1; then timeout "$seconds" "$@"; else python3 - "$seconds" "$@" <<'PY'
import subprocess, sys
try: raise SystemExit(subprocess.run(sys.argv[2:], timeout=float(sys.argv[1])).returncode)
except subprocess.TimeoutExpired: raise SystemExit(124)
PY
 fi
}
sh "$SCRIPT_DIR/setup.sh" >/dev/null
set +e
run_with_timeout 20 node "$APP_DIR/tests/consistency.visible.js"
status=$?
set -e
sh "$SCRIPT_DIR/setup.sh" >/dev/null
exit "$status"
