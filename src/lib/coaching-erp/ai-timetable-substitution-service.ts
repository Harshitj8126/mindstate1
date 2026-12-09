// src/lib/coaching-erp/ai-timetable-substitution-service.ts
//
// Phase 4 — Coaching ERP Moat + Scale
// AI-proposed timetable substitutions (R7 Personal Assistant). When a faculty
// goes on leave, the AI proposes top-3 substitute candidates based on:
//   1. subjectsJson includes the slot's subject
//   2. id !== originalFacultyId
//   3. isActive = true
//   4. No clash in the candidate's existing timetable slots at the same date
//      + time
//   5. Sorted by rating desc, classesTaken desc
//
// approveProposal sets status = approved, updates CoachTimetableSlot.facultyId
// for the date, creates a CoachSubstitution row via the existing
// substitution-service.createSubstitution, and notifies students via
// whatsapp-flows.sendSubstituteNotification.
//
// See: backups/COACHING-ERP-20261008/PRD-v1.md §4.5 (Phase 4 lib files)
//      backups/COACHING-ERP-20261008/MASTER-PROMPT.md Step 4.2.5

import { db } from "../db"
import { logEvent } from "../api-helpers"
import { createSubstitution } from "./substitution-service"

// ─── Types ──────────────────────────────────────────────────────────────────

export interface ProposeSubstituteInput {
  originalFacultyId: string
  leaveRequestId?: string | null
  timetableSlotId?: string | null
  date: string | Date
}

export interface SubstituteCandidate {
  id: string
  name: string
  rating: number
  classesTaken: number
  subjectsJson: string[]
}

export interface ListProposalsFilter {
  status?: string
  limit?: number
  offset?: number
}

// ─── helpers ────────────────────────────────────────────────────────────────

function parseSubjectsJson(raw: string | null | undefined): string[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) return parsed.filter((x) => typeof x === "string")
  } catch {}
  return []
}

// Time overlap helper for clash detection
function timeOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return aStart < bEnd && bStart < aEnd
}

// ─── proposeSubstitute ────────────────────────────────────────────────────
// Returns the proposalId. Saves top-3 candidates as aiProposalJson.

export async function proposeSubstitute(
  tenantId: string,
  input: ProposeSubstituteInput,
): Promise<string> {
  // 1. Find the original faculty + subject
  const original = await db.coachFaculty.findFirst({
    where: { id: input.originalFacultyId, tenantId },
    select: { id: true, name: true, subjectsJson: true },
  })
  if (!original) throw new Error("Original faculty not found in this tenant")

  let subject = ""
  let batchId = ""
  let slotStartTime = ""
  let slotEndTime = ""
  let slotDayOfWeek: number | null = null
  let slotSpecificDate: Date | null = null

  if (input.timetableSlotId) {
    // Find the slot to get subject + batchId + time
    const slot = await db.coachTimetableSlot.findFirst({
      where: { id: input.timetableSlotId, tenantId },
      select: { id: true, subject: true, batchId: true, startTime: true, endTime: true, dayOfWeek: true, specificDate: true },
    })
    if (!slot) throw new Error("Timetable slot not found in this tenant")
    subject = slot.subject
    batchId = slot.batchId
    slotStartTime = slot.startTime
    slotEndTime = slot.endTime
    slotDayOfWeek = slot.dayOfWeek
    slotSpecificDate = slot.specificDate
  } else {
    // Derive subject from original faculty's subjectsJson (first subject)
    const subjects = parseSubjectsJson(original.subjectsJson)
    if (subjects.length === 0) throw new Error("Cannot derive subject — original faculty has no subjects")
    subject = subjects[0]
    // We need a batchId — use the first batch the original faculty teaches
    // (from batchesJson). If none, we'll require timetableSlotId.
    const originalWithBatches = await db.coachFaculty.findFirst({
      where: { id: original.id },
      select: { batchesJson: true },
    })
    const batches = originalWithBatches?.batchesJson ? parseSubjectsJson(originalWithBatches.batchesJson) : []
    batchId = batches[0] || ""
    if (!batchId) throw new Error("Cannot derive batch — provide timetableSlotId")
  }

  // 2. Find candidate CoachFaculty where subjectsJson includes the subject
  // AND id !== originalFacultyId AND isActive = true
  const allCandidates = await db.coachFaculty.findMany({
    where: {
      tenantId,
      id: { not: input.originalFacultyId },
      isActive: true,
    },
    select: { id: true, name: true, subjectsJson: true, rating: true, classesTaken: true },
  })
  const filteredBySubject = allCandidates.filter((f) => {
    const subs = parseSubjectsJson(f.subjectsJson)
    return subs.includes(subject)
  })

  // 3. Filter by availability — for each candidate, query CoachTimetableSlot
  // for clashes on the same date or dayOfWeek at the same time as the slot.
  const date = input.date instanceof Date ? input.date : new Date(input.date)
  const dow = date.getUTCDay()
  const candidates: SubstituteCandidate[] = []
  for (const c of filteredBySubject) {
    let hasClash = false
    if (slotStartTime && slotEndTime) {
      // Query the candidate's slots on the same dayOfWeek OR specificDate
      const clashSlots = await db.coachTimetableSlot.findMany({
        where: {
          tenantId,
          facultyId: c.id,
          OR: [
            { dayOfWeek: dow, specificDate: null },
            { specificDate: date },
          ],
        },
        select: { startTime: true, endTime: true },
      })
      for (const s of clashSlots) {
        if (timeOverlap(slotStartTime, slotEndTime, s.startTime, s.endTime)) {
          hasClash = true
          break
        }
      }
    }
    if (!hasClash) {
      candidates.push({
        id: c.id,
        name: c.name,
        rating: c.rating || 0,
        classesTaken: c.classesTaken || 0,
        subjectsJson: parseSubjectsJson(c.subjectsJson),
      })
    }
  }

  // 4. Sort by rating desc, classesTaken desc
  candidates.sort((a, b) => {
    if (b.rating !== a.rating) return b.rating - a.rating
    return b.classesTaken - a.classesTaken
  })

  // 5. Take top-3
  const top3 = candidates.slice(0, 3)

  // 6. Save the proposal
  const proposal = await db.coachAiTimetableSubstitution.create({
    data: {
      tenantId,
      originalFacultyId: input.originalFacultyId,
      leaveRequestId: input.leaveRequestId ?? null,
      timetableSlotId: input.timetableSlotId ?? null,
      aiProposalJson: JSON.stringify(top3),
      status: "proposed",
    },
  })

  await logEvent({
    tenantId,
    eventType: "coaching_ai_substitution_proposed",
    properties: {
      proposalId: proposal.id,
      originalFacultyId: input.originalFacultyId,
      candidateCount: top3.length,
      subject,
      date: date.toISOString().split("T")[0],
    },
  })

  return proposal.id
}

// ─── listProposals ─────────────────────────────────────────────────────────

export async function listProposals(tenantId: string, filter: ListProposalsFilter = {}) {
  const where: any = { tenantId }
  if (filter.status) where.status = filter.status
  const limit = Math.min(filter.limit ?? 100, 500)
  const offset = filter.offset ?? 0
  const [rows, total] = await Promise.all([
    db.coachAiTimetableSubstitution.findMany({
      where,
      include: {
        originalFaculty: { select: { id: true, name: true } },
        substituteFaculty: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
    }),
    db.coachAiTimetableSubstitution.count({ where }),
  ])
  return { rows, total, limit, offset }
}

// ─── getProposal ───────────────────────────────────────────────────────────
// Returns the proposal with aiProposalJson parsed + joined faculty names.

export async function getProposal(tenantId: string, id: string) {
  const proposal = await db.coachAiTimetableSubstitution.findFirst({
    where: { id, tenantId },
    include: {
      originalFaculty: { select: { id: true, name: true } },
      substituteFaculty: { select: { id: true, name: true } },
    },
  })
  if (!proposal) return null
  let candidates: any[] = []
  try {
    const parsed = JSON.parse(proposal.aiProposalJson || "[]")
    if (Array.isArray(parsed)) candidates = parsed
  } catch {}
  // Enrich with faculty names if needed
  return { ...proposal, candidates }
}

// ─── applySubstitutionToTimetable ──────────────────────────────────────────
// Per MASTER-PROMPT Step 4.2.5 line 918 + 924: creates a ONE-OFF slot override
// for the leave date (specificDate = leave date, dayOfWeek = null) instead of
// permanently overwriting the recurring slot's facultyId. The original slot
// stays unchanged for all other dates.
//
// Pseudocode:
//   1. proposal = db.coachAiTimetableSubstitution.findUnique({ id: proposalId })
//   2. if !proposal.timetableSlotId → return (nothing to override)
//   3. originalSlot = db.coachTimetableSlot.findUnique({ id: proposal.timetableSlotId })
//   4. if !originalSlot → return
//   5. leaveDate = proposal.leaveRequest?.fromDate || originalSlot.specificDate || now
//   6. db.coachTimetableSlot.create({
//        tenantId, timetableId: originalSlot.timetableId, batchId: originalSlot.batchId,
//        facultyId: proposal.substituteFacultyId,
//        dayOfWeek: null, // one-off, not recurring
//        specificDate: leaveDate,
//        startTime, endTime, subject, roomId, slotType: copied from originalSlot,
//        topic: originalSlot.topic + " (Substitute)",
//      })
//
// The function does NOT update the original slot — the recurring slot's facultyId
// stays untouched so future occurrences are not affected.
export async function applySubstitutionToTimetable(tenantId: string, proposalId: string): Promise<{ overrideSlotId: string | null }> {
  const proposal = await db.coachAiTimetableSubstitution.findUnique({
    where: { id: proposalId },
    include: { leaveRequest: { select: { fromDate: true, toDate: true } } },
  })
  if (!proposal) throw new Error("Proposal not found in this tenant")
  if (!proposal.timetableSlotId) return { overrideSlotId: null }
  if (!proposal.substituteFacultyId) return { overrideSlotId: null }

  const originalSlot = await db.coachTimetableSlot.findUnique({
    where: { id: proposal.timetableSlotId },
  })
  if (!originalSlot) return { overrideSlotId: null }

  // Determine the leave date for the one-off override:
  // 1. If the proposal is linked to a leave request, use leave.fromDate.
  // 2. Else if the original slot is itself a one-off (specificDate set), use that.
  // 3. Else fall back to "now" (rare — means the substitution applies today).
  const leaveDate = proposal.leaveRequest?.fromDate
    || (originalSlot.specificDate ? new Date(originalSlot.specificDate) : null)
    || new Date()

  // Create the one-off override slot. dayOfWeek=null signals "this is a one-off,
  // not a recurring weekly slot" — clash detection / listing logic that filters
  // by dayOfWeek won't pick it up except on its specificDate.
  const overrideSlot = await db.coachTimetableSlot.create({
    data: {
      tenantId,
      timetableId: originalSlot.timetableId,
      batchId: originalSlot.batchId,
      facultyId: proposal.substituteFacultyId,
      dayOfWeek: null, // one-off, not recurring
      specificDate: leaveDate,
      startTime: originalSlot.startTime,
      endTime: originalSlot.endTime,
      subject: originalSlot.subject,
      roomId: originalSlot.roomId,
      topic: `${originalSlot.topic || originalSlot.subject} (Substitute)`,
      slotType: originalSlot.slotType,
    },
  })

  return { overrideSlotId: overrideSlot.id }
}

// ─── approveProposal ────────────────────────────────────────────────────────
// 1. Set status = approved, approvedAt = now, approvedBy = userId. Take the
//    first candidate from aiProposalJson and set substituteFacultyId.
// 2. If timetableSlotId provided, call applySubstitutionToTimetable to create a
//    ONE-OFF slot override for the leave date (per MASTER-PROMPT Step 4.2.5).
//    The original recurring slot's facultyId is NOT modified — future occurrences
//    stay with the original faculty.
// 3. Create CoachSubstitution row via createSubstitution.
// 4. Call sendSubstituteNotification via the substitution-service's
//    notifyStudentsOfSubstitute (which in turn calls whatsapp-flows).

export async function approveProposal(tenantId: string, proposalId: string, userId: string) {
  const proposal = await db.coachAiTimetableSubstitution.findFirst({
    where: { id: proposalId, tenantId },
    include: {
      originalFaculty: { select: { id: true, name: true } },
    },
  })
  if (!proposal) throw new Error("Proposal not found in this tenant")
  if (proposal.status !== "proposed") throw new Error(`Cannot approve proposal in status "${proposal.status}" — only proposed can be approved`)

  let candidates: any[] = []
  try {
    const parsed = JSON.parse(proposal.aiProposalJson || "[]")
    if (Array.isArray(parsed)) candidates = parsed
  } catch {}
  if (candidates.length === 0) throw new Error("No candidates in proposal — cannot approve")
  const substituteFaculty = candidates[0]
  const substituteFacultyId = substituteFaculty.id

  // Find the slot for subject + batchId (if timetableSlotId provided)
  let slot: any = null
  let batchId = ""
  let subject = ""
  let slotDate = new Date()
  // Try to derive the date from the linked leave request (if provided)
  if (proposal.leaveRequestId) {
    const leave = await db.coachLeaveRequest.findFirst({
      where: { id: proposal.leaveRequestId, tenantId },
      select: { fromDate: true, toDate: true },
    })
    if (leave) {
      slotDate = leave.fromDate
    }
  }
  if (proposal.timetableSlotId) {
    slot = await db.coachTimetableSlot.findFirst({
      where: { id: proposal.timetableSlotId, tenantId },
      select: { id: true, subject: true, batchId: true, specificDate: true, facultyId: true },
    })
    if (slot) {
      batchId = slot.batchId
      subject = slot.subject
      // If the slot has a specificDate, use that
      if (slot.specificDate) slotDate = new Date(slot.specificDate)
      // Note: the original slot's facultyId is intentionally NOT modified here.
      // applySubstitutionToTimetable (called below) creates a one-off override
      // slot for the leave date instead, so the recurring slot stays intact.
    }
  }
  if (!batchId || !subject) {
    // Fallback: derive from the original faculty's first subject + first batch
    const originalWithBatches = await db.coachFaculty.findFirst({
      where: { id: proposal.originalFacultyId },
      select: { subjectsJson: true, batchesJson: true },
    })
    subject = parseSubjectsJson(originalWithBatches?.subjectsJson)[0] || "General"
    batchId = parseSubjectsJson(originalWithBatches?.batchesJson)[0] || ""
  }
  if (!batchId) {
    throw new Error("Cannot approve substitution — batchId is required (provide timetableSlotId or set original faculty's batchesJson)")
  }

  // 1. Update the proposal (set substituteFacultyId + status=approved)
  const updated = await db.coachAiTimetableSubstitution.update({
    where: { id: proposalId },
    data: {
      status: "approved",
      approvedAt: new Date(),
      approvedBy: userId,
      substituteFacultyId,
    },
  })

  // 2. Apply the substitution to the timetable (one-off override slot).
  let overrideSlotId: string | null = null
  try {
    const r = await applySubstitutionToTimetable(tenantId, proposalId)
    overrideSlotId = r.overrideSlotId
  } catch (err: any) {
    // Non-fatal — the substitution record + WhatsApp notification can still proceed.
    console.warn("[ai-substitution] applySubstitutionToTimetable failed:", err?.message || err)
  }

  // 3. Create CoachSubstitution row
  const substituteFacultyName = substituteFaculty.name || "Substitute"
  const originalFacultyName = proposal.originalFaculty?.name || "Faculty"
  const date = slotDate
  try {
    const substitution = await createSubstitution(tenantId, {
      leaveRequestId: proposal.leaveRequestId,
      originalFacultyId: proposal.originalFacultyId,
      substituteFacultyId,
      timetableSlotId: proposal.timetableSlotId,
      batchId,
      subject,
      date,
      reason: "AI-proposed substitution approved",
    })
    // Notify students via whatsapp-flows.sendSubstituteNotification
    // (this is called internally by createSubstitution via notifyStudentsOfSubstitute,
    // but we also call it directly here to be explicit per the spec).
    try {
      const { sendSubstituteNotification } = await import("./whatsapp-flows")
      await sendSubstituteNotification(tenantId, batchId, originalFacultyName, substituteFacultyName, date)
    } catch (err) {
      console.error("[ai-substitution] sendSubstituteNotification failed (non-fatal):", err)
    }

    await logEvent({
      tenantId,
      eventType: "coaching_ai_substitution_approved",
      properties: {
        proposalId,
        substitutionId: substitution.id,
        substituteFacultyId,
        batchId,
        overrideSlotId,
      },
    })

    return { proposal: updated, substitutionId: substitution.id, overrideSlotId }
  } catch (err: any) {
    // If createSubstitution fails, keep the proposal approved but log the error
    console.error("[ai-substitution] createSubstitution failed:", err)
    await logEvent({
      tenantId,
      eventType: "coaching_ai_substitution_approval_partial",
      properties: { proposalId, error: err?.message || String(err), overrideSlotId },
    })
    return { proposal: updated, substitutionId: null, error: err?.message, overrideSlotId }
  }
}

// ─── rejectProposal ────────────────────────────────────────────────────────

export async function rejectProposal(tenantId: string, proposalId: string, reason?: string) {
  const proposal = await db.coachAiTimetableSubstitution.findFirst({
    where: { id: proposalId, tenantId },
    select: { id: true, status: true },
  })
  if (!proposal) throw new Error("Proposal not found in this tenant")
  if (proposal.status !== "proposed") throw new Error(`Cannot reject proposal in status "${proposal.status}"`)

  const updated = await db.coachAiTimetableSubstitution.update({
    where: { id: proposalId },
    data: { status: "rejected" },
  })

  await logEvent({
    tenantId,
    eventType: "coaching_ai_substitution_rejected",
    properties: { proposalId, reason },
  })

  return updated
}
