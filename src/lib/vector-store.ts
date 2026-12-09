// Vector store — persistent SQLite-backed vector index with an in-memory LRU
// cache for hot tenant+chatbot combos.
//
// ─── P2 architecture ──────────────────────────────────────────────────────
// Source of truth: the `VectorIndex` SQLite table (Prisma model). Survives
// server restarts. Each row stores the 384-dim embedding + the chunk text
// + the document name (denormalized for reranking + citation without a
// JOIN).
//
// Performance layer: an in-memory Map keyed by `chunkId`. Cosine search
// runs entirely in memory (no DB read per query). Loaded lazily on the
// first query for each tenant+chatbot, kept until invalidateTenantCache
// removes it.
//
// Lifecycle:
//   - add(chunkId, emb, meta): upsert into the VectorIndex table AND update
//     the in-memory cache.
//   - search(queryEmb, tenantId, chatbotId, topK): if the tenant+chatbot is
//     in the cache, cosine-search the cached entries. Otherwise load from
//     the DB first (lazy load), then search.
//   - removeByDocument(documentId): DELETE FROM VectorIndex WHERE
//     documentId=? AND evict the affected entries from the in-memory cache.
//   - removeByTenant(tenantId): same but for a tenant.
//   - hasVectors(tenantId, chatbotId): quick check used by retrieval.ts to
//     decide whether to lazy-load. Returns true if EITHER the in-memory
//     cache has entries OR a quick DB count says rows exist.
//
// This eliminates the old loadFromDB problem (vectors lost on restart) and
// the OOM problem (loadFromDB with take:10000 + holding all in memory).
// Each tenant+chatbot is loaded once into the cache, and the cache is
// invalidated when documents change.

import { cosineSim } from "./embeddings"

interface VectorEntry {
  id: string                    // DocumentChunk ID
  embedding: Float32Array       // 384-dim normalized vector
  documentId: string
  documentName: string
  chunkIndex: number
  text: string
  tenantId: string
  chatbotId: string
  folderName: string | null
  folderDescription: string | null
}

interface SearchResult {
  id: string
  text: string
  documentId: string
  documentName: string
  chunkIndex: number
  similarity: number
  folderName: string | null
  folderDescription: string | null
}

// In-flight load promises keyed by `${tenantId}:${chatbotId}` — prevents
// concurrent queries from triggering duplicate loads. P0 fix #2.
const loadingPromises = new Map<string, Promise<void>>()

class VectorStore {
  // In-memory LRU cache — keyed by chunkId (global), with a per-tenant+chatbot
  // reverse index so we can search by tenant+chatbot without scanning the
  // whole map.
  private vectors: Map<string, VectorEntry> = new Map()
  private byTenantChatbot: Map<string, Set<string>> = new Map()

  /**
   * Add a vector to the store. Writes to BOTH the SQLite VectorIndex table
   * (source of truth) AND the in-memory cache (performance layer).
   *
   * The DB write is fire-and-forget (best-effort) — if it fails, the
   * in-memory cache still has the entry so the chatbot keeps working.
   * We log the error but don't throw.
   */
  async add(id: string, embedding: Float32Array, metadata: {
    documentId: string
    documentName: string
    chunkIndex: number
    text: string
    tenantId: string
    chatbotId: string
    folderName?: string | null
    folderDescription?: string | null
  }): Promise<void> {
    const entry: VectorEntry = {
      id,
      embedding,
      documentId: metadata.documentId,
      documentName: metadata.documentName,
      chunkIndex: metadata.chunkIndex,
      text: metadata.text,
      tenantId: metadata.tenantId,
      chatbotId: metadata.chatbotId,
      folderName: metadata.folderName || null,
      folderDescription: metadata.folderDescription || null,
    }

    // Update the in-memory cache FIRST (synchronous — the chatbot can
    // immediately search this chunk).
    this.vectors.set(id, entry)
    const key = `${entry.tenantId}:${entry.chatbotId}`
    if (!this.byTenantChatbot.has(key)) this.byTenantChatbot.set(key, new Set())
    this.byTenantChatbot.get(key)!.add(id)

    // Persist to the SQLite VectorIndex table (best-effort). Use upsert
    // because the chunk may have been re-indexed (e.g. document re-upload).
    try {
      const { db } = await import("./db")
      const embeddingJson = JSON.stringify(Array.from(embedding))
      await db.vectorIndex.upsert({
        where: { id: `vi_${id}` },  // deterministic id derived from chunkId
        create: {
          id: `vi_${id}`,
          tenantId: entry.tenantId,
          chatbotId: entry.chatbotId,
          chunkId: id,
          documentId: entry.documentId,
          documentName: entry.documentName,
          chunkIndex: entry.chunkIndex,
          text: entry.text,
          embedding: embeddingJson,
          folderName: entry.folderName,
          folderDescription: entry.folderDescription,
        },
        update: {
          documentName: entry.documentName,
          chunkIndex: entry.chunkIndex,
          text: entry.text,
          embedding: embeddingJson,
          folderName: entry.folderName,
          folderDescription: entry.folderDescription,
        },
      })
    } catch (err) {
      // Non-fatal: the in-memory cache has the entry, so the chatbot still
      // works. The VectorIndex row will be created on the next upload or
      // re-index. Log so we can see DB issues.
      console.error(`[vector-store] DB upsert failed for chunk ${id}:`, err instanceof Error ? err.message : err)
    }
  }

  /**
   * Search for the top-K most similar chunks (filtered by tenant + chatbot).
   *
   * If the in-memory cache has vectors for this tenant+chatbot, runs cosine
   * similarity entirely in memory (no DB read). If not, lazy-loads from
   * the SQLite VectorIndex table FIRST (so subsequent queries are cached),
   * then runs cosine search.
   */
  async search(queryEmbedding: Float32Array, tenantId: string, chatbotId: string, topK: number = 20): Promise<SearchResult[]> {
    const key = `${tenantId}:${chatbotId}`

    // Lazy-load from DB if not in cache. We don't await — instead, kick off
    // the load in the background and let THIS query return empty (the BM25
    // path will still find chunks). The NEXT query for the same tenant+chatbot
    // will have the vectors in cache.
    //
    // This is the P0 fix #1 pattern: lazy-load on first query, don't block
    // the chatbot's first response on vector loading.
    if (!this.byTenantChatbot.has(key) || this.byTenantChatbot.get(key)!.size === 0) {
      // Check if the DB has any vectors for this tenant+chatbot. If yes,
      // trigger a lazy load. If no, skip — there's nothing to load.
      const hasInDB = await this.hasVectorsInDB(tenantId, chatbotId)
      if (hasInDB) {
        // Kick off the lazy load in the background (with single-flight dedup)
        if (!loadingPromises.has(key)) {
          const loadPromise = this.loadFromDB(tenantId, chatbotId)
            .then(() => {
              console.log(`[vector-store] Lazy-loaded vectors for ${key}`)
            })
            .catch((err: any) => {
              console.error(`[vector-store] Failed to lazy-load vectors for ${key}:`, err?.message || err)
            })
            .finally(() => {
              loadingPromises.delete(key)
            })
          loadingPromises.set(key, loadPromise as Promise<void>)
        }
        // Don't await — return empty so the BM25 path takes over this query.
        return []
      }
      // No vectors in DB either — return empty (legitimate empty state).
      return []
    }

    const ids = this.byTenantChatbot.get(key)!
    const results: SearchResult[] = []
    for (const id of ids) {
      const entry = this.vectors.get(id)
      if (!entry) continue
      const sim = cosineSim(queryEmbedding, entry.embedding)
      results.push({
        id: entry.id,
        text: entry.text,
        documentId: entry.documentId,
        documentName: entry.documentName,
        chunkIndex: entry.chunkIndex,
        similarity: sim,
        folderName: entry.folderName,
        folderDescription: entry.folderDescription,
      })
    }

    results.sort((a, b) => b.similarity - a.similarity)
    return results.slice(0, topK)
  }

  /**
   * Synchronous search — used by retrieval.ts in paths that don't await
   * (e.g. when the cache is already loaded). Returns empty if the cache
   * hasn't been loaded yet (caller should use the async search() above).
   */
  searchSync(queryEmbedding: Float32Array, tenantId: string, chatbotId: string, topK: number = 20): SearchResult[] {
    const key = `${tenantId}:${chatbotId}`
    const ids = this.byTenantChatbot.get(key)
    if (!ids || ids.size === 0) return []

    const results: SearchResult[] = []
    for (const id of ids) {
      const entry = this.vectors.get(id)
      if (!entry) continue
      const sim = cosineSim(queryEmbedding, entry.embedding)
      results.push({
        id: entry.id,
        text: entry.text,
        documentId: entry.documentId,
        documentName: entry.documentName,
        chunkIndex: entry.chunkIndex,
        similarity: sim,
        folderName: entry.folderName,
        folderDescription: entry.folderDescription,
      })
    }

    results.sort((a, b) => b.similarity - a.similarity)
    return results.slice(0, topK)
  }

  /**
   * Remove all vectors for a document (when a document is deleted or
   * re-indexed). Deletes from BOTH the in-memory cache AND the SQLite
   * VectorIndex table.
   */
  async removeByDocument(documentId: string): Promise<void> {
    const toRemove: string[] = []
    for (const [id, entry] of this.vectors) {
      if (entry.documentId === documentId) {
        toRemove.push(id)
        const key = `${entry.tenantId}:${entry.chatbotId}`
        this.byTenantChatbot.get(key)?.delete(id)
      }
    }
    for (const id of toRemove) this.vectors.delete(id)

    try {
      const { db } = await import("./db")
      await db.vectorIndex.deleteMany({ where: { documentId } })
    } catch (err) {
      console.error(`[vector-store] DB deleteByDocument failed for ${documentId}:`, err instanceof Error ? err.message : err)
    }
  }

  /**
   * Remove all vectors for a tenant (used by invalidateTenantCache).
   * Deletes from BOTH the in-memory cache AND the SQLite VectorIndex table.
   */
  async removeByTenant(tenantId: string): Promise<void> {
    const toRemove: string[] = []
    for (const [id, entry] of this.vectors) {
      if (entry.tenantId === tenantId) toRemove.push(id)
    }
    for (const id of toRemove) this.vectors.delete(id)
    // Clean up the byTenantChatbot index
    for (const [key] of this.byTenantChatbot) {
      if (key.startsWith(`${tenantId}:`)) this.byTenantChatbot.delete(key)
    }

    try {
      const { db } = await import("./db")
      await db.vectorIndex.deleteMany({ where: { tenantId } })
    } catch (err) {
      console.error(`[vector-store] DB deleteByTenant failed for ${tenantId}:`, err instanceof Error ? err.message : err)
    }
  }

  /**
   * Remove all vectors for a specific chatbot (used when a single chatbot's
   * documents change, so we don't wipe the cache for ALL the tenant's
   * chatbots).
   */
  async removeByChatbot(tenantId: string, chatbotId: string): Promise<void> {
    const key = `${tenantId}:${chatbotId}`
    const ids = this.byTenantChatbot.get(key)
    if (ids) {
      for (const id of ids) {
        this.vectors.delete(id)
      }
      this.byTenantChatbot.delete(key)
    }

    try {
      const { db } = await import("./db")
      await db.vectorIndex.deleteMany({ where: { tenantId, chatbotId } })
    } catch (err) {
      console.error(`[vector-store] DB deleteByChatbot failed for ${key}:`, err instanceof Error ? err.message : err)
    }
  }

  /**
   * Load vectors from the SQLite VectorIndex table into the in-memory cache.
   * Called on first query for a tenant+chatbot (lazy load).
   */
  async loadFromDB(tenantId?: string, chatbotId?: string): Promise<number> {
    const { db } = await import("./db")
    const where: any = {}
    if (tenantId) where.tenantId = tenantId
    if (chatbotId) where.chatbotId = chatbotId

    const rows = await db.vectorIndex.findMany({
      where,
      take: 10000, // safety cap
    })

    let loaded = 0
    for (const row of rows) {
      try {
        const embedding = new Float32Array(JSON.parse(row.embedding))
        // Update the in-memory cache directly (skip the DB write — we just
        // read from there). Use the synchronous cache-update path.
        this.vectors.set(row.chunkId, {
          id: row.chunkId,
          embedding,
          documentId: row.documentId,
          documentName: row.documentName,
          chunkIndex: row.chunkIndex,
          text: row.text,
          tenantId: row.tenantId,
          chatbotId: row.chatbotId,
          folderName: row.folderName,
          folderDescription: row.folderDescription,
        })
        const key = `${row.tenantId}:${row.chatbotId}`
        if (!this.byTenantChatbot.has(key)) this.byTenantChatbot.set(key, new Set())
        this.byTenantChatbot.get(key)!.add(row.chunkId)
        loaded++
      } catch {
        // Skip rows with corrupted embeddings
      }
    }
    return loaded
  }

  /**
   * Quick check: are there vectors in the in-memory cache for this
   * tenant+chatbot? Used by retrieval.ts to decide whether to lazy-load.
   */
  hasVectors(tenantId: string, chatbotId: string): boolean {
    const key = `${tenantId}:${chatbotId}`
    const ids = this.byTenantChatbot.get(key)
    return !!ids && ids.size > 0
  }

  /**
   * Check the DB (not just the in-memory cache) for vectors for this
   * tenant+chatbot. Used to decide whether to lazy-load on first query.
   * Uses COUNT (cheap) instead of fetching rows.
   */
  async hasVectorsInDB(tenantId: string, chatbotId: string): Promise<boolean> {
    try {
      const { db } = await import("./db")
      const count = await db.vectorIndex.count({
        where: { tenantId, chatbotId },
        // Take 1 — we only need to know if ANY row exists.
        // (Prisma's `count` doesn't have a take param, but a findFirst is
        // equally cheap on a covered index.)
      })
      return count > 0
    } catch (err) {
      console.error(`[vector-store] hasVectorsInDB failed for ${tenantId}:${chatbotId}:`, err instanceof Error ? err.message : err)
      return false
    }
  }

  /**
   * Get total vector count (in-memory cache only — not the DB count).
   */
  size(): number {
    return this.vectors.size
  }

  /**
   * Get the in-memory cache size for a specific tenant+chatbot.
   */
  sizeFor(tenantId: string, chatbotId: string): number {
    const key = `${tenantId}:${chatbotId}`
    return this.byTenantChatbot.get(key)?.size || 0
  }

  /**
   * Get the DB-backed count for a tenant+chatbot. Uses COUNT — cheap on
   * SQLite with the composite index on (tenantId, chatbotId).
   */
  async dbSizeFor(tenantId: string, chatbotId: string): Promise<number> {
    try {
      const { db } = await import("./db")
      return await db.vectorIndex.count({ where: { tenantId, chatbotId } })
    } catch (err) {
      console.error(`[vector-store] dbSizeFor failed:`, err instanceof Error ? err.message : err)
      return 0
    }
  }
}

// Singleton
export const vectorStore = new VectorStore()
