#!/bin/sh
# Trickle watcher v2: spends rolling-window starts in priority order.
# 1. fork cr-unguided-r2 replication cell (needs 2 slots) — science first
# 2. patch recovery for pre-persistence cells (needs 4 slots) — demo polish
# Polls every 8 minutes. Logs to /tmp/fk-watcher.log. Safe to kill anytime.
cd /Users/nikolassapalidis/Developer/forkatlas || exit 1

echo "$(date -u '+%H:%M') watcher v2 started" >> /tmp/fk-watcher.log

for i in $(seq 1 60); do
  line=$(node scripts/matrix-queue.mjs status 2>/dev/null | head -1)
  remaining=$(echo "$line" | sed -n 's/.*used, \([0-9]*\) remaining.*/\1/p')
  echo "$(date -u '+%H:%M') slots remaining: ${remaining:-unknown}" >> /tmp/fk-watcher.log

  # priority 1: fork the replication cell if not yet forked
  phase=$(python3 -c "
import json
try:
    print(json.load(open('data/runs/fk-devin-mxn6234t/driver-state.json')).get('phase',''))
except Exception:
    print('missing')
" 2>/dev/null)
  if [ "$phase" = "primed" ] && [ "${remaining:-0}" -ge 2 ] 2>/dev/null; then
    echo "$(date -u '+%H:%M') firing cr-unguided-r2 fork" >> /tmp/fk-watcher.log
    node scripts/devin-run.mjs fork --run data/runs/fk-devin-mxn6234t --factor 2 >> /tmp/fk-watcher.log 2>&1
    echo "$(date -u '+%H:%M') fork attempt finished — CHECK /tmp/fk-watcher.log, then spawn branch subagents per data/runs/fk-devin-mxn6234t/NEXT-STEPS.md" >> /tmp/fk-watcher.log
    continue
  fi

  # priority 2: patch recovery
  if [ "${remaining:-0}" -ge 4 ] 2>/dev/null; then
    if [ ! -f data/runs/fk-devin-mxmw28i2/patches/branch-1.patch ] || [ ! -f data/runs/fk-devin-mxn0409w/patches/branch-1.patch ]; then
      echo "$(date -u '+%H:%M') firing patch recovery" >> /tmp/fk-watcher.log
      node scripts/recover-patches.mjs fk-devin-mxmw28i2 fk-devin-mxmy920q fk-devin-mxn0409w >> /tmp/fk-watcher.log 2>&1
      echo "$(date -u '+%H:%M') patch recovery finished" >> /tmp/fk-watcher.log
      continue
    fi
  fi
  sleep 480
done
echo "$(date -u '+%H:%M') watcher exiting after 8h" >> /tmp/fk-watcher.log
