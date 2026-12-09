// ─── Phase 4: Knowledge Base Service ─────────────────────────────────────────
//
// Q&A pair CRUD + unified knowledge list + KB stats.
//
// This service sits between the API routes (/api/v1/kb/qa, /api/v1/kb/knowledge,
// /api/v1/kb/stats) and the Prisma KnowledgeQA model. It is the single source
// of truth for:
//   - Creating Q&A pairs (manual + from self-learning proposals)
//   - Generating + persisting 384-dim embeddings of the question text so the
//     retrieval pipeline can search Q&A pairs by semantic similarity
//   - INVALIDATING the tenant's query cache whenever a Q&A pair is edited or
//     deleted (so the next customer question is answered from the NEW answer,
//     not a stale cached response — Phase 0 root cause #2 mitigation)
//   - Bumping `lastModifiedAt` on every edit (so future cache layers can
//     detect stale entries)
//
// Q&A pair vs DocumentChunk:
//   - KnowledgeQA: short, structured Q+A pairs (FAQ-style). One embedding per
//     row, on the QUESTION text. Retrieval searches Q+A by similarity.
//   - DocumentChunk: longer extracted text chunks from uploaded files. Many
//     embeddings per document, one per chunk.
//
// Both are searched by the retrieval pipeline (lib/retrieval.ts) and
// compete in the same RRF + cross-encoder ranking — the best match wins.
//
// All functions are tenant-scoped (tenantId is the first parameter, every
// query filters by it) — multi-tenant isolation is preserved.

import { db } from "./db"
import { embed, serializeEmbedding, deserializeEmbedding, isZeroEmbedding, cosineSim } from "./embeddings"
import { invalidateTenantCache } from "./retrieval"

// ─── Types ──────────────────────────────────────────────────────────────────

export interface QACreateInput {
  question: string
  answer: string
  chatbotId?: string | null
  source?: "manual" | "self_learning"
  proposalId?: string | null
  isActive?: boolean
}

export interface QAUpdateInput {
  question?: string
  answer?: string
  chatbotId?: string | null
  isActive?: boolean
}

export interface QAListFilters {
  search?: string
  source?: "manual" | "self_learning"
  isActive?: boolean
  chatbotId?: string
  page?: number
  pageSize?: number
}

export interface QAListResult {
  items: QARow[]
  total: number
  page: number
  pageSize: number
}

// Light-weight Q&A row shape returned to the API layer.
export interface QARow {
  id: string
  tenantId: string
  chatbotId: string | null
  question: string
  answer: string
  source: string
  proposalId: string | null
  isActive: boolean
  hasEmbedding: boolean
  lastModifiedAt: Date
  createdAt: Date
  updatedAt: Date
}

// A search hit — includes the similarity score from the cosine search.
export interface QASearchHit {
  id: string
  question: string
  answer: string
  similarity: number
  source: string
  chatbotId: string | null
}

// Unified knowledge list item — Q&A pairs + documents in a single list
// (requirement 5). Used by /api/v1/kb/knowledge.
export interface UnifiedKnowledgeItem {
  type: "qa" | "document"
  id: string
  // For Q&A: the question. For document: originalName.
  title: string
  // For Q&A: the answer. For document: first ~200 chars of extracted text.
  preview: string
  // For Q&A: source (manual|self_learning). For document: "upload".
  source: string
  // For Q&A: isActive. For document: status (processing|active|error).
  status: string
  // For Q&A: chatbotId. For document: chatbotId.
  chatbotId: string | null
  // Folder metadata (documents only) — null for Q&A pairs.
  folderId: string | null
  folderName: string | null
  // File-type metadata (documents only) — null for Q&A pairs.
  fileType: string | null
  chunkCount: number | null
  pageCount: number | null
  createdAt: Date
  lastModifiedAt: Date
}

export interface UnifiedKnowledgeListFilters {
  search?: string
  type?: "qa" | "document"
  source?: string // manual | self_learning | upload
  chatbotId?: string
  page?: number
  pageSize?: number
}

export interface UnifiedKnowledgeListResult {
  items: UnifiedKnowledgeItem[]
  total: number
  page: number
  pageSize: number
}

export interface KBStats {
  totalQAPairs: number
  activeQAPairs: number
  manualQAPairs: number
  selfLearningQAPairs: number
  totalDocuments: number
  totalChunks: number
  pendingProposals: number
  approvedProposals: number
  rejectedProposals: number
  lastSelfLearningRunAt: Date | null
}

// ─── Helpers ───────────────────────────────────────────────────────────────

function toQARow(qa: any): QARow {
  return {
    id: qa.id,
    tenantId: qa.tenantId,
    chatbotId: qa.chatbotId,
    question: qa.question,
    answer: qa.answer,
    source: qa.source,
    proposalId: qa.proposalId,
    isActive: qa.isActive,
    hasEmbedding: !!qa.embedding,
    lastModifiedAt: qa.lastModifiedAt,
    createdAt: qa.createdAt,
    updatedAt: qa.updatedAt,
  }
}

// Truncate a string to N chars, on a word boundary if possible.
function truncatePreview(s: string, max: number): string {
  if (!s) return ""
  if (s.length <= max) return s
  const cut = s.slice(0, max)
  const lastSpace = cut.lastIndexOf(" ")
  return (lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut) + "…"
}

// ─── Q&A CRUD ───────────────────────────────────────────────────────────────

/**
 * Create a new Q&A pair. Generates a 384-dim embedding of the question text
 * (best-effort — if the embedding model is unavailable, the row is still
 * created without an embedding and will only be retrievable via BM25 keyword
 * search).
 *
 * Cache invalidation: a NEW Q&A pair doesn't invalidate the cache because
 * existing cached responses don't depend on it (the worst case is the next
 * customer query for that question returns the cached answer instead of the
 * new Q&A — but the cached answer is still correct for the same question).
 * The cache TTL is short enough (6 hours) that this self-corrects.
 */
export async function createQA(tenantId: string, data: QACreateInput): Promise<QARow> {
  const question = data.question.trim()
  const answer = data.answer.trim()
  if (!question) throw new Error("Question text is required")
  if (!answer) throw new Error("Answer text is required")
  if (question.length > 2000) throw new Error("Question must be ≤ 2000 chars")
  if (answer.length > 8000) throw new Error("Answer must be ≤ 8000 chars")

  // Best-effort embedding generation. If the ML service is unreachable or
  // the embedding comes back zero/null, we still create the row — it will
  // just only be searchable by exact-keyword match.
  let embeddingJson: string | null = null
  try {
    const emb = await embed(question)
    if (emb && !isZeroEmbedding(emb) && emb.length > 0) {
      embeddingJson = serializeEmbedding(emb)
    }
  } catch (err) {
    console.error("[kb-service] embed() for createQA failed:", err instanceof Error ? err.message : err)
  }

  const qa = await db.knowledgeQA.create({
    data: {
      tenantId,
      chatbotId: data.chatbotId ?? null,
      question,
      answer,
      embedding: embeddingJson,
      source: data.source ?? "manual",
      proposalId: data.proposalId ?? null,
      isActive: data.isActive ?? true,
      lastModifiedAt: new Date(),
    },
  })
  return toQARow(qa)
}

/**
 * Update a Q&A pair. If the question text CHANGES, regenerates the embedding.
 * If only the answer (or status) changes, the existing embedding is preserved.
 *
 * ALWAYS calls `invalidateTenantCache(tenantId)` so the next customer query
 * sees the new answer (requirement 3 — edited answers take effect on the
 * very next customer question).
 *
 * Always bumps `lastModifiedAt = now()`.
 */
export async function updateQA(tenantId: string, qaId: string, data: QAUpdateInput): Promise<QARow | null> {
  const existing = await db.knowledgeQA.findFirst({
    where: { id: qaId, tenantId },
  })
  if (!existing) return null

  const updates: any = { lastModifiedAt: new Date() }
  let regenerateEmbedding = false

  if (data.question !== undefined) {
    const q = data.question.trim()
    if (!q) throw new Error("Question cannot be empty")
    if (q.length > 2000) throw new Error("Question must be ≤ 2000 chars")
    if (q !== existing.question) {
      updates.question = q
      regenerateEmbedding = true
    }
  }
  if (data.answer !== undefined) {
    const a = data.answer.trim()
    if (!a) throw new Error("Answer cannot be empty")
    if (a.length > 8000) throw new Error("Answer must be ≤ 8000 chars")
    updates.answer = a
  }
  if (data.chatbotId !== undefined) {
    updates.chatbotId = data.chatbotId
  }
  if (data.isActive !== undefined) {
    updates.isActive = data.isActive
  }

  // Regenerate embedding if the question changed.
  if (regenerateEmbedding) {
    try {
      const emb = await embed(updates.question as string)
      if (emb && !isZeroEmbedding(emb) && emb.length > 0) {
        updates.embedding = serializeEmbedding(emb)
      } else {
        // Embedding failed — clear the old one (it no longer matches the
        // new question text). The row will still be retrievable by BM25.
        updates.embedding = null
      }
    } catch (err) {
      console.error("[kb-service] embed() for updateQA failed:", err instanceof Error ? err.message : err)
      updates.embedding = null
    }
  }

  const updated = await db.knowledgeQA.update({
    where: { id: qaId },
    data: updates,
  })

  // CRITICAL: invalidate the tenant's query cache so the edited answer
  // takes effect on the very next customer question. Without this, a
  // cached response would be served for up to 6 hours (the cache TTL).
  invalidateTenantCache(tenantId)

  return toQARow(updated)
}

/**
 * Delete a Q&A pair. Calls `invalidateTenantCache(tenantId)` because a
 * previously-cached response might have referenced this Q&A pair.
 */
export async function deleteQA(tenantId: string, qaId: string): Promise<boolean> {
  const existing = await db.knowledgeQA.findFirst({
    where: { id: qaId, tenantId },
    select: { id: true },
  })
  if (!existing) return false
  await db.knowledgeQA.delete({ where: { id: qaId } })
  invalidateTenantCache(tenantId)
  return true
}

/**
 * Get a single Q&A pair by ID.
 */
export async function getQA(tenantId: string, qaId: string): Promise<QARow | null> {
  const qa = await db.knowledgeQA.findFirst({
    where: { id: qaId, tenantId },
  })
  return qa ? toQARow(qa) : null
}

/**
 * List Q&A pairs with filters. Searchable by question + answer text (case-
 * insensitive substring match). Filterable by source, isActive, chatbotId.
 * Paginated.
 */
export async function listQA(tenantId: string, filters: QAListFilters = {}): Promise<QAListResult> {
  const page = Math.max(1, filters.page ?? 1)
  const pageSize = Math.min(100, Math.max(1, filters.pageSize ?? 20))
  const where: any = { tenantId }
  if (filters.source) where.source = filters.source
  if (filters.isActive !== undefined) where.isActive = filters.isActive
  if (filters.chatbotId) where.chatbotId = filters.chatbotId
  if (filters.search) {
    const s = filters.search.trim()
    if (s.length > 0) {
      where.OR = [
        { question: { contains: s } },
        { answer: { contains: s } },
      ]
    }
  }

  const [rows, total] = await Promise.all([
    db.knowledgeQA.findMany({
      where,
      orderBy: { lastModifiedAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    db.knowledgeQA.count({ where }),
  ])

  return {
    items: rows.map(toQARow),
    total,
    page,
    pageSize,
  }
}

// ─── Q&A semantic search (used by the retrieval pipeline) ──────────────────

/**
 * Search Q&A pairs by cosine similarity to a query embedding.
 *
 * Called by retrieval.ts after it generates the query embedding for a
 * customer question. Returns the top-K Q&A pairs whose question embedding
 * has cosine similarity ≥ `minSimilarity` to the query embedding.
 *
 * Multi-tenant safe: only searches the tenant's own Q&A pairs.
 *
 * Performance: O(N) per tenant (we scan every active Q&A pair for the
 * tenant). For a typical tenant this is fine (Q&A pairs are in the hundreds
 * at most). For very large tenants (10K+ Q&A pairs), we'd want an in-memory
 * vector index similar to lib/vector-store.ts — left as a future optimization.
 */
export async function searchQA(
  tenantId: string,
  queryEmbedding: Float32Array,
  topK = 5,
  minSimilarity = 0.75,
  chatbotId?: string,
): Promise<QASearchHit[]> {
  if (!queryEmbedding || isZeroEmbedding(queryEmbedding) || queryEmbedding.length === 0) {
    return []
  }
  const where: any = { tenantId, isActive: true, embedding: { not: null } }
  if (chatbotId) {
    // Match Q&A pairs scoped to this chatbot OR pairs with no chatbotId
    // (tenant-wide Q&A pairs apply to all chatbots).
    where.OR = [{ chatbotId }, { chatbotId: null }]
  }
  const rows = await db.knowledgeQA.findMany({
    where,
    select: { id: true, question: true, answer: true, embedding: true, source: true, chatbotId: true },
  })

  const scored: QASearchHit[] = []
  for (const r of rows) {
    if (!r.embedding) continue
    const emb = deserializeEmbedding(r.embedding)
    if (!emb) continue
    const sim = cosineSim(queryEmbedding, emb)
    if (sim >= minSimilarity) {
      scored.push({
        id: r.id,
        question: r.question,
        answer: r.answer,
        similarity: sim,
        source: r.source,
        chatbotId: r.chatbotId,
      })
    }
  }
  scored.sort((a, b) => b.similarity - a.similarity)
  return scored.slice(0, topK)
}

// ─── Unified knowledge list (Q&A + documents) — requirement 5 ────────────────

/**
 * List EVERYTHING in the knowledge base (Q&A pairs + documents) in a single
 * unified list. Each item has a `type` field so the UI can render them with
 * different icons/labels. Searchable + filterable.
 *
 * This is the foundation for the unified KB management UI (Phase 8 frontend
 * spec — the owner sees one list of "what the chatbot knows", not two
 * separate document/Q&A tabs).
 */
export async function listAllKnowledge(
  tenantId: string,
  filters: UnifiedKnowledgeListFilters = {},
): Promise<UnifiedKnowledgeListResult> {
  const page = Math.max(1, filters.page ?? 1)
  const pageSize = Math.min(100, Math.max(1, filters.pageSize ?? 20))
  const search = filters.search?.trim() || ""
  const wantQA = !filters.type || filters.type === "qa"
  const wantDoc = !filters.type || filters.type === "document"

  // Fetch BOTH lists (up to pageSize each) — we'll merge + re-sort + paginate
  // in memory. For a typical tenant this is fine; for large tenants we'd
  // want server-side pagination across both, but that requires UNION queries
  // which Prisma doesn't support cleanly. Left as a future optimization.
  const fetchLimit = pageSize * 5 // over-fetch so search has room to filter

  // ─── Fetch Q&A pairs ──────────────────────────────────────────────────
  const qaItems: UnifiedKnowledgeItem[] = []
  if (wantQA) {
    const qaWhere: any = { tenantId }
    if (filters.source && filters.source !== "upload") qaWhere.source = filters.source
    if (filters.chatbotId) qaWhere.chatbotId = filters.chatbotId
    if (search) {
      qaWhere.OR = [
        { question: { contains: search } },
        { answer: { contains: search } },
      ]
    }
    const qas = await db.knowledgeQA.findMany({
      where: qaWhere,
      orderBy: { lastModifiedAt: "desc" },
      take: fetchLimit,
      select: {
        id: true, question: true, answer: true, source: true, isActive: true,
        chatbotId: true, lastModifiedAt: true, createdAt: true,
      },
    })
    for (const qa of qas) {
      qaItems.push({
        type: "qa",
        id: qa.id,
        title: qa.question,
        preview: truncatePreview(qa.answer, 200),
        source: qa.source,
        status: qa.isActive ? "active" : "inactive",
        chatbotId: qa.chatbotId,
        folderId: null,
        folderName: null,
        fileType: null,
        chunkCount: null,
        pageCount: null,
        createdAt: qa.createdAt,
        lastModifiedAt: qa.lastModifiedAt,
      })
    }
  }

  // ─── Fetch documents ────────────────────────────────────────────────
  const docItems: UnifiedKnowledgeItem[] = []
  if (wantDoc) {
    const docWhere: any = { tenantId }
    if (filters.chatbotId) docWhere.chatbotId = filters.chatbotId
    if (search) {
      docWhere.OR = [
        { originalName: { contains: search } },
        { filename: { contains: search } },
        { content: { contains: search } },
      ]
    }
    const docs = await db.knowledgeDocument.findMany({
      where: docWhere,
      orderBy: { createdAt: "desc" },
      take: fetchLimit,
      select: {
        id: true, originalName: true, filename: true, fileType: true, status: true,
        chunkCount: true, pageCount: true, content: true, chatbotId: true,
        folderId: true, createdAt: true, updatedAt: true,
        folder: { select: { id: true, name: true } },
      },
    })
    for (const d of docs) {
      docItems.push({
        type: "document",
        id: d.id,
        title: d.originalName,
        preview: truncatePreview(d.content || "", 200),
        source: "upload",
        status: d.status,
        chatbotId: d.chatbotId,
        folderId: d.folderId,
        folderName: d.folder?.name || null,
        fileType: d.fileType,
        chunkCount: d.chunkCount,
        pageCount: d.pageCount,
        createdAt: d.createdAt,
        lastModifiedAt: d.updatedAt,
      })
    }
  }

  // ─── Merge + sort + paginate ──────────────────────────────────────────
  // Sort by lastModifiedAt desc (most recent first). When Q&A + documents
  // share the same timestamp, Q&A wins (more relevant for KB management).
  const all = [...qaItems, ...docItems].sort((a, b) => {
    const t = b.lastModifiedAt.getTime() - a.lastModifiedAt.getTime()
    if (t !== 0) return t
    // Tie-break: Q&A pairs first (they're more likely to be edited)
    if (a.type === "qa" && b.type === "document") return -1
    if (a.type === "document" && b.type === "qa") return 1
    return 0
  })

  const total = all.length
  const startIdx = (page - 1) * pageSize
  const paged = all.slice(startIdx, startIdx + pageSize)

  return {
    items: paged,
    total,
    page,
    pageSize,
  }
}

// ─── KB stats ───────────────────────────────────────────────────────────────

/**
 * Return high-level KB statistics for the tenant. Used by the dashboard to
 * show "your KB has X Q&A pairs, Y documents, Z pending self-learning
 * proposals".
 */
export async function getKBStats(tenantId: string): Promise<KBStats> {
  const [
    totalQAPairs,
    activeQAPairs,
    manualQAPairs,
    selfLearningQAPairs,
    totalDocuments,
    totalChunksAgg,
    pendingProposals,
    approvedProposals,
    rejectedProposals,
    lastApprovedProposal,
  ] = await Promise.all([
    db.knowledgeQA.count({ where: { tenantId } }),
    db.knowledgeQA.count({ where: { tenantId, isActive: true } }),
    db.knowledgeQA.count({ where: { tenantId, source: "manual" } }),
    db.knowledgeQA.count({ where: { tenantId, source: "self_learning" } }),
    db.knowledgeDocument.count({ where: { tenantId } }),
    db.documentChunk.aggregate({
      where: { tenantId },
      _sum: { wordCount: true },
      _count: { id: true },
    }),
    db.selfLearningProposal.count({ where: { tenantId, status: "pending" } }),
    db.selfLearningProposal.count({ where: { tenantId, status: "approved" } }),
    db.selfLearningProposal.count({ where: { tenantId, status: "rejected" } }),
    db.selfLearningProposal.findFirst({
      where: { tenantId, status: "approved" },
      orderBy: { reviewedAt: "desc" },
      select: { reviewedAt: true },
    }),
  ])

  return {
    totalQAPairs,
    activeQAPairs,
    manualQAPairs,
    selfLearningQAPairs,
    totalDocuments,
    totalChunks: totalChunksAgg._count.id,
    pendingProposals,
    approvedProposals,
    rejectedProposals,
    lastSelfLearningRunAt: lastApprovedProposal?.reviewedAt || null,
  }
}
