// src/lib/coaching-erp/rag-retrieval.ts
//
// Phase 3 — Coaching ERP AI Edge
// Wraps the existing `retrieveContext` from `src/lib/retrieval.ts` for the
// doubt-solving flow: pick the tenant's default chatbot, fetch top-K chunks,
// optionally filter by subject (document name match).
//
// All functions are tenant-scoped.
//
// See: backups/COACHING-ERP-20261008/PRD-v1.md §4.5 (Phase 3 lib files)
//      backups/COACHING-ERP-20261008/MASTER-PROMPT.md Step 3.2.8

import { db } from "../db"
import { retrieveContext, type RetrievalResult } from "../retrieval"

export interface RagChunk {
  chunkId: string
  text: string
  score: number
  documentName: string
  documentId: string
}

// ─── retrieveRelevantChunks ─────────────────────────────────────────────────
// Fetch top-K RAG chunks for a question, optionally filtered to a subject.
//
// Steps:
//   1. Find the tenant's default chatbot (`db.chatbot.findFirst({ where: { tenantId } })`).
//   2. If no chatbot, return [] — tenant hasn't set up RAG yet.
//   3. Call `retrieveContext(tenantId, chatbotId, question, topK)`.
//   4. If `subject` is provided, prefer chunks whose `documentName` contains the subject
//      (case-insensitive, e.g. "Physics textbook"). If at least one matches, return only
//      the subject-matched chunks. If none match, fall back to all top-K (so the doubt
//      still gets answered from the tenant's general knowledge base).
//
// Returns: `[{ chunkId, text, score, documentName, documentId }]`
export async function retrieveRelevantChunks(
  tenantId: string,
  opts: { subject?: string; question: string; topK?: number },
): Promise<RagChunk[]> {
  const topK = opts.topK ?? 5
  const subject = opts.subject?.trim()

  const chatbot = await db.chatbot.findFirst({
    where: { tenantId },
    select: { id: true, name: true },
  })
  if (!chatbot) return []

  let retrieval: { results: RetrievalResult[] }
  try {
    retrieval = await retrieveContext(tenantId, chatbot.id, opts.question, topK, 0.05)
  } catch (err: any) {
    console.error("[rag-retrieval] retrieveContext failed:", err?.message || err)
    return []
  }

  const mapped = retrieval.results.map((r) => ({
    chunkId: (r as any).chunkId || (r as any).id || r.documentId, // RetrievalResult has no chunkId field — synthesize from documentId + index
    text: r.text,
    score: r.similarity ?? 0,
    documentName: r.documentName,
    documentId: r.documentId,
  }))

  if (!subject) return mapped

  const subjectLower = subject.toLowerCase()
  const subjectMatched = mapped.filter((c) => c.documentName?.toLowerCase().includes(subjectLower))
  return subjectMatched.length > 0 ? subjectMatched : mapped
}

// ─── getTenantDefaultChatbotId ───────────────────────────────────────────────
// Helper used by other Phase 3 services.
export async function getTenantDefaultChatbotId(tenantId: string): Promise<string | null> {
  const chatbot = await db.chatbot.findFirst({ where: { tenantId }, select: { id: true } })
  return chatbot?.id ?? null
}
