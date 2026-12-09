// src/lib/coaching-erp/dpp-service.ts
//
// Phase 1 — Coaching ERP Academic Core
// DPP (Daily Practice Problem): create / list / get / update / submit attempt.

import { db } from "../db"
import { logEvent } from "../api-helpers"
import { startAttempt, submitAttempt } from "./attempt-service"

export interface CreateDppInput {
  batchId: string
  subject: string
  topic: string
  name: string
  scheduledDate: string | Date
  questionsJson: any  // [{questionId, marks}]
  durationMinutes?: number
  timerEnabled?: boolean
  submissionDeadline: string | Date
  gradingMode?: string  // auto|manual|mixed
  status?: string
}

export interface ListDppFilter {
  batchId?: string
  subject?: string
  topic?: string
  fromDate?: string | Date
  toDate?: string | Date
  limit?: number
  offset?: number
}

export async function createDpp(tenantId: string, input: CreateDppInput) {
  const batch = await db.coachingBatch.findFirst({ where: { id: input.batchId, tenantId }, select: { id: true, name: true } })
  if (!batch) throw new Error("Batch not found in this tenant")
  const dpp = await db.coachDpp.create({
    data: {
      tenantId,
      batchId: input.batchId,
      subject: input.subject,
      topic: input.topic,
      name: input.name,
      scheduledDate: input.scheduledDate instanceof Date ? input.scheduledDate : new Date(input.scheduledDate),
      questionsJson: typeof input.questionsJson === "string" ? input.questionsJson : JSON.stringify(input.questionsJson),
      durationMinutes: input.durationMinutes ?? 30,
      timerEnabled: input.timerEnabled ?? true,
      submissionDeadline: input.submissionDeadline instanceof Date ? input.submissionDeadline : new Date(input.submissionDeadline),
      gradingMode: input.gradingMode ?? "auto",
      status: input.status ?? "scheduled",
    },
  })
  await logEvent({
    tenantId,
    eventType: "coaching_dpp_created",
    properties: { dppId: dpp.id, batchId: input.batchId, subject: input.subject, topic: input.topic },
  })
  return dpp
}

export async function listDpps(tenantId: string, filter: ListDppFilter = {}) {
  const where: any = { tenantId }
  if (filter.batchId) where.batchId = filter.batchId
  if (filter.subject) where.subject = filter.subject
  if (filter.topic) where.topic = filter.topic
  if (filter.fromDate || filter.toDate) {
    where.scheduledDate = {}
    if (filter.fromDate) where.scheduledDate.gte = filter.fromDate instanceof Date ? filter.fromDate : new Date(filter.fromDate)
    if (filter.toDate) where.scheduledDate.lte = filter.toDate instanceof Date ? filter.toDate : new Date(filter.toDate)
  }
  const limit = Math.min(filter.limit ?? 100, 500)
  const offset = filter.offset ?? 0
  const [rows, total] = await Promise.all([
    db.coachDpp.findMany({
      where,
      include: { batch: { select: { id: true, name: true, course: true } }, _count: { select: { attempts: true } } },
      orderBy: { scheduledDate: "desc" },
      take: limit,
      skip: offset,
    }),
    db.coachDpp.count({ where }),
  ])
  return { rows, total, limit, offset }
}

export async function getDpp(tenantId: string, id: string) {
  const dpp = await db.coachDpp.findFirst({
    where: { id, tenantId },
    include: { batch: { select: { id: true, name: true, course: true } }, _count: { select: { attempts: true } } },
  })
  if (!dpp) return null
  return { ...dpp, questionsParsed: JSON.parse(dpp.questionsJson || "[]") }
}

export async function updateDpp(tenantId: string, id: string, patch: Partial<CreateDppInput>) {
  const dpp = await db.coachDpp.findFirst({ where: { id, tenantId } })
  if (!dpp) throw new Error("DPP not found")
  const data: any = {}
  for (const key of ["subject", "topic", "name", "durationMinutes", "timerEnabled", "gradingMode", "status"] as const) {
    if (patch[key] !== undefined) data[key] = patch[key]
  }
  if (patch.scheduledDate !== undefined) data.scheduledDate = patch.scheduledDate instanceof Date ? patch.scheduledDate : new Date(patch.scheduledDate)
  if (patch.submissionDeadline !== undefined) data.submissionDeadline = patch.submissionDeadline instanceof Date ? patch.submissionDeadline : new Date(patch.submissionDeadline)
  if (patch.questionsJson !== undefined) {
    data.questionsJson = typeof patch.questionsJson === "string" ? patch.questionsJson : JSON.stringify(patch.questionsJson)
  }
  return db.coachDpp.update({ where: { id }, data })
}

export async function deleteDpp(tenantId: string, id: string) {
  const dpp = await db.coachDpp.findFirst({ where: { id, tenantId } })
  if (!dpp) throw new Error("DPP not found")
  await db.coachDpp.delete({ where: { id } })
  return { deleted: true }
}

// ─── submitDppAttempt ──────────────────────────────────────────────────────
// Delegates to attempt-service: startAttempt then submitAttempt.
export async function submitDppAttempt(
  tenantId: string,
  dppId: string,
  studentId: string,
  answersJson: any,
) {
  const dpp = await db.coachDpp.findFirst({ where: { id: dppId, tenantId } })
  if (!dpp) throw new Error("DPP not found")
  // Start the attempt
  const attempt = await startAttempt(tenantId, { dppId, studentId })
  // Submit
  const submitted = await submitAttempt(tenantId, attempt.id, answersJson)
  return submitted
}
