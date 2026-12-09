#!/bin/bash
# ─── Pre-warm Critical API Routes ─────────────────────────────────────────────
#
# The Z.AI sandbox's 4GB memory limit means Turbopack's on-the-fly compilation
# can OOM-kill the server when 5+ API routes are compiled concurrently (e.g.
# when the user opens the dashboard and 7 tabs fire API calls at once).
#
# This script pre-warms the 15 most critical API routes by hitting them
# SERIALLY (one at a time) right after the server starts. Each compile uses
# ~200-500MB, but serial compiles stay under the memory ceiling. After
# pre-warming, subsequent user requests hit the cached compiled routes and
# use near-zero memory.
#
# Run this AFTER the dev server is ready, BEFORE the user starts clicking.

cd /home/z/my-project

SERVER_URL="http://localhost:3000"
MAX_WAIT=60
ROUTES=(
  "/api/v1/auth/me"
  "/api/v1/analytics/overview"
  "/api/v1/conversations?pageSize=5"
  "/api/v1/customers/intelligence"
  "/api/v1/admin/overview"
  "/api/v1/restaurant/dashboard"
  "/api/v1/restaurant/menu"
  "/api/v1/medical/dashboard"
  "/api/v1/medical/drugs"
  "/api/v1/kirana/dashboard"
  "/api/v1/kirana/products?limit=20"
  "/api/v1/salon/dashboard"
  "/api/v1/electronics/dashboard"
  "/api/v1/travel/dashboard"
  "/api/v1/auto/dashboard"
)

log() {
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] [prewarm] $1"
}

log "Waiting for server to be ready..."
for i in $(seq 1 $MAX_WAIT); do
  code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 2 "$SERVER_URL/api/v1/auth/me" 2>/dev/null)
  if [ "$code" != "000" ] && [ -n "$code" ]; then
    log "Server ready (HTTP $code)"
    break
  fi
  sleep 1
done

log "Pre-warming ${#ROUTES[@]} critical API routes (SERIALLY to avoid OOM)..."
warmed=0
for route in "${ROUTES[@]}"; do
  # Hit each route SERIALLY (not in parallel) to avoid concurrent compiles
  start_time=$(date +%s)
  code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 30 "$SERVER_URL$route" 2>/dev/null)
  end_time=$(date +%s)
  duration=$((end_time - start_time))

  if [ "$code" = "200" ] || [ "$code" = "401" ] || [ "$code" = "403" ] || [ "$code" = "404" ]; then
    log "  ✓ $route → HTTP $code (${duration}s)"
    warmed=$((warmed + 1))
  else
    log "  ✗ $route → HTTP $code (${duration}s)"
  fi

  # Small pause between routes to let memory settle
  sleep 1
done

log "Pre-warmed $warmed/${#ROUTES[@]} routes. Subsequent user requests will use cached compiles (near-zero memory)."
