// prisma/seed-coaching-tools-phase3.ts
//
// Phase 3 — Coaching ERP AI Edge
// Registers 6 new `coaching.*` Copilot tools in the CopilotTool table.
//
// Run via: `bun run db:seed:coaching-tools-phase3`
//
// Idempotent — slug column is @unique so upsert on conflict.
//
// See: backups/COACHING-ERP-20261008/MASTER-PROMPT.md Step 3.5

import { db } from "../src/lib/db"

const phase3Tools = [
  {
    slug: "coaching.ai_generate_paper",
    name: "Generate AI Exam Paper",
    description: "Generate an exam paper from a syllabus + difficulty distribution via the LLM. Creates CoachQuestion rows for each generated question (aiGenerated=true), compiles questionPaperJson + answerKeyJson, and saves a CoachAiPaper (status=generated). Must be approved + published before it becomes a CoachExam. Requires confirmation — bulk LLM cost.",
    vertical: "Coaching",
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        batchId: { type: "string", description: "Batch ID for the exam" },
        subject: { type: "string", description: "Subject (Physics|Chemistry|Maths|Biology|English|GK)" },
        examName: { type: "string", description: "Exam name (e.g. 'Mock Test 4 - Physics')" },
        syllabusJson: { type: "array", description: "Syllabus chapters with topics + weightagePercent", items: { type: "object" } },
        difficultyDistribution: { type: "object", description: "{easy, medium, hard} percents summing to 100" },
        questionTypeDistribution: { type: "object", description: "{mcq, subjective, numerical} percents summing to 100" },
        totalMarks: { type: "number", description: "Total marks for the paper" },
        durationMinutes: { type: "number", description: "Duration in minutes" },
        questionCount: { type: "number", description: "Number of questions to generate" },
      },
      required: ["batchId", "subject", "examName", "syllabusJson", "difficultyDistribution", "questionTypeDistribution", "totalMarks", "durationMinutes", "questionCount"],
      additionalProperties: false,
    }),
    outputSchema: JSON.stringify({ type: "object", properties: { paperId: { type: "string" } } }),
    handlerRef: "service:coaching-erp/ai-paper-service.generateExamPaper",
    method: "service",
    destructive: false,
    requiresConfirmation: true,
    examples: JSON.stringify([{ input: { batchId: "b1", subject: "Physics", examName: "Mock Test 4", syllabusJson: [{ chapter: "Mechanics", topics: ["Laws of Motion"], weightagePercent: 100 }], difficultyDistribution: { easy: 30, medium: 50, hard: 20 }, questionTypeDistribution: { mcq: 70, subjective: 20, numerical: 10 }, totalMarks: 100, durationMinutes: 180, questionCount: 30 }, output: { paperId: "paper_1" } }]),
    costEstimate: 8,
    enabled: true,
    rbacRoles: "owner",
  },
  {
    slug: "coaching.ai_analyze_performance",
    name: "Analyze Student Performance (AI)",
    description: "Generate a per-exam OR weekly performance analysis for a student. Aggregates subject-wise + topic-wise scores, identifies weak/strong topics, recommends DPPs for weak topics, predicts next-mock rank via linear regression on last 4 attempts, generates a parent-friendly narrative via LLM. Saves a CoachAiAnalysis row.",
    vertical: "Coaching",
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        studentId: { type: "string", description: "Student ID" },
        examId: { type: "string", description: "Exam ID (for per-exam analysis). If omitted, weekStart is required for weekly analysis." },
        weekStart: { type: "string", description: "ISO date for weekly analysis (used when examId is omitted)" },
      },
      required: ["studentId"],
      additionalProperties: false,
    }),
    outputSchema: JSON.stringify({ type: "object", properties: { analysisId: { type: "string" } } }),
    handlerRef: "service:coaching-erp/ai-analysis-service.generatePerExamAnalysis",
    method: "service",
    destructive: false,
    requiresConfirmation: false,
    examples: JSON.stringify([{ input: { studentId: "s1", examId: "e1" }, output: { analysisId: "a1" } }]),
    costEstimate: 3,
    enabled: true,
    rbacRoles: "owner",
  },
  {
    slug: "coaching.ai_answer_doubt",
    name: "Answer Doubt (AI)",
    description: "Generate an AI answer to a student's doubt using RAG (top-5 textbook chunks) + LLM. Saves aiAnswer + aiConfidence + aiCitationJson. If confidence < 0.7, auto-escalates to faculty. If no matching faculty, escalates to owner via AiActionProposal.",
    vertical: "Coaching",
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        doubtId: { type: "string", description: "Doubt ID" },
      },
      required: ["doubtId"],
      additionalProperties: false,
    }),
    outputSchema: JSON.stringify({
      type: "object",
      properties: {
        aiAnswer: { type: "string" },
        aiConfidence: { type: "number" },
        escalated: { type: "boolean" },
      },
    }),
    handlerRef: "service:coaching-erp/ai-doubt-service.generateAiAnswer",
    method: "service",
    destructive: false,
    requiresConfirmation: false,
    examples: JSON.stringify([{ input: { doubtId: "d1" }, output: { aiAnswer: "…", aiConfidence: 0.85, escalated: false } }]),
    costEstimate: 2,
    enabled: true,
    rbacRoles: "owner",
  },
  {
    slug: "coaching.send_otp_whatsapp",
    name: "Send Parent OTP (WhatsApp)",
    description: "Generate a 6-digit OTP, hash it, save a CoachParentOtp record (10-min expiry), and dispatch the coaching_otp_login WhatsApp template to the parent. In dev mode (no WHATSAPP_TOKEN), the OTP is logged + the dispatch returns dev=true.",
    vertical: "Coaching",
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        parentPhone: { type: "string", description: "Parent's phone (E.164 or 10-digit)" },
        tenantId: { type: "string", description: "Tenant ID" },
      },
      required: ["parentPhone", "tenantId"],
      additionalProperties: false,
    }),
    outputSchema: JSON.stringify({
      type: "object",
      properties: { otpId: { type: "string" }, dev: { type: "boolean" } },
    }),
    handlerRef: "service:coaching-erp/parent-otp-service.sendOtp",
    method: "service",
    destructive: false,
    requiresConfirmation: false,
    examples: JSON.stringify([{ input: { parentPhone: "+919822011223", tenantId: "t1" }, output: { otpId: "otp_1", dev: true } }]),
    costEstimate: 1,
    enabled: true,
    rbacRoles: "owner",
  },
  {
    slug: "coaching.verify_otp_whatsapp",
    name: "Verify Parent OTP",
    description: "Verify a 6-digit OTP against the latest non-verified CoachParentOtp for this parentPhone. Enforces expiry (10 min) + max attempts (5). On success, issues a 7-day parent JWT scoped to one student. Returns the JWT + studentId + expiresAt.",
    vertical: "Coaching",
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        tenantId: { type: "string", description: "Tenant ID" },
        parentPhone: { type: "string", description: "Parent's phone" },
        otpCode: { type: "string", description: "6-digit OTP code (string, leading zeros allowed)" },
      },
      required: ["tenantId", "parentPhone", "otpCode"],
      additionalProperties: false,
    }),
    outputSchema: JSON.stringify({
      type: "object",
      properties: {
        jwt: { type: "string" },
        studentId: { type: "string" },
        expiresAt: { type: "number" },
      },
    }),
    handlerRef: "service:coaching-erp/parent-otp-service.verifyOtp",
    method: "service",
    destructive: false,
    requiresConfirmation: false,
    examples: JSON.stringify([{ input: { tenantId: "t1", parentPhone: "+919822011223", otpCode: "012345" }, output: { jwt: "eyJ…", studentId: "s1", expiresAt: 1234567890 } }]),
    costEstimate: 1,
    enabled: true,
    rbacRoles: "owner",
  },
  {
    slug: "coaching.recommend_dpp",
    name: "Recommend DPPs for Weak Topics",
    description: "Given an existing CoachAiAnalysis, return the recommended DPP IDs for the student's weak topics (score < 50%). Each weak topic is matched to up to 3 CoachDpp rows by subject + topic.",
    vertical: "Coaching",
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        analysisId: { type: "string", description: "CoachAiAnalysis ID" },
      },
      required: ["analysisId"],
      additionalProperties: false,
    }),
    outputSchema: JSON.stringify({
      type: "object",
      properties: {
        recommendations: { type: "array", items: { type: "object" } },
      },
    }),
    handlerRef: "service:coaching-erp/ai-analysis-service.recommendDpps",
    method: "service",
    destructive: false,
    requiresConfirmation: false,
    examples: JSON.stringify([{ input: { analysisId: "a1" }, output: { recommendations: [{ subject: "Physics", topic: "Optics", dppIds: ["d1", "d2"] }] } }]),
    costEstimate: 1,
    enabled: true,
    rbacRoles: "owner",
  },
]

async function run() {
  console.log("=== Phase 3 — Coaching tools seed ===")
  console.log(`Seeding ${phase3Tools.length} coaching.* tools...`)
  for (const t of phase3Tools) {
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
