#!/usr/bin/env bash
# keep-alive.sh — called by cron every minute
# Starts the server if it's down. Does nothing if it's already up.
cd /home/z/my-project

# Check if server is responding
if curl -s -o /dev/null --max-time 3 http://localhost:3000/ 2>/dev/null; then
  exit 0  # server is alive — do nothing
fi

# Server is down — restore .env + start it
if [ "$(grep -c FIREBASE .env 2>/dev/null)" -lt 5 ]; then
  git show HEAD:.env > .env 2>/dev/null
fi

# Check build
if [ ! -f .next/BUILD_ID ]; then
  NEXT_PRIVATE_WORKER_THREADS=1 NEXT_TELEMETRY_DISABLED=1 NODE_OPTIONS="--max-old-space-size=1536" ./node_modules/.bin/next build --webpack >> dev.log 2>&1
fi

# Start server
pkill -9 -f "next-server" 2>/dev/null
sleep 1
nohup ./node_modules/.bin/next start -p 3000 >> dev.log 2>&1 &
echo "[$(date)] Server restarted by keep-alive" >> dev.log
