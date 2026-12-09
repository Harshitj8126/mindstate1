#!/bin/bash
# ─── Enterprise-Grade Dev Server Supervisor ─────────────────────────────────
#
# This wrapper keeps the Next.js dev server alive in the Z.AI sandbox, which
# has a 4GB memory limit and no swap. The Turbopack compiler can spike to
# ~3.8GB during heavy compilation, triggering an OOM kill. This supervisor:
#
#   1. Starts the dev server with a conservative V8 heap (1024MB) so the OS
#      has more memory for Turbopack's native Rust compiler.
#   2. Monitors the server process. If it dies (OOM, crash, or signal), the
#      supervisor restarts it automatically after a 2-second cooldown.
#   3. Preserves the .next cache between restarts so subsequent compiles use
#      less memory (~2.5GB vs ~3.8GB from scratch).
#   4. Logs all restart events with timestamps for debugging.
#   5. Runs for a maximum of 10 restart attempts to avoid infinite loops.
#
# The supervisor itself runs in the foreground. When Z.AI's .zscripts/dev.sh
# launches `bun run dev` (which calls this script), the supervisor stays
# alive as long as the Z.AI orchestrator keeps the process group alive.
#
# The api-client.ts on the frontend retries up to 3 times with exponential
# backoff (500ms, 1s, 2s) during restarts, so the user never sees a 502
# error unless the server is down for 5+ seconds.

cd /home/z/my-project

MAX_ATTEMPTS=10
COOLDOWN_SECONDS=2
HEAP_MB=1024

attempt=0
while [ $attempt -lt $MAX_ATTEMPTS ]; do
  attempt=$((attempt + 1))
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] [supervisor] Attempt $attempt/$MAX_ATTEMPTS — starting Next.js (Turbopack, ${HEAP_MB}MB V8 heap)..."

  NODE_OPTIONS="--max-old-space-size=${HEAP_MB}" node node_modules/.bin/next dev -H 0.0.0.0 -p 3000 2>&1 | tee dev.log
  EXIT_CODE=${PIPESTATUS[0]}

  echo "[$(date '+%Y-%m-%d %H:%M:%S')] [supervisor] Server exited with code $EXIT_CODE (attempt $attempt/$MAX_ATTEMPTS)"

  # If the server ran successfully for a while, the .next cache is populated.
  # Subsequent restarts will use the cache and compile faster with less memory.
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] [supervisor] .next cache size: $(du -sh .next 2>/dev/null | awk '{print $1}')"

  if [ $attempt -lt $MAX_ATTEMPTS ]; then
    echo "[$(date '+%Y-%m-%d %H:%M:%S')] [supervisor] Restarting in ${COOLDOWN_SECONDS}s..."
    sleep $COOLDOWN_SECONDS
    # Kill any lingering next processes before restart
    pkill -f "next dev" 2>/dev/null || true
    sleep 1
  fi
done

echo "[$(date '+%Y-%m-%d %H:%M:%S')] [supervisor] All $MAX_ATTEMPTS attempts exhausted. Exiting."
exit 1
