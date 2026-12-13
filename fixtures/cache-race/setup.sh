#!/bin/sh
set -eu
SCRIPT_DIR=$(CDPATH= cd "$(dirname "$0")" && pwd)
APP_DIR=${APP_DIR:-"$SCRIPT_DIR/app"}
node "$APP_DIR/scripts/create-state.js" >/dev/null
