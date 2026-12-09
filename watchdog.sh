#!/usr/bin/env bash
# MindStack AI — Ultra-Fast Watchdog (production `next start` edition)
# Checks every 3 seconds. Restarts in ~3-6s. Server should NEVER be down.
#
# The production build succeeds at 1536MB heap with a single webpack worker.
# `next start` boots in ~2s (vs ~14s for dev mode), giving fast recovery.

PORT=3000
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
LOG_FILE="$SCRIPT_DIR/dev.log"
CHECK_INTERVAL=3
RESTART_COUNT=0
MAX_RESTARTS=200
BUILD_HEAP=1536
SERVER_HEAP=768

restore_env() {
  if [ "$(grep -c FIREBASE "$SCRIPT_DIR/.env" 2>/dev/null)" -lt 5 ]; then
    echo "[$(date '+%H:%M:%S')] .env wiped — restoring from git..." >> "$LOG_FILE"
    cd "$SCRIPT_DIR" && git show HEAD:.env > .env 2>/dev/null
  fi
}

start_server() {
  cd "$SCRIPT_DIR"

  if [ ! -f "$SCRIPT_DIR/.next/BUILD_ID" ]; then
    echo "[$(date '+%H:%M:%S')] Build missing — rebuilding (${BUILD_HEAP}MB heap)..." >> "$LOG_FILE"
    NEXT_PRIVATE_WORKER_THREADS=1 NEXT_TELEMETRY_DISABLED=1 NODE_OPTIONS="--max-old-space-size=$BUILD_HEAP" ./node_modules/.bin/next build --webpack >> "$LOG_FILE" 2>&1
    if [ ! -f "$SCRIPT_DIR/.next/BUILD_ID" ]; then
      echo "[$(date '+%H:%M:%S')] Rebuild FAILED" >> "$LOG_FILE"
      return 1
    fi
  fi

  pkill -9 -f "next-server" 2>/dev/null
  pkill -9 -f "next start" 2>/dev/null
  sleep 1

  setsid bash -c "exec env NODE_OPTIONS='--max-old-space-size=$SERVER_HEAP' ./node_modules/.bin/next start -p $PORT >> $LOG_FILE 2>&1" < /dev/null &
  SERVER_PID=$!

  for i in $(seq 1 12); do
    sleep 1
    if curl -s -o /dev/null --max-time 2 "http://localhost:$PORT/" 2>/dev/null; then
      echo "[$(date '+%H:%M:%S')] Server started (PID $SERVER_PID, after ${i}s)" >> "$LOG_FILE"
      return 0
    fi
  done

  echo "[$(date '+%H:%M:%S')] Server failed to start within 12s" >> "$LOG_FILE"
  return 1
}

echo "[$(date '+%H:%M:%S')] Watchdog started (production next start) — checking every ${CHECK_INTERVAL}s" >> "$LOG_FILE"

restore_env
start_server
RESTART_COUNT=1

while true; do
  sleep $CHECK_INTERVAL

  if curl -s -o /dev/null --max-time 3 "http://localhost:$PORT/" 2>/dev/null; then
    continue
  fi

  RESTART_COUNT=$((RESTART_COUNT + 1))

  if [ $RESTART_COUNT -gt $MAX_RESTARTS ]; then
    echo "[$(date '+%H:%M:%S')] ERROR: Max restarts ($MAX_RESTARTS) reached. Stopping." >> "$LOG_FILE"
    exit 1
  fi

  echo "[$(date '+%H:%M:%S')] Server down — restarting (attempt $RESTART_COUNT)..." >> "$LOG_FILE"

  pkill -9 -f "next-server" 2>/dev/null
  pkill -9 -f "next start" 2>/dev/null
  sleep 1

  restore_env
  start_server
done
