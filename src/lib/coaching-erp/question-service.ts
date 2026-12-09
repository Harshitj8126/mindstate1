// src/lib/coaching-erp/question-service.ts
//
// Phase 1 — Coaching ERP Academic Core
// Question bank: CRUD + bulk import + search by topic.
// Supports 5 question types: mcq_single, mcq_multiple, subjective, numerical,
// assertion_reason, match_the_following.

import { db } from "../db"
import { logEvent } from "../api-helpers"

export interface CreateQuestionInput {
  subject: string
  topic: string
  difficulty?: string  // easy|medium|hard
  questionType: string // mcq_single|mcq_multiple|subjective|numerical|assertion_reason|match_the_following
  questionText: string
  optionsJson?: any | null   // MCQ options [{key, text}]
  correctAnswerJson?: any | null
  solutionText?: string | null
  marks?: number
  negativeMarks?: number
  tagsJson?: any | null
  sourceTextbook?: string | null
  sourceChapter?: string | null
  createdBy?: string | null
  aiGenerated?: boolean
}

export interface ListQuestionFilter {
  subject?: string
  topic?: string
  difficulty?: string
  aiGenerated?: boolean
  questionType?: string
  limit?: number
  offset?: number
}

const QUESTION_TYPES = [
  "mcq_single", "mcq_multiple", "subjective", "numerical",
  "assertion_reason", "match_the_following",
]
const DIFFICULTIES = ["easy", "medium", "hard"]

function validateQuestion(input: CreateQuestionInput): string | null {
  if (!QUESTION_TYPES.includes(input.questionType)) {
    return `Invalid questionType: ${input.questionType}. Must be one of ${QUESTION_TYPES.join(", ")}`
  }
  if (input.difficulty && !DIFFICULTIES.includes(input.difficulty)) {
    return `Invalid difficulty: ${input.difficulty}. Must be one of ${DIFFICULTIES.join(", ")}`
  }
  if (!input.questionText || input.questionText.trim() === "") {
    return "questionText is required"
  }
  if (!input.subject || !input.topic) {
    return "subject and topic are required"
  }
  return null
}

function serializeQuestionData(input: CreateQuestionInput): any {
  return {
    subject: input.subject,
    topic: input.topic,
    difficulty: input.difficulty ?? "medium",
    questionType: input.questionType,
    questionText: input.questionText,
    optionsJson: input.optionsJson
      ? (typeof input.optionsJson === "string" ? input.optionsJson : JSON.stringify(input.optionsJson))
      : null,
    correctAnswerJson: input.correctAnswerJson
      ? (typeof input.correctAnswerJson === "string" ? input.correctAnswerJson : JSON.stringify(input.correctAnswerJson))
      : null,
    solutionText: input.solutionText ?? null,
    marks: input.marks ?? 4,
    negativeMarks: input.negativeMarks ?? 0,
    tagsJson: input.tagsJson
      ? (typeof input.tagsJson === "string" ? input.tagsJson : JSON.stringify(input.tagsJson))
      : null,
    sourceTextbook: input.sourceTextbook ?? null,
    sourceChapter: input.sourceChapter ?? null,
    createdBy: input.createdBy ?? null,
    aiGenerated: input.aiGenerated ?? false,
  }
}

export async function createQuestion(tenantId: string, input: CreateQuestionInput) {
  const err = validateQuestion(input)
  if (err) throw new Error(err)
  const q = await db.coachQuestion.create({ data: { tenantId, ...serializeQuestionData(input) } })
  await logEvent({
    tenantId,
    eventType: "coaching_question_created",
    properties: { questionId: q.id, subject: input.subject, topic: input.topic, type: input.questionType },
  })
  return q
}

export async function listQuestions(tenantId: string, filter: ListQuestionFilter = {}) {
  const where: any = { tenantId }
  if (filter.subject) where.subject = filter.subject
  if (filter.topic) where.topic = filter.topic
  if (filter.difficulty) where.difficulty = filter.difficulty
  if (filter.aiGenerated !== undefined) where.aiGenerated = filter.aiGenerated
  if (filter.questionType) where.questionType = filter.questionType
  const limit = Math.min(filter.limit ?? 100, 500)
  const offset = filter.offset ?? 0
  const [rows, total] = await Promise.all([
    db.coachQuestion.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
    }),
    db.coachQuestion.count({ where }),
  ])
  return { rows, total, limit, offset }
}

export async function getQuestion(tenantId: string, id: string) {
  const q = await db.coachQuestion.findFirst({ where: { id, tenantId } })
  if (!q) return null
  return {
    ...q,
    optionsParsed: safeJsonParse(q.optionsJson, null),
    correctAnswerParsed: safeJsonParse(q.correctAnswerJson, null),
    tagsParsed: safeJsonParse(q.tagsJson, []),
  }
}

// safeJsonParse parses a JSON string OR returns the fallback for non-JSON
// (e.g. correctAnswerJson stored as raw "A" instead of '"A"').
function safeJsonParse<T>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback
  try { return JSON.parse(s) as T } catch { return s as unknown as T }
}

export async function updateQuestion(tenantId: string, id: string, patch: Partial<CreateQuestionInput>) {
  const q = await db.coachQuestion.findFirst({ where: { id, tenantId } })
  if (!q) throw new Error("Question not found")
  // Build patch from input
  const data: any = {}
  for (const key of ["subject", "topic", "difficulty", "questionType", "questionText", "solutionText", "sourceTextbook", "sourceChapter"] as const) {
    if (patch[key] !== undefined) data[key] = patch[key]
  }
  if (patch.marks !== undefined) data.marks = patch.marks
  if (patch.negativeMarks !== undefined) data.negativeMarks = patch.negativeMarks
  if (patch.aiGenerated !== undefined) data.aiGenerated = patch.aiGenerated
  if (patch.optionsJson !== undefined) data.optionsJson = patch.optionsJson ? (typeof patch.optionsJson === "string" ? patch.optionsJson : JSON.stringify(patch.optionsJson)) : null
  if (patch.correctAnswerJson !== undefined) data.correctAnswerJson = patch.correctAnswerJson ? (typeof patch.correctAnswerJson === "string" ? patch.correctAnswerJson : JSON.stringify(patch.correctAnswerJson)) : null
  if (patch.tagsJson !== undefined) data.tagsJson = patch.tagsJson ? (typeof patch.tagsJson === "string" ? patch.tagsJson : JSON.stringify(patch.tagsJson)) : null
  return db.coachQuestion.update({ where: { id }, data })
}

export async function deleteQuestion(tenantId: string, id: string) {
  const q = await db.coachQuestion.findFirst({ where: { id, tenantId } })
  if (!q) throw new Error("Question not found")
  await db.coachQuestion.delete({ where: { id } })
  return { deleted: true }
}

// ─── importQuestions ──────────────────────────────────────────────────────
// Bulk insert questions. Skips invalid ones but returns the count.
export async function importQuestions(tenantId: string, questions: CreateQuestionInput[]) {
  if (questions.length === 0) return { imported: 0, failed: 0, errors: [] as string[] }
  const errors: string[] = []
  const valid: CreateQuestionInput[] = []
  for (const [i, q] of questions.entries()) {
    const err = validateQuestion(q)
    if (err) {
      errors.push(`Row ${i + 1}: ${err}`)
    } else {
      valid.push(q)
    }
  }
  if (valid.length === 0) return { imported: 0, failed: questions.length, errors }

  // Batch insert in chunks of 100 to avoid SQLite param limits
  const BATCH = 100
  let imported = 0
  for (let i = 0; i < valid.length; i += BATCH) {
    const slice = valid.slice(i, i + BATCH)
    const creates = slice.map((input) => db.coachQuestion.create({ data: { tenantId, ...serializeQuestionData(input) } }))
    const results = await Promise.allSettled(creates)
    for (const r of results) {
      if (r.status === "fulfilled") imported++
      else errors.push(`Insert failed: ${r.reason?.message || String(r.reason)}`)
    }
  }
  await logEvent({
    tenantId,
    eventType: "coaching_questions_imported",
    properties: { imported, failed: questions.length - imported, totalRequested: questions.length },
  })
  return { imported, failed: questions.length - imported, errors }
}

// ─── searchByTopic ──────────────────────────────────────────────────────────
export async function searchByTopic(tenantId: string, subject: string, topic: string) {
  const rows = await db.coachQuestion.findMany({
    where: { tenantId, subject, topic },
    orderBy: { createdAt: "desc" },
    take: 100,
  })
  return { rows, total: rows.length, subject, topic }
}
