// src/lib/coaching-erp/admission-service.ts
//
// Phase 2 — Coaching ERP Operations Core
// Admission service: create, list, advance status (initiated → documents_pending
// → fee_pending → enrolled), enroll (creates CoachingStudent + first fee record
// + applies scholarship if any), transfer batch.
//
// See: backups/COACHING-ERP-20261008/PRD-v1.md §4.5 (Phase 2 lib files)
//      backups/COACHING-ERP-20261008/MASTER-PROMPT.md Step 2.2 (admission-service)

import { db } from "../db"
import { logEvent } from "../api-helpers"

// ─── Types ──────────────────────────────────────────────────────────────────

export interface CreateAdmissionInput {
  leadId?: string | null
  branchId?: string | null
  batchId?: string | null
  proposedStartDate: string | Date
  feeQuoted: number
  scholarshipPercent?: number
  finalFee: number
  documentsJson?: any | null
}

export interface ListAdmissionFilter {
  status?: string
  branchId?: string
  batchId?: string
  leadId?: string
  limit?: number
  offset?: number
}

export const ADMISSION_STATUS_ORDER = ["initiated", "documents_pending", "fee_pending", "enrolled"] as const

// ─── createAdmission ────────────────────────────────────────────────────────
export async function createAdmission(tenantId: string, input: CreateAdmissionInput) {
  // Validate branch / batch / lead if provided
  if (input.branchId) {
    const b = await db.coachBranch.findFirst({ where: { id: input.branchId, tenantId }, select: { id: true } })
    if (!b) throw new Error("Branch not found in this tenant")
  }
  if (input.batchId) {
    const b = await db.coachingBatch.findFirst({ where: { id: input.batchId, tenantId }, select: { id: true, name: true } })
    if (!b) throw new Error("Batch not found in this tenant")
  }
  if (input.leadId) {
    const l = await db.coachLead.findFirst({ where: { id: input.leadId, tenantId }, select: { id: true, name: true, phone: true } })
    if (!l) throw new Error("Lead not found in this tenant")
  }

  const proposedStartDate = input.proposedStartDate instanceof Date ? input.proposedStartDate : new Date(input.proposedStartDate)

  const admission = await db.coachAdmission.create({
    data: {
      tenantId,
      leadId: input.leadId ?? null,
      branchId: input.branchId ?? null,
      batchId: input.batchId ?? null,
      proposedStartDate,
      feeQuoted: input.feeQuoted,
      scholarshipPercent: input.scholarshipPercent ?? 0,
      finalFee: input.finalFee,
      documentsJson: input.documentsJson ? (typeof input.documentsJson === "string" ? input.documentsJson : JSON.stringify(input.documentsJson)) : null,
      status: "initiated",
    },
  })

  await logEvent({
    tenantId,
    eventType: "coaching_admission_created",
    properties: { admissionId: admission.id, leadId: input.leadId || null, feeQuoted: input.feeQuoted },
  })
  return admission
}

// ─── listAdmissions ──────────────────────────────────────────────────────────
export async function listAdmissions(tenantId: string, filter: ListAdmissionFilter = {}) {
  const where: any = { tenantId }
  if (filter.status) where.status = filter.status
  if (filter.branchId) where.branchId = filter.branchId
  if (filter.batchId) where.batchId = filter.batchId
  if (filter.leadId) where.leadId = filter.leadId
  const limit = Math.min(filter.limit ?? 100, 500)
  const offset = filter.offset ?? 0
  const [rows, total] = await Promise.all([
    db.coachAdmission.findMany({
      where,
      include: {
        lead: { select: { id: true, name: true, phone: true, courseInterest: true } },
      },
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
    }),
    db.coachAdmission.count({ where }),
  ])
  return { rows, total, limit, offset }
}

// ─── getAdmission ──────────────────────────────────────────────────────────
export async function getAdmission(tenantId: string, id: string) {
  const admission = await db.coachAdmission.findFirst({
    where: { id, tenantId },
    include: {
      lead: { select: { id: true, name: true, phone: true, email: true, courseInterest: true, source: true } },
    },
  })
  if (!admission) return null
  // Hydrate student via studentId scalar (CoachAdmission has no `student` relation)
  let student: { id: string; name: string; phone: string; parentPhone: string | null } | null = null
  if (admission.studentId) {
    student = await db.coachingStudent.findFirst({
      where: { id: admission.studentId, tenantId },
      select: { id: true, name: true, phone: true, parentPhone: true },
    })
  }
  return {
    ...admission,
    student,
    documentsParsed: admission.documentsJson ? JSON.parse(admission.documentsJson) : [],
    transferHistoryParsed: admission.transferHistoryJson ? JSON.parse(admission.transferHistoryJson) : [],
  }
}

// ─── advanceAdmissionStatus ──────────────────────────────────────────────────
export async function advanceAdmissionStatus(tenantId: string, id: string, newStatus: string, documentsJson?: any) {
  const admission = await db.coachAdmission.findFirst({ where: { id, tenantId }, select: { id: true, status: true } })
  if (!admission) throw new Error("Admission not found")

  const currentIdx = ADMISSION_STATUS_ORDER.indexOf(admission.status as any)
  const newIdx = ADMISSION_STATUS_ORDER.indexOf(newStatus as any)
  if (newIdx === -1) throw new Error(`Invalid status: ${newStatus}`)
  if (admission.status === "enrolled") throw new Error("Admission is already enrolled — cannot advance further")
  if (admission.status === "cancelled") throw new Error("Admission was cancelled — cannot advance")
  if (newIdx <= currentIdx) throw new Error(`Cannot move status backward from "${admission.status}" to "${newStatus}"`)

  const data: any = { status: newStatus }
  if (documentsJson !== undefined) {
    data.documentsJson = documentsJson ? (typeof documentsJson === "string" ? documentsJson : JSON.stringify(documentsJson)) : null
  }
  const updated = await db.coachAdmission.update({ where: { id }, data })

  await logEvent({
    tenantId,
    eventType: "coaching_admission_status_advanced",
    properties: { admissionId: id, from: admission.status, to: newStatus },
  })
  return updated
}

// ─── enrollAdmission ────────────────────────────────────────────────────────
// Creates CoachingStudent + CoachingFeeRecord for first installment
// (amount=finalFee, status="pending", dueDate=proposedStartDate). If
// scholarshipPercent > 0, creates CoachScholarship + applies to fee record via
// fee-extension-service.applyScholarship. Links admission.studentId = newStudent.id;
// admission.status → enrolled.
export async function enrollAdmission(tenantId: string, id: string) {
  const admission = await db.coachAdmission.findFirst({
    where: { id, tenantId },
    include: {
      lead: { select: { id: true, name: true, phone: true, email: true, courseInterest: true } },
    },
  })
  if (!admission) throw new Error("Admission not found")
  if (admission.status === "enrolled") throw new Error("Admission is already enrolled")
  if (admission.status === "cancelled") throw new Error("Admission was cancelled — cannot enroll")
  if (admission.status !== "fee_pending") {
    // Auto-advance to fee_pending first
    throw new Error(`Admission must be in 'fee_pending' status to enroll (currently "${admission.status}"). Advance status first.`)
  }

  // Lookup batch for course name if batchId is set
  let batchCourse: string | null = null
  if (admission.batchId) {
    const b = await db.coachingBatch.findFirst({ where: { id: admission.batchId, tenantId }, select: { course: true } })
    batchCourse = b?.course || null
  }

  const studentName = admission.lead?.name || "New Student"
  const studentPhone = admission.lead?.phone || ""
  const studentEmail = admission.lead?.email || null
  const courseName = batchCourse || admission.lead?.courseInterest || null

  const result = await db.$transaction(async (tx) => {
    // 1. Create the student
    const student = await tx.coachingStudent.create({
      data: {
        tenantId,
        name: studentName,
        phone: studentPhone,
        email: studentEmail,
        parentName: null,
        parentPhone: null,
        courseName,
        batchId: admission.batchId ?? null,
        branchId: admission.branchId ?? null,
        enrollmentDate: new Date(),
        status: "active",
        totalFees: admission.finalFee,
        feesPaid: 0,
      },
    })

    // 2. Create the first fee record (pending)
    const feeRecord = await tx.coachingFeeRecord.create({
      data: {
        tenantId,
        studentId: student.id,
        amount: admission.finalFee,
        paymentDate: new Date(),
        paymentMode: "upi",
        installmentNumber: 1,
        status: "pending",
        dueDate: admission.proposedStartDate,
        notes: `First installment for admission ${admission.id}`,
      },
    })

    // 3. If scholarship > 0, create CoachScholarship + apply to fee record
    let scholarshipId: string | null = null
    if (admission.scholarshipPercent > 0) {
      const scholarship = await tx.coachScholarship.create({
        data: {
          tenantId,
          studentId: student.id,
          type: "merit",
          percentage: admission.scholarshipPercent,
          validFrom: new Date(),
          validTo: null,
          status: "active",
          notes: `Admission scholarship (${admission.scholarshipPercent}%) for admission ${admission.id}`,
        },
      })
      scholarshipId = scholarship.id
      // Apply scholarship to the fee record
      const scholarshipAmount = Math.round(admission.finalFee * (admission.scholarshipPercent / 100) * 100) / 100
      await tx.coachingFeeRecord.update({
        where: { id: feeRecord.id },
        data: {
          scholarshipId: scholarship.id,
          scholarshipAmount,
        },
      })
    }

    // 4. Link admission.studentId + advance status to enrolled
    const updatedAdmission = await tx.coachAdmission.update({
      where: { id: admission.id },
      data: {
        studentId: student.id,
        status: "enrolled",
      },
    })

    return { student, feeRecord, scholarshipId, updatedAdmission }
  })

  await logEvent({
    tenantId,
    eventType: "coaching_admission_enrolled",
    properties: {
      admissionId: id,
      studentId: result.student.id,
      feeRecordId: result.feeRecord.id,
      scholarshipId: result.scholarshipId,
      finalFee: admission.finalFee,
    },
  })

  return result
}

// ─── transferBatch ──────────────────────────────────────────────────────────
// Update CoachingStudent.batchId + push to admission.transferHistoryJson +
// auto-adjust fee if new batch's fee differs (MASTER-PROMPT Step 2.2.5 line 483).
//
// Phase 2 limitation: CoachingFeeStructure model doesn't exist yet, so we use
// the admission.finalFee of the most-recent enrolled admission for the student
// as the fee baseline. For the new batch, we look up another enrolled student
// in that batch (via CoachAdmission) to derive the expected fee. If no
// comparison data is available, we just log + leave the fee unchanged.
// TODO: Phase 5+ will use CoachFeeStructure model for proper fee lookup per batch.
export async function transferBatch(tenantId: string, admissionId: string, newBatchId: string, reason: string) {
  const admission = await db.coachAdmission.findFirst({
    where: { id: admissionId, tenantId },
    select: { id: true, studentId: true, transferHistoryJson: true, finalFee: true },
  })
  if (!admission) throw new Error("Admission not found")
  if (!admission.studentId) throw new Error("Admission has not been enrolled — cannot transfer batch")

  // Fetch the student by studentId scalar (CoachAdmission has no `student` relation)
  const student = await db.coachingStudent.findFirst({
    where: { id: admission.studentId, tenantId },
    select: { id: true, name: true, batchId: true },
  })
  if (!student) throw new Error("Linked student not found")

  const newBatch = await db.coachingBatch.findFirst({ where: { id: newBatchId, tenantId }, select: { id: true, name: true, course: true } })
  if (!newBatch) throw new Error("Target batch not found in this tenant")

  const prevBatchId = student.batchId

  // Build transfer history (append). We'll add the fee-adjustment entry after
  // computing the delta below.
  const prevHistory: any[] = admission.transferHistoryJson ? JSON.parse(admission.transferHistoryJson) : []
  const transferEntry: any = {
    fromBatchId: prevBatchId,
    toBatchId: newBatchId,
    date: new Date().toISOString(),
    reason,
  }

  // ─── Fee auto-adjustment (MASTER-PROMPT Step 2.2.5 line 483) ───────────────
  // The original fee baseline is this admission's finalFee. For the new batch's
  // expected fee, look up any other enrolled admission in the new batch — if
  // one exists, use its finalFee as the comparison baseline. If no comparison
  // data is available, we skip the fee adjustment (just log it).
  // The original fee's installmentNumber is read from the latest CoachingFeeRecord
  // for the student (CoachAdmission itself has no installmentNumber field).
  // TODO: Phase 5+ will use CoachFeeStructure model for proper fee lookup per batch.
  let feeAdjustment: { feeRecordId: string; delta: number; kind: "topup" | "credit" } | null = null
  try {
    const originalFee = admission.finalFee ?? 0
    const newBatchAdmission = await db.coachAdmission.findFirst({
      where: { batchId: newBatchId, tenantId, status: "enrolled" },
      orderBy: { createdAt: "desc" },
      select: { finalFee: true },
    })
    if (newBatchAdmission && typeof newBatchAdmission.finalFee === "number") {
      const newFee = newBatchAdmission.finalFee
      const delta = Math.round((newFee - originalFee) * 100) / 100
      // Look up the original fee record to get its installmentNumber for the +1 bump.
      const originalFeeRecord = await db.coachingFeeRecord.findFirst({
        where: { studentId: student.id, tenantId },
        orderBy: { createdAt: "desc" },
        select: { id: true, installmentNumber: true, status: true },
      })
      const nextInstallmentNumber = (originalFeeRecord?.installmentNumber || 1) + 1
      if (delta > 0) {
        // New batch is more expensive → create a pending top-up fee record.
        const newFeeRecord = await db.coachingFeeRecord.create({
          data: {
            tenantId,
            studentId: student.id,
            amount: delta,
            paymentDate: new Date(),
            paymentMode: "upi",
            installmentNumber: nextInstallmentNumber,
            status: "pending",
            dueDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
            notes: "Fee adjustment after batch transfer (top-up for higher-fee batch)",
          },
        })
        feeAdjustment = { feeRecordId: newFeeRecord.id, delta, kind: "topup" }
      } else if (delta < 0) {
        // New batch is cheaper → create a credit-note fee record (negative amount,
        // status=paid, paymentMode=adjustment). Link via refundOf to the
        // original fee record.
        const creditAmount = -Math.abs(delta)
        const newFeeRecord = await db.coachingFeeRecord.create({
          data: {
            tenantId,
            studentId: student.id,
            amount: creditAmount,
            paymentDate: new Date(),
            paymentMode: "adjustment",
            installmentNumber: nextInstallmentNumber,
            status: "paid",
            notes: "Fee credit after batch transfer to lower-fee batch",
            refundOf: originalFeeRecord?.id || null,
          },
        })
        feeAdjustment = { feeRecordId: newFeeRecord.id, delta: creditAmount, kind: "credit" }
      }
      // delta === 0 → no adjustment needed.
    }
  } catch (err: any) {
    // Non-fatal — transfer should still succeed even if fee adjustment fails.
    console.warn("[admission-service] fee auto-adjustment failed:", err?.message || err)
  }

  if (feeAdjustment) {
    transferEntry.feeAdjustment = feeAdjustment
  }
  prevHistory.push(transferEntry)

  const [updatedStudent] = await Promise.all([
    db.coachingStudent.update({
      where: { id: student.id },
      data: { batchId: newBatchId, courseName: newBatch.course || student.name },
    }),
    db.coachAdmission.update({
      where: { id: admissionId },
      data: {
        batchId: newBatchId,
        transferHistoryJson: JSON.stringify(prevHistory),
      },
    }),
  ])

  await logEvent({
    tenantId,
    eventType: "coaching_admission_batch_transferred",
    properties: {
      admissionId,
      studentId: student.id,
      fromBatchId: prevBatchId,
      toBatchId: newBatchId,
      reason,
      feeAdjustment,
    },
  })

  return {
    student: updatedStudent,
    transferHistory: prevHistory,
    feeAdjustment,
  }
}
