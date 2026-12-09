// ─── Cross-encoder reranker ───────────────────────────────────────────────────
// Phase 2 — replaces the hand-rolled weighted-linear reranker in retrieval.ts
// with a real cross-encoder that scores (query, passage) pairs jointly.
//
// What it does:
//   Unlike the bi-encoder (all-MiniLM-L6-v2) which embeds query and passage
//   independently, a cross-encoder feeds BOTH texts into the model at once
//   and outputs a relevance score directly. This catches fine-grained
//   semantic matches the bi-encoder misses — typically +5-15% precision@5 on
//   MS-MARCO style benchmarks.
//
// Model:
//   Xenova/bge-reranker-base — 278M params, ~110MB quantized, ~5-10ms per
//   (query, passage) pair on CPU. Runs server-side via @xenova/transformers
//   (text-classification pipeline). Returns a single logit per pair which
//   we map to a 0-1 score via sigmoid.
//
// Fallback chain (in priority order):
//   1. Try loading the local cross-encoder model.
//   2. If the model fails to load (network blocked, native binary missing,
//      OOM), fall back to a "LLM-as-judge" reranker — call the Z.AI LLM to
//      rate each passage on a 0-10 scale. Slower (1 LLM call per query) but
//      works without any local model.
//   3. If the LLM call fails too, fall back to the original retrieved order
//      (no reranking). The chatbot still works — just without the precision
//      boost. We surface this in SearchLog via `retrievalStage` so we can see
//      in analytics when reranking is degraded.
//
// All reranking happens server-side. NEVER call this from client code.

// ─── MEMORY OPTIMIZATION (2024-10) ──────────────────────────────────────────
// We use a DYNAMIC import for @xenova/transformers (the heavy ML dep — ~150MB
// for the ONNX runtime native binary). Previously this was a top-level
// `import { pipeline, env } from "@xenova/transformers"` which loaded the
// entire ONNX runtime into the main Next.js process at module-load time,
// even when only the chatbot health endpoint was being checked (which just
// probes the ML service, doesn't run inference). This contributed to the
// next-server hitting ~3.3GB RSS and being OOM-killed.
//
// The dynamic import is deferred until the FIRST rerankWithCrossEncoder()
// call — i.e. only when the ML service is unavailable AND a real chatbot
// query needs reranking. The health endpoint and the ML-service path never
// touch transformers.js, keeping the main process memory-light.
//
// The types `TextClassificationPipeline` and `Tensor` are type-only imports
// (erased at runtime) so they don't trigger the native binary load.
import type { TextClassificationPipeline, Tensor } from "@xenova/transformers"
import { rerankViaService } from "./ml-client"

// These are populated by the dynamic import in `getRerankerModel()`.
let _pipeline: typeof import("@xenova/transformers")["pipeline"] | null = null
let _env: typeof import("@xenova/transformers")["env"] | null = null

async function loadTransformers() {
  if (_pipeline && _env) return { pipeline: _pipeline, env: _env }
  const t = await import("@xenova/transformers")
  _pipeline = t.pipeline
  _env = t.env
  // Configure transformers.js: allow remote model download, no local models.
  _env.allowRemoteModels = true
  _env.allowLocalModels = false
  return { pipeline: _pipeline, env: _env }
}

// ─── Model singleton ──────────────────────────────────────────────────────────
const RERANKER_MODEL_ID = "Xenova/bge-reranker-base"

let rerankerPromise: Promise<TextClassificationPipeline> | null = null
let rerankerReady = false
let rerankerError: string | null = null

export function getRerankerModel(): Promise<TextClassificationPipeline> {
  if (rerankerPromise) return rerankerPromise
  if (rerankerError && rerankerReady === false) {
    return Promise.reject(new Error(`[reranker] model unavailable: ${rerankerError}`))
  }
  rerankerPromise = (async () => {
    // DYNAMIC import — only loads transformers.js + ONNX runtime when this
    // fallback path is actually triggered (i.e. when the ML service on port
    // 3005 is unavailable). Keeps the main Next.js process memory-light
    // during normal operation.
    const { pipeline } = await loadTransformers()
    const reranker = await pipeline("text-classification", RERANKER_MODEL_ID, {
      quantized: true,
    })
    rerankerReady = true
    rerankerError = null
    console.log(`[reranker] local model loaded: ${RERANKER_MODEL_ID}`)
    return reranker as TextClassificationPipeline
  })().catch((err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err)
    rerankerError = msg
    rerankerPromise = null
    console.error(`[reranker] FAILED to load local model ${RERANKER_MODEL_ID}:`, msg)
    throw err
  })
  return rerankerPromise
}

export function rerankerAvailable(): boolean {
  return rerankerReady
}

export function rerankerError_(): string | null {
  return rerankerError
}

// ─── Sigmoid helper (raw logit → 0-1 score) ───────────────────────────────────
// bge-reranker-base outputs a single raw logit per (query, passage) pair.
// Apply sigmoid to map to a 0-1 relevance probability. The cross-encoder was
// trained on MS-MARCO so absolute scores vary; we keep them as-is rather
// than re-normalizing per query.
function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-x))
}

// ─── Rerank input/output types ───────────────────────────────────────────────
export interface RerankInput {
  id: string
  text: string
  /** Original retrieval score (post-RRF fusion, normalized 0-1). Preserved
   *  on the output so callers can compare reranker score vs original. */
  score: number
}

export interface RerankOutput {
  id: string
  text: string
  /** Cross-encoder relevance score (0-1). */
  score: number
  /** The retrieval-stage score that was passed in. Useful for hybrid
   *  recombination (e.g. `0.5 * reranker + 0.5 * original`). */
  originalScore: number
  /** Which reranker produced this score — for SearchLog analytics. */
  reranker: "cross-encoder" | "llm-fallback" | "none"
}

// ─── Main rerank() entry point ────────────────────────────────────────────────
/**
 * Rerank a list of (query, passage) pairs using the cross-encoder.
 *
 * - Top-K input: typically the top 20 candidates from RRF fusion.
 * - Top-K output: typically the top 5 to pass to the LLM.
 * - Passages with empty text are scored 0 and dropped.
 *
 * The function attempts the local cross-encoder first, then falls back to
 * the LLM-as-judge reranker, then to no reranking (preserving original order
 * with original scores).
 */
export async function rerank(
  query: string,
  passages: RerankInput[],
  topK: number
): Promise<RerankOutput[]> {
  if (passages.length === 0) return []
  const trimmedQuery = (query || "").trim()
  if (!trimmedQuery) {
    // No query — return passages in original order, marked as "none".
    return passages.slice(0, topK).map((p) => ({
      id: p.id,
      text: p.text,
      score: p.score,
      originalScore: p.score,
      reranker: "none" as const,
    }))
  }

  // Filter empty passages — they'd waste model compute.
  const valid = passages.filter((p) => p.text && p.text.trim().length > 0)
  if (valid.length === 0) return []

  // ─── MEMORY OPTIMIZATION (2024-10) ────────────────────────────────────────
  // Try the ml-inference mini-service FIRST (preferred path). The service
  // runs on port 3005 and hosts the cross-encoder in a separate process to
  // avoid OOM-killing the main Next.js dev server. If the service is
  // unreachable, we fall back to in-process loading (the original behavior).
  try {
    const serviceResults = await rerankWithMLService(trimmedQuery, valid, topK)
    if (serviceResults) return serviceResults
  } catch (err) {
    console.warn(`[reranker] ML service rerank failed, trying local cross-encoder:`, err instanceof Error ? err.message : err)
  }

  // Try local cross-encoder (in-process — uses ~250MB).
  try {
    return await rerankWithCrossEncoder(trimmedQuery, valid, topK)
  } catch (err) {
    console.warn(`[reranker] cross-encoder failed, trying LLM fallback:`, err instanceof Error ? err.message : err)
  }

  // Fallback: LLM-as-judge.
  try {
    return await rerankWithLLM(trimmedQuery, valid, topK)
  } catch (err) {
    console.warn(`[reranker] LLM fallback failed, using original order:`, err instanceof Error ? err.message : err)
  }

  // Final fallback: no reranking — return top-K by original score.
  return valid
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)
    .map((p) => ({
      id: p.id,
      text: p.text,
      score: p.score,
      originalScore: p.score,
      reranker: "none" as const,
    }))
}

// ─── ML service reranker (preferred path — separate process) ─────────────────
// Calls the ml-inference mini-service on port 3005 to rerank passages.
// Returns null if the service is unreachable — caller falls back to
// in-process reranker. This keeps the main Next.js process memory-light.
async function rerankWithMLService(
  query: string,
  passages: RerankInput[],
  topK: number
): Promise<RerankOutput[] | null> {
  const passageTexts = passages.map((p) => p.text)
  const scores = await rerankViaService(query, passageTexts)
  if (scores === null) {
    // Service unavailable — caller falls back
    return null
  }
  if (scores.length !== passages.length) {
    console.warn(`[reranker] ML service returned ${scores.length} scores for ${passages.length} passages — falling back`)
    return null
  }
  // Build reranked output
  const results: RerankOutput[] = passages.map((p, i) => ({
    id: p.id,
    text: p.text,
    score: scores[i] ?? 0,
    originalScore: p.score,
    reranker: "cross-encoder" as const,
  }))
  // Sort by reranker score (descending) and take top-K
  results.sort((a, b) => b.score - a.score)
  return results.slice(0, Math.max(1, topK))
}

// ─── Cross-encoder reranker (preferred path) ──────────────────────────────────
async function rerankWithCrossEncoder(
  query: string,
  passages: RerankInput[],
  topK: number
): Promise<RerankOutput[]> {
  const reranker = await getRerankerModel()
  // ── Direct tokenizer + model invocation (text_pair) ────────────────────────
  // transformers.js v2.17.2's text-classification pipeline does NOT accept
  // `{text, text_pair}` object arrays as input — it only accepts strings or
  // string[]. Concatenating query + [SEP] + passage as a single string
  // doesn't work either (the model returns all-1 scores).
  //
  // The CORRECT invocation pattern is to use the pipeline's exposed `tokenizer`
  // and `model` directly, passing the passage via the tokenizer's `text_pair`
  // option. This produces a real logit per (query, passage) pair.
  //
  // We batch the tokenization (one tokenizer call per passage — the tokenizer
  // doesn't support batched text_pair in v2.17.2) but run the model forward
  // in parallel via Promise.all to amortize onnxruntime's batch dispatch.
  //
  // The pipeline object exposes `.tokenizer` and `.model` as public instance
  // properties — they're typed as the abstract base classes PreTrainedTokenizer
  // and PreTrainedModel, but the runtime instances are concrete subclasses
  // that work fine with the dynamic call signature below. We cast to
  // `unknown` first to satisfy TypeScript without `any`.
  //
  // NOTE: transformers.js uses `_call` (single underscore) as the JS-native
  // call signature for pipelines/tokenizers/models. The TypeScript types
  // declare `_call(...args: any[]): any` so we can invoke it dynamically.
  type TokenizerLike = {
    _call(text: string, options: { text_pair: string; padding?: boolean; truncation?: boolean }): Promise<unknown>
  }
  type ModelLike = {
    _call(inputs: unknown): Promise<{ logits: { data: Float32Array | number[]; dims: number[] } }>
  }
  const tokenizer = (reranker as unknown as { tokenizer: TokenizerLike }).tokenizer
  const model = (reranker as unknown as { model: ModelLike }).model
  if (!tokenizer || !model) {
    throw new Error("reranker pipeline missing .tokenizer or .model — wrong pipeline type?")
  }

  // Tokenize each (query, passage) pair in parallel.
  const inputsArr = await Promise.all(
    passages.map((p) => tokenizer._call(query, { text_pair: p.text, padding: true, truncation: true }))
  )
  // Run the model forward in parallel.
  const outputs = await Promise.all(inputsArr.map((inputs) => model._call(inputs)))
  // Each output has `.logits.data` — a single logit per pair (bge-reranker
  // has a 1-dim output head). Apply sigmoid to map to 0-1 relevance.
  const scores = outputs.map((out) => {
    const data = out.logits.data
    const logit = Array.isArray(data) ? data[0] : data[0]
    return sigmoid(typeof logit === "number" ? logit : 0)
  })

  // Build reranked output.
  const results: RerankOutput[] = passages.map((p, i) => ({
    id: p.id,
    text: p.text,
    score: scores[i] ?? 0,
    originalScore: p.score,
    reranker: "cross-encoder" as const,
  }))

  // Sort by reranker score (descending) and take top-K.
  results.sort((a, b) => b.score - a.score)
  return results.slice(0, Math.max(1, topK))
}

// ─── LLM-as-judge fallback reranker ──────────────────────────────────────────
// When the local cross-encoder model fails to load (e.g. onnxruntime native
// binary missing on the sandbox), we fall back to asking the Z.AI LLM to rate
// each passage on a 0-10 scale. This is one extra LLM call per query (added
// latency ~1-2s) but provides a real semantic relevance signal that beats
// pure BM25/RRF ranking.
//
// We use a single LLM call with all passages batched (one prompt) to amortize
// latency. The prompt is strict JSON-only to make parsing robust.

interface LLMRating {
  id: string
  score: number  // 0-1 (the LLM's 0-10 score / 10)
}

async function rerankWithLLM(
  query: string,
  passages: RerankInput[],
  topK: number
): Promise<RerankOutput[]> {
  // Lazy-load Z.AI only when the fallback is actually needed — saves startup
  // time when the local model is available.
  const ZAI = (await import("z-ai-web-dev-sdk")).default
  let zai: Awaited<ReturnType<typeof ZAI.create>>
  try {
    zai = await ZAI.create()
  } catch (err) {
    throw new Error(`Z.AI init failed: ${err instanceof Error ? err.message : err}`)
  }

  // Build a compact prompt: query + numbered passages + JSON output spec.
  // Truncate passage text to ~500 chars to keep the prompt bounded.
  const passageList = passages.map((p, i) => {
    const txt = p.text.length > 500 ? p.text.slice(0, 500) + "…" : p.text
    return `---\n[${i}] ID=${p.id}\n${txt}`
  }).join("\n")

  const prompt = `You are a relevance judge. Given a customer query and ${passages.length} passages, rate how relevant each passage is to the query on a scale of 0-10.

CUSTOMER QUERY:
${query}

PASSAGES:
${passageList}

Respond with ONLY a JSON array, no markdown, no commentary. Each element must be {"index": <0-based>, "score": <0-10 integer>}. Score 10 = perfectly answers the query, 5 = partially relevant, 0 = completely unrelated.

JSON:`

  try {
    const completion = await zai.chat.completions.create({
      messages: [
        { role: "assistant", content: "You rate passage relevance. You respond with ONLY a JSON array of {index, score} objects. No prose." },
        { role: "user", content: prompt },
      ],
      thinking: { type: "disabled" },
    })
    const raw = completion.choices[0]?.message?.content || ""
    // Extract the JSON array — defensive against markdown fences or stray text.
    const jsonMatch = raw.match(/\[[\s\S]*\]/)
    if (!jsonMatch) {
      throw new Error(`LLM reranker returned no JSON array: ${raw.slice(0, 200)}`)
    }
    const parsed = JSON.parse(jsonMatch[0]) as Array<{ index?: number; score?: number; id?: string }>
    // Map back to passages by index. Fall back to original score if missing.
    const ratings = new Map<number, number>()
    for (const item of parsed) {
      if (typeof item.index === "number" && typeof item.score === "number") {
        ratings.set(item.index, Math.max(0, Math.min(10, item.score)) / 10)
      }
    }
    const results: RerankOutput[] = passages.map((p, i) => ({
      id: p.id,
      text: p.text,
      score: ratings.has(i) ? (ratings.get(i) as number) : p.score,
      originalScore: p.score,
      reranker: "llm-fallback" as const,
    }))
    results.sort((a, b) => b.score - a.score)
    return results.slice(0, Math.max(1, topK))
  } catch (err) {
    throw new Error(`LLM reranker call failed: ${err instanceof Error ? err.message : err}`)
  }
}
