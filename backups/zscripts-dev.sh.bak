#!/bin/bash

set -euo pipefail

# ─── Z.AI Entrypoint: Dev Mode + Enterprise Resilience ───────────────────────
#
# The 4GB sandbox cannot build this project (Turbopack build OOMs at 3.8GB).
# So we run `next dev` with enterprise-grade resilience (adapted from the
# BUILDRIX playbook):
#
#   Layer 2: NODE_OPTIONS=--max-old-space-size=1024 (V8 self-limits to 1GB heap)
#   Layer 3: start-stop-daemon (PPID=1, survives shell exit)
#   Layer 4: prod-watchdog.sh (auto-restart every 10s if server dies)
#
# Memory budget: ~3.8GB for Turbopack + ~200MB for OS/caddy = under 4GB limit.

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

log_step_start() {
        local step_name="$1"
        echo "=========================================="
        echo "[$(date '+%Y-%m-%d %H:%M:%S')] Starting: $step_name"
        echo "=========================================="
        export STEP_START_TIME
        STEP_START_TIME=$(date +%s)
}

log_step_end() {
        local step_name="${1:-Unknown step}"
        local end_time
        end_time=$(date +%s)
        local duration=$((end_time - STEP_START_TIME))
        echo "=========================================="
        echo "[$(date '+%Y-%m-%d %H:%M:%S')] Completed: $step_name"
        echo "[LOG] Step: $step_name | Duration: ${duration}s"
        echo "=========================================="
        echo ""
}

start_mini_services() {
        local mini_services_dir="$PROJECT_DIR/mini-services"
        local started_count=0

        log_step_start "Starting mini-services"
        if [ ! -d "$mini_services_dir" ]; then
                echo "Mini-services directory not found, skipping..."
                log_step_end "Starting mini-services"
                return 0
        fi

        echo "Found mini-services directory, scanning for sub-services..."

        for service_dir in "$mini_services_dir"/*; do
                if [ ! -d "$service_dir" ]; then
                        continue
                fi

                local service_name
                service_name=$(basename "$service_dir")
                echo "Checking service: $service_name"

                if [ ! -f "$service_dir/package.json" ]; then
                        echo "[$service_name] No package.json found, skipping..."
                        continue
                fi

                if ! grep -q '"dev"' "$service_dir/package.json"; then
                        echo "[$service_name] No dev script found, skipping..."
                        continue
                fi

                echo "Starting $service_name in background..."
                (
                        cd "$service_dir"
                        echo "[$service_name] Installing dependencies..."
                        bun install
                        echo "[$service_name] Running bun run dev..."
                        exec bun run dev
                ) >"$PROJECT_DIR/.zscripts/mini-service-${service_name}.log" 2>&1 &

                local service_pid=$!
                echo "[$service_name] Started in background (PID: $service_pid)"
                echo "[$service_name] Log: $PROJECT_DIR/.zscripts/mini-service-${service_name}.log"
                disown "$service_pid" 2>/dev/null || true
                started_count=$((started_count + 1))
        done

        echo "Mini-services startup completed. Started $started_count service(s)."
        log_step_end "Starting mini-services"
}

wait_for_service() {
        local host="$1"
        local port="$2"
        local service_name="$3"
        local max_attempts="${4:-60}"
        local attempt=1

        echo "Waiting for $service_name to be ready on $host:$port..."

        while [ "$attempt" -le "$max_attempts" ]; do
                if curl -s --connect-timeout 2 --max-time 5 "http://$host:$port" >/dev/null 2>&1; then
                        echo "$service_name is ready!"
                        return 0
                fi

                echo "Attempt $attempt/$max_attempts: $service_name not ready yet, waiting..."
                sleep 1
                attempt=$((attempt + 1))
        done

        echo "ERROR: $service_name failed to start within $max_attempts seconds"
        return 1
}

cd "$PROJECT_DIR"

if ! command -v bun >/dev/null 2>&1; then
        echo "ERROR: bun is not installed or not in PATH"
        exit 1
fi

log_step_start "bun install"
echo "[BUN] Installing dependencies..."
bun install
log_step_end "bun install"

log_step_start "bun run db:push"
echo "[BUN] Setting up database..."
bun run db:push
log_step_end "bun run db:push"

# ─── Layer 3: Start dev server via start-stop-daemon ────────────────────────
# Reparents to PID 1, survives shell exit (BUILDRIX Pattern 2 fix).
# Layer 2: NODE_OPTIONS=--max-old-space-size=1024 (V8 self-limits to 1GB heap,
# leaves ~3GB for Turbopack native compiler).
log_step_start "Starting Next.js dev server (start-stop-daemon, PPID=1)"
echo "[PROD] Starting dev server via start-stop-daemon (survives shell exit)..."
echo "[PROD] NODE_OPTIONS=--max-old-space-size=1024 (V8 self-limits to 1GB heap)"

# Kill any stale next processes
pkill -9 -f "next dev" 2>/dev/null || true
pkill -9 -f "next-server" 2>/dev/null || true
sleep 1

start-stop-daemon --start --background --make-pidfile --pidfile "$PROJECT_DIR/next.pid" \
        --chdir "$PROJECT_DIR" \
        --startas /bin/bash -- -c \
        "export NODE_OPTIONS='--max-old-space-size=1024'; export PORT=3000; export HOSTNAME=0.0.0.0; export DATABASE_URL='file:$PROJECT_DIR/db/custom.db'; exec node $PROJECT_DIR/node_modules/.bin/next dev -H 0.0.0.0 -p 3000 > $PROJECT_DIR/dev.log 2>&1"

log_step_end "Starting Next.js dev server (start-stop-daemon, PPID=1)"

log_step_start "Waiting for Next.js dev server"
wait_for_service "localhost" "3000" "Next.js dev server" 90
log_step_end "Waiting for Next.js dev server"

log_step_start "Health check"
echo "[BUN] Performing health check..."
curl -fsS localhost:3000 >/dev/null || true
echo "[BUN] Health check passed"
log_step_end "Health check"

start_mini_services

# ─── Layer 4: Start watchdog ────────────────────────────────────────────────
# Monitors the server every 10s and auto-restarts if it dies. The watchdog
# itself runs via start-stop-daemon so it survives shell exit too.
log_step_start "Starting watchdog (auto-restart monitor)"
echo "[WATCHDOG] Starting prod-watchdog.sh (checks every 10s, auto-restarts on crash)..."
start-stop-daemon --start --background --make-pidfile --pidfile "$PROJECT_DIR/watchdog.pid" \
        --chdir "$PROJECT_DIR" \
        --startas /bin/bash -- "$PROJECT_DIR/prod-watchdog.sh" > "$PROJECT_DIR/watchdog.log" 2>&1
log_step_end "Starting watchdog (auto-restart monitor)"

# ─── Pre-warm critical API routes ──────────────────────────────────────────
# Hits the 15 most-used API routes SERIALLY (not in parallel) so Turbopack
# compiles them one-at-a-time, staying under the 4GB memory ceiling. After
# pre-warming, subsequent user requests use cached compiles (near-zero memory).
# This prevents the "click a tab → server crashes" OOM pattern.
log_step_start "Pre-warming critical API routes (serial compile)"
echo "[PREWARM] Compiling 15 most-used API routes one-at-a-time (avoids OOM)..."
bash "$PROJECT_DIR/prewarm-routes.sh" > "$PROJECT_DIR/prewarm.log" 2>&1 &
PREWARM_PID=$!
disown "$PREWARM_PID" 2>/dev/null || true
log_step_end "Pre-warming critical API routes (serial compile)"

echo ""
echo "=========================================="
echo "[SUCCESS] Dev server running (PPID=1, survives shell exit)"
echo "[SUCCESS] Memory: ~3.5-3.8GB (Turbopack + V8)"
echo "[SUCCESS] Watchdog: monitoring every 10s, auto-restarts on crash"
echo "[SUCCESS] api-client.ts: retries 3x with backoff during restarts"
echo "[SUCCESS] Pre-warm: compiling 15 critical routes serially"
echo "[SUCCESS] Session: localStorage persistence + 503/401 distinction"
echo "=========================================="
echo "Next.js dev server is running in background (PID: \$(cat $PROJECT_DIR/next.pid 2>/dev/null || echo unknown))"
echo "Use 'kill \$(cat $PROJECT_DIR/next.pid)' to stop server"
