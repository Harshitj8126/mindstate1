#!/bin/bash
# ─── Dev Server Watchdog (adapted from BUILDRIX Layer 4) ─────────────────────
#
# The 4GB sandbox cannot build this project (Turbopack build OOMs at 3.8GB).
# So we run `next dev` in production-like resilience:
#
#   1. Checks curl http://localhost:3000/ every 10 seconds
#   2. If HTTP 200 or 401 → server is healthy, sleep 10s, repeat
#   3. If anything else (000, 502, etc.) → server is down:
#      a. pkill -9 all stale next processes
#      b. Restart via start-stop-daemon (PPID=1, survives shell exit)
#      c. Wait up to 60s for HTTP 200 (dev server needs time to compile)
#      d. Log every action to watchdog.log
#
# This means even if the server IS OOM-killed, it's back up within 15-70 seconds.
# The api-client.ts retries 3x with exponential backoff during the restart window,
# so the user rarely sees the 502 error.

cd /home/z/my-project
HEALTH_URL="http://localhost:3000/"
CHECK_INTERVAL=10
STARTUP_TIMEOUT=90
HEAP_MB=1024
PID_FILE="/home/z/my-project/next.pid"
SERVER_LOG="/home/z/my-project/dev.log"

log() {
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] [watchdog] $1"
}

start_server() {
  log "Starting Next.js dev server via start-stop-daemon..."

  # Kill any stale next processes
  pkill -9 -f "next dev" 2>/dev/null || true
  pkill -9 -f "next-server" 2>/dev/null || true
  sleep 2

  # Start via start-stop-daemon — reparents to PID 1, survives shell exit (Layer 3)
  start-stop-daemon --start --background --make-pidfile --pidfile "$PID_FILE" \
    --chdir /home/z/my-project \
    --startas /bin/bash -- -c \
    "export NODE_OPTIONS='--max-old-space-size=${HEAP_MB}'; export PORT=3000; export HOSTNAME=0.0.0.0; export DATABASE_URL='file:/home/z/my-project/db/custom.db'; exec node /home/z/my-project/node_modules/.bin/next dev -H 0.0.0.0 -p 3000 > ${SERVER_LOG} 2>&1"

  log "Server start command issued. Waiting up to ${STARTUP_TIMEOUT}s for HTTP 200..."

  for i in $(seq 1 $STARTUP_TIMEOUT); do
    sleep 1
    code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 2 "$HEALTH_URL" 2>/dev/null)
    if [ "$code" = "200" ] || [ "$code" = "401" ]; then
      log "Server is UP (HTTP $code after ${i}s)"
      return 0
    fi
  done

  log "ERROR: Server failed to start within ${STARTUP_TIMEOUT}s"
  return 1
}

# Main loop
log "Watchdog started. Monitoring $HEALTH_URL every ${CHECK_INTERVAL}s."

while true; do
  code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 3 "$HEALTH_URL" 2>/dev/null)

  if [ "$code" = "200" ] || [ "$code" = "401" ]; then
    # Server is healthy — sleep quietly
    sleep $CHECK_INTERVAL
  else
    log "Server DOWN (HTTP $code). Initiating restart..."
    start_server
    sleep 5  # Extra cooldown after restart
  fi
done
