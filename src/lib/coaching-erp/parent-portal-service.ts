// src/lib/coaching-erp/parent-portal-service.ts
//
// Phase 3 — Coaching ERP AI Edge
// Parent-portal read-only views: child's attendance / fees (with Razorpay pay
// link) / results / doubts / broadcasts. All scoped to one studentId (from
// the parent JWT). The caller MUST verify the JWT and pass the studentId +
// tenantId — cross-student access is enforced by the API route.
//
// See: backups/COACHING-ERP-20261008/PRD-v1.md §4.5 (Phase 3 lib files)
//      backups/COACHING-ERP-20261008/MASTER-PROMPT.md Step 3.2.5

import { db } from "../db"
import { getAttendanceReport } from "./attendance-service"
import { createRazorpayLink } from "./fee-extension-service"

// ─── getChildInfo ──────────────────────────────────────────────────────────────
export async function getChildInfo(tenantId: string, studentId: string) {
  const student = await db.coachingStudent.findFirst({
    where: { id: studentId, tenantId },
    select: {
      id: true, name: true, courseName: true, batchId: true,
      parentName: true, parentPhone: true, status: true,
      batch: { select: { id: true, name: true, course: true } },
    },
  })
  if (!student) throw new Error("Student not found in this tenant")
  return student
}

// ─── getChildAttendance ──────────────────────────────────────────────────────
export async function getChildAttendance(tenantId: string, studentId: string, month: string) {
  return getAttendanceReport(tenantId, { studentId, month })
}

// ─── getChildFees ──────────────────────────────────────────────────────────────
// Lists fee records for the student. Lazily generates a Razorpay pay link
// for fees with status "pending" or "overdue" (best-effort — in dev mode the
// razorpay-service returns a dev stub URL).
export async function getChildFees(tenantId: string, studentId: string) {
  const fees = await db.coachingFeeRecord.findMany({
    where: { tenantId, studentId },
    orderBy: { dueDate: "asc" },
  })

  const enriched = []
  for (const f of fees) {
    let payLink: string | null = null
    if (f.status === "pending" || f.status === "overdue") {
      try {
        const r = await createRazorpayLink(tenantId, f.id)
        payLink = r.paymentUrl || null
      } catch (err: any) {
        // Dev mode + missing invoice → keep going without a pay link
        console.error("[parent-portal] pay link failed (non-fatal):", err?.message)
      }
    }
    enriched.push({
      id: f.id,
      amount: f.amount,
      lateFeeAmount: f.lateFeeAmount,
      totalAmount: f.amount + (f.lateFeeAmount || 0),
      installmentNumber: f.installmentNumber,
      status: f.status,
      dueDate: f.dueDate,
      paymentDate: f.paymentDate,
      paymentMode: f.paymentMode,
      payLink,
    })
  }
  return { fees: enriched, total: enriched.length }
}

// ─── getChildResults ─────────────────────────────────────────────────────────
// Published report cards for the student, with pdfUrl.
export async function getChildResults(tenantId: string, studentId: string) {
  const cards = await db.coachReportCard.findMany({
    where: { tenantId, studentId, status: "published" },
    orderBy: { publishedAt: "desc" },
    select: {
      id: true, academicYear: true, term: true, totalMarks: true, totalMaxMarks: true,
      percentage: true, classRank: true, batchRank: true, percentile: true,
      attendancePercent: true, teacherRemarks: true, aiGeneratedNarrative: true,
      pdfUrl: true, publishedAt: true, subjectWiseMarksJson: true,
    },
  })
  return {
    results: cards.map((c) => ({
      ...c,
      subjectWiseMarksParsed: c.subjectWiseMarksJson ? JSON.parse(c.subjectWiseMarksJson) : {},
    })),
    total: cards.length,
  }
}

// ─── getChildDoubts ─────────────────────────────────────────────────────────
export async function getChildDoubts(tenantId: string, studentId: string) {
  const doubts = await db.coachDoubt.findMany({
    where: { tenantId, studentId },
    orderBy: { askedAt: "desc" },
    select: {
      id: true, subject: true, question: true, askedAt: true,
      aiAnswer: true, aiConfidence: true, aiCitationJson: true,
      facultyReply: true, facultyReplyAt: true, status: true, channel: true,
    },
  })
  return {
    doubts: doubts.map((d) => ({
      ...d,
      aiCitationParsed: d.aiCitationJson ? JSON.parse(d.aiCitationJson) : [],
    })),
    total: doubts.length,
  }
}

// ─── getChildBroadcasts ─────────────────────────────────────────────────────
// Broadcasts sent to the parent's phone (via BroadcastRecipient).
// Phase 3 stub: if no broadcast rows match, return empty array.
export async function getChildBroadcasts(tenantId: string, studentId: string) {
  const student = await db.coachingStudent.findFirst({
    where: { id: studentId, tenantId },
    select: { parentPhone: true },
  })
  if (!student?.parentPhone) return { broadcasts: [], total: 0 }

  try {
    const recipients = await db.broadcastRecipient.findMany({
      where: { phone: student.parentPhone },
      orderBy: { createdAt: "desc" },
      take: 50,
      include: {
        broadcast: {
          select: { id: true, tenantId: true, name: true, message: true, channel: true, status: true, createdAt: true },
        },
      },
    })
    // Filter to broadcasts belonging to this tenant (parent phone could be shared across tenants)
    const filtered = recipients.filter((r) => r.broadcast?.tenantId === tenantId)
    return {
      broadcasts: filtered.map((r) => ({
        id: r.id,
        title: r.broadcast?.name || "", // map name → title for UI consistency
        message: r.broadcast?.message || "",
        channel: r.broadcast?.channel || "",
        status: r.status,
        sentAt: r.sentAt,
        createdAt: r.createdAt,
      })),
      total: filtered.length,
    }
  } catch (err: any) {
    // BroadcastRecipient model may not exist or query may fail — return empty
    console.error("[parent-portal] broadcasts query failed (non-fatal):", err?.message)
    return { broadcasts: [], total: 0 }
  }
}
