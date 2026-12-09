// src/lib/coaching-erp/timetable-service.ts
//
// Phase 2 — Coaching ERP Operations Core
// Timetable + slot service: CRUD, add slot with clash detection
// (teacher / room / batch / student), update, delete, get by batch / by faculty.
//
// See: backups/COACHING-ERP-20261008/PRD-v1.md §4.5 (Phase 2 lib files)
//      backups/COACHING-ERP-20261008/MASTER-PROMPT.md Step 2.2 (timetable-service)

import { db } from "../db"
import { logEvent } from "../api-helpers"

// ─── Types ──────────────────────────────────────────────────────────────────

export interface CreateTimetableInput {
  batchId: string
  academicYear: string        // "2025-26"
  effectiveFrom: string | Date
  effectiveTo?: string | Date | null
}

export interface SlotInput {
  facultyId?: string | null
  dayOfWeek?: number | null     // 0=Sun ... 6=Sat (null if one-off)
  specificDate?: string | Date | null  // for one-off slots
  startTime: string              // "07:00"
  endTime: string                 // "10:00"
  subject: string
  roomId?: string | null
  topic?: string | null
  slotType?: string               // lecture|lab|test|revision|doubt_session
  override?: boolean              // skip clash detection when true
}

export interface ClashResult {
  type: "teacher" | "room" | "batch" | "student"
  conflictWithSlotId: string
  message: string
}

// ─── Time overlap helpers ───────────────────────────────────────────────────
// 2 time ranges overlap when start1 < end2 AND start2 < end1
function timeOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return aStart < bEnd && bStart < aEnd
}

// Determine if 2 slots fall on the same day (considering one-off vs recurring)
function slotsOnSameDay(slotA: { dayOfWeek: number | null; specificDate: Date | null }, slotB: { dayOfWeek: number | null; specificDate: Date | null }): boolean {
  // Both recurring → compare dayOfWeek
  if (slotA.dayOfWeek !== null && slotA.dayOfWeek !== undefined &&
      slotB.dayOfWeek !== null && slotB.dayOfWeek !== undefined &&
      !slotA.specificDate && !slotB.specificDate) {
    return slotA.dayOfWeek === slotB.dayOfWeek
  }
  // Both one-off → compare specificDate
  if (slotA.specificDate && slotB.specificDate && slotA.dayOfWeek === null && slotB.dayOfWeek === null) {
    const d1 = new Date(slotA.specificDate)
    const d2 = new Date(slotB.specificDate)
    d1.setUTCHours(0, 0, 0, 0)
    d2.setUTCHours(0, 0, 0, 0)
    return d1.getTime() === d2.getTime()
  }
  // One-off vs recurring: one-off date must match the recurring slot's dayOfWeek
  if (slotA.specificDate && slotB.dayOfWeek !== null && slotB.dayOfWeek !== undefined) {
    return new Date(slotA.specificDate).getUTCDay() === slotB.dayOfWeek
  }
  if (slotB.specificDate && slotA.dayOfWeek !== null && slotA.dayOfWeek !== undefined) {
    return new Date(slotB.specificDate).getUTCDay() === slotA.dayOfWeek
  }
  return false
}

// ─── createTimetable ──────────────────────────────────────────────────────────
export async function createTimetable(tenantId: string, input: CreateTimetableInput) {
  const batch = await db.coachingBatch.findFirst({ where: { id: input.batchId, tenantId }, select: { id: true, name: true } })
  if (!batch) throw new Error("Batch not found in this tenant")

  const effectiveFrom = input.effectiveFrom instanceof Date ? input.effectiveFrom : new Date(input.effectiveFrom)
  const effectiveTo = input.effectiveTo ? (input.effectiveTo instanceof Date ? input.effectiveTo : new Date(input.effectiveTo)) : null

  const timetable = await db.coachTimetable.create({
    data: {
      tenantId,
      batchId: input.batchId,
      academicYear: input.academicYear,
      effectiveFrom,
      effectiveTo,
      status: "draft",
    },
  })

  await logEvent({
    tenantId,
    eventType: "coaching_timetable_created",
    properties: { timetableId: timetable.id, batchId: input.batchId, academicYear: input.academicYear },
  })
  return timetable
}

// ─── listTimetables ──────────────────────────────────────────────────────────
export async function listTimetables(tenantId: string, filter: { batchId?: string; status?: string; limit?: number } = {}) {
  const where: any = { tenantId }
  if (filter.batchId) where.batchId = filter.batchId
  if (filter.status) where.status = filter.status
  const limit = Math.min(filter.limit ?? 100, 500)
  const [rows, total] = await Promise.all([
    db.coachTimetable.findMany({
      where,
      include: {
        batch: { select: { id: true, name: true, course: true } },
        _count: { select: { slots: true } },
      },
      orderBy: { createdAt: "desc" },
      take: limit,
    }),
    db.coachTimetable.count({ where }),
  ])
  return { rows, total, limit }
}

// ─── getTimetable ──────────────────────────────────────────────────────────
export async function getTimetable(tenantId: string, id: string) {
  const timetable = await db.coachTimetable.findFirst({
    where: { id, tenantId },
    include: {
      batch: { select: { id: true, name: true, course: true } },
      slots: {
        include: { faculty: { select: { id: true, name: true } } },
        orderBy: { startTime: "asc" },
      },
    },
  })
  return timetable
}

// ─── updateTimetable ──────────────────────────────────────────────────────────
export async function updateTimetable(tenantId: string, id: string, patch: { academicYear?: string; effectiveFrom?: string | Date; effectiveTo?: string | Date | null; status?: string }) {
  const tt = await db.coachTimetable.findFirst({ where: { id, tenantId }, select: { id: true } })
  if (!tt) throw new Error("Timetable not found")
  const data: any = {}
  if (patch.academicYear !== undefined) data.academicYear = patch.academicYear
  if (patch.effectiveFrom !== undefined) data.effectiveFrom = patch.effectiveFrom instanceof Date ? patch.effectiveFrom : new Date(patch.effectiveFrom)
  if (patch.effectiveTo !== undefined) data.effectiveTo = patch.effectiveTo ? (patch.effectiveTo instanceof Date ? patch.effectiveTo : new Date(patch.effectiveTo)) : null
  if (patch.status !== undefined) data.status = patch.status
  return db.coachTimetable.update({ where: { id }, data })
}

// ─── archiveTimetable ──────────────────────────────────────────────────────────
export async function archiveTimetable(tenantId: string, id: string) {
  const tt = await db.coachTimetable.findFirst({ where: { id, tenantId }, select: { id: true, status: true } })
  if (!tt) throw new Error("Timetable not found")
  return db.coachTimetable.update({ where: { id }, data: { status: "archived" } })
}

// ─── detectTimetableClash ──────────────────────────────────────────────────────
// Returns array of clash objects. Checks: teacher clash, room clash, batch
// clash, student clash. Caller is responsible for blocking on clash unless
// `slot.override === true`.
//
// Important: teacher + room clashes are checked across ALL the tenant's slots
// (a teacher can't be in two places at once across different batches).
// Batch clash is checked against slots in the SAME batch (a batch cannot have
// 2 parallel slots). Student clash is checked against slots in OTHER batches
// (a student can't be in two batches' slots at the same time).
export async function detectTimetableClash(
  tenantId: string,
  slot: SlotInput & { id?: string },
  existingSlots: any[],
  currentBatchId?: string | null,
): Promise<ClashResult[]> {
  const clashes: ClashResult[] = []
  const slotDay: { dayOfWeek: number | null; specificDate: Date | null } = {
    dayOfWeek: slot.dayOfWeek !== undefined && slot.dayOfWeek !== null ? slot.dayOfWeek : null,
    specificDate: slot.specificDate ? (slot.specificDate instanceof Date ? slot.specificDate : new Date(slot.specificDate)) : null,
  }

  // For teacher + room clashes, we need to check ALL slots in the tenant
  // (not just existingSlots which are scoped to the same timetable/batch).
  const effectiveBatchId = currentBatchId !== undefined ? currentBatchId : (existingSlots.length > 0 ? existingSlots[0].batchId : null)

  // Fetch all slots in tenant that might overlap (same day)
  // For a one-off new slot, it can clash with:
  //   - other one-off slots on the same specificDate
  //   - recurring slots whose dayOfWeek matches the specificDate's day-of-week
  // For a recurring new slot, it can clash with:
  //   - other recurring slots on the same dayOfWeek
  //   - one-off slots whose specificDate falls on the same day-of-week
  // (For recurring, we can't filter one-off slots by day-of-week in Prisma,
  //  so we also fetch all one-off slots in the time range and post-filter with
  //  slotsOnSameDay. This is a wider query but still bounded by time overlap.)
  const dayFilter: any[] = []
  if (slotDay.specificDate !== null) {
    dayFilter.push({ specificDate: slotDay.specificDate })
    // Include recurring slots whose dayOfWeek matches the specificDate's day-of-week
    dayFilter.push({ dayOfWeek: slotDay.specificDate.getUTCDay() })
  } else if (slotDay.dayOfWeek !== null) {
    dayFilter.push({ dayOfWeek: slotDay.dayOfWeek })
    // Also include one-off slots (any specificDate) — the post-filter
    // slotsOnSameDay will discard those that don't fall on the right day-of-week.
    dayFilter.push({ specificDate: { not: null } })
  }

  let allTenantSlots: any[] = []
  if (dayFilter.length > 0) {
    allTenantSlots = await db.coachTimetableSlot.findMany({
      where: {
        tenantId,
        startTime: { lt: slot.endTime },
        endTime: { gt: slot.startTime },
        OR: dayFilter,
      },
      select: { id: true, batchId: true, facultyId: true, roomId: true, subject: true, startTime: true, endTime: true, dayOfWeek: true, specificDate: true },
    })
  }

  // Pre-fetch student ids for the slot's batch (for student clash detection)
  const slotBatchStudents = effectiveBatchId
    ? await db.coachingStudent.findMany({
        where: { batchId: effectiveBatchId, tenantId, status: "active" },
        select: { id: true },
      })
    : []

  for (const existing of allTenantSlots) {
    // Skip self (when updating)
    if (slot.id && existing.id === slot.id) continue

    // Skip if different day (the OR filter above already restricts, but double-check)
    const existingDay = {
      dayOfWeek: existing.dayOfWeek,
      specificDate: existing.specificDate,
    }
    if (!slotsOnSameDay(slotDay, existingDay)) continue

    // Skip if no time overlap
    if (!timeOverlap(slot.startTime, slot.endTime, existing.startTime, existing.endTime)) continue

    // (a) Teacher clash — same facultyId + same time overlap
    if (slot.facultyId && existing.facultyId && slot.facultyId === existing.facultyId) {
      clashes.push({
        type: "teacher",
        conflictWithSlotId: existing.id,
        message: `Teacher clash: faculty already teaching "${existing.subject}" ${existing.startTime}-${existing.endTime}`,
      })
    }

    // (b) Room clash — same roomId + same time overlap
    if (slot.roomId && existing.roomId && slot.roomId === existing.roomId) {
      clashes.push({
        type: "room",
        conflictWithSlotId: existing.id,
        message: `Room clash: room ${slot.roomId} already booked for "${existing.subject}" ${existing.startTime}-${existing.endTime}`,
      })
    }

    // (c) Batch clash — same batchId + same time overlap (a batch cannot have 2 parallel slots)
    if (effectiveBatchId && existing.batchId === effectiveBatchId) {
      clashes.push({
        type: "batch",
        conflictWithSlotId: existing.id,
        message: `Batch clash: another slot "${existing.subject}" already scheduled ${existing.startTime}-${existing.endTime}`,
      })
    }
  }

  // (d) Student clash — students in this batch are also in another batch's slot at same time
  if (slotBatchStudents.length > 0) {
    const otherBatchSlotsAtSameTime = allTenantSlots.filter(
      (s) => s.batchId !== effectiveBatchId,
    )

    for (const otherSlot of otherBatchSlotsAtSameTime) {
      // Check shared students
      const sharedStudents = await db.coachingStudent.count({
        where: {
          tenantId,
          status: "active",
          id: { in: slotBatchStudents.map((s) => s.id) },
          batchId: otherSlot.batchId,
        },
      })
      if (sharedStudents > 0) {
        clashes.push({
          type: "student",
          conflictWithSlotId: otherSlot.id,
          message: `Student clash: ${sharedStudents} student(s) in this batch are also in another batch's slot at the same time`,
        })
        break // one student clash is enough
      }
    }
  }

  return clashes
}

// ─── addSlot ──────────────────────────────────────────────────────────────────
export async function addSlot(tenantId: string, timetableId: string, slot: SlotInput) {
  const tt = await db.coachTimetable.findFirst({
    where: { id: timetableId, tenantId },
    include: { slots: true },
  })
  if (!tt) throw new Error("Timetable not found in this tenant")
  if (tt.status === "archived") throw new Error("Cannot add slot to archived timetable")

  // Verify faculty if provided
  if (slot.facultyId) {
    const f = await db.coachFaculty.findFirst({ where: { id: slot.facultyId, tenantId }, select: { id: true } })
    if (!f) throw new Error("Faculty not found in this tenant")
  }

  // Run clash detection
  const clashes = await detectTimetableClash(tenantId, slot, tt.slots, tt.batchId)
  if (clashes.length > 0 && !slot.override) {
    throw new Error(`Clash detected: ${clashes.map((c) => c.message).join("; ")}. Pass override=true to save anyway.`)
  }

  const specificDate = slot.specificDate ? (slot.specificDate instanceof Date ? slot.specificDate : new Date(slot.specificDate)) : null
  const dayOfWeek = slot.dayOfWeek !== undefined && slot.dayOfWeek !== null ? slot.dayOfWeek : null

  if (dayOfWeek === null && !specificDate) {
    throw new Error("Slot must have either dayOfWeek (recurring) or specificDate (one-off)")
  }

  const newSlot = await db.coachTimetableSlot.create({
    data: {
      tenantId,
      timetableId,
      batchId: tt.batchId,
      facultyId: slot.facultyId ?? null,
      dayOfWeek,
      specificDate,
      startTime: slot.startTime,
      endTime: slot.endTime,
      subject: slot.subject,
      roomId: slot.roomId ?? null,
      topic: slot.topic ?? null,
      slotType: slot.slotType || "lecture",
    },
  })

  await logEvent({
    tenantId,
    eventType: "coaching_timetable_slot_added",
    properties: {
      timetableId,
      slotId: newSlot.id,
      subject: slot.subject,
      startTime: slot.startTime,
      endTime: slot.endTime,
      clashesDetected: clashes.length,
      overridden: !!slot.override,
    },
  })

  return { slot: newSlot, clashes }
}

// ─── updateSlot ────────────────────────────────────────────────────────────
export async function updateSlot(tenantId: string, slotId: string, patch: Partial<SlotInput>) {
  const slot = await db.coachTimetableSlot.findFirst({
    where: { id: slotId, tenantId },
    include: { timetable: { select: { id: true, batchId: true, status: true } } },
  })
  if (!slot) throw new Error("Slot not found in this tenant")
  if (slot.timetable.status === "archived") throw new Error("Cannot update slot in archived timetable")

  // Build the new slot input for clash detection (combine current + patch)
  const newSlotInput: SlotInput & { id?: string } = {
    facultyId: patch.facultyId !== undefined ? patch.facultyId : slot.facultyId,
    dayOfWeek: patch.dayOfWeek !== undefined ? patch.dayOfWeek : slot.dayOfWeek,
    specificDate: patch.specificDate !== undefined ? patch.specificDate : slot.specificDate,
    startTime: patch.startTime !== undefined ? patch.startTime : slot.startTime,
    endTime: patch.endTime !== undefined ? patch.endTime : slot.endTime,
    subject: patch.subject !== undefined ? patch.subject : slot.subject,
    roomId: patch.roomId !== undefined ? patch.roomId : slot.roomId,
    slotType: patch.slotType !== undefined ? patch.slotType : slot.slotType,
    override: patch.override,
  }
  newSlotInput.id = slotId

  // Fetch siblings for clash detection
  const siblings = await db.coachTimetableSlot.findMany({
    where: { timetableId: slot.timetableId, id: { not: slotId } },
  })
  const clashes = await detectTimetableClash(tenantId, newSlotInput, siblings, slot.batchId)
  if (clashes.length > 0 && !patch.override) {
    throw new Error(`Clash detected on update: ${clashes.map((c) => c.message).join("; ")}. Pass override=true to save anyway.`)
  }

  const data: any = {}
  if (patch.facultyId !== undefined) data.facultyId = patch.facultyId
  if (patch.dayOfWeek !== undefined) data.dayOfWeek = patch.dayOfWeek
  if (patch.specificDate !== undefined) data.specificDate = patch.specificDate ? (patch.specificDate instanceof Date ? patch.specificDate : new Date(patch.specificDate)) : null
  if (patch.startTime !== undefined) data.startTime = patch.startTime
  if (patch.endTime !== undefined) data.endTime = patch.endTime
  if (patch.subject !== undefined) data.subject = patch.subject
  if (patch.roomId !== undefined) data.roomId = patch.roomId
  if (patch.topic !== undefined) data.topic = patch.topic
  if (patch.slotType !== undefined) data.slotType = patch.slotType

  return { slot: await db.coachTimetableSlot.update({ where: { id: slotId }, data }), clashes }
}

// ─── deleteSlot ────────────────────────────────────────────────────────────
export async function deleteSlot(tenantId: string, slotId: string) {
  const slot = await db.coachTimetableSlot.findFirst({ where: { id: slotId, tenantId }, select: { id: true, timetableId: true } })
  if (!slot) throw new Error("Slot not found in this tenant")
  await db.coachTimetableSlot.delete({ where: { id: slotId } })
  return { deleted: true }
}

// ─── listSlots ────────────────────────────────────────────────────────────
export async function listSlots(tenantId: string, timetableId: string) {
  return db.coachTimetableSlot.findMany({
    where: { tenantId, timetableId },
    include: { faculty: { select: { id: true, name: true } } },
    orderBy: [{ dayOfWeek: "asc" }, { startTime: "asc" }],
  })
}

// ─── clashCheck (preview, no save) ────────────────────────────────────────────
export async function clashCheck(tenantId: string, slotId: string) {
  const slot = await db.coachTimetableSlot.findFirst({
    where: { id: slotId, tenantId },
    include: { timetable: { select: { id: true, batchId: true } } },
  })
  if (!slot) throw new Error("Slot not found")
  const siblings = await db.coachTimetableSlot.findMany({
    where: { timetableId: slot.timetableId, id: { not: slotId } },
  })
  const clashes = await detectTimetableClash(
    tenantId,
    {
      id: slot.id,
      facultyId: slot.facultyId,
      dayOfWeek: slot.dayOfWeek,
      specificDate: slot.specificDate,
      startTime: slot.startTime,
      endTime: slot.endTime,
      subject: slot.subject,
      roomId: slot.roomId,
    },
    siblings,
    slot.batchId,
  )
  return { clashes, canSave: clashes.length === 0 }
}

// ─── getTimetableByBatch ────────────────────────────────────────────────────
export async function getTimetableByBatch(tenantId: string, batchId: string, weekStart?: string | Date) {
  const where: any = { tenantId, batchId, status: { in: ["draft", "active"] } }
  const timetables = await db.coachTimetable.findMany({
    where,
    include: {
      slots: {
        include: { faculty: { select: { id: true, name: true } } },
        orderBy: [{ dayOfWeek: "asc" }, { startTime: "asc" }],
      },
    },
    orderBy: { effectiveFrom: "desc" },
  })

  // If weekStart given, filter one-off slots to that week
  if (weekStart) {
    const ws = weekStart instanceof Date ? weekStart : new Date(weekStart)
    ws.setUTCHours(0, 0, 0, 0)
    const we = new Date(ws)
    we.setUTCDate(we.getUTCDate() + 7)
    for (const tt of timetables) {
      // @ts-ignore — filter one-off slots to this week
      tt.slots = tt.slots.filter((s: any) => {
        if (s.dayOfWeek !== null && s.specificDate === null) return true // recurring slots always included
        if (s.specificDate) {
          return new Date(s.specificDate) >= ws && new Date(s.specificDate) < we
        }
        return true
      })
    }
  }
  return timetables
}

// ─── getTimetableByFaculty ──────────────────────────────────────────────────
export async function getTimetableByFaculty(tenantId: string, facultyId: string, weekStart?: string | Date) {
  const where: any = { tenantId, facultyId }
  if (weekStart) {
    const ws = weekStart instanceof Date ? weekStart : new Date(weekStart)
    ws.setUTCHours(0, 0, 0, 0)
    const we = new Date(ws)
    we.setUTCDate(we.getUTCDate() + 7)
    where.OR = [
      { dayOfWeek: { not: null }, specificDate: null },
      { specificDate: { gte: ws, lt: we } },
    ]
  }
  return db.coachTimetableSlot.findMany({
    where,
    include: {
      timetable: { select: { id: true, academicYear: true, status: true, batch: { select: { id: true, name: true, course: true } } } },
    },
    orderBy: [{ dayOfWeek: "asc" }, { startTime: "asc" }],
  })
}
