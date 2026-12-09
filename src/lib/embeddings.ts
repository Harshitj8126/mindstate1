// Embeddings service — real 384-dim vectors via @xenova/transformers.
// Uses Xenova/all-MiniLM-L6-v2 (384-dim, ~90MB, runs on CPU, no API key).
//
// Phase 2 of the enterprise RAG upgrade — replaces the BM25 TF proxy that
// was used as a cosine-similarity "dense" signal. Real embeddings understand
// semantic meaning: "warranty" matches "guarantee" even with zero word overlap.
//
// ─── MEMORY OPTIMIZATION (2024-10) ──────────────────────────────────────────
// To prevent the main Next.js dev server from being OOM-killed, the model
// now lives in a SEPARATE process (mini-services/ml-inference on port 3005).
// This module tries the ML service first; if it's unreachable, it falls
// back to in-process loading (the original behavior). The chatbot still
// works either way — the in-process loader is a graceful degradation path.
//
// Call flow:
//   embed("text") → ml-client.embedViaService("text")
//                  ↓ (HTTP to port 3005)
//                  ↓ success → return Float32Array
//                  ↓ failure → fall back to local Xenova loader
//                  ↓
//                  local pipeline → return Float32Array
//
// The local loader is what consumes ~90MB + ~150MB ONNX runtime in the
// main process. When the ML service is up, this stays at zero.
// ────────────────────────────────────────────────────────────────────────────

// ─── MEMORY OPTIMIZATION (2024-10) ──────────────────────────────────────────
// We use a DYNAMIC import for @xenova/transformers (the heavy ML dep — ~150MB
// for the ONNX runtime native binary + ~90MB for the model weights). The
// previous top-level import loaded the entire runtime at module-load time,
// contributing to the next-server hitting ~3.3GB RSS and being OOM-killed.
//
// The dynamic import is deferred until the FIRST local fallback path is
// triggered (i.e. when the ML service on port 3005 is unreachable). The
// preferred path (ML service via ml-client.ts) never touches transformers.js,
// keeping the main process memory-light.
import type { pipeline as PipelineFn } from "@xenova/transformers"
import { embedViaService, embedBatchViaService } from "./ml-client"
import { setMLReachableCallback } from "./ml-client"

// Register the callback so ml-client.ts can notify us when the ML service
// is reachable, without creating a circular dependency.
setMLReachableCallback(() => { mlServiceReachable = true })

// Lazy-loaded transformers.js pipeline (only when fallback path is needed).
let _pipelineFn: typeof PipelineFn | null = null
async function loadTransformers() {
  if (_pipelineFn) return _pipelineFn
  const t = await import("@xenova/transformers")
  _pipelineFn = t.pipeline
  return _pipelineFn
}

let extractor: any = null
let loadingPromise: Promise<any> | null = null

/**
 * Get (or lazily load) the LOCAL embedding model singleton.
 * First call takes ~5-10s (model download + ONNX session init).
 * Subsequent calls are instant.
 *
 * NOTE: This is the FALLBACK path used when the ml-inference mini-service
 * (port 3005) is unreachable. The preferred path is via ml-client.ts which
 * offloads the model to a separate process to avoid OOM-killing the main
 * Next.js dev server.
 */
async function getExtractor() {
  if (extractor) return extractor
  if (loadingPromise) return loadingPromise

  loadingPromise = (async () => {
    try {
      // Dynamic import — only loads transformers.js + ONNX runtime when this
      // fallback path is actually triggered.
      const pipeline = await loadTransformers()
      extractor = await pipeline(
        "feature-extraction",
        "Xenova/all-MiniLM-L6-v2",
        { quantized: true } // smaller model, faster inference
      )
      console.log("[embeddings] Local model loaded: Xenova/all-MiniLM-L6-v2 (384-dim) — fallback path active")
      return extractor
    } catch (err: any) {
      console.error("[embeddings] Failed to load local model:", err?.message)
      extractor = null
      loadingPromise = null
      throw err
    }
  })()

  return loadingPromise
}

/**
 * Generate a 384-dim embedding for a single text.
 * Returns null if both the ML service AND the local model fail.
 *
 * Tries the ml-inference mini-service first (preferred — keeps the main
 * Next.js process memory-light). Falls back to the local Xenova loader
 * if the service is unreachable.
 */
export async function embed(text: string): Promise<Float32Array | null> {
  // ── Path 1: try the ML service first (preferred) ──
  try {
    const serviceResult = await embedViaService(text)
    if (serviceResult && serviceResult.length > 0 && !serviceResult.every((v) => v === 0)) {
      return serviceResult
    }
  } catch (err: any) {
    console.warn("[embeddings] ML service embed failed, falling back to local:", err?.message)
  }

  // ── Path 2: fall back to local Xenova loader ──
  try {
    const ext = await getExtractor()
    if (!ext) return null
    // P2.8: tokenizer-based truncation — pass { truncation: true, max_length: 512 }
    // to the pipeline so the model itself truncates at token boundaries (NOT
    // character boundaries). This prevents Hindi/Devanagari text from being
    // truncated mid-character (which would produce broken Unicode +
    // corrupted embeddings). The previous text.slice(0, 2000) was a rough
    // character-based heuristic — it worked for English (~4 chars/token)
    // but mangled Devanagari (where conjuncts + matras can be 6+ bytes per
    // character).
    //
    // Note: we still cap the input at 8000 chars as a safety net for very
    // long strings (avoids OOM in the tokenizer's pre-tokenization step
    // for pathological inputs). The tokenizer's max_length: 512 takes
    // over from there.
    const safeInput = text.slice(0, 8000)
    const output = await ext(safeInput, {
      pooling: "mean",
      normalize: true,
      truncation: true,
      max_length: 512,
    } as any)
    return output.data as Float32Array
  } catch (err: any) {
    console.error("[embeddings] embed() local fallback failed:", err?.message)
    return null
  }
}

/**
 * Batch-embed multiple texts. More efficient than calling embed() N times.
 *
 * Like embed(), tries the ML service first, falls back to the local Xenova
 * loader if the service is unreachable.
 */
export async function embedBatch(texts: string[]): Promise<(Float32Array | null)[]> {
  if (texts.length === 0) return []

  // ── Path 1: try the ML service first (preferred) ──
  try {
    const serviceResults = await embedBatchViaService(texts)
    if (serviceResults && serviceResults.length === texts.length) {
      // Sanity-check: at least one non-null result means the service worked
      const anyNonNull = serviceResults.some((r) => r !== null && r.length > 0)
      if (anyNonNull) {
        return serviceResults
      }
    }
  } catch (err: any) {
    console.warn("[embeddings] ML service embedBatch failed, falling back to local:", err?.message)
  }

  // ── Path 2: fall back to local Xenova loader ──
  try {
    const ext = await getExtractor()
    if (!ext) return texts.map(() => null)
    const results: (Float32Array | null)[] = []
    // Process in batches of 8 to avoid memory spikes
    for (let i = 0; i < texts.length; i += 8) {
      // P2.8: tokenizer-based truncation (same as embed()) — pass
      // truncation: true + max_length: 512 to the pipeline so the model
      // truncates at token boundaries (preserves Devanagari conjuncts).
      const batch = texts.slice(i, i + 8).map((t) => t.slice(0, 8000))
      try {
        const output = await ext(batch, {
          pooling: "mean",
          normalize: true,
          truncation: true,
          max_length: 512,
        } as any)
        for (let j = 0; j < batch.length; j++) {
          // output[j] is a Tensor with .data being Float32Array.
          // Some transformers.js versions return a single Tensor when the
          // input is a single string; handle both cases.
          const tensor = Array.isArray(output) ? output[j] : output
          results.push(tensor.data as Float32Array)
        }
      } catch {
        // If batch fails, try individually
        for (const t of batch) {
          try {
            const singleOutput = await ext(t, {
              pooling: "mean",
              normalize: true,
              truncation: true,
              max_length: 512,
            } as any)
            results.push((singleOutput as any).data as Float32Array)
          } catch {
            results.push(null)
          }
        }
      }
    }
    return results
  } catch (err: any) {
    console.error("[embeddings] embedBatch() local fallback failed:", err?.message)
    return texts.map(() => null)
  }
}

/**
 * Cosine similarity between two embedding vectors.
 * Since we normalize (normalize: true in the pipeline), this is just a dot product.
 */
export function cosineSim(a: Float32Array, b: Float32Array): number {
  if (!a || !b || a.length !== b.length) return 0
  let dot = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]
  }
  return dot // already normalized, so dot product = cosine similarity
}

/**
 * Check if the embedding model is available.
 *
 * Returns true if EITHER the ML service is reachable OR the local model is
 * loaded. Callers (e.g. semantic cache, retrieval) use this to decide
 * whether to attempt embedding-based operations or fall back to BM25-only.
 *
 * NOTE: This is a quick check — it does NOT block on loading the local model.
 * If the ML service is up but the local model isn't loaded yet, returns true
 * (because the service path doesn't need the local model).
 */
// Track whether the ML service has been successfully reached at least once.
// This lets `embeddingsAvailable()` return true after the first successful
// ML service call, even when the local model has never loaded.
let mlServiceReachable = false

/** Mark the ML service as reachable (called after a successful embed/rerank). */
export function markMLServiceReachable(): void {
  mlServiceReachable = true
}

export function embeddingsAvailable(): boolean {
  // If local model is loaded, definitely available
  if (extractor !== null) return true
  // If the ML service has been successfully reached at least once, available
  if (mlServiceReachable) return true
  // Otherwise, not available yet (first call after server start — will be
  // probed by the first embed() call, which sets mlServiceReachable on success)
  return false
}

/**
 * Serialize a Float32Array embedding to a JSON string for DB storage.
 */
export function serializeEmbedding(embedding: Float32Array): string {
  return JSON.stringify(Array.from(embedding))
}

/**
 * Deserialize a JSON string embedding back to a Float32Array.
 */
export function deserializeEmbedding(json: string): Float32Array | null {
  try {
    const arr = JSON.parse(json)
    if (!Array.isArray(arr)) return null
    return new Float32Array(arr)
  } catch {
    return null
  }
}

/**
 * Check if an embedding is all zeros (failed generation).
 */
export function isZeroEmbedding(emb: Float32Array): boolean {
  if (!emb || emb.length === 0) return true
  return emb.every((v) => v === 0)
}
