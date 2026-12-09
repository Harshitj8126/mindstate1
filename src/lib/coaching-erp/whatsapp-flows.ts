// src/lib/coaching-erp/whatsapp-flows.ts
//
// Phase 2 — Coaching ERP Operations Core
// WhatsApp flow functions: fee reminders, attendance alerts, escalations,
// result published, substitute notification, OTP (Phase 3 stub).
//
// All functions:
//   - import sendTemplateMessage from "../whatsapp-service"
//   - Wrap in try/catch — never throw on WhatsApp failure (just log + return success=false)
//   - Create an AiActionProposal row for audit (proposalType based on type)
//   - Return { success, dev, messageId?, error? }
//
// See: backups/COACHING-ERP-20261008/PRD-v1.md §4.5 (Phase 2 lib files)
//      backups/COACHING-ERP-20261008/MASTER-PROMPT.md Step 2.2 (whatsapp-flows)

import { db } from "../db"
import { sendTemplateMessage } from "../whatsapp-service"

export interface WhatsAppFlowResult {
  success: boolean
  dev: boolean
  messageId?: string
  error?: string
  proposalId?: string
}

// ─── createProposal (helper) ──────────────────────────────────────────────────
async function createProposal(
  tenantId: string,
  roleId: string,
  proposalType: string,
  title: string,
  description: string,
  actionData: any,
  priority: string = "medium",
  behaviorMode: string = "automated",
): Promise<string> {
  const proposal = await db.aiActionProposal.create({
    data: {
      tenantId,
      roleId,
      proposalType,
      title,
      description,
      actionData: JSON.stringify(actionData),
      status: "pending",
      autonomyTier: 1,
      behaviorMode,
      priority,
    },
  })
  return proposal.id
}

// ─── sendFeeReminder ──────────────────────────────────────────────────────────
// stage = "T-0" (due today) | "T+3" (3 days overdue) | "T+7" (7 days overdue + late fee).
// Sends WhatsApp template "coaching_fee_reminder" with:
//   [parentName, studentName, amount, dueDate, razorpayLink]
export async function sendFeeReminder(
  tenantId: string,
  feeId: string,
  stage: "T-0" | "T+3" | "T+7",
): Promise<WhatsAppFlowResult> {
  try {
    const fee = await db.coachingFeeRecord.findFirst({
      where: { id: feeId, tenantId },
      include: { student: { select: { id: true, name: true, parentName: true, parentPhone: true, phone: true } } },
    })
    if (!fee) return { success: false, dev: false, error: "Fee not found" }
    if (!fee.student) return { success: false, dev: false, error: "Student not found" }

    const phone = fee.student.parentPhone || fee.student.phone
    if (!phone) return { success: false, dev: false, error: "No parent/student phone" }

    const amount = (fee.amount || 0) + (fee.lateFeeAmount || 0)
    const dueDate = (fee.dueDate || new Date()).toLocaleDateString("en-IN")
    const razorpayLink = fee.invoiceId ? `Link in app (invoice ${fee.invoiceId})` : "N/A"
    const parentName = fee.student.parentName || "Parent"

    // Create audit proposal FIRST (so it's logged even if WhatsApp fails)
    const proposalId = await createProposal(
      tenantId,
      "R6",
      "reminder",
      `Fee reminder ${stage} — ${fee.student.name} — ₹${amount}`,
      `Send fee reminder to ${parentName} for ${fee.student.name}. Stage: ${stage}. Amount: ₹${amount}. Due: ${dueDate}.`,
      {
        feeId,
        studentId: fee.student.id,
        stage,
        amount,
        dueDate,
        templateName: "coaching_fee_reminder",
        channel: "whatsapp",
      },
      stage === "T+7" ? "high" : "medium",
      "automated",
    )

    // Dispatch WhatsApp (best-effort, never throws)
    try {
      const result = await sendTemplateMessage(phone, "coaching_fee_reminder", [
        parentName,
        fee.student.name,
        `₹${amount}`,
        dueDate,
        razorpayLink,
      ])
      // Update proposal with execution result
      await db.aiActionProposal.update({
        where: { id: proposalId },
        data: {
          status: "executed",
          executedAt: new Date(),
          result: JSON.stringify(result),
        },
      })
      return {
        success: result.success,
        dev: !!(result as any).dev,
        messageId: result.messageId,
        error: result.error,
        proposalId,
      }
    } catch (waErr: any) {
      console.error("[whatsapp-flows] sendFeeReminder dispatch failed:", waErr)
      return { success: false, dev: false, error: waErr?.message || String(waErr), proposalId }
    }
  } catch (err: any) {
    console.error("[whatsapp-flows] sendFeeReminder failed:", err)
    return { success: false, dev: false, error: err?.message || String(err) }
  }
}

// ─── sendAttendanceAlert ──────────────────────────────────────────────────────
// Per WHATSAPP-TEMPLATES.md + MASTER-PROMPT Step 2.8 line 609, the
// `coaching_attendance_alert` template requires 4 vars in this exact order:
//   {parentName}, {studentName}, {batchName}, {date}
export async function sendAttendanceAlert(tenantId: string, attendanceId: string): Promise<WhatsAppFlowResult> {
  try {
    const att = await db.coachingAttendance.findFirst({
      where: { id: attendanceId, tenantId },
      include: { student: { select: { id: true, name: true, parentName: true, parentPhone: true, phone: true, batchId: true } } },
    })
    if (!att) return { success: false, dev: false, error: "Attendance not found" }
    if (!att.student) return { success: false, dev: false, error: "Student not found" }
    if (att.status !== "absent") return { success: false, dev: false, error: "Not absent — no alert" }

    // Fetch the batch name for the 4th template var (batchName). att.batchId is
    // nullable, so we fall back to the student's batchId if missing, then to
    // "(unknown batch)" if neither is set.
    let batchName = "(unknown batch)"
    const batchIdForName = att.batchId || att.student.batchId || null
    if (batchIdForName) {
      const batch = await db.coachingBatch.findFirst({
        where: { id: batchIdForName, tenantId },
        select: { name: true },
      })
      if (batch?.name) batchName = batch.name
    }

    const phone = att.student.parentPhone || att.student.phone
    const parentName = att.student.parentName || "Parent"
    const dateStr = att.date.toLocaleDateString("en-IN")

    const proposalId = await createProposal(
      tenantId,
      "R3",
      "followup",
      `Attendance alert — ${att.student.name} absent on ${dateStr}`,
      `Notify ${parentName} that ${att.student.name} was absent on ${dateStr} (batch: ${batchName}).`,
      {
        attendanceId,
        studentId: att.student.id,
        batchId: batchIdForName,
        batchName,
        date: att.date.toISOString(),
        templateName: "coaching_attendance_alert",
        channel: "whatsapp",
      },
      "medium",
      "automated",
    )

    try {
      const result = await sendTemplateMessage(phone || "", "coaching_attendance_alert", [
        parentName,
        att.student.name,
        batchName,
        dateStr,
      ])
      await db.aiActionProposal.update({
        where: { id: proposalId },
        data: { status: "executed", executedAt: new Date(), result: JSON.stringify(result) },
      })
      return { success: result.success, dev: !!(result as any).dev, messageId: result.messageId, error: result.error, proposalId }
    } catch (waErr: any) {
      console.error("[whatsapp-flows] sendAttendanceAlert dispatch failed:", waErr)
      return { success: false, dev: false, error: waErr?.message, proposalId }
    }
  } catch (err: any) {
    console.error("[whatsapp-flows] sendAttendanceAlert failed:", err)
    return { success: false, dev: false, error: err?.message }
  }
}

// ─── send3DayEscalation ──────────────────────────────────────────────────────
export async function send3DayEscalation(tenantId: string, studentId: string): Promise<WhatsAppFlowResult> {
  try {
    const student = await db.coachingStudent.findFirst({
      where: { id: studentId, tenantId },
      select: { id: true, name: true, parentName: true, parentPhone: true, phone: true },
    })
    if (!student) return { success: false, dev: false, error: "Student not found" }
    const phone = student.parentPhone || student.phone
    const parentName = student.parentName || "Parent"

    const proposalId = await createProposal(
      tenantId,
      "R3",
      "followup",
      `3-day absence escalation — ${student.name}`,
      `${student.name} has been absent for 3 consecutive days. Escalate to parent ${parentName}.`,
      {
        studentId,
        studentName: student.name,
        consecutiveAbsentDays: 3,
        templateName: "coaching_attendance_alert_3day",
        channel: "whatsapp",
      },
      "high",
      "predictive",
    )

    try {
      const result = await sendTemplateMessage(phone || "", "coaching_attendance_alert_3day", [
        parentName,
        student.name,
        "3",
      ])
      await db.aiActionProposal.update({
        where: { id: proposalId },
        data: { status: "executed", executedAt: new Date(), result: JSON.stringify(result) },
      })
      return { success: result.success, dev: !!(result as any).dev, messageId: result.messageId, error: result.error, proposalId }
    } catch (waErr: any) {
      return { success: false, dev: false, error: waErr?.message, proposalId }
    }
  } catch (err: any) {
    return { success: false, dev: false, error: err?.message }
  }
}

// ─── send5DayEscalation ──────────────────────────────────────────────────────
export async function send5DayEscalation(tenantId: string, studentId: string): Promise<WhatsAppFlowResult> {
  try {
    const student = await db.coachingStudent.findFirst({
      where: { id: studentId, tenantId },
      select: { id: true, name: true, parentName: true, parentPhone: true, phone: true },
    })
    if (!student) return { success: false, dev: false, error: "Student not found" }
    const phone = student.parentPhone || student.phone
    const parentName = student.parentName || "Parent"

    const proposalId = await createProposal(
      tenantId,
      "R3",
      "followup",
      `5-day absence — owner escalation — ${student.name}`,
      `${student.name} has been absent for 5 consecutive days. Owner attention required.`,
      {
        studentId,
        studentName: student.name,
        consecutiveAbsentDays: 5,
        escalationLevel: "owner",
      },
      "urgent",
      "predictive",
    )

    try {
      const result = await sendTemplateMessage(phone || "", "coaching_attendance_alert_5day", [
        parentName,
        student.name,
        "5",
      ])
      await db.aiActionProposal.update({
        where: { id: proposalId },
        data: { status: "executed", executedAt: new Date(), result: JSON.stringify(result) },
      })
      return { success: result.success, dev: !!(result as any).dev, messageId: result.messageId, error: result.error, proposalId }
    } catch (waErr: any) {
      return { success: false, dev: false, error: waErr?.message, proposalId }
    }
  } catch (err: any) {
    return { success: false, dev: false, error: err?.message }
  }
}

// ─── sendResultPublished ──────────────────────────────────────────────────────
export async function sendResultPublished(tenantId: string, reportCardId: string): Promise<WhatsAppFlowResult> {
  try {
    const rc = await db.coachReportCard.findFirst({
      where: { id: reportCardId, tenantId },
      include: { student: { select: { id: true, name: true, parentName: true, parentPhone: true, phone: true } } },
    })
    if (!rc) return { success: false, dev: false, error: "Report card not found" }
    if (!rc.student) return { success: false, dev: false, error: "Student not found" }

    const phone = rc.student.parentPhone || rc.student.phone
    const parentName = rc.student.parentName || "Parent"

    const proposalId = await createProposal(
      tenantId,
      "R5",
      "recommendation",
      `Result published — ${rc.student.name} — ${rc.academicYear} ${rc.term}`,
      `Notify ${parentName} that ${rc.student.name}'s ${rc.term} result is published. Total: ${rc.totalMarks}/${rc.totalMaxMarks}.`,
      {
        reportCardId,
        studentId: rc.student.id,
        academicYear: rc.academicYear,
        term: rc.term,
        templateName: "coaching_result_published",
        channel: "whatsapp",
      },
      "medium",
      "automated",
    )

    try {
      const result = await sendTemplateMessage(phone || "", "coaching_result_published", [
        parentName,
        rc.student.name,
        `${rc.totalMarks}`,
      ])
      await db.aiActionProposal.update({
        where: { id: proposalId },
        data: { status: "executed", executedAt: new Date(), result: JSON.stringify(result) },
      })
      return { success: result.success, dev: !!(result as any).dev, messageId: result.messageId, error: result.error, proposalId }
    } catch (waErr: any) {
      return { success: false, dev: false, error: waErr?.message, proposalId }
    }
  } catch (err: any) {
    return { success: false, dev: false, error: err?.message }
  }
}

// ─── sendOtp (Phase 3 stub) ───────────────────────────────────────────────────
export async function sendOtp(tenantId: string, parentPhone: string, otpCode: string): Promise<WhatsAppFlowResult> {
  // Phase 3 — for Phase 2 just log + create proposal (no WhatsApp dispatch yet)
  try {
    const proposalId = await createProposal(
      tenantId,
      "R1",
      "reminder",
      `OTP requested for ${parentPhone}`,
      `Phase 2 stub: OTP ${otpCode} requested for parent phone ${parentPhone}. Phase 3 will dispatch WhatsApp OTP template.`,
      {
        parentPhone,
        otpCode,
        channel: "whatsapp",
        templateName: "coaching_parent_otp",
      },
      "high",
      "automated",
    )

    console.log(`[whatsapp-flows][Phase 2 stub] OTP for ${parentPhone}: ${otpCode}`)
    return { success: true, dev: true, proposalId }
  } catch (err: any) {
    return { success: false, dev: false, error: err?.message }
  }
}

// ─── sendSubstituteNotification ───────────────────────────────────────────────
// Notify all students in the batch that there will be a substitute faculty.
export async function sendSubstituteNotification(
  tenantId: string,
  batchId: string,
  originalFacultyName: string,
  substituteFacultyName: string,
  date: string | Date,
): Promise<WhatsAppFlowResult> {
  try {
    const batch = await db.coachingBatch.findFirst({
      where: { id: batchId, tenantId },
      select: { id: true, name: true, students: { select: { id: true, parentPhone: true, phone: true } } },
    })
    if (!batch) return { success: false, dev: false, error: "Batch not found" }

    const dateStr = (date instanceof Date ? date : new Date(date)).toLocaleDateString("en-IN")

    const proposalId = await createProposal(
      tenantId,
      "R3",
      "broadcast",
      `Substitute notification — ${batch.name} — ${dateStr}`,
      `Notify all parents in ${batch.name} that ${originalFacultyName} will be substituted by ${substituteFacultyName} on ${dateStr}.`,
      {
        batchId,
        originalFacultyName,
        substituteFacultyName,
        date: dateStr,
        templateName: "coaching_substitute_notification",
        channel: "whatsapp",
      },
      "medium",
      "automated",
    )

    // Best-effort dispatch to all batch parents
    let successCount = 0
    let totalSent = 0
    for (const s of batch.students) {
      const phone = s.parentPhone || s.phone
      if (!phone) continue
      totalSent++
      try {
        const r = await sendTemplateMessage(phone, "coaching_substitute_notification", [
          batch.name,
          originalFacultyName,
          substituteFacultyName,
          dateStr,
        ])
        if (r.success) successCount++
      } catch (e) {
        // continue
      }
    }

    await db.aiActionProposal.update({
      where: { id: proposalId },
      data: {
        status: "executed",
        executedAt: new Date(),
        result: JSON.stringify({ totalSent, successCount }),
      },
    })

    return { success: true, dev: totalSent === 0 || successCount === 0 ? false : true, proposalId }
  } catch (err: any) {
    console.error("[whatsapp-flows] sendSubstituteNotification failed:", err)
    return { success: false, dev: false, error: err?.message }
  }
}
