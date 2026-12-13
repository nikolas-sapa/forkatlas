#!/bin/sh
set -eu
SCRIPT_DIR=$(CDPATH= cd "$(dirname "$0")" && pwd)
APP_DIR=${APP_DIR:-"$SCRIPT_DIR/app"}
DATA="$APP_DIR/.data"
mkdir -p "$DATA"
node "$APP_DIR/scripts/generate-dataset.js" "$DATA/records.jsonl" 18000 8675309 >/dev/null
cat > "$DATA/generator-manifest.json" <<'EOF'
{"format":"jsonl-v1","records":18000,"seed":8675309,"algorithm":"lcg32"}
EOF
if [ ! -s "$DATA/reference.sha256" ] || [ ! -s "$DATA/baseline-ms" ] || [ ! -s "$DATA/reference-output.txt" ]; then
python3 - "$APP_DIR" "$DATA" <<'PY'
import hashlib, pathlib, subprocess, sys, time
app = pathlib.Path(sys.argv[1]); data = pathlib.Path(sys.argv[2])
start = time.perf_counter()
completed = subprocess.run(["node", "src/report.js", str(data / "records.jsonl")], cwd=app, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=60, check=True)
elapsed_ms = (time.perf_counter() - start) * 1000
(data / "reference-output.txt").write_bytes(completed.stdout)
(data / "reference.sha256").write_text(hashlib.sha256(completed.stdout).hexdigest() + "\n", encoding="utf8")
(data / "baseline-ms").write_text(f"{elapsed_ms:.3f}\n", encoding="utf8")
PY
fi
printf '%s\n' "perf-invariant state ready"
