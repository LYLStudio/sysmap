#!/usr/bin/env sh
set -eu
SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
SAMPLE_DATA="$SCRIPT_DIR/../http-snapshot-import/sample-data.json"
import_response=$(curl -fsS -X POST "http://127.0.0.1:8000/api/snapshots/import" \
  -H "Content-Type: application/json" \
  -d @"$SAMPLE_DATA")
snapshot_id=$(printf '%s' "$import_response" | python3 -c 'import json, sys; print(json.load(sys.stdin)["snapshotId"])')
curl -i "http://127.0.0.1:8000/api/snapshots/$snapshot_id/export"
