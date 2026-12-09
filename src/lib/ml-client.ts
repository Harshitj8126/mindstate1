// ─────────────────────────────────────────────────────────────────────────────
// ml-client.ts — HTTP client for the ml-inference mini-service (port 3005).
// ─────────────────────────────────────────────────────────────────────────────
//
// WHY THIS EXISTS:
//   The main Next.js dev server was being OOM-killed because it loaded the
//   Xenova/all-MiniLM-L6-v2 (~90MB) + Xenova/bge-reranker-base (~110MB) +
//   ONNX runtime (~150MB) models in-process. Combined with Next.js compiler
//   + Prisma + LLM HTTP buffers, the process hit ~3.3GB RSS and got killed.
//
//   This client moves the ML models to a separate mini-service (port 3005)
//   via the ml-inference mini-service. The main app calls it over HTTP,
//   reducing its memory footprint by ~350MB.
//
//   Callers (src/lib/embeddings.ts, src/lib/reranker.ts) use this client
//   as the FIRST choice. If the mini-service is unreachable (down, crashed,
//   cold-starting), the callers fall back to in-process model loading —
//   the chatbot still works, just with the old memory profile.
//
// ENDPOINTS (called via http://127.0.0.1:3005):
//   POST /embed     { texts: string[] }   → { embeddings: number[][] | null[] }
//   POST /rerank    { query, passages }   → { scores: number[] }
//   GET  /health    → { healthy, models: {...}, memoryMB }
//   GET  /warm      → pre-loads models (idempotent)
//
// CIRCUIT BREAKER:
//   If 5 consecutive calls fail, the client marks the service as
//   "unavailable" for 30 seconds and skips the HTTP call entirely —
//   callers fall back to local model loading immediately. After 30s, we
//   try one probe call to see if the service is back. This avoids
//   hammering a dead service with retry-after-retry.
//
// ─────────────────────────────────────────────────────────────────────────────

const ML_SERVICE_URL = "http://127.0.0.1:3005"
const HEALTH_CHECK_TIMEOUT_MS = 1000 // Don't block the chatbot on a slow ML probe
const CIRCUIT_BREAK_THRESHOLD = 5
const CIRCUIT_BREAK_RESET_MS = 30_000

// ─── Circuit breaker state ─────────────────────────────────────────────────
let consecutiveFailures = 0
let circuitOpenUntil = 0 // epoch-ms; 0 = closed

function isCircuitOpen(): boolean {
  if (consecutiveFailures < CIRCUIT_BREAK_THRESHOLD) return false
  if (Date.now() < circuitOpenUntil) return true
  // Half-open: let one probe call through to test the service
  return false
}

function recordSuccess() {
  consecutiveFailures = 0
  circuitOpenUntil = 0
  // Mark the ML service as reachable so `embeddingsAvailable()` in
  // embeddings.ts returns true (enables semantic cache + dense retrieval).
  // We set this flag via a module-level callback to avoid a circular
  // dependency (embeddings.ts imports from ml-client.ts).
  if (mlReachableCallback) mlReachableCallback()
}

// Callback set by embeddings.ts to receive "ML service reachable" notifications
// without creating a circular import.
let mlReachableCallback: (() => void) | null = null

/** Called by embeddings.ts to register a callback for when the ML service is reachable. */
export function setMLReachableCallback(cb: (() => void) | null): void {
  mlReachableCallback = cb
}

function recordFailure() {
  consecutiveFailures++
  if (consecutiveFailures >= CIRCUIT_BREAK_THRESHOLD) {
    circuitOpenUntil = Date.now() + CIRCUIT_BREAK_RESET_MS
    console.warn(`[ml-client] circuit breaker OPEN — failing fast for ${CIRCUIT_BREAK_RESET_MS / 1000}s. Callers will fall back to in-process model loading.`)
  }
}

// ─── Public API ─────────────────────────────────────────────────────────────

export interface EmbedResponse {
  embeddings: (number[] | null)[]
  dim: number
  model: string
}

export interface RerankResponse {
  scores: number[]
  model: string
}

export interface HealthResponse {
  healthy: boolean
  models: {
    embedder: { id: string; loaded: boolean; error: string | null }
    reranker: { id: string; loaded: boolean; error: string | null }
  }
  uptime: number
  memoryMB: number
}

/**
 * Check if the ML service is reachable + healthy.
 * Use this for the chatbot health-check endpoint (quick probe, no inference).
 * Returns null if unreachable.
 */
export async function checkMLServiceHealth(): Promise<HealthResponse | null> {
  try {
    const ctrl = new AbortController()
    const t = setTimeout(() => ctrl.abort(), HEALTH_CHECK_TIMEOUT_MS)
    const res = await fetch(`${ML_SERVICE_URL}/health`, { signal: ctrl.signal })
    clearTimeout(t)
    if (!res.ok) return null
    return (await res.json()) as HealthResponse
  } catch {
    return null
  }
}

/**
 * Check if the ML service is available (circuit breaker + quick health probe).
 * Used by embeddings.ts + reranker.ts to decide whether to use the service
 * or fall back to in-process model loading.
 */
export async function isMLServiceAvailable(): Promise<boolean> {
  if (isCircuitOpen()) return false
  const health = await checkMLServiceHealth()
  return health?.healthy === true
}

/**
 * Generate embeddings for a batch of texts via the ML service.
 * Returns an array of Float32Array (or null for failed individual texts).
 * Returns null if the service is unavailable — caller should fall back
 * to in-process model loading.
 */
export async function embedBatchViaService(texts: string[]): Promise<(Float32Array | null)[] | null> {
  if (isCircuitOpen()) return null
  if (texts.length === 0) return []
  try {
    const ctrl = new AbortController()
    // Allow up to 60s — first call triggers model load (~5s) on the service side
    const t = setTimeout(() => ctrl.abort(), 60_000)
    const res = await fetch(`${ML_SERVICE_URL}/embed`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ texts }),
      signal: ctrl.signal,
    })
    clearTimeout(t)
    if (!res.ok) {
      recordFailure()
      return null
    }
    const data = (await res.json()) as EmbedResponse
    recordSuccess()
    // Convert number[] → Float32Array for type compatibility with in-process loader
    return data.embeddings.map((e) => (e ? new Float32Array(e) : null))
  } catch (err: any) {
    if (err?.name === "AbortError") {
      console.warn("[ml-client] /embed timed out — falling back to in-process loader")
    } else {
      console.warn("[ml-client] /embed failed:", err?.message)
    }
    recordFailure()
    return null
  }
}

/**
 * Generate an embedding for a single text via the ML service.
 * Convenience wrapper around embedBatchViaService for the common case.
 */
export async function embedViaService(text: string): Promise<Float32Array | null> {
  const results = await embedBatchViaService([text])
  if (!results) return null
  return results[0]
}

/**
 * Rerank passages against a query via the ML service.
 * Returns an array of 0-1 relevance scores (one per passage).
 * Returns null if the service is unavailable — caller should fall back
 * to in-process reranker or the original retrieval order.
 */
export async function rerankViaService(query: string, passages: string[]): Promise<number[] | null> {
  if (isCircuitOpen()) return null
  if (passages.length === 0) return []
  try {
    const ctrl = new AbortController()
    // Allow up to 90s — first call triggers model load (~25s) on the service side
    const t = setTimeout(() => ctrl.abort(), 90_000)
    const res = await fetch(`${ML_SERVICE_URL}/rerank`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, passages }),
      signal: ctrl.signal,
    })
    clearTimeout(t)
    if (!res.ok) {
      recordFailure()
      return null
    }
    const data = (await res.json()) as RerankResponse
    recordSuccess()
    return data.scores
  } catch (err: any) {
    if (err?.name === "AbortError") {
      console.warn("[ml-client] /rerank timed out — falling back to in-process reranker")
    } else {
      console.warn("[ml-client] /rerank failed:", err?.message)
    }
    recordFailure()
    return null
  }
}

/**
 * Pre-load the ML models on the service side. Call this once at server
 * startup so the first chatbot query doesn't pay the cold-start penalty.
 * Idempotent — safe to call multiple times.
 */
export async function warmMLService(): Promise<boolean> {
  try {
    const ctrl = new AbortController()
    const t = setTimeout(() => ctrl.abort(), 60_000)
    const res = await fetch(`${ML_SERVICE_URL}/warm`, { signal: ctrl.signal })
    clearTimeout(t)
    return res.ok
  } catch {
    return false
  }
}
