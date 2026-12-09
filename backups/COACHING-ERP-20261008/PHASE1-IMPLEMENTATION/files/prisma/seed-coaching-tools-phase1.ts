// prisma/seed-coaching-tools-phase1.ts
//
// Phase 1 — Coaching ERP Academic Core
// Registers 5 new `coaching.*` Copilot tools in the CopilotTool table.
//
// Run via: `bun run db:seed:coaching-tools-phase1`
//
// Idempotent — slug column is @unique so upsert on conflict.

import { db } from "../src/lib/db"

const phase1Tools = [
  {
    slug: "coaching.create_exam_paper",
    name: "Create Exam Paper",
    description: "Create a new exam with question paper for a coaching batch. Specify batchId, subject, examDate, totalMarks, durationMinutes, questionPaperJson (array of {questionId, marks, negativeMarks}). Exam starts in 'draft' status.",
    vertical: "Coaching",
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        batchId: { type: "string", description: "Batch ID" },
        name: { type: "string", description: "Exam name (e.g. 'Mock Test 4 - Physics')" },
        subject: { type: "string", description: "Subject (Physics|Chemistry|Maths|Biology|English|GK)" },
        examDate: { type: "string", description: "Exam date (ISO)" },
        totalMarks: { type: "number", description: "Total marks (default 100)" },
        durationMinutes: { type: "number", description: "Duration in minutes (default 180)" },
        passPercentage: { type: "number", description: "Pass percentage (default 35)" },
        negativeMarkPerWrong: { type: "number", description: "Negative mark per wrong answer (default 0)" },
        questionPaperJson: { type: "array", description: "Array of {questionId, marks, negativeMarks}" },
        answerKeyJson: { type: "object", description: "Answer key (optional, released after exam)" },
      },
      required: ["batchId", "name", "subject", "examDate", "questionPaperJson"],
      additionalProperties: false,
    }),
    outputSchema: JSON.stringify({ type: "object", properties: { examId: { type: "string" }, status: { type: "string" } } }),
    handlerRef: "service:coaching-erp/exam-service.createExam",
    method: "service",
    destructive: false,
    requiresConfirmation: true,
    examples: JSON.stringify([{ input: { batchId: "abc", name: "Mock Test 4 - Physics", subject: "Physics", examDate: "2026-04-15", totalMarks: 100, durationMinutes: 180, questionPaperJson: [] }, output: { examId: "xyz", status: "draft" } }]),
    costEstimate: 1,
    enabled: true,
    rbacRoles: "owner",
  },
  {
    slug: "coaching.grade_attempt",
    name: "Auto-Grade Attempt",
    description: "Auto-grade a student's submitted attempt by comparing each answer to the question's correct answer key. For MCQ, exact match → +marks; wrong → -negativeMarks. Subjective answers are flagged for manual grading.",
    vertical: "Coaching",
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        attemptId: { type: "string", description: "Attempt ID to auto-grade" },
      },
      required: ["attemptId"],
      additionalProperties: false,
    }),
    outputSchema: JSON.stringify({ type: "object", properties: { attemptId: { type: "string" }, autoGradedMarks: { type: "number" }, status: { type: "string" } } }),
    handlerRef: "service:coaching-erp/attempt-service.autoGradeAttempt",
    method: "service",
    destructive: false,
    requiresConfirmation: false,
    examples: JSON.stringify([{ input: { attemptId: "att_1" }, output: { attemptId: "att_1", autoGradedMarks: 84, status: "graded" } }]),
    costEstimate: 1,
    enabled: true,
    rbacRoles: "owner",
  },
  {
    slug: "coaching.generate_report_card",
    name: "Generate Report Card",
    description: "Generate a report card for a student for an academic year + term. Aggregates all published exam attempts → subject-wise marks + total + percentage + class rank + batch rank + percentile. Creates a draft report card.",
    vertical: "Coaching",
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        studentId: { type: "string", description: "Student ID" },
        academicYear: { type: "string", description: "Academic year (e.g. '2025-26')" },
        term: { type: "string", description: "Term (Q1|Q2|Q3|Q4|Final)" },
        examIds: { type: "array", description: "Optional explicit list of exam IDs to include (default: all graded exams in the year)" },
        teacherRemarks: { type: "string", description: "Optional teacher remarks" },
      },
      required: ["studentId", "academicYear", "term"],
      additionalProperties: false,
    }),
    outputSchema: JSON.stringify({ type: "object", properties: { reportCardId: { type: "string" }, status: { type: "string" }, totalMarks: { type: "number" }, percentage: { type: "number" }, classRank: { type: "number" } } }),
    handlerRef: "service:coaching-erp/report-card-service.generateReportCard",
    method: "service",
    destructive: false,
    requiresConfirmation: true,
    examples: JSON.stringify([{ input: { studentId: "stu_1", academicYear: "2025-26", term: "Q1" }, output: { reportCardId: "rc_1", status: "draft", totalMarks: 320, percentage: 80, classRank: 3 } }]),
    costEstimate: 2,
    enabled: true,
    rbacRoles: "owner",
  },
  {
    slug: "coaching.publish_leaderboard",
    name: "Publish Leaderboard",
    description: "Refresh + broadcast the top-3 leaderboard for a batch + exam. Creates an AiActionProposal for the WhatsApp broadcast to all batch parents (Phase 1 stub; Phase 2 will dispatch the actual WhatsApp template).",
    vertical: "Coaching",
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        batchId: { type: "string", description: "Batch ID" },
        examId: { type: "string", description: "Exam ID" },
      },
      required: ["batchId", "examId"],
      additionalProperties: false,
    }),
    outputSchema: JSON.stringify({ type: "object", properties: { proposalId: { type: "string" }, topThree: { type: "array" } } }),
    handlerRef: "service:coaching-erp/leaderboard-service.broadcastTopThree",
    method: "service",
    destructive: false,
    requiresConfirmation: true,
    examples: JSON.stringify([{ input: { batchId: "b1", examId: "e1" }, output: { proposalId: "prop_1", topThree: [{ studentName: "Aarav", totalMarks: 95 }] } }]),
    costEstimate: 1,
    enabled: true,
    rbacRoles: "owner",
  },
  {
    slug: "coaching.mark_attendance",
    name: "Mark Attendance",
    description: "Mark a single student's attendance for a specific date. If status=absent, triggers the 3-day + 5-day escalation chain (Phase 1 stub via AiActionProposal; Phase 2 will dispatch WhatsApp).",
    vertical: "Coaching",
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        studentId: { type: "string", description: "Student ID" },
        batchId: { type: "string", description: "Batch ID (optional — defaults to student's batch)" },
        date: { type: "string", description: "Date (ISO YYYY-MM-DD)" },
        status: { type: "string", enum: ["present", "absent", "late", "excused"] },
        notes: { type: "string", description: "Notes (optional)" },
      },
      required: ["studentId", "date", "status"],
      additionalProperties: false,
    }),
    outputSchema: JSON.stringify({ type: "object", properties: { attendanceId: { type: "string" }, status: { type: "string" } } }),
    handlerRef: "service:coaching-erp/attendance-service.markAttendance",
    method: "service",
    destructive: false,
    requiresConfirmation: false,
    examples: JSON.stringify([{ input: { studentId: "stu_1", date: "2026-04-15", status: "present" }, output: { attendanceId: "att_1", status: "present" } }]),
    costEstimate: 1,
    enabled: true,
    rbacRoles: "owner",
  },
]

async function run() {
  console.log("=== Phase 1 — Coaching tools seed ===")
  console.log(`Seeding ${phase1Tools.length} coaching.* tools...`)
  for (const t of phase1Tools) {
    const created = await db.copilotTool.upsert({
      where: { slug: t.slug },
      update: {
        name: t.name,
        description: t.description,
        vertical: t.vertical,
        inputSchema: t.inputSchema,
        outputSchema: t.outputSchema,
        handlerRef: t.handlerRef,
        method: t.method,
        destructive: t.destructive,
        requiresConfirmation: t.requiresConfirmation,
        examples: t.examples,
        costEstimate: t.costEstimate,
        enabled: t.enabled,
        rbacRoles: t.rbacRoles,
      },
      create: {
        slug: t.slug,
        name: t.name,
        description: t.description,
        vertical: t.vertical,
        inputSchema: t.inputSchema,
        outputSchema: t.outputSchema,
        handlerRef: t.handlerRef,
        method: t.method,
        destructive: t.destructive,
        requiresConfirmation: t.requiresConfirmation,
        examples: t.examples,
        costEstimate: t.costEstimate,
        enabled: t.enabled,
        rbacRoles: t.rbacRoles,
      },
    })
    console.log(`  ✓ ${t.slug} → ${created.id}`)
  }
  console.log("Done.")
}

run()
  .catch((e) => { console.error("Seed failed:", e); process.exit(1) })
  .then(() => db.$disconnect())
