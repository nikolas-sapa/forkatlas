#!/bin/sh
# Trickle watcher: as rolling-window starts free up, spend them in priority order.
# 1. re-verify unguided branch 2 (harness_error) — costs 1-2 starts now that pass verdicts are reused
# 2. patch recovery for pre-persistence cells — ~1 start per branch
# Polls every 8 minutes. Logs to /tmp/fk-watcher.log. Safe to kill anytime.
cd /Users/nikolassapalidis/Developer/forkatlas || exit 1

echo "$(date -u '+%H:%M') watcher started" >> /tmp/fk-watcher.log

for i in $(seq 1 60); do
  line=$(node scripts/matrix-queue.mjs status 2>/dev/null | head -1)
  remaining=$(echo "$line" | sed -n 's/.*used, \([0-9]*\) remaining.*/\1/p')
  echo "$(date -u '+%H:%M') slots remaining: ${remaining:-unknown}" >> /tmp/fk-watcher.log

  if [ "${remaining:-0}" -ge 2 ] 2>/dev/null; then
    # priority 1: unguided branch 2 re-verification
    verdict2=$(python3 -c "
import json
try:
    m = json.load(open('data/runs/fk-devin-mxn10v7j/manifest.json'))
    print([b.get('verdict') for b in m['branches'] if b['branchIndex']==2][0])
except Exception:
    print('unknown')
" 2>/dev/null)
    if [ "$verdict2" = "harness_error" ]; then
      echo "$(date -u '+%H:%M') firing branch-2 re-verification" >> /tmp/fk-watcher.log
      node scripts/devin-run.mjs verify --run data/runs/fk-devin-mxn10v7j >> /tmp/fk-watcher.log 2>&1
      echo "$(date -u '+%H:%M') re-verification finished" >> /tmp/fk-watcher.log
      continue
    fi

    # priority 2: patch recovery
    if [ "${remaining:-0}" -ge 4 ] 2>/dev/null; then
      missing=$(ls data/runs/fk-devin-mxmw28i2/patches/branch-1.patch data/runs/fk-devin-mxn0409w/patches/branch-1.patch 2>/dev/null | wc -l | tr -d ' ')
      if [ "$missing" -lt 2 ]; then
        echo "$(date -u '+%H:%M') firing patch recovery" >> /tmp/fk-watcher.log
        node scripts/recover-patches.mjs fk-devin-mxmw28i2 fk-devin-mxmy920q fk-devin-mxn0409w >> /tmp/fk-watcher.log 2>&1
        echo "$(date -u '+%H:%M') patch recovery finished" >> /tmp/fk-watcher.log
        continue
      fi
    fi
  fi
  sleep 480
done
echo "$(date -u '+%H:%M') watcher exiting after 8h" >> /tmp/fk-watcher.log
