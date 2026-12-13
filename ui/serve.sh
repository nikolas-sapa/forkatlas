#!/bin/sh
set -eu

PORT="${1:-8000}"
ROOT="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"

printf 'forkatlas replay: http://localhost:%s/ui/\n' "$PORT"
printf 'serving repository root: %s\n' "$ROOT"
cd "$ROOT"
exec python3 -m http.server "$PORT"
