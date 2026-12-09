// Enterprise-grade RAG retrieval — adapted from NVIDIA RAG Blueprint.
// Implements: Hybrid search (BM25 sparse + REAL dense embeddings) via RRF,
// two-stage retrieve-rerank pipeline with cross-encoder reranker, query
// expansion, reranker score threshold. Multi-tenant isolation preserved:
// every query scoped to one tenant's chunks.
//
// ─── Phase 2 upgrade ──────────────────────────────────────────────────────────
//   OLD: BM25 (sparse) + cosine-proxy-over-BM25-TF-vectors (dense proxy) →
//        RRF → hand-rolled linear reranker.
//   NEW: BM25 (sparse) + REAL all-MiniLM-L6-v2 embeddings (dense) → RRF →
//        cross-encoder reranker (bge-reranker-base) with LLM-as-judge fallback.
//
// The dense branch now uses real semantic embeddings via @xenova/transformers.
// When the model isn't loaded yet (cold start) or fails to load, we
// transparently fall back to the old cosine TF-proxy so the chatbot keeps
// working with degraded-but-functional retrieval. See embeddings.ts.

import { db } from "./db"
import {
  termFrequency,
  tokenize,
  cosineSimilarity as bm25TfCosineSimilarity,
  buildIdf,
  buildBM25Stats,
  bm25Score,
  reciprocalRankFusion,
  expandQuery,
  canonicalSynonyms,
  normalizeScores,
  type BM25Stats,
} from "./text-processing"
import { embed, embeddingsAvailable, isZeroEmbedding } from "./embeddings"
import { vectorStore } from "./vector-store"

// ─── P0 Fix: Track in-progress vector store loads to prevent double-loading ──
const loadingPromises = new Map<string, Promise<void>>()
import { rerank } from "./reranker"
import { semanticCache } from "./semantic-cache"

// ─── P2.2: BM25 stats cache ──────────────────────────────────────────────────
// Computing BM25 stats (docFreq, docLengths, avgDocLength, numDocs) is O(chunks)
// per query — for a 10k-chunk tenant that's 10k iterations of map merging + set
// operations on EVERY query. With caching, we compute once, reuse across
// queries, and invalidate on document upload/delete.
//
// Cache key: `${tenantId}:${chatbotId}`.
// Value: { stats: BM25Stats, idf: Record<string, number>, chunkCount: number, ts: number }
//
// Invalidation: `invalidateTenantCache(tenantId)` wipes ALL keys for the tenant;
// `invalidateChatbotCache(tenantId, chatbotId)` wipes a single key.
//
// Staleness safety: if `chunkCount` in the cache doesn't match the current
// chunk count (e.g. a chunk was added but invalidation didn't fire — shouldn't
// happen but be defensive), we recompute. This is the belt-and-suspenders
// check that makes the cache safe even if invalidation misses.
interface BM25StatsCacheEntry {
  stats: BM25Stats
  idf: Record<string, number>
  chunkCount: number
  ts: number
}
const bm25StatsCache = new Map<string, BM25StatsCacheEntry>()

/**
 * Get or compute BM25 stats + IDF for a tenant+chatbot.
 *
 * - If the cache has a fresh entry AND the chunk count matches, return it.
 * - Otherwise, compute from the chunk data + cache the result.
 *
 * @param cacheKey `${tenantId}:${chatbotId}`
 * @param chunkCount current chunk count — used as a staleness check
 * @param chunkTerms array of term-frequency maps (one per chunk)
 * @param chunkLengths array of word counts (one per chunk)
 */
function getOrComputeBM25Stats(
  cacheKey: string,
  chunkCount: number,
  chunkTerms: Record<string, number>[],
  chunkLengths: number[],
): { stats: BM25Stats; idf: Record<string, number> } {
  const cached = bm25StatsCache.get(cacheKey)
  if (cached && cached.chunkCount === chunkCount) {
    return { stats: cached.stats, idf: cached.idf }
  }
  // Cache miss or stale — recompute.
  const stats = buildBM25Stats(
    chunkTerms.map((terms, i) => ({ terms, rawLength: chunkLengths[i] }))
  )
  const idf = buildIdf(chunkTerms)
  bm25StatsCache.set(cacheKey, {
    stats,
    idf,
    chunkCount,
    ts: Date.now(),
  })
  return { stats, idf }
}

/**
 * Invalidate the BM25 stats cache for a tenant (all chatbots) or a single
 * chatbot. Called by `invalidateTenantCache` and `invalidateChatbotCache`.
 */
export function invalidateBM25StatsCache(tenantId: string, chatbotId?: string): void {
  if (chatbotId) {
    bm25StatsCache.delete(`${tenantId}:${chatbotId}`)
  } else {
    // Wipe all keys for this tenant
    const prefix = `${tenantId}:`
    for (const key of bm25StatsCache.keys()) {
      if (key.startsWith(prefix)) bm25StatsCache.delete(key)
    }
  }
}

/** P2.9 health endpoint helper: get the BM25 stats cache size. */
export function bm25StatsCacheSize(): number {
  return bm25StatsCache.size
}


export interface RetrievalResult {
  text: string
  documentId: string
  documentName: string
  folderName: string | null
  folderDescription: string | null
  similarity: number          // fused + normalized score (0-1)
  bm25Score: number           // raw BM25 score
  cosineScore: number         // real cosine similarity (Phase 2) OR BM25 TF proxy (fallback)
  matchedTerms: string[]
  retrievalStage: "bm25" | "cosine" | "embedding" | "fused" | "reranked"
  // ── Phase 2: which dense retriever produced the cosine score ──────────────
  denseMethod?: "embedding" | "bm25-tf-proxy"
  // ── Phase 2: which reranker produced the final score ───────────────────────
  rerankerMethod?: "cross-encoder" | "llm-fallback" | "none"
}

// ─── NVIDIA RAG retrieval configuration ──────────────────────────────────────
const RETRIEVAL_CONFIG = {
  // Stage 1: Retrieve top-K candidates from each retriever
  vectorDbTopK: 100,          // NVIDIA: VECTOR_DB_TOPK=100 — candidates from vector DB
  // Stage 2: After RRF fusion, keep top-N for reranking
  rerankCandidateK: 20,       // NVIDIA: input to reranker
  // Stage 3: After reranking, send top-N to LLM
  // P2.6: bumped from 5 → 8 to give the LLM more context to work with. The
  // cross-encoder reranker still keeps the top-8 (down from 20 candidates)
  // so the LLM sees a wider net of relevant chunks. Monitored: if response
  // time increases >2s consistently, revert to 5.
  retrieverTopK: 8,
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
  threshold = RETRIEVAL_CONFIG.minFusedScore,
  options?: { skipDocs?: boolean; queryEmbeddingOverride?: Float32Array | null }
): Promise<{ results: RetrievalResult[]; inventorySnippet: string | null; inventoryResults: InventoryMatch[] }> {
  let results: RetrievalResult[] = []

  // ─── Stage 1: Document chunk retrieval (BM25 + dense embeddings → RRF → rerank) ──
  // Skip when the caller knows this is a pure inventory question — saves DB +
  // scoring cost AND prevents inventory queries from getting polluted by old
  // doc text that happens to share tokens.
  if (!options?.skipDocs) {
    // ─── P0/P2: Lazy-load vector store on first query ─────────────────────
    // After a server restart, the in-memory vector store is empty. This
    // check ensures we load vectors from the SQLite VectorIndex table on
    // the first query for each tenant+chatbot pair. Subsequent queries use
    // the in-memory cache.
    //
    // P2: vectorStore.search now handles its own lazy-loading internally,
    // but we keep this trigger here so the load kicks off BEFORE the dense
    // retrieval branch tries to search (which would otherwise return []
    // for the first query). With this trigger, by the time the dense branch
    // runs, the load is in-flight; the BM25 path covers this query, and the
    // NEXT query for the same tenant+chatbot has vectors in cache.
    if (!vectorStore.hasVectors(tenantId, chatbotId)) {
      const loadKey = `${tenantId}:${chatbotId}`
      if (!loadingPromises.has(loadKey)) {
        const loadPromise = vectorStore.loadFromDB(tenantId, chatbotId)
          .then(() => {
            console.log(`[retrieval] Lazy-loaded vectors for tenant ${tenantId} chatbot ${chatbotId}`)
          })
          .catch((err: any) => {
            console.error(`[retrieval] Failed to lazy-load vectors:`, err?.message || err)
          })
          .finally(() => {
            loadingPromises.delete(loadKey)
          })
        loadingPromises.set(loadKey, loadPromise as Promise<void>)
      }
      // Don't await — let BM25 handle this query while vectors load in the background
      // Next query will have vectors available
    }

    const chunks = await db.documentChunk.findMany({
      where: { tenantId, chatbotId },
      select: {
        id: true,
        text: true,
        terms: true,
        wordCount: true,
        documentId: true,
        document: { select: { originalName: true, folder: { select: { name: true, description: true } } } },
      },
    })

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
        folderName: c.document.folder?.name || null,
        folderDescription: c.document.folder?.description || null,
      }))

      const bm25CacheKey = `${tenantId}:${chatbotId}`
      const chunkTermsArr = chunkData.map((c) => c.terms)
      const chunkLengthsArr = chunkData.map((c) => c.wordCount)
      const { stats: bm25Stats, idf } = getOrComputeBM25Stats(
        bm25CacheKey,
        chunkData.length,
        chunkTermsArr,
        chunkLengthsArr,
      )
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

      // ─── Stage 1b: Dense retrieval — REAL embeddings preferred, BM25-TF proxy fallback ──
      // Generate the query embedding once. If the model isn't loaded yet
      // (cold start) or fails to load, `embed()` returns a zero vector and we
      // transparently fall back to the BM25 TF cosine proxy. This keeps the
      // chatbot working with degraded-but-functional retrieval even when the
      // embedding model is unavailable.
      //
      // ── P1: HyDE override ────────────────────────────────────────────────────
      // When `queryEmbeddingOverride` is provided (HyDE path), we use that
      // embedding instead of `embed(query)`. HyDE = "Hypothetical Document
      // Embedding": the caller (ai.ts) generates a one-sentence hypothetical
      // answer to the user's question, embeds THAT, and passes it here. The
      // hypothesis "Rajesh Sharma is the owner of Sharma Kirana Store" embeds
      // closer to the chunk containing "Rajesh Sharma is the largest equity
      // holder" than the bare query "Who is the owner?" does — closing the
      // semantic gap for short factoid questions.
      let queryEmbedding: Float32Array | null = new Float32Array(0)
      let denseMethod: "embedding" | "bm25-tf-proxy" = "bm25-tf-proxy"
      let cosineTopCandidates: { id: string; score: number; data: typeof chunkData[number] }[]

      if (options?.queryEmbeddingOverride && options.queryEmbeddingOverride.length > 0 && !isZeroEmbedding(options.queryEmbeddingOverride)) {
        // ── HyDE path: caller already computed the embedding ──
        queryEmbedding = options.queryEmbeddingOverride
      } else if (embeddingsAvailable()) {
        try {
          queryEmbedding = await embed(query)
        } catch (err) {
          console.error("[retrieval] embed(query) failed, using BM25 proxy:", err instanceof Error ? err.message : err)
          queryEmbedding = new Float32Array(0)
        }
      }

      if (queryEmbedding && !isZeroEmbedding(queryEmbedding)) {
        // ── Real embedding path: cosine similarity over the in-memory vector store ──
        // P2: vectorStore.search is now async (may lazy-load from the SQLite
        // VectorIndex table on first call for this tenant+chatbot).
        denseMethod = "embedding"
        const vsResults = await vectorStore.search(
          queryEmbedding,
          tenantId,
          chatbotId,
          RETRIEVAL_CONFIG.vectorDbTopK
        )
        // Map vector store results back to chunkData so we can join with BM25.
        const chunkDataById = new Map(chunkData.map((c) => [c.id, c]))
        cosineTopCandidates = vsResults
          .map((r) => {
            const data = chunkDataById.get(r.id)
            if (!data) return null
            return { id: r.id, score: r.similarity, data }
          })
          .filter((x): x is { id: string; score: number; data: typeof chunkData[number] } => x !== null)
        // If the vector store has fewer hits than chunks (because some chunks
        // haven't been re-indexed with embeddings yet), backfill with the BM25
        // TF proxy for the chunks WITHOUT embeddings. This preserves coverage
        // — we never lose chunks just because they don't have embeddings yet.
        const coveredIds = new Set(cosineTopCandidates.map((c) => c.id))
        const uncovered = chunkData.filter((c) => !coveredIds.has(c.id))
        if (uncovered.length > 0) {
          for (const c of uncovered) {
            const proxyScore = bm25TfCosineSimilarity(queryTf, c.terms, idf)
            if (proxyScore > 0) {
              cosineTopCandidates.push({ id: c.id, score: proxyScore, data: c })
            }
          }
          cosineTopCandidates.sort((a, b) => b.score - a.score)
          cosineTopCandidates = cosineTopCandidates.slice(0, RETRIEVAL_CONFIG.vectorDbTopK)
        }
      } else {
        // ── Fallback path: BM25 TF cosine proxy (the original "dense" retriever) ──
        cosineTopCandidates = chunkData.map((c) => ({
          id: c.id,
          score: bm25TfCosineSimilarity(queryTf, c.terms, idf),
          data: c,
        }))
          .sort((a, b) => b.score - a.score)
          .slice(0, RETRIEVAL_CONFIG.vectorDbTopK)
      }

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
          const cosine = cosineTopCandidates.find((cs) => cs.id === c.id)?.score || 0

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
            folderName: c.folderName,
            folderDescription: c.folderDescription,
            similarity: fusedScore + exactMatchBoost + phraseBoost,
            bm25Score: bm25,
            cosineScore: cosine,
            matchedTerms,
            retrievalStage: "fused" as const,
            denseMethod,
          }
        })
        .filter((r) => r.similarity >= threshold || r.matchedTerms.length > 0)
        .sort((a, b) => b.similarity - a.similarity)

      // ─── Stage 3: Cross-encoder rerank top-N candidates ─────────────────────
      // Real cross-encoder (bge-reranker-base) preferred; LLM-as-judge fallback;
      // pure-linear-combination last resort. See reranker.ts.
      const rerankCandidates = fusedResults.slice(0, RETRIEVAL_CONFIG.rerankCandidateK)
      const rerankInputs = rerankCandidates.map((r, idx) => ({
        id: `idx-${idx}`, // synthetic unique id; we map back by index after rerank
        text: r.text,
        score: r.similarity,
      }))
      const rerankedPairs = await rerank(query, rerankInputs, topK)

      const rerankedResults: RetrievalResult[] = []
      for (const out of rerankedPairs) {
        const idx = parseInt(out.id.replace(/^idx-/, ""), 10)
        if (Number.isNaN(idx) || idx < 0 || idx >= rerankCandidates.length) continue
        const original = rerankCandidates[idx]
        // Hybrid scoring: weight the reranker score 0.7 + original fused score 0.3.
        // This preserves the BM25 + match-density signal that the reranker can't
        // see, while letting the cross-encoder refine the order.
        const hybridScore = 0.7 * out.score + 0.3 * original.similarity
        rerankedResults.push({
          text: original.text,
          documentId: original.documentId,
          documentName: original.documentName,
          folderName: original.folderName,
          folderDescription: original.folderDescription,
          similarity: hybridScore,
          bm25Score: original.bm25Score,
          cosineScore: original.cosineScore,
          matchedTerms: original.matchedTerms,
          retrievalStage: "reranked" as const,
          denseMethod,
          rerankerMethod: out.reranker,
        })
      }

      // Apply threshold filter; if reranker dropped everything, fall back to
      // the top fused results so the LLM still has SOMETHING to work with
      // (better to answer "I found this in your docs" than "I don't know").
      const filtered = rerankedResults.filter(
        (r) => r.similarity >= RETRIEVAL_CONFIG.rerankerScoreThreshold
      )
      if (filtered.length > 0) {
        results = filtered.sort((a, b) => b.similarity - a.similarity).slice(0, topK)
      } else if (rerankedResults.length > 0) {
        // Reranker returned low scores but non-zero — still use them (sorted).
        results = rerankedResults.sort((a, b) => b.similarity - a.similarity).slice(0, topK)
      } else {
        // Reranker returned nothing — use the top fused results as a last resort.
        results = fusedResults.slice(0, topK)
      }
    } // end if (chunks.length > 0)
  } // end if (!skipDocs)

  // ─── Phase 4: Q&A pair retrieval (KnowledgeQA) ───────────────────────────────
  // After the DocumentChunk retrieval (above), ALSO search the tenant's
  // Q&A pairs (KnowledgeQA rows) by cosine similarity on the question
  // embedding. Matching Q&A pairs are added to the results array as a
  // special type with documentName="Q&A: <question>" — they compete in the
  // same RRF fusion + cross-encoder reranking as document chunks. The best
  // match wins.
  //
  // This is how Q&A pairs and document chunks are unified into a single
  // retrieval pipeline. A customer asking "what are your delivery hours?"
  // might match:
  //   - A KnowledgeQA pair "What are your delivery hours? → 9 AM to 9 PM"
  //   - A DocumentChunk from a "Policies.pdf" that mentions delivery hours
  // Whichever has the higher fused + reranked score wins. The LLM sees it
  // in the context and answers from it.
  //
  // P2.7: BM25 fallback for Q&A pairs. Previously, when embeddings were
  // unavailable (ML service down, local model not loaded), Q&A pairs were
  // invisible — they could only be found via embedding cosine similarity.
  // This was the "known limitation" called out in the original comment.
  // The fix: when embeddings are unavailable, fall back to BM25 scoring on
  // the Q&A question text. We tokenize the question + the query, compute a
  // simplified BM25 score (term overlap + IDF-weighted), and add the top
  // matches as RetrievalResult rows. This makes Q&A pairs findable even
  // when the embedding model isn't loaded.
  if (!options?.skipDocs) {
    let qaQueryEmbedding: Float32Array | null = null
    if (embeddingsAvailable()) {
      try {
        qaQueryEmbedding = await embed(query)
      } catch (err) {
        console.error("[retrieval] embed(query) for Q&A search failed:", err instanceof Error ? err.message : err)
      }
    }

    if (qaQueryEmbedding && !isZeroEmbedding(qaQueryEmbedding)) {
      // ── Path A: embedding-based Q&A search (preferred) ──
      try {
        const { searchQA } = await import("./kb-service")
        const qaHits = await searchQA(tenantId, qaQueryEmbedding, 5, 0.75, chatbotId)
        if (qaHits.length > 0) {
          for (const qa of qaHits) {
            results.push({
              text: `Q: ${qa.question}\nA: ${qa.answer}`,
              documentId: `qa:${qa.id}`,
              documentName: `Q&A: ${qa.question}`,
              folderName: null,
              folderDescription: null,
              similarity: qa.similarity,
              bm25Score: 0,
              cosineScore: qa.similarity,
              matchedTerms: [],
              retrievalStage: "fused",
              denseMethod: "embedding",
              rerankerMethod: "none",
            })
          }
          results.sort((a, b) => b.similarity - a.similarity)
          results = results.slice(0, topK)
        }
      } catch (err) {
        console.error("[retrieval] Q&A pair search (embedding path) failed:", err instanceof Error ? err.message : err)
      }
    } else if (!embeddingsAvailable() || !qaQueryEmbedding || isZeroEmbedding(qaQueryEmbedding)) {
      // ── Path B (P2.7): BM25 fallback for Q&A pairs ──
      // Embeddings aren't available OR the query embedding failed. Fall
      // back to BM25 scoring on the Q&A question text. This is the path
      // that fires when the ML service is down — Q&A pairs become findable
      // via keyword overlap with the question text.
      try {
        const qaBM25Hits = await searchQABM25(tenantId, query, chatbotId, 5)
        if (qaBM25Hits.length > 0) {
          for (const qa of qaBM25Hits) {
            results.push({
              text: `Q: ${qa.question}\nA: ${qa.answer}`,
              documentId: `qa:${qa.id}`,
              documentName: `Q&A: ${qa.question}`,
              folderName: null,
              folderDescription: null,
              similarity: qa.score,  // BM25 score normalized to 0-1
              bm25Score: qa.score,
              cosineScore: 0,
              matchedTerms: qa.matchedTerms,
              retrievalStage: "fused",
              denseMethod: "bm25-tf-proxy",  // signals BM25 path
              rerankerMethod: "none",
            })
          }
          results.sort((a, b) => b.similarity - a.similarity)
          results = results.slice(0, topK)
          console.log(`[retrieval] Q&A BM25 fallback fired — found ${qaBM25Hits.length} matches`)
        }
      } catch (err) {
        console.error("[retrieval] Q&A BM25 fallback failed:", err instanceof Error ? err.message : err)
      }
    }
  }

  // Also pull live inventory for grounding stock/price questions
  const inventoryResult = await getInventorySnippet(tenantId, query)
  // Plus live industry-specific data (restaurant menu/specials, medical drugs)
  const industrySnippet = await getIndustrySnippet(tenantId, query)

  return {
    results,
    inventorySnippet: combineSnippets(inventoryResult.snippet, industrySnippet),
    inventoryResults: inventoryResult.results,
  }
}

function combineSnippets(a: string | null, b: string | null): string | null {
  if (a && b) return `${a}\n\n${b}`
  return a || b
}

// ─── Industry-specific live data (restaurant menu/specials, medical drugs) ──
// These are NOT stored in DocumentChunk (because they live in business entity
// tables like RestMenuItem, RestDailySpecial, MedDrug). This function pulls
// them at query time so the chatbot can answer "what's today's special?" /
// "is Crocin in stock?" even without any uploaded docs.
async function getIndustrySnippet(tenantId: string, query: string): Promise<string | null> {
  const queryLower = query.toLowerCase()

  // Restaurant: pull menu items + today's specials
  // Detect menu-query intent
  const isMenuQuery = /menu|special|today|dish|food|veg|jain|price|available|have|do you|what|kya|kya hai|menu kya/.test(queryLower) ||
    /menu|आज|विशेष|व्यंजन|खाना|मूल्य/.test(query)

  // Medical: pull drugs
  const isDrugQuery = /drug|medicine|tablet|syrup|price|stock|available|have|do you|crocin|dolo|azithromycin|prescription|schedule|दवा|गोली|स्टॉक|उपलब्ध|मूल्य/.test(queryLower)

  // First detect tenant business type
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { businessType: true },
  }).catch(() => null)
  if (!tenant) return null

  const lines: string[] = []

  if (tenant.businessType === "restaurant") {
    const [menuItems, specials] = await Promise.all([
      db.restMenuItem.findMany({
        where: { tenantId },
        select: { name: true, category: true, description: true, price: true, isVeg: true, isJain: true, isAvailable: true, isSpecial: true, prepTime: true },
        take: 200,
      }),
      db.restDailySpecial.findMany({
        where: { tenantId, isActive: true, availableDate: { gte: startOfDay(new Date()), lte: endOfDay(new Date()) } },
        select: { specialName: true, description: true, price: true, isLunch: true, isDinner: true },
      }),
    ])
    if (menuItems.length > 0 || specials.length > 0) {
      // Score menu items by query overlap
      const queryTokens = new Set(queryLower.split(/\s+/))
      const scoredMenu = menuItems
        .map((m) => {
          const nameTokens = new Set(m.name.toLowerCase().split(/\s+/))
          let score = 0
          for (const t of queryTokens) {
            if (nameTokens.has(t)) score += 1
            if ( m.name.toLowerCase().includes(t) && t.length > 2) score += 0.5
          }
          return { m, score }
        })
        .sort((a, b) => b.score - a.score)

      const top = scoredMenu.filter((s) => s.score > 0).slice(0, 8)
      const finalItems = top.length > 0 ? top : scoredMenu.slice(0, 8)

      if (isMenuQuery || top.length > 0) {
        lines.push("Live restaurant menu:")
        for (const { m } of finalItems) {
          const veg = m.isVeg ? "Veg" : "Non-Veg"
          const avail = m.isAvailable ? "Available" : "Sold out"
          const tags = [veg, m.isJain ? "Jain" : null, m.isSpecial ? "Special" : null].filter(Boolean).join(", ")
          lines.push(`- ${m.name} (${m.category}): ₹${m.price} — ${tags} — ${avail}${m.description ? ` — ${m.description}` : ""}`)
        }
      }

      if (specials.length > 0 && (isMenuQuery || /special|today|आज|विशेष/.test(queryLower))) {
        lines.push("Today's specials:")
        for (const s of specials) {
          const meal = [s.isLunch ? "Lunch" : null, s.isDinner ? "Dinner" : null].filter(Boolean).join(" & ")
          lines.push(`- ${s.specialName} (₹${s.price}) — ${meal}${s.description ? ` — ${s.description}` : ""}`)
        }
      }
    }
  } else if (tenant.businessType === "medical_store" && isDrugQuery) {
    const drugs = await db.medDrug.findMany({
      where: { tenantId },
      select: { name: true, genericName: true, category: true, form: true, strength: true, price: true, stockQuantity: true, schedule: true, requiresPrescription: true, isAvailable: true, batchNumber: true },
      take: 200,
    })
    if (drugs.length > 0) {
      const queryTokens = new Set(queryLower.split(/\s+/))
      const scored = drugs
        .map((d) => {
          const nameTokens = new Set(d.name.toLowerCase().split(/\s+/))
          const genericTokens = d.genericName ? new Set(d.genericName.toLowerCase().split(/\s+/)) : new Set<string>()
          let score = 0
          for (const t of queryTokens) {
            if (nameTokens.has(t)) score += 1
            if (genericTokens.has(t)) score += 0.5
            if (d.name.toLowerCase().includes(t) && t.length > 2) score += 0.5
          }
          return { d, score }
        })
        .sort((a, b) => b.score - a.score)

      const top = scored.filter((s) => s.score > 0).slice(0, 8)
      const finalDrugs = top.length > 0 ? top : scored.slice(0, 5)

      if (isDrugQuery || top.length > 0) {
        lines.push("Live drug catalog:")
        for (const { d } of finalDrugs) {
          const avail = d.isAvailable && d.stockQuantity > 0 ? `In stock (${d.stockQuantity})` : "Out of stock"
          const rx = d.requiresPrescription ? " [Rx required, Schedule " + d.schedule + "]" : ""
          lines.push(`- ${d.name} (${d.strength || d.form || "tablet"}): ₹${d.price} — ${avail}${rx}${d.genericName ? ` — Generic: ${d.genericName}` : ""}`)
        }
      }
    }
  }

  return lines.length > 0 ? lines.join("\n") : null
}

function startOfDay(d: Date) {
  const x = new Date(d)
  x.setHours(0, 0, 0, 0)
  return x
}
function endOfDay(d: Date) {
  const x = new Date(d)
  x.setHours(23, 59, 59, 999)
  return x
}

export interface InventoryMatch {
  name: string
  category: string
  description: string | null
  unitPrice: number
  quantityInStock: number
  isAvailable: boolean
  unitOfMeasure: string
  score: number
  matchMethod: "exact" | "substring" | "synonym" | "fuzzy" | "none"
}

export interface InventorySnippetResult {
  snippet: string | null
  results: InventoryMatch[]
}

// ─── Normalize: lowercase + strip diacritics + collapse whitespace ────────────
function normalizeForMatch(s: string): string {
  // Lowercase
  let out = s.toLowerCase()
  // Strip combining marks (Devanagari matras etc.) by decomposing then removing
  // the combining diacritical block. We keep the BASE letter where possible.
  // For purely Devanagari words this collapses to a stripped form — but we
  // also keep the original lowercased string for the synonym-map lookup.
  try {
    out = out.normalize("NFD").replace(/[\u0300-\u036f\u0940-\u094f\u093a-\u093b]/g, "")
  } catch {
    // normalize may throw on weird input — best-effort fallback
  }
  // Collapse whitespace + trim non-alphanumeric edges
  out = out.replace(/\s+/g, " ").trim()
  return out
}

// ─── Levenshtein distance (iterative, O(m*n)) ────────────────────────────────
function levenshtein(a: string, b: string): number {
  if (a === b) return 0
  if (!a.length) return b.length
  if (!b.length) return a.length
  let prev = new Array(b.length + 1)
  for (let j = 0; j <= b.length; j++) prev[j] = j
  for (let i = 1; i <= a.length; i++) {
    const cur = new Array(b.length + 1)
    cur[0] = i
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost)
    }
    prev = cur
  }
  return prev[b.length]
}

// ─── Fuzzy score: how well does the query match a product name? ──────────────
// Returns { score, method } — method is the BEST matching technique used.
function fuzzyScore(
  queryNorm: string,
  queryTokens: string[],
  productNameNorm: string,
  productNameTokens: string[]
): { score: number; method: InventoryMatch["matchMethod"] } {
  let bestScore = 0
  let bestMethod: InventoryMatch["matchMethod"] = "none"

  // 1) Exact token match (set intersection)
  const qSet = new Set(queryTokens)
  const pSet = new Set(productNameTokens)
  let exactHits = 0
  for (const t of qSet) if (pSet.has(t)) exactHits++
  if (exactHits > 0) {
    const s = exactHits / Math.max(1, Math.min(qSet.size, pSet.size))
    if (s > bestScore) {
      bestScore = s
      bestMethod = "exact"
    }
  }

  // 2) Substring match (query contains product token substring OR vice versa)
  //    Covers "5kg atta" matching "Aashirvaad Atta 5kg" via the "atta" + "5kg"
  //    overlap, plus partial-length matches like "azithromycin 500" vs
  //    "Azithromycin 500mg".
  for (const qt of queryTokens) {
    if (qt.length < 3) continue
    for (const pt of productNameTokens) {
      if (pt.length < 3) continue
      if (pt === qt) continue // already counted as exact
      if (pt.includes(qt) || qt.includes(pt)) {
        const ratio = Math.min(qt.length, pt.length) / Math.max(qt.length, pt.length)
        const s = 0.7 * ratio
        if (s > bestScore) {
          bestScore = s
          bestMethod = "substring"
        }
      }
    }
  }

  // 3) Synonym expansion: expand BOTH query token + product token via the
  //    SYNONYM_MAP. If any pair intersects (e.g. "chawal" in query → "rice" in
  //    product name), score it.
  for (const qt of queryTokens) {
    if (qt.length < 3) continue
    const qSyns = new Set(canonicalSynonyms(qt))
    for (const pt of productNameTokens) {
      if (pt.length < 3) continue
      if (qSyns.has(pt)) {
        const s = 0.6
        if (s > bestScore) {
          bestScore = s
          bestMethod = "synonym"
        }
      }
    }
  }

  // 4) Levenshtein closeness — for short queries (1-2 tokens), allow small
  //    typos like "chaawal" vs "chawal" (distance 1). Threshold scales with
  //    word length so we don't match tiny words by accident.
  if (queryTokens.length <= 3) {
    for (const qt of queryTokens) {
      if (qt.length < 3) continue
      for (const pt of productNameTokens) {
        if (pt.length < 3) continue
        // Skip if either contains the other — already counted above
        if (pt.includes(qt) || qt.includes(pt)) continue
        const dist = levenshtein(qt, pt)
        const maxLen = Math.max(qt.length, pt.length)
        // Threshold: dist <= 2 for words <= 6 chars, dist <= 3 for longer
        const threshold = maxLen <= 6 ? 2 : 3
        if (dist <= threshold) {
          const s = 0.5 * (1 - dist / maxLen)
          if (s > bestScore) {
            bestScore = s
            bestMethod = "fuzzy"
          }
        }
      }
    }
  }

  // 5) Full-substring match on the joined strings (catches "5kg atta" matching
  //    "Aashirvaad Atta 5kg" when the order is shuffled — we already cover this
  //    per-token above, but a final full-string boost helps the rerank).
  if (queryNorm.length >= 4 && productNameNorm.includes(queryNorm)) {
    const s = 0.9
    if (s > bestScore) {
      bestScore = s
      bestMethod = "substring"
    }
  }

  return { score: bestScore, method: bestMethod }
}

async function getInventorySnippet(tenantId: string, query: string): Promise<InventorySnippetResult> {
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
  if (items.length === 0) return { snippet: null, results: [] }

  const queryNorm = normalizeForMatch(query)
  const queryTokens = queryNorm.split(/\s+/).filter((t) => t.length > 0)
  if (queryTokens.length === 0) return { snippet: null, results: [] }

  // Score every item with the fuzzy matcher
  const scored: InventoryMatch[] = items.map((it) => {
    const nameNorm = normalizeForMatch(it.name)
    const nameTokens = nameNorm.split(/\s+/).filter((t) => t.length > 0)
    const { score, method } = fuzzyScore(queryNorm, queryTokens, nameNorm, nameTokens)
    return {
      name: it.name,
      category: it.category,
      description: it.description,
      unitPrice: it.unitPrice,
      quantityInStock: it.quantityInStock,
      isAvailable: it.isAvailable,
      unitOfMeasure: it.unitOfMeasure,
      score,
      matchMethod: method,
    }
  })

  // Determine if this looks like an inventory query at all. If NO item scored
  // above 0 AND the query has no inventory keyword, return null (so the caller
  // can route to documents instead).
  const anyMatch = scored.some((s) => s.score > 0)
  const isInventoryQuery =
    /stock|available|price|cost|rate|kitna|kaisa|hai|inventory|have|do you|milega|kya|मूल्य|दाम|स्टॉक|उपलब्ध|कितना|कितने|मिलेगा/.test(queryNorm) ||
    anyMatch

  if (!isInventoryQuery && !anyMatch) {
    return { snippet: null, results: [] }
  }

  // Pick top 8 by score (zero-score items only included if NO matches at all
  // AND the query was an inventory query — gives the customer at least SOME
  // live data so the LLM can say "we have these items").
  let top: InventoryMatch[]
  if (anyMatch) {
    top = scored
      .filter((s) => s.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 8)
  } else {
    // Inventory query but no matches — surface a small sample so the LLM can
    // honestly say "we have these, but not what you asked for"
    top = items
      .slice(0, 5)
      .map((it) => ({
        name: it.name,
        category: it.category,
        description: it.description,
        unitPrice: it.unitPrice,
        quantityInStock: it.quantityInStock,
        isAvailable: it.isAvailable,
        unitOfMeasure: it.unitOfMeasure,
        score: 0,
        matchMethod: "none" as const,
      }))
  }

  const lines = top.map((m) => {
    const status = m.isAvailable
      ? `In stock (${m.quantityInStock} ${m.unitOfMeasure})`
      : "Out of stock"
    return `- ${m.name} (${m.category}): ₹${m.unitPrice} — ${status}`
  })
  return {
    snippet: `Live inventory data:\n${lines.join("\n")}`,
    results: top,
  }
}

// ─── Legacy exact-match cache (kept for backward compat; ai.ts now uses the
//      semantic cache via lib/semantic-cache.ts. The semantic cache subsumes
//      this one — when `setCachedResponse` is called from a legacy caller it
//      just hits the old Map. We do NOT clear it when `invalidateTenantCache`
//      is called because the semantic cache has its own invalidation. ─────────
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

// Invalidate all cache entries for a tenant (called when documents are uploaded/deleted).
// In Phase 2 this ALSO invalidates:
//   - The semantic query cache (lib/semantic-cache.ts)
//   - The in-memory vector store entries for the tenant (lib/vector-store.ts)
//   - The legacy exact-match cache (kept for any callers still using it)
//   - The BM25 stats cache (P2.2 — per tenant+chatbot)
//
// P2: vectorStore.removeByTenant + bm25StatsCache invalidation are now async.
// We fire them in the background and don't block the caller — the cache is
// stale for at most a few hundred ms after a document upload, which is
// acceptable (the next query will rebuild it). The semantic cache + legacy
// cache + bm25StatsCache invalidation are synchronous and immediate.
export function invalidateTenantCache(tenantId: string): void {
  // Legacy exact-match cache.
  for (const key of queryCache.keys()) {
    if (key.startsWith(`${tenantId}:`)) queryCache.delete(key)
  }
  // Semantic cache (Phase 2).
  try {
    semanticCache.invalidateTenant(tenantId)
  } catch (err) {
    console.error("[retrieval] semanticCache.invalidateTenant failed:", err instanceof Error ? err.message : err)
  }
  // BM25 stats cache (P2.2) — synchronous invalidate.
  try {
    invalidateBM25StatsCache(tenantId)
  } catch (err) {
    console.error("[retrieval] invalidateBM25StatsCache failed:", err instanceof Error ? err.message : err)
  }
  // In-memory vector store (Phase 2) — async DB delete, fire-and-forget.
  try {
    void vectorStore.removeByTenant(tenantId)
  } catch (err) {
    console.error("[retrieval] vectorStore.removeByTenant failed:", err instanceof Error ? err.message : err)
  }
}

// P2.5: Per-chatbot invalidation — used when a single chatbot's documents
// change (e.g. a Q&A pair is added for one chatbot). Wipes the caches for
// JUST that chatbot, leaving the tenant's OTHER chatbots' caches intact.
// This prevents one chatbot's docs change from invalidating the entire
// tenant's semantic cache + BM25 stats cache.
export function invalidateChatbotCache(tenantId: string, chatbotId: string): void {
  // Legacy exact-match cache — keys are `${tenantId}:${chatbotId}:${query}`.
  const prefix = `${tenantId}:${chatbotId}:`
  for (const key of queryCache.keys()) {
    if (key.startsWith(prefix)) queryCache.delete(key)
  }
  // Semantic cache — per-chatbot invalidation (P2.5).
  try {
    semanticCache.invalidateChatbot(tenantId, chatbotId)
  } catch (err) {
    console.error("[retrieval] semanticCache.invalidateChatbot failed:", err instanceof Error ? err.message : err)
  }
  // BM25 stats cache (P2.2) — single key invalidate.
  try {
    bm25StatsCache.delete(`${tenantId}:${chatbotId}`)
  } catch (err) {
    console.error("[retrieval] bm25StatsCache.delete failed:", err instanceof Error ? err.message : err)
  }
  // In-memory vector store — per-chatbot async DB delete.
  try {
    void vectorStore.removeByChatbot(tenantId, chatbotId)
  } catch (err) {
    console.error("[retrieval] vectorStore.removeByChatbot failed:", err instanceof Error ? err.message : err)
  }
}

export { RETRIEVAL_CONFIG }

// ─── P2.7: BM25 fallback for Q&A pair search ────────────────────────────────
//
// When the embedding model is unavailable (ML service down, local model
// not loaded), Q&A pairs (KnowledgeQA rows) can't be found via cosine
// similarity. This function provides a BM25 fallback: tokenize the query +
// the Q&A question text, compute a simplified BM25 score (Okapi BM25 over
// the tenant's Q&A question corpus), return the top-N matches.
//
// The score is normalized to 0-1 so it can be compared with cosine
// similarities in the unified results array.
//
// This is a SIMPLIFIED BM25: instead of computing full IDF over all Q&A
// questions, we use a fixed k1=1.5 + b=0.75 + a per-question TF saturation.
// IDF is approximated as log(N / df) where N is the total Q&A count and
// df is the number of questions containing the term. For small Q&A
// corpora (typical: <100 pairs per tenant), this is fast and accurate
// enough.

interface QABM25Hit {
  id: string
  question: string
  answer: string
  score: number  // normalized 0-1
  matchedTerms: string[]
}

async function searchQABM25(
  tenantId: string,
  query: string,
  chatbotId: string,
  topN: number = 5,
): Promise<QABM25Hit[]> {
  const { db } = await import("./db")
  // Pull the tenant's active Q&A pairs (chatbot-scoped if chatbotId set on
  // the pair, or tenant-wide if chatbotId is null on the pair).
  const qaPairs = await db.knowledgeQA.findMany({
    where: {
      tenantId,
      isActive: true,
      // Q&A pair may be chatbot-specific (chatbotId set) or tenant-wide
      // (chatbotId null). We match either: tenant-wide pairs are shared
      // across all the tenant's chatbots.
      OR: [
        { chatbotId: null },
        { chatbotId },
      ],
    },
    select: { id: true, question: true, answer: true },
    take: 500,  // safety cap
  })
  if (qaPairs.length === 0) return []

  // Tokenize the query (uses the same tokenizer as BM25 — Hindi/English
  // aware, removes stopwords).
  const queryTokens = expandQuery(query)  // includes synonyms
  const queryTokenSet = new Set(queryTokens)
  if (queryTokenSet.size === 0) return []

  // Compute per-question term frequencies.
  const qaTfs = qaPairs.map((qa) => {
    const tf: Record<string, number> = {}
    const tokens = tokenize(qa.question)
    for (const t of tokens) tf[t] = (tf[t] || 0) + 1
    // BM25 saturation: 1 + log(tf)
    for (const k of Object.keys(tf)) tf[k] = 1 + Math.log(tf[k])
    return { qa, tf, length: tokens.length }
  })

  // Compute document frequency for IDF.
  const docFreq: Record<string, number> = {}
  for (const { tf } of qaTfs) {
    for (const term of Object.keys(tf)) {
      docFreq[term] = (docFreq[term] || 0) + 1
    }
  }
  const N = qaPairs.length
  const avgLength = qaTfs.reduce((s, x) => s + x.length, 0) / Math.max(1, N)
  const k1 = 1.5
  const b = 0.75

  // Score each Q&A pair with Okapi BM25 against the expanded query tokens.
  const scored = qaTfs.map(({ qa, tf, length }) => {
    let score = 0
    const matchedTerms: string[] = []
    for (const term of queryTokenSet) {
      const tfVal = tf[term]
      if (!tfVal) continue
      const df = docFreq[term] || 0
      if (df === 0) continue
      // Okapi IDF (always positive)
      const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5))
      const tfComponent = (tfVal * (k1 + 1)) / (tfVal + k1 * (1 - b + b * (length / Math.max(1, avgLength))))
      score += idf * tfComponent
      matchedTerms.push(term)
    }
    return { id: qa.id, question: qa.question, answer: qa.answer, score, matchedTerms }
  })

  // Filter to non-zero scores, sort, take top-N
  const filtered = scored.filter((s) => s.score > 0)
  filtered.sort((a, b) => b.score - a.score)

  // Normalize scores to 0-1 by dividing by the max (so the top match = 1.0).
  const maxScore = filtered.length > 0 ? filtered[0].score : 1
  const normalized = filtered.slice(0, topN).map((s) => ({
    id: s.id,
    question: s.question,
    answer: s.answer,
    score: maxScore > 0 ? s.score / maxScore : 0,
    matchedTerms: s.matchedTerms,
  }))

  return normalized
}

