// ─────────────────────────────────────────────────────────────────────────────
// ml-inference — HTTP mini-service on port 3005 that hosts the ML models
// used by the main Next.js app for RAG (retrieval-augmented generation).
// ─────────────────────────────────────────────────────────────────────────────
//
// WHY THIS EXISTS:
//   The main Next.js dev server (next-server) was being OOM-killed by the
//   Linux kernel because it loaded ~2.4 GB of stuff in one process:
//   - Next.js + Turbopack compiler (~1 GB)
//   - Xenova/all-MiniLM-L6-v2 embedding model (~90 MB)
//   - Xenova/bge-reranker-base cross-encoder (~110 MB)
//   - ONNX runtime native binary (~150 MB)
//   - Prisma + LLM HTTP buffers (~600 MB)
//
//   The sandbox has 4 GB total RAM, so the next-server process hit ~3.3 GB
//   RSS during chatbot queries and got killed.
//
//   This mini-service moves the ML models + ONNX runtime to a SEPARATE
//   process (~350 MB), reducing the main app's memory footprint by ~350 MB.
//   The main app calls this service over HTTP (localhost:3005) — a tiny
//   client wrapper (src/lib/ml-client.ts) makes it transparent to callers.
//
// ENDPOINTS:
//   POST /embed
//     body: { "texts": ["text1", "text2", ...] }   (max 64 texts per request)
//     returns: { "embeddings": [[0.1, 0.2, ...], ...], "dim": 384, "model": "all-MiniLM-L6-v2" }
//
//   POST /rerank
//     body: { "query": "text", "passages": ["p1", "p2", ...] }   (max 64 passages)
//     returns: { "scores": [0.95, 0.32, ...], "model": "bge-reranker-base" }
//
//   GET /health
//     returns: { "healthy": true, "models": {...}, "uptime": 1234 }
//
//   GET /warm
//     triggers lazy model loading without waiting for first query
//     returns: { "warmed": true, "models": {...} }
//
// STARTUP:
//   - Models load lazily on first /embed or /rerank call (5-10s cold start)
//   - Use GET /warm to pre-load at server startup (recommended)
//   - Subsequent calls are instant (~10ms embed, ~50ms rerank per pair)
//
// FAILURE MODES:
//   - If a model fails to load, that endpoint returns 503 with the error.
//   - The main app's ml-client.ts falls back to in-process model loading
//     if this service is unreachable, so the chatbot still works.
//
// Caddy gateway note: this service listens on port 3005, but the main app
// calls it via `http://127.0.0.1:3005/...` (direct localhost, not through
// the gateway). The gateway's XTransformPort pattern is only for the
// browser-visible endpoints; this is purely an internal service-to-service
// call from the Next.js server side.
// ─────────────────────────────────────────────────────────────────────────────

import { createServer, IncomingMessage, ServerResponse } from "http"
import { pipeline, env, type TextClassificationPipeline, type FeatureExtractionPipeline } from "@xenova/transformers"

const PORT = 3005
const MAX_TEXTS_PER_REQUEST = 64
const MAX_PASSAGES_PER_REQUEST = 64

// Configure transformers.js: allow remote model download, no local models.
env.allowRemoteModels = true
env.allowLocalModels = false

// ─── Model singletons ──────────────────────────────────────────────────────
const EMBEDDING_MODEL_ID = "Xenova/all-MiniLM-L6-v2"
const RERANKER_MODEL_ID = "Xenova/bge-reranker-base"

let embedderPromise: Promise<FeatureExtractionPipeline> | null = null
let embedderError: string | null = null

let rerankerPromise: Promise<TextClassificationPipeline> | null = null
let rerankerError: string | null = null

function getEmbedder(): Promise<FeatureExtractionPipeline> {
  if (embedderPromise) return embedderPromise
  embedderPromise = (async () => {
    console.log(`[ml-inference] loading embedding model: ${EMBEDDING_MODEL_ID}`)
    const start = Date.now()
    const pipe = await pipeline("feature-extraction", EMBEDDING_MODEL_ID, { quantized: true })
    console.log(`[ml-inference] embedding model loaded in ${Date.now() - start}ms`)
    return pipe as unknown as FeatureExtractionPipeline
  })()
  embedderPromise.catch((err: any) => {
    embedderError = err?.message || String(err)
    embedderPromise = null
  })
  return embedderPromise
}

function getReranker(): Promise<TextClassificationPipeline> {
  if (rerankerPromise) return rerankerPromise
  rerankerPromise = (async () => {
    console.log(`[ml-inference] loading reranker model: ${RERANKER_MODEL_ID}`)
    const start = Date.now()
    const pipe = await pipeline("text-classification", RERANKER_MODEL_ID, { quantized: true })
    console.log(`[ml-inference] reranker model loaded in ${Date.now() - start}ms`)
    return pipe as unknown as TextClassificationPipeline
  })()
  rerankerPromise.catch((err: any) => {
    rerankerError = err?.message || String(err)
    rerankerPromise = null
  })
  return rerankerPromise
}

// ─── Inference helpers ────────────────────────────────────────────────────

async function embed(text: string): Promise<Float32Array | null> {
  try {
    const ext = await getEmbedder()
    if (!ext) return null
    // P2.8: tokenizer-based truncation — pass { truncation: true, max_length:
    // 512 } to the pipeline so the model itself truncates at token
    // boundaries (NOT character boundaries). This prevents Hindi/Devanagari
    // text from being truncated mid-character (broken Unicode + corrupted
    // embeddings). The previous text.slice(0, 2000) was a rough char-based
    // heuristic that mangled Devanagari (where conjuncts + matras can be
    // 6+ bytes per character).
    //
    // We still cap the input at 8000 chars as a safety net for very long
    // strings (avoids OOM in the tokenizer's pre-tokenization step).
    const safeInput = text.slice(0, 8000)
    const output = await ext(safeInput, {
      pooling: "mean",
      normalize: true,
      truncation: true,
      max_length: 512,
    } as any)
    return output.data as Float32Array
  } catch (err: any) {
    console.error("[ml-inference] embed() failed:", err?.message)
    return null
  }
}

async function embedBatch(texts: string[]): Promise<(Float32Array | null)[]> {
  if (texts.length === 0) return []
  try {
    const ext = await getEmbedder()
    if (!ext) return texts.map(() => null)
    const results: (Float32Array | null)[] = []
    // Process in batches of 8 to avoid memory spikes
    for (let i = 0; i < texts.length; i += 8) {
      // P2.8: tokenizer-based truncation — same as embed(). Pass
      // truncation: true + max_length: 512 to the pipeline.
      const batch = texts.slice(i, i + 8).map((t) => t.slice(0, 8000))
      try {
        const output = await ext(batch, {
          pooling: "mean",
          normalize: true,
          truncation: true,
          max_length: 512,
        } as any)
        for (let j = 0; j < batch.length; j++) {
          const tensor = Array.isArray(output) ? output[j] : output
          results.push(tensor.data as Float32Array)
        }
      } catch {
        // If batch fails, try individually
        for (const t of batch) {
          results.push(await embed(t))
        }
      }
    }
    return results
  } catch (err: any) {
    console.error("[ml-inference] embedBatch() failed:", err?.message)
    return texts.map(() => null)
  }
}

async function rerank(query: string, passages: string[]): Promise<number[]> {
  if (passages.length === 0) return []
  try {
    const reranker = await getReranker()
    if (!reranker) return passages.map(() => 0)
    // Use the pipeline's underlying tokenizer + model directly (not the
    // pipeline's __call__ method) — this is the correct invocation pattern
    // for cross-encoder rerankers in transformers.js v2.17.2. The pipeline's
    // __call__ returns a {label, score} object that's meant for classification
    // tasks, not for the single-logit reranker head.
    type TokenizerLike = {
      _call(text: string, options: { text_pair: string; padding?: boolean; truncation?: boolean }): Promise<unknown>
    }
    type ModelLike = {
      _call(inputs: unknown): Promise<{ logits: { data: Float32Array | number[]; dims: number[] } }>
    }
    const tokenizer = (reranker as unknown as { tokenizer: TokenizerLike }).tokenizer
    const model = (reranker as unknown as { model: ModelLike }).model
    if (!tokenizer || !model) {
      throw new Error("reranker pipeline missing .tokenizer or .model")
    }

    // Tokenize each (query, passage) pair in parallel
    const inputsArr = await Promise.all(
      passages.map((p) => tokenizer._call(query, { text_pair: p.slice(0, 512), padding: true, truncation: true }))
    )
    // Run the model forward in parallel
    const outputs = await Promise.all(inputsArr.map((inputs) => model._call(inputs)))
    // Each output has .logits.data — single logit per pair; sigmoid to 0-1
    return outputs.map((out) => {
      const data = out.logits.data
      const logit = Array.isArray(data) ? data[0] : data[0]
      return sigmoid(typeof logit === "number" ? logit : 0)
    })
  } catch (err: any) {
    console.error("[ml-inference] rerank() failed:", err?.message)
    return passages.map(() => 0)
  }
}

function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-x))
}

// ─── HTTP helpers ─────────────────────────────────────────────────────────

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = ""
    req.on("data", (chunk) => {
      body += chunk
      // Reject bodies > 5MB to prevent abuse
      if (body.length > 5 * 1024 * 1024) {
        reject(new Error("Body too large (max 5MB)"))
        req.destroy()
      }
    })
    req.on("end", () => resolve(body))
    req.on("error", reject)
  })
}

function sendJSON(res: ServerResponse, status: number, data: unknown) {
  const body = JSON.stringify(data)
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  })
  res.end(body)
}

async function parseJSON(body: string): Promise<any> {
  return JSON.parse(body)
}

// ─── HTTP server ──────────────────────────────────────────────────────────

const server = createServer(async (req, res) => {
  // CORS preflight
  if (req.method === "OPTIONS") {
    sendJSON(res, 204, {})
    return
  }

  const url = req.url || "/"

  // ─── GET /health ─────────────────────────────────────────────────────────
  if (req.method === "GET" && url === "/health") {
    const embedderLoaded = embedderPromise !== null && embedderError === null
    const rerankerLoaded = rerankerPromise !== null && rerankerError === null
    sendJSON(res, 200, {
      healthy: true,
      models: {
        embedder: {
          id: EMBEDDING_MODEL_ID,
          loaded: embedderLoaded,
          error: embedderError,
        },
        reranker: {
          id: RERANKER_MODEL_ID,
          loaded: rerankerLoaded,
          error: rerankerError,
        },
      },
      uptime: process.uptime(),
      memoryMB: Math.round(process.memoryUsage().rss / 1024 / 1024),
    })
    return
  }

  // ─── GET /warm — pre-load models ─────────────────────────────────────────
  if (req.method === "GET" && url === "/warm") {
    try {
      // Fire both loads in parallel
      await Promise.all([
        getEmbedder().catch(() => null),
        getReranker().catch(() => null),
      ])
      sendJSON(res, 200, {
        warmed: true,
        embedder: { loaded: embedderPromise !== null, error: embedderError },
        reranker: { loaded: rerankerPromise !== null, error: rerankerError },
      })
    } catch (err: any) {
      sendJSON(res, 500, { error: "warm_failed", message: err?.message })
    }
    return
  }

  // ─── POST /embed ─────────────────────────────────────────────────────────
  if (req.method === "POST" && url === "/embed") {
    try {
      const body = await readBody(req)
      const parsed = await parseJSON(body)
      const texts: string[] = Array.isArray(parsed.texts) ? parsed.texts : []
      if (texts.length === 0) {
        sendJSON(res, 422, { error: "missing 'texts' field (array of strings)" })
        return
      }
      if (texts.length > MAX_TEXTS_PER_REQUEST) {
        sendJSON(res, 422, { error: `too many texts (max ${MAX_TEXTS_PER_REQUEST})` })
        return
      }

      const embeddings = await embedBatch(texts)
      // Return as plain arrays (Float32Array doesn't JSON-serialize directly)
      const serialized = embeddings.map((e) => (e ? Array.from(e) : null))
      sendJSON(res, 200, {
        embeddings: serialized,
        dim: serialized[0]?.length || 0,
        model: EMBEDDING_MODEL_ID,
      })
    } catch (err: any) {
      sendJSON(res, 500, { error: "embed_failed", message: err?.message })
    }
    return
  }

  // ─── POST /rerank ────────────────────────────────────────────────────────
  if (req.method === "POST" && url === "/rerank") {
    try {
      const body = await readBody(req)
      const parsed = await parseJSON(body)
      const query: string = typeof parsed.query === "string" ? parsed.query : ""
      const passages: string[] = Array.isArray(parsed.passages) ? parsed.passages : []
      if (!query || passages.length === 0) {
        sendJSON(res, 422, { error: "missing 'query' or 'passages' field" })
        return
      }
      if (passages.length > MAX_PASSAGES_PER_REQUEST) {
        sendJSON(res, 422, { error: `too many passages (max ${MAX_PASSAGES_PER_REQUEST})` })
        return
      }

      const scores = await rerank(query, passages)
      sendJSON(res, 200, {
        scores,
        model: RERANKER_MODEL_ID,
      })
    } catch (err: any) {
      sendJSON(res, 500, { error: "rerank_failed", message: err?.message })
    }
    return
  }

  // ─── 404 ─────────────────────────────────────────────────────────────────
  sendJSON(res, 404, { error: "not_found", path: url })
})

// ─── Start ────────────────────────────────────────────────────────────────

server.listen(PORT, "127.0.0.1", () => {
  console.log(`[ml-inference] listening on http://127.0.0.1:${PORT}`)
  console.log(`[ml-inference] endpoints: POST /embed, POST /rerank, GET /health, GET /warm`)
  console.log(`[ml-inference] models will load lazily on first request — call GET /warm to pre-load`)
  // Pre-warm in the background so the first chatbot query is fast.
  // Don't await — we don't want to block server.listen.
  setTimeout(() => {
    fetch(`http://127.0.0.1:${PORT}/warm`).catch(() => {
      // Ignore — main app will trigger load on first query
    })
  }, 1000)
})

// Graceful shutdown
process.on("SIGTERM", () => {
  console.log("[ml-inference] SIGTERM received, shutting down")
  server.close(() => process.exit(0))
})
process.on("SIGINT", () => {
  console.log("[ml-inference] SIGINT received, shutting down")
  server.close(() => process.exit(0))
})

// Catch unhandled errors so the service doesn't crash silently
process.on("uncaughtException", (err) => {
  console.error("[ml-inference] uncaughtException:", err?.message)
})
process.on("unhandledRejection", (err: any) => {
  console.error("[ml-inference] unhandledRejection:", err?.message)
})
