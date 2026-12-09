// Semantic cache — caches query→response pairs by embedding similarity.
// If a new query is > 0.88 similar to a cached query, return the cached response
// instead of running the full RAG pipeline. Saves LLM calls + reduces latency.
//
// ─── P2.5 upgrades ──────────────────────────────────────────────────────────
//   1. Threshold lowered 0.92 → 0.88. This catches more paraphrases:
//      "who is the owner" ↔ "who owns the store" → cached.
//      The risk is false positives at 0.88 (semantically similar but
//      different intent), so we keep the TTL guard (6h) — if the cached
//      response is stale by then, it's evicted.
//   2. Per-chatbot invalidation. The cache now keys entries by BOTH
//      tenantId AND chatbotId, so deleting one chatbot's documents doesn't
//      wipe the cache for the tenant's OTHER chatbots.
//      - `invalidateTenant(tenantId)` — wipes ALL entries for the tenant
//        (used when the entire tenant's data is reset, or for safety on
//        any document upload — chatbot boundaries can leak via Q&A pairs
//        that aren't chatbot-scoped).
//      - `invalidateChatbot(tenantId, chatbotId)` — wipes ONLY entries for
//        that specific chatbot. Used by `invalidateChatbotCache` for
//        targeted invalidation when a single chatbot's docs/QAs change.

import { cosineSim } from "./embeddings"

interface CacheEntry {
  queryEmbedding: Float32Array
  query: string
  response: string
  rich?: any
  suggestions?: string[]
  chatbotId: string | null  // null = tenant-wide (legacy / general-knowledge entries)
  ts: number
}

interface CacheHit {
  response: string
  rich?: any
  suggestions?: string[]
  similarity: number
}

class SemanticCache {
  private cache: Map<string, CacheEntry[]> = new Map() // tenantId → entries
  private ttl: number = 6 * 60 * 60 * 1000 // 6 hours
  private maxEntriesPerTenant: number = 200
  // P2.5: lowered threshold from 0.92 to 0.88 to catch more paraphrases.
  // "who is the owner" ↔ "who owns the store" cosine sim ≈ 0.89 — would have
  // MISSED at 0.92, hits at 0.88.
  private similarityThreshold: number = 0.88

  /**
   * Look up a cached response by query embedding similarity.
   *
   * @param queryEmbedding The new query's embedding.
   * @param tenantId The tenant to search within.
   * @param chatbotId Optional chatbot ID — when provided, only entries
   *   tagged with this chatbotId OR entries with chatbotId=null (tenant-wide)
   *   are considered. This enforces chatbot-level isolation: chatbot A's
   *   cached responses don't leak to chatbot B's queries (different
   *   documents → different answers).
   */
  get(queryEmbedding: Float32Array, tenantId: string, chatbotId?: string): CacheHit | null {
    const entries = this.cache.get(tenantId)
    if (!entries || entries.length === 0) return null

    let bestHit: CacheHit | null = null
    for (const entry of entries) {
      // Check TTL
      if (Date.now() - entry.ts > this.ttl) continue
      // P2.5: chatbot isolation — skip entries tagged with a different chatbot.
      if (chatbotId && entry.chatbotId && entry.chatbotId !== chatbotId) continue
      const sim = cosineSim(queryEmbedding, entry.queryEmbedding)
      if (sim >= this.similarityThreshold && (!bestHit || sim > bestHit.similarity)) {
        bestHit = {
          response: entry.response,
          rich: entry.rich,
          suggestions: entry.suggestions,
          similarity: sim,
        }
      }
    }
    return bestHit
  }

  /**
   * Add a cached entry. If `chatbotId` is provided, the entry is tagged
   * with it (only matches queries for the same chatbot). If null/undefined,
   * the entry is tenant-wide (matches any chatbot — used for general
   * greeting/hours responses that don't depend on a specific chatbot's
   * documents).
   */
  set(
    queryEmbedding: Float32Array,
    tenantId: string,
    query: string,
    response: string,
    rich?: any,
    suggestions?: string[],
    chatbotId?: string | null,
  ) {
    if (!this.cache.has(tenantId)) this.cache.set(tenantId, [])
    const entries = this.cache.get(tenantId)!
    entries.push({
      queryEmbedding,
      query,
      response,
      rich,
      suggestions,
      chatbotId: chatbotId || null,
      ts: Date.now(),
    })
    // Evict oldest entries if over limit
    if (entries.length > this.maxEntriesPerTenant) {
      entries.sort((a, b) => b.ts - a.ts)
      entries.splice(this.maxEntriesPerTenant)
    }
  }

  /**
   * Wipe ALL entries for a tenant (across all chatbots). Used by
   * `invalidateTenantCache` when documents change — defensive, since
   * chatbot boundaries can leak via Q&A pairs that aren't chatbot-scoped.
   */
  invalidateTenant(tenantId: string) {
    this.cache.delete(tenantId)
  }

  /**
   * P2.5: Wipe ONLY the entries for a specific chatbot. Used by
   * `invalidateChatbotCache` when a single chatbot's documents/QAs change.
   * Entries with chatbotId=null (tenant-wide, e.g. greeting responses)
   * are kept — they don't depend on the chatbot's data.
   */
  invalidateChatbot(tenantId: string, chatbotId: string) {
    const entries = this.cache.get(tenantId)
    if (!entries) return
    const filtered = entries.filter((e) => e.chatbotId !== chatbotId)
    if (filtered.length === 0) {
      this.cache.delete(tenantId)
    } else {
      this.cache.set(tenantId, filtered)
    }
  }

  clear() {
    this.cache.clear()
  }

  stats(tenantId?: string): { totalEntries: number; tenantEntries: number } {
    if (tenantId) {
      return {
        totalEntries: Array.from(this.cache.values()).reduce((s, e) => s + e.length, 0),
        tenantEntries: this.cache.get(tenantId)?.length || 0,
      }
    }
    return {
      totalEntries: Array.from(this.cache.values()).reduce((s, e) => s + e.length, 0),
      tenantEntries: 0,
    }
  }

  /** P2.9 health endpoint helper: get the total cache size across all tenants. */
  totalEntries(): number {
    return Array.from(this.cache.values()).reduce((s, e) => s + e.length, 0)
  }

  /** P2.5: get the similarity threshold (for diagnostics / health endpoint). */
  getThreshold(): number {
    return this.similarityThreshold
  }
}

// Singleton
export const semanticCache = new SemanticCache()
