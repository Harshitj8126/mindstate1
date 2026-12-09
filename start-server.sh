#!/usr/bin/env bash
# Recovery script: starts MindStack preview in production mode (low memory).
# Usage: bash start-server.sh
set -e
cd "$(dirname "$0")"
pkill -9 -f "next" 2>/dev/null || true
sleep 2
# Rebuild if needed (uses 1.5GB heap — the value that works on 4GB RAM)
if [ ! -f .next/BUILD_ID ]; then
  echo "Rebuilding (no BUILD_ID)..."
  NEXT_PRIVATE_WORKER_THREADS=1 NEXT_TELEMETRY_DISABLED=1 \
    NODE_OPTIONS=--max-old-space-size=1536 \
    ./node_modules/.bin/next build --webpack 2>&1 | tail -40
fi
echo "Starting next start on :3000..."
exec env NODE_OPTIONS=--max-old-space-size=1024 ./node_modules/.bin/next start -p 3000
