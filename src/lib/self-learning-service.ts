// ─── Phase 4: Self-Learning Service ──────────────────────────────────────────
//
// Weekly self-learning pass + proposal review workflow.
//
// This service implements the "self-learning from resolved conversations"
// capability described in the project vision. Every week (Monday 2 AM, per
// the seed job in seed-scheduled-jobs.ts), it:
//
//   1. Finds all conversations for the tenant that were `resolved=true` in
//      the last 7 days AND have ≥ 4 messages (so the conversation has enough
//      content to extract a meaningful Q&A pair).
//   2. For each conversation, sends the message history to the Z.AI LLM with
//      a prompt asking it to extract Q&A pairs that would be useful for
//      future customers asking similar questions.
//   3. For each extracted pair with LLM confidence ≥ 0.7, checks if a
//      similar question already exists in KnowledgeQA (cosine similarity
//      ≥ 0.85). If yes, skips it (don't duplicate). If no, creates a
//      SelfLearningProposal row with status="pending".
//   4. Returns a summary: { conversationsProcessed, proposalsCreated,
//      proposalsSkipped }.
//
// The owner then reviews the pending proposals via the dashboard and either
// approves (which creates a KnowledgeQA row with source="self_learning") or
// rejects (which marks the proposal status="rejected"). Proposals are NEVER
// added silently — the owner is always in the loop (requirement 4).
//
// Anti-hallucination: the LLM prompt is strict about (a) only extracting
// pairs with confidence ≥ 0.7, and (b) skipping pairs that are already
// answered by existing KB content. The cosine-similarity check is the second
// line of defense against duplicating existing Q&A pairs.

import ZAI from "z-ai-web-dev-sdk"
import { db } from "./db"
import { embed, deserializeEmbedding, cosineSim, isZeroEmbedding } from "./embeddings"
import { createQA } from "./kb-service"
import { invalidateTenantCache } from "./retrieval"

let zaiInstance: Awaited<ReturnType<typeof ZAI.create>> | null = null

async function getZai() {
  if (!zaiInstance) {
    zaiInstance = await ZAI.create()
  }
  return zaiInstance
}

// ─── Types ──────────────────────────────────────────────────────────────────

export interface SelfLearningPassResult {
  conversationsProcessed: number
  conversationsSkipped: number
  proposalsCreated: number
  proposalsSkipped: number
  errors: number
  details: Array<{
    conversationId: string
    extracted: number
    created: number
    skipped: number
    error?: string
  }>
}

export interface ProposalListFilters {
  status?: "pending" | "approved" | "rejected" | "expired"
  page?: number
  pageSize?: number
}

export interface ProposalListResult {
  items: ProposalRow[]
  total: number
  page: number
  pageSize: number
}

export interface ProposalRow {
  id: string
  tenantId: string
  conversationId: string
  question: string
  answer: string
  confidence: number
  reasoning: string | null
  status: string
  reviewedBy: string | null
  reviewedAt: Date | null
  approvedQAId: string | null
  createdAt: Date
  updatedAt: Date
}

export interface ProposalStats {
  pending: number
  approved: number
  rejected: number
  expired: number
  total: number
}

interface ExtractedQA {
  question: string
  answer: string
  confidence: number
  reasoning?: string
}

// ─── Helpers ───────────────────────────────────────────────────────────────

function toProposalRow(p: any): ProposalRow {
  return {
    id: p.id,
    tenantId: p.tenantId,
    conversationId: p.conversationId,
    question: p.question,
    answer: p.answer,
    confidence: p.confidence,
    reasoning: p.reasoning,
    status: p.status,
    reviewedBy: p.reviewedBy,
    reviewedAt: p.reviewedAt,
    approvedQAId: p.approvedQAId,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  }
}

// Strip ```json ... ``` fences + leading/trailing whitespace.
function extractJsonFromResponse(text: string): string {
  let t = text.trim()
  // Strip ```json ... ``` or ``` ... ``` fences
  if (t.startsWith("```")) {
    t = t.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "")
  }
  // Find the first { and the last } — the JSON envelope
  const start = t.indexOf("[")
  const end = t.lastIndexOf("]")
  if (start !== -1 && end !== -1 && end > start) {
    return t.slice(start, end + 1)
  }
  // Fall back to {} envelope
  const sObj = t.indexOf("{")
  const eObj = t.lastIndexOf("}")
  if (sObj !== -1 && eObj !== -1 && eObj > sObj) {
    return t.slice(sObj, eObj + 1)
  }
  return t
}

// ─── Weekly self-learning pass ─────────────────────────────────────────────

/**
 * Run the weekly self-learning pass for a tenant.
 *
 * Flow:
 *   1. Find conversations resolved=true in the last 7 days with ≥ 4 messages.
 *   2. For each, send the message history to Z.AI LLM with a strict prompt.
 *   3. For each extracted Q&A pair with confidence ≥ 0.7, check if a similar
 *      question already exists in KnowledgeQA (cosine similarity ≥ 0.85). If
 *      not, create a SelfLearningProposal row.
 *   4. Return a summary.
 *
 * This function is idempotent within a week — it processes conversations
 * from the last 7 days. If a conversation was already processed (it has
 * existing SelfLearningProposal rows), it's skipped to avoid duplicate
 * proposals. (This is checked per-conversation by looking for an existing
 * proposal with the same conversationId.)
 */
export async function runSelfLearningPass(tenantId: string): Promise<SelfLearningPassResult> {
  const since = new Date()
  since.setDate(since.getDate() - 7)

  // Find resolved conversations from the last 7 days with ≥ 4 messages.
  // We fetch candidate conversations then filter by messageCount separately
  // since SQLite doesn't always support the query we'd want.
  //
  // Phase 11 — DPDP self-learning opt-out: we exclude conversations where the
  // linked Contact has selfLearningOptOut=true. The customer can set this
  // flag via the website widget ("Don't use my conversations to improve the
  // chatbot") or the owner can set it via the admin console. Conversations
  // without a Contact row (legacy / widget-anonymous) are still eligible —
  // the opt-out is per-identified-customer, not per-anonymous-session.
  const candidates = await db.conversation.findMany({
    where: {
      tenantId,
      resolved: true,
      lastMessageAt: { gte: since },
      // Exclude conversations where the linked contact has opted out.
      contact: { isNot: { selfLearningOptOut: true } },
    },
    select: {
      id: true,
      chatbotId: true,
      messageCount: true,
      contactId: true,
    },
    take: 200, // safety cap — weekly pass, don't run away
  })

  // Filter to conversations with ≥ 4 messages.
  const eligible = candidates.filter((c) => c.messageCount >= 4)

  const result: SelfLearningPassResult = {
    conversationsProcessed: 0,
    conversationsSkipped: 0,
    proposalsCreated: 0,
    proposalsSkipped: 0,
    errors: 0,
    details: [],
  }

  for (const conv of eligible) {
    try {
      // Skip conversations that already have at least one proposal —
      // they've been processed by a previous run.
      const existingProposals = await db.selfLearningProposal.count({
        where: { tenantId, conversationId: conv.id },
      })
      if (existingProposals > 0) {
        result.conversationsSkipped++
        result.details.push({
          conversationId: conv.id,
          extracted: 0,
          created: 0,
          skipped: 0,
          error: "already_processed",
        })
        continue
      }

      // Fetch the message history.
      const messages = await db.message.findMany({
        where: { conversationId: conv.id },
        orderBy: { createdAt: "asc" },
        select: { role: true, content: true, createdAt: true },
        take: 50, // cap to keep the LLM context manageable
      })

      if (messages.length < 4) {
        // Defensive — should have been filtered above, but messageCount may
        // have been stale.
        result.conversationsSkipped++
        continue
      }

      // Format the conversation as a transcript.
      const transcript = messages
        .map((m) => `${m.role === "user" ? "Customer" : "Assistant"}: ${m.content}`)
        .join("\n")

      // Call the LLM to extract Q&A pairs.
      const extractedPairs = await extractQAPairsFromConversation(transcript)

      result.conversationsProcessed++
      let created = 0
      let skipped = 0

      // For each extracted pair, check for duplicates and create proposals.
      for (const pair of extractedPairs) {
        if (pair.confidence < 0.7) {
          skipped++
          continue
        }
        // Check for duplicates against existing KnowledgeQA pairs.
        const isDuplicate = await isSimilarQuestionInKB(tenantId, pair.question, 0.85)
        if (isDuplicate) {
          skipped++
          continue
        }
        // Also check against pending proposals — don't create two proposals
        // for the same question.
        const isDuplicateProposal = await isSimilarPendingProposal(tenantId, pair.question, 0.85)
        if (isDuplicateProposal) {
          skipped++
          continue
        }
        await db.selfLearningProposal.create({
          data: {
            tenantId,
            conversationId: conv.id,
            question: pair.question,
            answer: pair.answer,
            confidence: pair.confidence,
            reasoning: pair.reasoning || null,
            status: "pending",
          },
        })
        created++
      }

      result.proposalsCreated += created
      result.proposalsSkipped += skipped
      result.details.push({
        conversationId: conv.id,
        extracted: extractedPairs.length,
        created,
        skipped,
      })
    } catch (e: any) {
      result.errors++
      result.details.push({
        conversationId: conv.id,
        extracted: 0,
        created: 0,
        skipped: 0,
        error: e?.message || String(e),
      })
      console.error("[self-learning] conversation processing failed:", conv.id, e?.message || e)
    }
  }

  return result
}

// ─── LLM extraction ─────────────────────────────────────────────────────────

/**
 * Send the conversation transcript to Z.AI LLM and extract Q&A pairs.
 *
 * The prompt is strict about:
 *   - Only extracting pairs that would be useful for FUTURE customers asking
 *     SIMILAR questions (not pair-specific to THIS customer's situation).
 *   - Confidence ≥ 0.7 — skip pairs that are too specific or speculative.
 *   - Skipping pairs already answered by existing KB content (best-effort —
 *     the LLM doesn't see the KB; the cosine-similarity check is the real
 *     guard, but the prompt asks the LLM to be conservative).
 *
 * Returns an array of { question, answer, confidence, reasoning }. If the
 * LLM call fails or returns malformed JSON, returns [].
 */
async function extractQAPairsFromConversation(transcript: string): Promise<ExtractedQA[]> {
  const prompt = `Review this resolved customer conversation. Extract any question-and-answer pairs that would be useful for future customers asking similar questions. A good Q&A pair captures: a question a customer would naturally ask, and the answer that was given (or should have been given).

Rules:
1. Only include pairs with confidence >= 0.7. Skip pairs that are too specific to THIS customer (e.g. order IDs, names, dates).
2. Skip pairs that are already common knowledge (e.g. "what are your hours?" if the conversation just answered with the business's standard hours).
3. Skip pairs that are answered in passing without a clear, reusable answer.
4. Each pair must be a question phrased the way a customer would ask it, NOT the way this specific customer asked it (generalize).
5. The answer should be the response given in the conversation, possibly cleaned up for clarity.

Return JSON: [{"question": "...", "answer": "...", "confidence": 0.0-1.0, "reasoning": "..."}]. If no good pairs, return [].

Conversation transcript:
${transcript}`

  try {
    const zai = await getZai()
    const completion = await zai.chat.completions.create({
      messages: [
        {
          role: "assistant",
          content: "You are a knowledge extraction assistant. You review customer conversations and extract reusable Q&A pairs. You respond with ONLY a JSON array, no other text.",
        },
        { role: "user", content: prompt },
      ],
      thinking: { type: "disabled" },
    })
    const raw = completion.choices[0]?.message?.content || "[]"
    const jsonStr = extractJsonFromResponse(raw)
    let parsed: any
    try {
      parsed = JSON.parse(jsonStr)
    } catch {
      console.error("[self-learning] LLM returned non-JSON, raw:", raw.slice(0, 200))
      return []
    }
    if (!Array.isArray(parsed)) return []
    const pairs: ExtractedQA[] = []
    for (const p of parsed) {
      if (!p || typeof p !== "object") continue
      const question = typeof p.question === "string" ? p.question.trim() : ""
      const answer = typeof p.answer === "string" ? p.answer.trim() : ""
      const confidence = typeof p.confidence === "number" ? p.confidence : 0
      const reasoning = typeof p.reasoning === "string" ? p.reasoning : undefined
      if (question && answer && question.length > 5 && answer.length > 1) {
        pairs.push({ question, answer, confidence, reasoning })
      }
    }
    return pairs
  } catch (err) {
    console.error("[self-learning] LLM extraction failed:", err instanceof Error ? err.message : err)
    return []
  }
}

// ─── Duplicate detection ────────────────────────────────────────────────────

/**
 * Check if a question is semantically similar to any existing KnowledgeQA
 * pair for the tenant. Returns true if any existing Q&A pair has cosine
 * similarity ≥ threshold to the new question.
 *
 * If the embedding model is unavailable, falls back to a text-based check
 * (exact substring match) — better than nothing.
 */
async function isSimilarQuestionInKB(
  tenantId: string,
  question: string,
  threshold: number,
): Promise<boolean> {
  // Try semantic check first.
  try {
    const emb = await embed(question)
    if (emb && !isZeroEmbedding(emb) && emb.length > 0) {
      const existing = await db.knowledgeQA.findMany({
        where: { tenantId, isActive: true, embedding: { not: null } },
        select: { embedding: true },
        take: 2000, // safety cap
      })
      for (const row of existing) {
        if (!row.embedding) continue
        const eEmb = deserializeEmbedding(row.embedding)
        if (!eEmb) continue
        const sim = cosineSim(emb, eEmb)
        if (sim >= threshold) return true
      }
      // Also check inactive Q&A pairs (in case the owner deactivated a
      // duplicate earlier — we still don't want to re-propose it).
      const inactive = await db.knowledgeQA.findMany({
        where: { tenantId, isActive: false, embedding: { not: null } },
        select: { embedding: true },
        take: 500,
      })
      for (const row of inactive) {
        if (!row.embedding) continue
        const eEmb = deserializeEmbedding(row.embedding)
        if (!eEmb) continue
        const sim = cosineSim(emb, eEmb)
        if (sim >= threshold) return true
      }
      return false
    }
  } catch (err) {
    console.error("[self-learning] isSimilarQuestionInKB embedding check failed:", err instanceof Error ? err.message : err)
  }
  // Fallback: substring match (case-insensitive).
  const q = question.trim().toLowerCase()
  if (!q) return false
  const existing = await db.knowledgeQA.findMany({
    where: { tenantId },
    select: { question: true },
    take: 500,
  })
  return existing.some((row) => row.question.trim().toLowerCase() === q)
}

/**
 * Check if a question is similar to any EXISTING pending proposal. Prevents
 * two proposals for the same question from the same run (when two
 * conversations produce the same extracted pair).
 */
async function isSimilarPendingProposal(
  tenantId: string,
  question: string,
  threshold: number,
): Promise<boolean> {
  try {
    const emb = await embed(question)
    if (emb && !isZeroEmbedding(emb) && emb.length > 0) {
      // We don't store embeddings on proposals (they're temporary). Fall
      // through to the text check below.
    }
  } catch {
    // Ignore — text check below is the fallback
  }
  const q = question.trim().toLowerCase()
  if (!q) return false
  const pending = await db.selfLearningProposal.findMany({
    where: { tenantId, status: "pending" },
    select: { question: true },
    take: 500,
  })
  return pending.some((row) => row.question.trim().toLowerCase() === q)
}

// ─── Proposal review ────────────────────────────────────────────────────────

/**
 * List proposals for the tenant. Filterable by status. Paginated.
 */
export async function listProposals(
  tenantId: string,
  filters: ProposalListFilters = {},
): Promise<ProposalListResult> {
  const page = Math.max(1, filters.page ?? 1)
  const pageSize = Math.min(100, Math.max(1, filters.pageSize ?? 20))
  const where: any = { tenantId }
  if (filters.status) where.status = filters.status
  const [rows, total] = await Promise.all([
    db.selfLearningProposal.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    db.selfLearningProposal.count({ where }),
  ])
  return {
    items: rows.map(toProposalRow),
    total,
    page,
    pageSize,
  }
}

/**
 * Approve a proposal — creates a KnowledgeQA row with source="self_learning"
 * and links it back to the proposal via approvedQAId. The owner is the
 * ONLY one who can approve (requirement 4 — never add silently).
 *
 * Cache invalidation: the new Q&A pair doesn't immediately invalidate the
 * tenant cache (existing cached responses are still valid). The next
 * customer query whose semantic match prefers this new Q&A pair will pick
 * it up via retrieval.ts searchQA().
 *
 * Throws if the proposal doesn't exist, isn't pending, or doesn't belong to
 * this tenant.
 */
export async function approveProposal(
  tenantId: string,
  proposalId: string,
  userId: string,
): Promise<{ qa: any; proposal: ProposalRow }> {
  const proposal = await db.selfLearningProposal.findFirst({
    where: { id: proposalId, tenantId },
  })
  if (!proposal) throw new Error("Proposal not found")
  if (proposal.status !== "pending") {
    throw new Error(`Proposal is already ${proposal.status}`)
  }

  // Create the KnowledgeQA row.
  const qa = await createQA(tenantId, {
    question: proposal.question,
    answer: proposal.answer,
    chatbotId: null, // approved Q&A pairs are tenant-wide by default
    source: "self_learning",
    proposalId: proposal.id,
    isActive: true,
  })

  // Update the proposal with the link + reviewer info.
  const updated = await db.selfLearningProposal.update({
    where: { id: proposalId },
    data: {
      status: "approved",
      reviewedBy: userId,
      reviewedAt: new Date(),
      approvedQAId: qa.id,
    },
  })

  // Invalidate cache so the new Q&A pair is found by retrieval.
  invalidateTenantCache(tenantId)

  return { qa, proposal: toProposalRow(updated) }
}

/**
 * Reject a proposal — marks it status="rejected" with reviewer info. Does
 * NOT create a KnowledgeQA row. The proposal is preserved for audit.
 */
export async function rejectProposal(
  tenantId: string,
  proposalId: string,
  userId: string,
): Promise<ProposalRow> {
  const proposal = await db.selfLearningProposal.findFirst({
    where: { id: proposalId, tenantId },
  })
  if (!proposal) throw new Error("Proposal not found")
  if (proposal.status !== "pending") {
    throw new Error(`Proposal is already ${proposal.status}`)
  }
  const updated = await db.selfLearningProposal.update({
    where: { id: proposalId },
    data: {
      status: "rejected",
      reviewedBy: userId,
      reviewedAt: new Date(),
    },
  })
  return toProposalRow(updated)
}

/**
 * Return counts of proposals by status. Used by the dashboard to show
 * "X pending reviews".
 */
export async function getProposalStats(tenantId: string): Promise<ProposalStats> {
  const [pending, approved, rejected, expired] = await Promise.all([
    db.selfLearningProposal.count({ where: { tenantId, status: "pending" } }),
    db.selfLearningProposal.count({ where: { tenantId, status: "approved" } }),
    db.selfLearningProposal.count({ where: { tenantId, status: "rejected" } }),
    db.selfLearningProposal.count({ where: { tenantId, status: "expired" } }),
  ])
  return {
    pending,
    approved,
    rejected,
    expired,
    total: pending + approved + rejected + expired,
  }
}
