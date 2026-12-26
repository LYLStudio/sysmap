#!/usr/bin/env sh
set -eu
SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
curl -i -X POST "http://127.0.0.1:8000/api/snapshots/import" \
  -H "Content-Type: application/json" \
  -d @"$SCRIPT_DIR/sample-data.json"
