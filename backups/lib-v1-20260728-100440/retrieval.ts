// RAG retrieval service — hybrid retrieval: TF-IDF cosine similarity + exact term match boost.
// Multi-tenant isolation: every query is scoped to a single tenant's chunks.

import { db } from "./db"
import { termFrequency, cosineSimilarity, buildIdf, tokenize } from "./text-processing"

export interface RetrievalResult {
  text: string
  documentId: string
  documentName: string
  similarity: number
  matchedTerms: string[]
}

export async function retrieveContext(
  tenantId: string,
  chatbotId: string,
  query: string,
  topK = 5,
  threshold = 0.05
): Promise<{ results: RetrievalResult[]; inventorySnippet: string | null }> {
  // Pull all chunks for this tenant+chatbot (architectural isolation)
  const chunks = await db.documentChunk.findMany({
    where: { tenantId, chatbotId },
    select: {
      id: true,
      text: true,
      terms: true,
      documentId: true,
      document: { select: { originalName: true } },
    },
  })

  let results: RetrievalResult[] = []
  if (chunks.length > 0) {
    const queryTokens = tokenize(query)
    const queryTokenSet = new Set(queryTokens)
    const queryTf = termFrequency(query)

    // Parse stored term maps
    const chunkTermMaps = chunks.map((c) => JSON.parse(c.terms || "{}"))
    const idf = buildIdf(chunkTermMaps)

    const scored = chunks.map((c, i) => {
      const terms = chunkTermMaps[i]
      const sim = cosineSimilarity(queryTf, terms, idf)

      // Exact term match boost — count how many query tokens appear in the chunk text (case-insensitive)
      const chunkTextLower = c.text.toLowerCase()
      const chunkTermsSet = new Set(Object.keys(terms))
      const matchedTerms: string[] = []
      let exactMatchCount = 0
      for (const qt of queryTokenSet) {
        if (chunkTermsSet.has(qt) || chunkTextLower.includes(qt)) {
          exactMatchCount++
          matchedTerms.push(qt)
        }
      }

      // Also check for phrase matches (multi-word queries)
      const queryLower = query.toLowerCase()
      let phraseMatch = 0
      if (queryLower.length > 3 && chunkTextLower.includes(queryLower)) {
        phraseMatch = 0.5
      }

      // Hybrid score: cosine similarity + exact match boost + phrase boost
      const hybridScore = sim + (exactMatchCount * 0.25) + phraseMatch

      return {
        text: c.text,
        documentId: c.documentId,
        documentName: c.document.originalName,
        similarity: hybridScore,
        matchedTerms,
      }
    })

    results = scored
      .filter((r) => r.similarity >= threshold || r.matchedTerms.length > 0)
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
        // partial match
        if (it.name.toLowerCase().includes(t) && t.length > 2) score += 0.5
      }
      return { item: it, score }
    })
    .sort((a, b) => b.score - a.score)

  const queryLower = query.toLowerCase()
  const isInventoryQuery =
    /stock|available|price|cost|rate|kitna|kaisa|hai|inventory|have|do you|milega|kya/.test(queryLower) ||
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

// ─── Cache layer (in-memory; would be Redis in production) ───────────────────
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
