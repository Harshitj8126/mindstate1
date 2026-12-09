// Enterprise-grade RAG retrieval — adapted from NVIDIA RAG Blueprint.
// Implements: Hybrid search (BM25 sparse + cosine dense proxy) via RRF,
// two-stage retrieve-rerank pipeline, query expansion, reranker score threshold.
// Multi-tenant isolation preserved: every query scoped to one tenant's chunks.

import { db } from "./db"
import {
  termFrequency,
  cosineSimilarity,
  buildIdf,
  buildBM25Stats,
  bm25Score,
  reciprocalRankFusion,
  expandQuery,
  normalizeScores,
  type BM25Stats,
} from "./text-processing"

export interface RetrievalResult {
  text: string
  documentId: string
  documentName: string
  similarity: number          // fused + normalized score (0-1)
  bm25Score: number           // raw BM25 score
  cosineScore: number         // raw cosine similarity
  matchedTerms: string[]
  retrievalStage: "bm25" | "cosine" | "fused" | "reranked"
}

// ─── NVIDIA RAG retrieval configuration ──────────────────────────────────────
const RETRIEVAL_CONFIG = {
  // Stage 1: Retrieve top-K candidates from each retriever
  vectorDbTopK: 100,          // NVIDIA: VECTOR_DB_TOPK=100 — candidates from vector DB
  // Stage 2: After RRF fusion, keep top-N for reranking
  rerankCandidateK: 20,       // NVIDIA: input to reranker
  // Stage 3: After reranking, send top-N to LLM
  retrieverTopK: 5,            // NVIDIA: APP_RETRIEVER_TOPK=10 (we use 5 for latency)
  // Reranker score threshold (NVIDIA: 0.3-0.5 recommended; we use 0.15 for recall)
  rerankerScoreThreshold: 0.15,
  // RRF constant (standard k=60)
  rrfK: 60,
  // Minimum fused score to consider a result relevant
  minFusedScore: 0.05,
}

export async function retrieveContext(
  tenantId: string,
  chatbotId: string,
  query: string,
  topK = RETRIEVAL_CONFIG.retrieverTopK,
  threshold = RETRIEVAL_CONFIG.minFusedScore
): Promise<{ results: RetrievalResult[]; inventorySnippet: string | null }> {
  // Pull all chunks for this tenant+chatbot (architectural isolation)
  const chunks = await db.documentChunk.findMany({
    where: { tenantId, chatbotId },
    select: {
      id: true,
      text: true,
      terms: true,
      wordCount: true,
      documentId: true,
      document: { select: { originalName: true } },
    },
  })

  let results: RetrievalResult[] = []

  if (chunks.length > 0) {
    // ─── Query expansion (Hindi/Hinglish synonyms + normalization) ──────────
    const expandedQueryTokens = expandQuery(query)

    // Parse stored term maps and prepare BM25 stats
    const chunkData = chunks.map((c) => ({
      id: c.id,
      text: c.text,
      terms: JSON.parse(c.terms || "{}") as Record<string, number>,
      wordCount: c.wordCount || c.text.split(/\s+/).filter(Boolean).length,
      documentId: c.documentId,
      documentName: c.document.originalName,
    }))

    const bm25Stats = buildBM25Stats(
      chunkData.map((c) => ({ terms: c.terms, rawLength: c.wordCount }))
    )
    const idf = buildIdf(chunkData.map((c) => c.terms))
    const queryTf = termFrequency(query)

    // ─── Stage 1a: BM25 sparse retrieval (top-K candidates) ─────────────────
    const bm25Scored = chunkData.map((c) => ({
      id: c.id,
      score: bm25Score(expandedQueryTokens, c.terms, c.wordCount, bm25Stats),
      data: c,
    }))
    const bm25TopCandidates = bm25Scored
      .sort((a, b) => b.score - a.score)
      .slice(0, RETRIEVAL_CONFIG.vectorDbTopK)

    // ─── Stage 1b: Cosine dense retrieval (top-K candidates) ────────────────
    const cosineScored = chunkData.map((c) => ({
      id: c.id,
      score: cosineSimilarity(queryTf, c.terms, idf),
      data: c,
    }))
    const cosineTopCandidates = cosineScored
      .sort((a, b) => b.score - a.score)
      .slice(0, RETRIEVAL_CONFIG.vectorDbTopK)

    // ─── Stage 2: Reciprocal Rank Fusion (RRF) — hybrid search merge ───────
    const fusedScores = reciprocalRankFusion(
      [
        bm25TopCandidates.map((c) => ({ id: c.id, score: c.score })),
        cosineTopCandidates.map((c) => ({ id: c.id, score: c.score })),
      ],
      RETRIEVAL_CONFIG.rrfK
    )

    // Build fused results with normalized scores
    const fusedResults = chunkData
      .map((c) => {
        const fusedScore = fusedScores.get(c.id) || 0
        const bm25 = bm25Scored.find((b) => b.id === c.id)?.score || 0
        const cosine = cosineScored.find((cs) => cs.id === c.id)?.score || 0

        // Exact term match boost (helps product name lookups)
        const chunkTextLower = c.text.toLowerCase()
        const matchedTerms: string[] = []
        let exactMatchBoost = 0
        const expandedSet = new Set(expandedQueryTokens)
        for (const qt of expandedSet) {
          if (c.terms[qt] || chunkTextLower.includes(qt)) {
            exactMatchBoost += 0.3
            matchedTerms.push(qt)
          }
        }

        // Phrase match boost
        const queryLower = query.toLowerCase()
        let phraseBoost = 0
        if (queryLower.length > 3 && chunkTextLower.includes(queryLower)) {
          phraseBoost = 0.5
        }

        return {
          text: c.text,
          documentId: c.documentId,
          documentName: c.documentName,
          similarity: fusedScore + exactMatchBoost + phraseBoost,
          bm25Score: bm25,
          cosineScore: cosine,
          matchedTerms,
          retrievalStage: "fused" as const,
        }
      })
      .filter((r) => r.similarity >= threshold || r.matchedTerms.length > 0)
      .sort((a, b) => b.similarity - a.similarity)

    // ─── Stage 3: Rerank top-N candidates (cross-encoder proxy) ─────────────
    // In a full NVIDIA deployment this would be a Nemotron Ranking NIM.
    // Here we use a lightweight reranking function that combines signals.
    const rerankCandidates = fusedResults.slice(0, RETRIEVAL_CONFIG.rerankCandidateK)

    const reranked = rerankCandidates.map((r) => {
      // Rerank score: weighted combination of fused rank + BM25 + cosine + match density
      const matchDensity = r.matchedTerms.length / Math.max(1, expandedQueryTokens.length)
      const rerankScore =
        0.35 * r.similarity +           // fused rank signal
        0.25 * (r.bm25Score / (r.bm25Score + 1)) +  // BM25 normalized
        0.20 * r.cosineScore +           // cosine
        0.20 * matchDensity              // exact match density

      return {
        ...r,
        similarity: rerankScore,         // override with rerank score
        retrievalStage: "reranked" as const,
      }
    })

    results = reranked
      .filter((r) => r.similarity >= RETRIEVAL_CONFIG.rerankerScoreThreshold)
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, topK)
  }

  // Also pull live inventory for grounding stock/price questions
  const inventorySnippet = await getInventorySnippet(tenantId, query)

  return { results, inventorySnippet }
}

async function getInventorySnippet(tenantId: string, query: string): Promise<string | null> {
  const items = await db.inventoryItem.findMany({
    where: { tenantId },
    select: {
      name: true,
      category: true,
      description: true,
      unitPrice: true,
      quantityInStock: true,
      isAvailable: true,
      unitOfMeasure: true,
    },
    take: 500,
  })
  if (items.length === 0) return null

  // Score items by term overlap with query
  const queryTokens = new Set(query.toLowerCase().split(/\s+/))
  const scored = items
    .map((it) => {
      const nameTokens = new Set(it.name.toLowerCase().split(/\s+/))
      let score = 0
      for (const t of queryTokens) {
        if (nameTokens.has(t)) score += 1
        if (it.name.toLowerCase().includes(t) && t.length > 2) score += 0.5
      }
      return { item: it, score }
    })
    .sort((a, b) => b.score - a.score)

  const queryLower = query.toLowerCase()
  const isInventoryQuery =
    /stock|available|price|cost|rate|kitna|kaisa|hai|inventory|have|do you|milega|kya|मूल्य|दाम|स्टॉक|उपलब्ध/.test(queryLower) ||
    scored.some((s) => s.score > 0)

  if (!isInventoryQuery && scored[0]?.score === 0) return null

  const top = scored.filter((s) => s.score > 0).slice(0, 8)
  const finalItems = top.length > 0 ? top : scored.slice(0, 5)

  const lines = finalItems.map(({ item }) => {
    const status = item.isAvailable
      ? `In stock (${item.quantityInStock} ${item.unitOfMeasure})`
      : "Out of stock"
    return `- ${item.name} (${item.category}): ₹${item.unitPrice} — ${status}`
  })
  return `Live inventory data:\n${lines.join("\n")}`
}

// ─── Cache layer (in-memory; Redis in production) ───────────────────────────
const queryCache = new Map<string, { response: string; ts: number }>()
const CACHE_TTL = 6 * 60 * 60 * 1000 // 6 hours

export function getCachedResponse(key: string): string | null {
  const hit = queryCache.get(key)
  if (!hit) return null
  if (Date.now() - hit.ts > CACHE_TTL) {
    queryCache.delete(key)
    return null
  }
  return hit.response
}

export function setCachedResponse(key: string, response: string): void {
  queryCache.set(key, { response, ts: Date.now() })
  if (queryCache.size > 2000) {
    const firstKey = queryCache.keys().next().value
    if (firstKey) queryCache.delete(firstKey)
  }
}

export function buildCacheKey(tenantId: string, chatbotId: string, query: string): string {
  const normalized = query.toLowerCase().trim().replace(/\s+/g, " ")
  return `${tenantId}:${chatbotId}:${normalized}`
}

// Invalidate all cache entries for a tenant (called when documents are uploaded/deleted)
export function invalidateTenantCache(tenantId: string): void {
  for (const key of queryCache.keys()) {
    if (key.startsWith(`${tenantId}:`)) queryCache.delete(key)
  }
}

export { RETRIEVAL_CONFIG }
