// src/lib/coaching-erp/report-card-service.ts
//
// Phase 1 — Coaching ERP Academic Core
// Report cards: generate + get + publish + PDF generation + send to parent.
//
// PDF generation in Phase 1 is a stub: we use an HTML-string-to-data-URL
// approach (data:text/html;charset=utf-8,${encodeURIComponent(html)}). Phase 2
// will replace this with @react-pdf/renderer or pdfkit when those are added
// to package.json. The PDF URL is functional in Phase 1 — it just renders
// HTML in a new tab instead of a true PDF. Documented as TODO for Phase 2.

import { db } from "../db"
import { logEvent } from "../api-helpers"

// ─── Types ──────────────────────────────────────────────────────────────────

export interface GenerateReportCardInput {
  studentId: string
  academicYear: string  // "2025-26"
  term: string  // Q1|Q2|Q3|Q4|Final
  examIds?: string[]  // optional explicit list — if omitted, all graded exams in the academicYear are used
  teacherRemarks?: string | null
}

// ─── generateReportCard ─────────────────────────────────────────────────────
// Aggregates exam marks → subjectWiseMarks + total + percentage + classRank
// + batchRank + percentile. Creates CoachReportCard with status = draft.
export async function generateReportCard(tenantId: string, input: GenerateReportCardInput) {
  const student = await db.coachingStudent.findFirst({
    where: { id: input.studentId, tenantId },
    select: { id: true, name: true, batchId: true, courseName: true },
  })
  if (!student) throw new Error("Student not found in this tenant")

  // Determine which exam IDs to include
  let examIds = input.examIds
  if (!examIds || examIds.length === 0) {
    // Attempt-driven: include any exam for which this student has published
    // attempts in the academic year. Academic year "2025-26" → exams with
    // examDate in 2025-04-01..2026-03-31.
    const parts = input.academicYear.split("-").map(Number)
    const startYear = parts[0]
    // The end-year may be "26" (2-digit) or "2026" (4-digit). Normalize to 4-digit.
    let endYear = parts[1]
    if (endYear < 100) endYear = startYear + 1
    const fromDate = new Date(Date.UTC(startYear, 3, 1))  // April 1
    const toDate = new Date(Date.UTC(endYear, 2, 31, 23, 59, 59))  // March 31 next year
    const attempts = await db.coachAttempt.findMany({
      where: {
        tenantId,
        studentId: input.studentId,
        status: "published",
        exam: { examDate: { gte: fromDate, lte: toDate } },
      },
      select: { examId: true },
    })
    examIds = Array.from(new Set(attempts.map((a) => a.examId).filter(Boolean) as string[]))
  }
  if (examIds.length === 0) {
    throw new Error("No exams found for this student in this academic year/term")
  }

  // Fetch all published attempts for the student across the included exams
  const attempts = await db.coachAttempt.findMany({
    where: { tenantId, studentId: input.studentId, examId: { in: examIds }, status: "published" },
    select: { examId: true, totalMarks: true },
  })
  const attemptByExam = new Map(attempts.map((a) => [a.examId, a.totalMarks]))

  // Fetch the exams themselves (subject + totalMarks)
  const exams = await db.coachExam.findMany({
    where: { id: { in: examIds }, tenantId },
    select: { id: true, subject: true, totalMarks: true, name: true, batchId: true },
  })

  // Aggregate subject-wise
  const subjectAgg: Record<string, { marks: number; maxMarks: number; attempts: number }> = {}
  for (const exam of exams) {
    const marks = attemptByExam.get(exam.id) ?? 0
    if (!subjectAgg[exam.subject]) subjectAgg[exam.subject] = { marks: 0, maxMarks: 0, attempts: 0 }
    subjectAgg[exam.subject].marks += marks
    subjectAgg[exam.subject].maxMarks += exam.totalMarks
    subjectAgg[exam.subject].attempts += 1
  }
  const subjectWiseMarks: Record<string, { marks: number; maxMarks: number; percentage: number; rank?: number | null }> = {}
  let totalMarks = 0
  let totalMaxMarks = 0
  for (const [subject, agg] of Object.entries(subjectAgg)) {
    const percentage = agg.maxMarks > 0 ? Math.round((agg.marks / agg.maxMarks) * 10000) / 100 : 0
    subjectWiseMarks[subject] = { marks: agg.marks, maxMarks: agg.maxMarks, percentage, rank: null }
    totalMarks += agg.marks
    totalMaxMarks += agg.maxMarks
  }
  const percentage = totalMaxMarks > 0 ? Math.round((totalMarks / totalMaxMarks) * 10000) / 100 : 0

  // ─── Compute classRank + batchRank + percentile ──────────────────────────
  // Class rank: rank this student's totalMarks vs every other student who has
  // published attempts for the same set of exams.
  const batchId = student.batchId
  let classRank: number | null = null
  let batchRank: number | null = null
  let percentile: number | null = null
  if (batchId) {
    // Find all students in the batch
    const batchStudents = await db.coachingStudent.findMany({
      where: { tenantId, batchId, status: "active" },
      select: { id: true },
    })
    const batchStudentIds = batchStudents.map((s) => s.id)
    // Aggregate totals per student across the included exams
    const allAttempts = await db.coachAttempt.findMany({
      where: {
        tenantId,
        examId: { in: examIds },
        studentId: { in: batchStudentIds },
        status: "published",
      },
      select: { studentId: true, totalMarks: true },
    })
    const totalsByStudent = new Map<string, number>()
    for (const a of allAttempts) {
      totalsByStudent.set(a.studentId, (totalsByStudent.get(a.studentId) || 0) + a.totalMarks)
    }
    const ranked = Array.from(totalsByStudent.entries()).sort((a, b) => b[1] - a[1])
    const totalRanked = ranked.length
    const idx = ranked.findIndex(([sid]) => sid === input.studentId)
    if (idx >= 0) {
      batchRank = idx + 1
      // class rank = batch rank for Phase 1 (no cross-batch class concept yet)
      classRank = batchRank
      percentile = totalRanked > 1 ? Math.round(((totalRanked - idx - 1) / (totalRanked - 1)) * 10000) / 100 : 100
    }
  }

  // Attendance % for the academic year (Phase 1 stub: null)
  const attendancePercent: number | null = null

  const reportCard = await db.coachReportCard.create({
    data: {
      tenantId,
      studentId: input.studentId,
      academicYear: input.academicYear,
      term: input.term,
      examIdsJson: JSON.stringify(examIds),
      subjectWiseMarksJson: JSON.stringify(subjectWiseMarks),
      totalMarks,
      totalMaxMarks,
      percentage,
      classRank,
      batchRank,
      percentile,
      attendancePercent,
      teacherRemarks: input.teacherRemarks ?? null,
      status: "draft",
    },
  })

  await logEvent({
    tenantId,
    eventType: "coaching_report_card_generated",
    properties: {
      reportCardId: reportCard.id,
      studentId: input.studentId,
      academicYear: input.academicYear,
      term: input.term,
      totalMarks,
      percentage,
      classRank,
      batchRank,
    },
  })

  return reportCard
}

// ─── getReportCard ─────────────────────────────────────────────────────────
export async function getReportCard(tenantId: string, id: string) {
  const rc = await db.coachReportCard.findFirst({
    where: { id, tenantId },
    include: { student: { select: { id: true, name: true, parentName: true, parentPhone: true, courseName: true, batch: { select: { id: true, name: true, course: true } } } } },
  })
  if (!rc) return null
  return {
    ...rc,
    examIdsParsed: JSON.parse(rc.examIdsJson || "[]"),
    subjectWiseMarksParsed: JSON.parse(rc.subjectWiseMarksJson || "{}"),
  }
}

// ─── publishReportCard ─────────────────────────────────────────────────────
// status = published + generate PDF URL. Phase 1: stub WhatsApp (logs to
// AiActionProposal).
export async function publishReportCard(tenantId: string, id: string) {
  const rc = await db.coachReportCard.findFirst({ where: { id, tenantId } })
  if (!rc) throw new Error("Report card not found")
  if (rc.status !== "draft") {
    throw new Error(`Cannot publish report card in status "${rc.status}"`)
  }
  const pdfUrl = await generatePdf(tenantId, id)
  const updated = await db.coachReportCard.update({
    where: { id },
    data: { status: "published", publishedAt: new Date(), pdfUrl },
  })
  await logEvent({
    tenantId,
    eventType: "coaching_report_card_published",
    properties: { reportCardId: id, studentId: rc.studentId, academicYear: rc.academicYear, term: rc.term },
  })
  return updated
}

// ─── generatePdf ──────────────────────────────────────────────────────────
// Phase 1 STUB: returns an HTML data URL. Phase 2 will switch to
// @react-pdf/renderer or pdfkit when added to package.json.
export async function generatePdf(tenantId: string, reportCardId: string): Promise<string> {
  const rc = await getReportCard(tenantId, reportCardId)
  if (!rc) throw new Error("Report card not found")
  const student = rc.student
  const subjects = rc.subjectWiseMarksParsed as Record<string, { marks: number; maxMarks: number; percentage: number; rank?: number | null }>
  const subjectRows = Object.entries(subjects).map(([subject, m]) => `
    <tr>
      <td style="padding: 6px; border-bottom: 1px solid #eee;">${subject}</td>
      <td style="padding: 6px; border-bottom: 1px solid #eee; text-align: right;">${m.marks}</td>
      <td style="padding: 6px; border-bottom: 1px solid #eee; text-align: right;">${m.maxMarks}</td>
      <td style="padding: 6px; border-bottom: 1px solid #eee; text-align: right;">${m.percentage}%</td>
    </tr>`).join("")
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Report Card — ${student.name}</title>
<style>body{font-family: -apple-system, 'Segoe UI', sans-serif; padding: 32px; color: #111; max-width: 720px; margin: auto;}
h1{font-size: 22px; margin: 0 0 4px;} h2{font-size: 14px; color: #555; font-weight: 400; margin: 0 0 16px;}
table{width: 100%; border-collapse: collapse; font-size: 13px;}
.summary{margin-top: 16px; padding: 12px; background: #f6f8fa; border-radius: 8px; font-size: 13px;}
.kv{display: inline-block; margin-right: 24px;}</style></head><body>
<h1>Report Card</h1>
<h2>${student.name} — ${rc.academicYear} · ${rc.term} · ${student.courseName || ""}</h2>
<table><thead><tr><th style="padding: 6px; text-align: left; border-bottom: 2px solid #ddd;">Subject</th>
<th style="padding: 6px; text-align: right; border-bottom: 2px solid #ddd;">Marks</th>
<th style="padding: 6px; text-align: right; border-bottom: 2px solid #ddd;">Max</th>
<th style="padding: 6px; text-align: right; border-bottom: 2px solid #ddd;">%</th></tr></thead>
<tbody>${subjectRows}</tbody></table>
<div class="summary">
  <span class="kv"><b>Total:</b> ${rc.totalMarks} / ${rc.totalMaxMarks}</span>
  <span class="kv"><b>Percentage:</b> ${rc.percentage}%</span>
  <span class="kv"><b>Class Rank:</b> ${rc.classRank ?? "—"}</span>
  <span class="kv"><b>Batch Rank:</b> ${rc.batchRank ?? "—"}</span>
  <span class="kv"><b>Percentile:</b> ${rc.percentile ?? "—"}</span>
</div>
${rc.teacherRemarks ? `<p style="margin-top: 24px;"><b>Teacher Remarks:</b> ${rc.teacherRemarks}</p>` : ""}
</body></html>`
  // data:text/html URL — Phase 1 acceptable. Phase 2 will replace with PDF.
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`
}

// ─── sendToParent ──────────────────────────────────────────────────────────
// Phase 1 STUB: logs to AiActionProposal. Phase 2 wires to WhatsApp
// coaching_result_published template.
export async function sendToParent(tenantId: string, reportCardId: string) {
  const rc = await db.coachReportCard.findFirst({
    where: { id: reportCardId, tenantId },
    include: { student: { select: { id: true, name: true, parentName: true, parentPhone: true } } },
  })
  if (!rc) throw new Error("Report card not found")
  if (rc.status !== "published") {
    throw new Error("Report card must be published before sending to parent")
  }
  const proposal = await db.aiActionProposal.create({
    data: {
      tenantId,
      roleId: "R5",
      proposalType: "broadcast",
      title: `Report card published — ${rc.student.name} (${rc.academicYear} ${rc.term})`,
      description: `Send report card PDF to parent ${rc.student.parentName || "(no name)"} at ${rc.student.parentPhone || "(no phone)"} via WhatsApp coaching_result_published template.`,
      actionData: JSON.stringify({
        reportCardId,
        studentId: rc.student.id,
        studentName: rc.student.name,
        parentName: rc.student.parentName,
        parentPhone: rc.student.parentPhone,
        term: rc.term,
        academicYear: rc.academicYear,
        classRank: rc.classRank,
        pdfUrl: rc.pdfUrl,
        channel: "whatsapp",
        templateName: "coaching_result_published",
      }),
      status: "pending",
      autonomyTier: 2,
      behaviorMode: "predictive",
      priority: "medium",
    },
  })
  return proposal
}
