// src/lib/coaching-erp/lead-service.ts
//
// Phase 2 — Coaching ERP Operations Core
// Lead service: create, list, update (advance status + log followup),
// convert (creates admission), logFollowup, funnel, conversion stats.
//
// See: backups/COACHING-ERP-20261008/PRD-v1.md §4.5 (Phase 2 lib files)
//      backups/COACHING-ERP-20261008/MASTER-PROMPT.md Step 2.2 (lead-service)

import { db } from "../db"
import { logEvent } from "../api-helpers"

// ─── Types ──────────────────────────────────────────────────────────────────

export interface CreateLeadInput {
  name: string
  phone: string
  email?: string | null
  courseInterest?: string | null
  source?: string            // website|whatsapp|walk_in|referral|google_form|hoarding|pamphlet
  campaignCode?: string | null
  assignedTo?: string | null
}

export interface ListLeadFilter {
  status?: string
  source?: string
  assignedTo?: string
  courseInterest?: string
  search?: string
  limit?: number
  offset?: number
}

export interface UpdateLeadInput {
  status?: string
  followupDate?: string | Date | null
  followupNote?: string | null
  byUserId?: string | null
}

export interface ConvertLeadInput {
  proposedStartDate: string | Date
  feeQuoted: number
  scholarshipPercent?: number
  finalFee: number
  batchId?: string | null
}

export const LEAD_STATUSES = ["new", "contacted", "visited", "demo_attended", "converted", "lost"] as const

// ─── createLead ──────────────────────────────────────────────────────────────
export async function createLead(tenantId: string, input: CreateLeadInput) {
  if (!input.name) throw new Error("Name is required")
  if (!input.phone) throw new Error("Phone is required")

  const lead = await db.coachLead.create({
    data: {
      tenantId,
      name: input.name,
      phone: input.phone,
      email: input.email ?? null,
      courseInterest: input.courseInterest ?? null,
      source: input.source || "walk_in",
      campaignCode: input.campaignCode ?? null,
      assignedTo: input.assignedTo ?? null,
      status: "new",
    },
  })

  await logEvent({
    tenantId,
    eventType: "coaching_lead_created",
    properties: { leadId: lead.id, name: input.name, source: input.source || "walk_in" },
  })
  return lead
}

// ─── listLeads ──────────────────────────────────────────────────────────────────
export async function listLeads(tenantId: string, filter: ListLeadFilter = {}) {
  const where: any = { tenantId }
  if (filter.status) where.status = filter.status
  if (filter.source) where.source = filter.source
  if (filter.assignedTo) where.assignedTo = filter.assignedTo
  if (filter.courseInterest) where.courseInterest = filter.courseInterest
  if (filter.search) {
    where.OR = [
      { name: { contains: filter.search } },
      { phone: { contains: filter.search } },
      { email: { contains: filter.search } },
    ]
  }
  const limit = Math.min(filter.limit ?? 100, 500)
  const offset = filter.offset ?? 0
  const [rows, total] = await Promise.all([
    db.coachLead.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
    }),
    db.coachLead.count({ where }),
  ])
  return { rows, total, limit, offset }
}

// ─── getLead ──────────────────────────────────────────────────────────────────
export async function getLead(tenantId: string, id: string) {
  const lead = await db.coachLead.findFirst({
    where: { id, tenantId },
    include: { admissions: { select: { id: true, status: true, studentId: true } } },
  })
  if (!lead) return null
  return {
    ...lead,
    followupNotesParsed: lead.followupNotesJson ? JSON.parse(lead.followupNotesJson) : [],
  }
}

// ─── updateLead ──────────────────────────────────────────────────────────────
export async function updateLead(tenantId: string, id: string, input: UpdateLeadInput) {
  const lead = await db.coachLead.findFirst({ where: { id, tenantId }, select: { id: true, status: true, followupNotesJson: true } })
  if (!lead) throw new Error("Lead not found")

  const data: any = {}
  if (input.status !== undefined) data.status = input.status
  if (input.followupDate !== undefined) {
    data.followupDate = input.followupDate
      ? (input.followupDate instanceof Date ? input.followupDate : new Date(input.followupDate))
      : null
  }

  // If followupNote provided, append to followupNotesJson
  if (input.followupNote) {
    const notes: any[] = lead.followupNotesJson ? JSON.parse(lead.followupNotesJson) : []
    notes.push({
      date: new Date().toISOString(),
      note: input.followupNote,
      byUserId: input.byUserId || null,
    })
    data.followupNotesJson = JSON.stringify(notes)
  }

  const updated = await db.coachLead.update({ where: { id }, data })

  await logEvent({
    tenantId,
    eventType: "coaching_lead_updated",
    properties: { leadId: id, from: lead.status, to: input.status || lead.status, noteAdded: !!input.followupNote },
  })
  return updated
}

// ─── logFollowup ──────────────────────────────────────────────────────────────
export async function logFollowup(tenantId: string, leadId: string, input: { note: string; byUserId?: string | null; followupDate?: string | Date | null }) {
  const lead = await db.coachLead.findFirst({ where: { id: leadId, tenantId }, select: { id: true, followupNotesJson: true } })
  if (!lead) throw new Error("Lead not found")

  const notes: any[] = lead.followupNotesJson ? JSON.parse(lead.followupNotesJson) : []
  notes.push({
    date: new Date().toISOString(),
    note: input.note,
    byUserId: input.byUserId || null,
  })

  const data: any = { followupNotesJson: JSON.stringify(notes) }
  if (input.followupDate) {
    data.followupDate = input.followupDate instanceof Date ? input.followupDate : new Date(input.followupDate)
  }

  return db.coachLead.update({ where: { id: leadId }, data })
}

// ─── convertLead ──────────────────────────────────────────────────────────────
// Creates CoachAdmission + links leadId; sets lead.status = converted.
// Returns the new admission id.
export async function convertLead(tenantId: string, leadId: string, input: ConvertLeadInput) {
  const lead = await db.coachLead.findFirst({ where: { id: leadId, tenantId }, select: { id: true, name: true, phone: true, status: true, courseInterest: true } })
  if (!lead) throw new Error("Lead not found")
  if (lead.status === "converted") throw new Error("Lead is already converted")
  if (lead.status === "lost") throw new Error("Lead was marked lost — cannot convert")

  if (input.batchId) {
    const b = await db.coachingBatch.findFirst({ where: { id: input.batchId, tenantId }, select: { id: true } })
    if (!b) throw new Error("Batch not found in this tenant")
  }

  const proposedStartDate = input.proposedStartDate instanceof Date ? input.proposedStartDate : new Date(input.proposedStartDate)

  const result = await db.$transaction(async (tx) => {
    const admission = await tx.coachAdmission.create({
      data: {
        tenantId,
        leadId,
        branchId: null,
        batchId: input.batchId ?? null,
        proposedStartDate,
        feeQuoted: input.feeQuoted,
        scholarshipPercent: input.scholarshipPercent ?? 0,
        finalFee: input.finalFee,
        documentsJson: null,
        status: "initiated",
      },
    })
    const updatedLead = await tx.coachLead.update({
      where: { id: leadId },
      data: { status: "converted" },
    })
    return { admission, updatedLead }
  })

  await logEvent({
    tenantId,
    eventType: "coaching_lead_converted",
    properties: {
      leadId,
      admissionId: result.admission.id,
      feeQuoted: input.feeQuoted,
      finalFee: input.finalFee,
    },
  })

  return { admissionId: result.admission.id, admission: result.admission, lead: result.updatedLead }
}

// ─── getFunnel ────────────────────────────────────────────────────────────────
// Count of leads at each stage: new / contacted / visited / demo_attended /
// converted / lost.
export async function getFunnel(tenantId: string) {
  const groups = await db.coachLead.groupBy({
    by: ["status"],
    where: { tenantId },
    _count: true,
  })
  const funnel: Record<string, number> = {
    new: 0, contacted: 0, visited: 0, demo_attended: 0, converted: 0, lost: 0,
  }
  for (const g of groups) {
    funnel[g.status] = g._count
  }
  const total = Object.values(funnel).reduce((s, n) => s + n, 0)
  return { funnel, total }
}

// ─── getConversionStats ────────────────────────────────────────────────────────
// Returns 3 grouped counts: by source / by assignedTo / by courseInterest.
// Filter by createdAt range.
export async function getConversionStats(tenantId: string, range: { fromDate?: string | Date; toDate?: string | Date } = {}) {
  const where: any = { tenantId }
  if (range.fromDate || range.toDate) {
    where.createdAt = {}
    if (range.fromDate) where.createdAt.gte = range.fromDate instanceof Date ? range.fromDate : new Date(range.fromDate)
    if (range.toDate) where.createdAt.lte = range.toDate instanceof Date ? range.toDate : new Date(range.toDate)
  }

  const [bySource, byAssignedTo, byCourseInterest] = await Promise.all([
    db.coachLead.groupBy({
      by: ["source", "status"],
      where,
      _count: true,
    }),
    db.coachLead.groupBy({
      by: ["assignedTo", "status"],
      where,
      _count: true,
    }),
    db.coachLead.groupBy({
      by: ["courseInterest", "status"],
      where,
      _count: true,
    }),
  ])

  // Aggregate into { source: { total, converted }, ... }
  const aggregate = (rows: any[], key: string) => {
    const acc: Record<string, { total: number; converted: number }> = {}
    for (const r of rows) {
      const k = r[key] || "(none)"
      if (!acc[k]) acc[k] = { total: 0, converted: 0 }
      acc[k].total += r._count
      if (r.status === "converted") acc[k].converted += r._count
    }
    return acc
  }

  return {
    bySource: aggregate(bySource, "source"),
    byAssignedTo: aggregate(byAssignedTo, "assignedTo"),
    byCourseInterest: aggregate(byCourseInterest, "courseInterest"),
  }
}
