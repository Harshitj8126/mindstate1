// src/lib/coaching-erp/scholarship-service.ts
//
// Phase 1 — Coaching ERP Academic Core
// Scholarships: create / list / renew / revoke + renewal eligibility check.

import { db } from "../db"
import { logEvent } from "../api-helpers"

export interface CreateScholarshipInput {
  studentId: string
  type: string  // merit|sibling|single_girl_child|financial_need|talent|early_bird
  percentage: number  // 0-100
  validFrom: string | Date
  validTo?: string | Date | null
  renewalCondition?: string | null  // e.g. "rank < 50 in next mock"
  approvedBy?: string | null
  notes?: string | null
}

export interface ListScholarshipFilter {
  studentId?: string
  type?: string
  status?: string
  limit?: number
  offset?: number
}

const SCHOLARSHIP_TYPES = ["merit", "sibling", "single_girl_child", "financial_need", "talent", "early_bird"]

export async function createScholarship(tenantId: string, input: CreateScholarshipInput) {
  const student = await db.coachingStudent.findFirst({ where: { id: input.studentId, tenantId }, select: { id: true, name: true } })
  if (!student) throw new Error("Student not found in this tenant")
  if (!SCHOLARSHIP_TYPES.includes(input.type)) {
    throw new Error(`Invalid scholarship type: ${input.type}. Must be one of ${SCHOLARSHIP_TYPES.join(", ")}`)
  }
  if (input.percentage < 0 || input.percentage > 100) {
    throw new Error("percentage must be 0-100")
  }
  const scholarship = await db.coachScholarship.create({
    data: {
      tenantId,
      studentId: input.studentId,
      type: input.type,
      percentage: input.percentage,
      validFrom: input.validFrom instanceof Date ? input.validFrom : new Date(input.validFrom),
      validTo: input.validTo ? (input.validTo instanceof Date ? input.validTo : new Date(input.validTo)) : null,
      renewalCondition: input.renewalCondition ?? null,
      approvedBy: input.approvedBy ?? null,
      notes: input.notes ?? null,
      status: "active",
    },
  })
  await logEvent({
    tenantId,
    eventType: "coaching_scholarship_created",
    properties: { scholarshipId: scholarship.id, studentId: input.studentId, type: input.type, percentage: input.percentage },
  })
  return scholarship
}

export async function listScholarships(tenantId: string, filter: ListScholarshipFilter = {}) {
  const where: any = { tenantId }
  if (filter.studentId) where.studentId = filter.studentId
  if (filter.type) where.type = filter.type
  if (filter.status) where.status = filter.status
  const limit = Math.min(filter.limit ?? 100, 500)
  const offset = filter.offset ?? 0
  const [rows, total] = await Promise.all([
    db.coachScholarship.findMany({
      where,
      include: { student: { select: { id: true, name: true, courseName: true } } },
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
    }),
    db.coachScholarship.count({ where }),
  ])
  return { rows, total, limit, offset }
}

export async function getScholarship(tenantId: string, id: string) {
  const s = await db.coachScholarship.findFirst({
    where: { id, tenantId },
    include: { student: { select: { id: true, name: true, courseName: true } } },
  })
  return s
}

export async function updateScholarship(tenantId: string, id: string, patch: Partial<CreateScholarshipInput>) {
  const s = await db.coachScholarship.findFirst({ where: { id, tenantId } })
  if (!s) throw new Error("Scholarship not found")
  if (s.status === "revoked") throw new Error("Cannot update a revoked scholarship")
  const data: any = {}
  for (const key of ["type", "percentage", "renewalCondition", "notes", "approvedBy"] as const) {
    if (patch[key] !== undefined) data[key] = patch[key]
  }
  if (patch.validFrom !== undefined) data.validFrom = patch.validFrom instanceof Date ? patch.validFrom : new Date(patch.validFrom)
  if (patch.validTo !== undefined) data.validTo = patch.validTo ? (patch.validTo instanceof Date ? patch.validTo : new Date(patch.validTo)) : null
  return db.coachScholarship.update({ where: { id }, data })
}

// ─── revokeScholarship ──────────────────────────────────────────────────────
export async function revokeScholarship(tenantId: string, id: string, reason?: string | null) {
  const s = await db.coachScholarship.findFirst({ where: { id, tenantId } })
  if (!s) throw new Error("Scholarship not found")
  if (s.status === "revoked") throw new Error("Scholarship is already revoked")
  const updated = await db.coachScholarship.update({
    where: { id },
    data: {
      status: "revoked",
      validTo: new Date(),
      notes: reason ? `[revoked] ${reason}` : "[revoked]",
    },
  })
  await logEvent({
    tenantId,
    eventType: "coaching_scholarship_revoked",
    properties: { scholarshipId: id, studentId: s.studentId, reason: reason || null },
  })
  return updated
}

// ─── renewScholarship ────────────────────────────────────────────────────────
// Extends validTo by the same duration as original (validTo - validFrom) if
// renewalCondition is met.
export async function renewScholarship(tenantId: string, id: string) {
  const s = await db.coachScholarship.findFirst({ where: { id, tenantId } })
  if (!s) throw new Error("Scholarship not found")
  if (s.status !== "active") throw new Error(`Cannot renew scholarship in status "${s.status}"`)
  const eligible = await checkRenewalEligibility(tenantId, id)
  if (!eligible.eligible) {
    throw new Error(`Renewal condition not met: ${eligible.reason}`)
  }
  // Extend validTo by the original duration
  const originalDurationMs = (s.validTo?.getTime() ?? Date.now() + 365 * 86400 * 1000) - s.validFrom.getTime()
  const newValidTo = new Date(s.validTo?.getTime() || Date.now() + originalDurationMs + originalDurationMs)
  newValidTo.setTime(newValidTo.getTime() + originalDurationMs)
  const updated = await db.coachScholarship.update({
    where: { id },
    data: { validTo: newValidTo, status: "active" },
  })
  await logEvent({
    tenantId,
    eventType: "coaching_scholarship_renewed",
    properties: { scholarshipId: id, newValidTo: newValidTo.toISOString() },
  })
  return updated
}

// ─── checkRenewalEligibility ──────────────────────────────────────────────────
// Parses the renewalCondition string against the latest published attempt.
// Supports formats:
//   - "rank < 50 in next mock" → check latest attempt's rank < 50
//   - "percentage > 60 in any exam" → check any published attempt percentage > 60
export async function checkRenewalEligibility(tenantId: string, scholarshipId: string) {
  const s = await db.coachScholarship.findFirst({ where: { id: scholarshipId, tenantId } })
  if (!s) throw new Error("Scholarship not found")
  if (!s.renewalCondition) {
    return { eligible: true, reason: null, condition: null }
  }
  // Fetch the latest published attempt for this student
  const latestAttempt = await db.coachAttempt.findFirst({
    where: { tenantId, studentId: s.studentId, status: "published", rank: { not: null } },
    orderBy: { createdAt: "desc" },
    select: { rank: true, totalMarks: true, examId: true },
  })
  // Parse the condition with a simple regex
  const rankMatch = s.renewalCondition.match(/rank\s*<\s*(\d+)/i)
  if (rankMatch) {
    const threshold = parseInt(rankMatch[1], 10)
    if (!latestAttempt) return { eligible: false, reason: "No published attempt with a rank found", condition: s.renewalCondition }
    if (latestAttempt.rank! < threshold) {
      return { eligible: true, reason: null, condition: s.renewalCondition, latestRank: latestAttempt.rank }
    } else {
      return { eligible: false, reason: `Latest rank ${latestAttempt.rank} is not < ${threshold}`, condition: s.renewalCondition, latestRank: latestAttempt.rank }
    }
  }
  const pctMatch = s.renewalCondition.match(/percentage\s*>\s*(\d+)/i)
  if (pctMatch) {
    const threshold = parseInt(pctMatch[1], 10)
    if (!latestAttempt) return { eligible: false, reason: "No published attempt found", condition: s.renewalCondition }
    // Compute percentage from total marks vs exam max — need to fetch exam
    const exam = await db.coachExam.findFirst({ where: { id: latestAttempt.examId || "", tenantId }, select: { totalMarks: true } })
    if (!exam) return { eligible: false, reason: "Exam not found", condition: s.renewalCondition }
    const pct = exam.totalMarks > 0 ? (latestAttempt.totalMarks / exam.totalMarks) * 100 : 0
    if (pct > threshold) {
      return { eligible: true, reason: null, condition: s.renewalCondition, latestPercentage: pct }
    } else {
      return { eligible: false, reason: `Latest percentage ${pct.toFixed(2)}% is not > ${threshold}%`, condition: s.renewalCondition, latestPercentage: pct }
    }
  }
  // Unknown condition format — fail safe (default to eligible=true so a
  // custom condition doesn't block renewals; the human reviewer can override)
  return { eligible: true, reason: "Unknown condition format — defaulting to eligible", condition: s.renewalCondition }
}
