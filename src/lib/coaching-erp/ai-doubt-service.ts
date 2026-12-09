// src/lib/coaching-erp/ai-doubt-service.ts
//
// Phase 3 — Coaching ERP AI Edge
// AI doubt-solving chat: create doubt → classify subject → RAG retrieve →
// LLM answer → confidence-based escalation → faculty reply → 24h SLA
// escalation to owner.
//
// All functions are tenant-scoped.
//
// See: backups/COACHING-ERP-20261008/PRD-v1.md §4.5 (Phase 3 lib files)
//      backups/COACHING-ERP-20261008/MASTER-PROMPT.md Step 3.2.3
//
// LLM DI: `llmOverride` parameter lets tests inject a deterministic mock.

import { db } from "../db"
import { createChatWithRetry } from "../ai"
import { sendTemplateMessage } from "../whatsapp-service"
import { trackAiUsage } from "../usage-service-v2"
import { logEvent } from "../api-helpers"
import { retrieveRelevantChunks, type RagChunk } from "./rag-retrieval"

export type LlmFn = (body: any) => Promise<any>

const SUBJECTS = ["Physics", "Chemistry", "Maths", "Biology", "English", "GK"]
const AI_CONFIDENCE_THRESHOLD = 0.7 // >= → ai_answered; < → escalate to faculty

// ─── createDoubt ──────────────────────────────────────────────────────────────
export async function createDoubt(
  tenantId: string,
  input: {
    studentId?: string
    parentPhone?: string
    subject?: string
    question: string
    questionImageUrl?: string
    channel?: string
  },
  llmOverride?: LlmFn,
): Promise<{ doubtId: string }> {
  if (!input.question || input.question.trim().length === 0) {
    throw new Error("question is required")
  }
  if (!input.studentId && !input.parentPhone) {
    throw new Error("Either studentId or parentPhone is required")
  }
  const channel = input.channel || "whatsapp"
  const doubt = await db.coachDoubt.create({
    data: {
      tenantId,
      studentId: input.studentId || null,
      parentPhone: input.parentPhone || null,
      subject: input.subject || "Unclassified",
      question: input.question,
      questionImageUrl: input.questionImageUrl || null,
      channel,
      status: "asked",
    },
  })

  await logEvent({
    tenantId,
    eventType: "coaching_doubt_created",
    properties: { doubtId: doubt.id, studentId: input.studentId || null, channel, hasSubject: !!input.subject },
  })

  // Auto-classify subject if not provided
  if (!input.subject) {
    try {
      await classifyDoubt(tenantId, doubt.id, llmOverride)
    } catch (err: any) {
      console.error("[ai-doubt-service] classifyDoubt failed (non-fatal):", err?.message || err)
    }
  }
  return { doubtId: doubt.id }
}

// ─── classifyDoubt ────────────────────────────────────────────────────────────
// LLM call: classify the subject of the question (one of Physics/Chemistry/
// Maths/Biology/English/GK). Update doubt.subject. If LLM fails or returns an
// unknown subject, fall back to "General".
export async function classifyDoubt(tenantId: string, doubtId: string, llmOverride?: LlmFn): Promise<string> {
  const doubt = await db.coachDoubt.findFirst({ where: { id: doubtId, tenantId } })
  if (!doubt) throw new Error("Doubt not found")
  const llm = llmOverride ?? createChatWithRetry

  const prompt = `Classify the subject of this question (one of ${SUBJECTS.join(", ")}): ${doubt.question}. Return only the subject name, no punctuation.`
  let subject = "General"
  try {
    const response = await llm({
      messages: [{ role: "user", content: prompt }],
      temperature: 0,
    })
    const raw = ((response?.choices?.[0]?.message?.content) || "").trim()
    const match = SUBJECTS.find((s) => raw.toLowerCase().includes(s.toLowerCase()))
    subject = match || "General"
  } catch (err: any) {
    console.error("[ai-doubt-service] classify LLM failed:", err?.message || err)
  }

  await db.coachDoubt.update({ where: { id: doubtId }, data: { subject } })
  await trackAiUsage(tenantId, 1, { roleId: "R7" })
  return subject
}

// ─── ragRetrieve ──────────────────────────────────────────────────────────────
export async function ragRetrieve(tenantId: string, doubtId: string): Promise<RagChunk[]> {
  const doubt = await db.coachDoubt.findFirst({ where: { id: doubtId, tenantId } })
  if (!doubt) throw new Error("Doubt not found")
  return retrieveRelevantChunks(tenantId, { subject: doubt.subject, question: doubt.question, topK: 5 })
}

// ─── generateAiAnswer ─────────────────────────────────────────────────────────
// Fetch RAG chunks → LLM answer with citations → save + decide escalation.
// Returns the AI answer + confidence.
export async function generateAiAnswer(
  tenantId: string,
  doubtId: string,
  llmOverride?: LlmFn,
): Promise<{ aiAnswer: string; aiConfidence: number; citations: RagChunk[]; escalated: boolean }> {
  const doubt = await db.coachDoubt.findFirst({ where: { id: doubtId, tenantId } })
  if (!doubt) throw new Error("Doubt not found")
  const llm = llmOverride ?? createChatWithRetry

  const chunks = await ragRetrieve(tenantId, doubtId)
  const citations = chunks.slice(0, 5)

  // Build the LLM prompt with the chunk excerpts
  const excerptsBlock = citations.length > 0
    ? citations.map((c, i) => `[chunk${i + 1}] (source: ${c.documentName})\n${c.text.slice(0, 800)}`).join("\n\n")
    : "(No textbook excerpts available — answer from general domain knowledge.)"

  const prompt = `Answer the question using the following textbook excerpts:\n\n${excerptsBlock}\n\nQuestion: ${doubt.question}\n\nAnswer with citation to which excerpt (e.g. [chunk1]). Keep the answer concise (3-4 sentences).`

  let aiAnswer = ""
  let tokenCount = 0
  try {
    const response = await llm({
      messages: [
        { role: "system", content: "You are an expert tutor for Indian coaching students (JEE/NEET/CET). Answer with citations to the provided excerpts. Be concise." },
        { role: "user", content: prompt },
      ],
      temperature: 0.3,
    })
    aiAnswer = (response?.choices?.[0]?.message?.content || "").trim()
    tokenCount = response?.usage?.total_tokens ?? 150
  } catch (err: any) {
    console.error("[ai-doubt-service] answer LLM failed:", err?.message || err)
    aiAnswer = `We couldn't generate an AI answer right now. A faculty member will follow up shortly. (Error: ${err?.message || "unknown"})`
  }

  // Confidence: high if RAG chunks returned (>0.85), low if no chunks (~0.4)
  const aiConfidence = citations.length > 0 ? 0.85 : 0.4

  // Save answer + citations + status
  let newStatus = "ai_answered"
  let escalated = false
  if (aiConfidence < AI_CONFIDENCE_THRESHOLD) {
    newStatus = "faculty_assigned"
    escalated = true
  }

  await db.coachDoubt.update({
    where: { id: doubtId },
    data: {
      aiAnswer,
      aiConfidence,
      aiCitationJson: JSON.stringify(citations.map((c, i) => ({ chunkId: c.chunkId, documentId: c.documentId, documentName: c.documentName, ref: `chunk${i + 1}` }))),
      status: newStatus,
    },
  })

  await trackAiUsage(tenantId, 1, { roleId: "R7" })
  await logEvent({
    tenantId,
    eventType: "coaching_doubt_ai_answered",
    properties: { doubtId, aiConfidence, citationsCount: citations.length, escalated, tokenCount },
  })

  if (escalated) {
    try {
      await escalateToFaculty(tenantId, doubtId)
    } catch (err: any) {
      console.error("[ai-doubt-service] auto-escalate failed (non-fatal):", err?.message || err)
    }
  }
  return { aiAnswer, aiConfidence, citations, escalated }
}

// ─── escalateToFaculty ────────────────────────────────────────────────────────
// Find a CoachFaculty whose subjectsJson includes the doubt's subject. If
// found, assign + send WhatsApp template (best-effort). Else, escalate to
// owner via an AiActionProposal (priority=high).
export async function escalateToFaculty(tenantId: string, doubtId: string): Promise<{ facultyId?: string; proposalId?: string; notified: boolean }> {
  const doubt = await db.coachDoubt.findFirst({
    where: { id: doubtId, tenantId },
    include: { student: { select: { id: true, name: true } } },
  })
  if (!doubt) throw new Error("Doubt not found")

  // Find faculty whose subjectsJson contains the doubt's subject
  const allFaculty = await db.coachFaculty.findMany({ where: { tenantId, isActive: true } })
  const matched = allFaculty.find((f) => {
    try {
      const subjects = JSON.parse(f.subjectsJson || "[]") as string[]
      return subjects.some((s) => s.toLowerCase() === doubt.subject.toLowerCase())
    } catch {
      return false
    }
  })

  if (matched) {
    await db.coachDoubt.update({
      where: { id: doubtId },
      data: { facultyId: matched.id, status: "faculty_assigned" },
    })
    let notified = false
    try {
      const r = await sendTemplateMessage(matched.phone, "coaching_doubt_assigned", [
        matched.name,
        doubt.student?.name || "Student",
        doubt.subject,
        doubt.question.slice(0, 200),
      ])
      notified = !!r.success
    } catch (err: any) {
      console.error("[ai-doubt-service] faculty WhatsApp failed (non-fatal):", err?.message)
    }
    await logEvent({
      tenantId,
      eventType: "coaching_doubt_assigned_to_faculty",
      properties: { doubtId, facultyId: matched.id, notified },
    })
    return { facultyId: matched.id, notified }
  }

  // No matching faculty → escalate to owner via proposal
  const proposal = await db.aiActionProposal.create({
    data: {
      tenantId,
      roleId: "R3",
      proposalType: "followup",
      title: `Doubt escalation — ${doubt.subject} — no faculty assigned`,
      description: `Doubt "${doubt.question.slice(0, 100)}" could not be assigned to any faculty teaching ${doubt.subject}. Owner action required.`,
      actionData: JSON.stringify({ doubtId, subject: doubt.subject, reason: "no_matching_faculty" }),
      status: "pending",
      autonomyTier: 1,
      behaviorMode: "predictive",
      priority: "high",
    },
  })
  await db.coachDoubt.update({ where: { id: doubtId }, data: { status: "escalated" } })
  await logEvent({
    tenantId,
    eventType: "coaching_doubt_escalated_to_owner",
    properties: { doubtId, proposalId: proposal.id },
  })
  return { proposalId: proposal.id, notified: false }
}

// ─── facultyReply ──────────────────────────────────────────────────────────────
export async function facultyReply(tenantId: string, doubtId: string, reply: string, facultyId: string) {
  const doubt = await db.coachDoubt.findFirst({ where: { id: doubtId, tenantId } })
  if (!doubt) throw new Error("Doubt not found")
  if (!reply || reply.trim().length === 0) throw new Error("reply is required")
  const updated = await db.coachDoubt.update({
    where: { id: doubtId },
    data: {
      facultyReply: reply,
      facultyReplyAt: new Date(),
      facultyId,
      status: "faculty_replied",
    },
  })
  await logEvent({
    tenantId,
    eventType: "coaching_doubt_faculty_replied",
    properties: { doubtId, facultyId },
  })
  return updated
}

// ─── escalate ──────────────────────────────────────────────────────────────────
// Manual escalation: status = escalated + AiActionProposal for owner (urgent).
export async function escalate(tenantId: string, doubtId: string) {
  const doubt = await db.coachDoubt.findFirst({ where: { id: doubtId, tenantId } })
  if (!doubt) throw new Error("Doubt not found")
  const proposal = await db.aiActionProposal.create({
    data: {
      tenantId,
      roleId: "R3",
      proposalType: "followup",
      title: `Urgent doubt escalation — ${doubt.subject}`,
      description: `Doubt "${doubt.question.slice(0, 100)}" manually escalated. Owner action required.`,
      actionData: JSON.stringify({ doubtId, subject: doubt.subject, reason: "manual_escalation" }),
      status: "pending",
      autonomyTier: 1,
      behaviorMode: "predictive",
      priority: "urgent",
    },
  })
  const updated = await db.coachDoubt.update({ where: { id: doubtId }, data: { status: "escalated" } })
  await logEvent({
    tenantId,
    eventType: "coaching_doubt_escalated",
    properties: { doubtId, proposalId: proposal.id },
  })
  return { doubt: updated, proposalId: proposal.id }
}

// ─── getDoubt ──────────────────────────────────────────────────────────────────
export async function getDoubt(tenantId: string, id: string) {
  const doubt = await db.coachDoubt.findFirst({
    where: { id, tenantId },
    include: { student: { select: { id: true, name: true, parentPhone: true } } },
  })
  if (!doubt) return null
  return {
    ...doubt,
    aiCitationParsed: doubt.aiCitationJson ? JSON.parse(doubt.aiCitationJson) : [],
  }
}

// ─── listDoubts ────────────────────────────────────────────────────────────────
export async function listDoubts(
  tenantId: string,
  filter: { studentId?: string; facultyId?: string; status?: string; channel?: string; limit?: number } = {},
) {
  const where: any = { tenantId }
  if (filter.studentId) where.studentId = filter.studentId
  if (filter.facultyId) where.facultyId = filter.facultyId
  if (filter.status) where.status = filter.status
  if (filter.channel) where.channel = filter.channel
  const limit = Math.min(filter.limit ?? 100, 500)
  const rows = await db.coachDoubt.findMany({
    where,
    include: { student: { select: { id: true, name: true } } },
    orderBy: { askedAt: "desc" },
    take: limit,
  })
  return { rows, total: rows.length, limit, offset: 0 }
}

// ─── getDoubtStats ─────────────────────────────────────────────────────────────
export async function getDoubtStats(tenantId: string, opts: { fromDate?: string | Date; toDate?: string | Date } = {}) {
  const where: any = { tenantId }
  if (opts.fromDate || opts.toDate) {
    where.askedAt = {}
    if (opts.fromDate) where.askedAt.gte = opts.fromDate instanceof Date ? opts.fromDate : new Date(opts.fromDate)
    if (opts.toDate) where.askedAt.lte = opts.toDate instanceof Date ? opts.toDate : new Date(opts.toDate)
  }
  const rows = await db.coachDoubt.findMany({ where, select: { id: true, status: true, askedAt: true, facultyReplyAt: true, aiConfidence: true } })

  const byStatus: Record<string, number> = {}
  for (const r of rows) byStatus[r.status] = (byStatus[r.status] || 0) + 1

  // Avg resolution time = facultyReplyAt - askedAt for rows with facultyReplyAt set
  const resolved = rows.filter((r) => r.facultyReplyAt)
  let avgResolutionMinutes = 0
  if (resolved.length > 0) {
    const totalMinutes = resolved.reduce((s, r) => {
      const mins = (r.facultyReplyAt!.getTime() - r.askedAt.getTime()) / 60000
      return s + Math.max(0, mins)
    }, 0)
    avgResolutionMinutes = Math.round((totalMinutes / resolved.length) * 100) / 100
  }

  // AI confidence distribution
  const confidenceBuckets = { high: 0, medium: 0, low: 0, none: 0 }
  for (const r of rows) {
    if (r.aiConfidence == null) confidenceBuckets.none++
    else if (r.aiConfidence >= 0.7) confidenceBuckets.high++
    else if (r.aiConfidence >= 0.4) confidenceBuckets.medium++
    else confidenceBuckets.low++
  }

  return {
    total: rows.length,
    byStatus,
    avgResolutionMinutes,
    confidenceBuckets,
  }
}
