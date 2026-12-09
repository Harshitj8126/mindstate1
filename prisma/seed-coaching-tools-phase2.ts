// prisma/seed-coaching-tools-phase2.ts
//
// Phase 2 — Coaching ERP Operations Core
// Registers 5 new `coaching.*` Copilot tools in the CopilotTool table.
//
// Run via: `bun run db:seed:coaching-tools-phase2`
//
// Idempotent — slug column is @unique so upsert on conflict.

import { db } from "../src/lib/db"

const phase2Tools = [
  {
    slug: "coaching.admit_student",
    name: "Admit Student",
    description: "Enroll an admission — creates a CoachingStudent + CoachingFeeRecord for first installment + applies scholarship if any. Admission must be in 'fee_pending' status before enrolling. Destructive — must be confirmed by the owner.",
    vertical: "coaching",
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        admissionId: { type: "string", description: "Admission ID to enroll" },
      },
      required: ["admissionId"],
      additionalProperties: false,
    }),
    outputSchema: JSON.stringify({
      type: "object",
      properties: {
        studentId: { type: "string" },
        feeRecordId: { type: "string" },
        scholarshipId: { type: "string" },
      },
    }),
    handlerRef: "service:coaching-erp/admission-service.enrollAdmission",
    method: "service",
    destructive: true,
    requiresConfirmation: true,
    examples: JSON.stringify([{ input: { admissionId: "adm_1" }, output: { studentId: "stu_1", feeRecordId: "fee_1", scholarshipId: "" } }]),
    costEstimate: 2,
    enabled: true,
    rbacRoles: "owner",
  },
  {
    slug: "coaching.create_timetable",
    name: "Create Timetable",
    description: "Create a new timetable (status=draft) for a batch with academic year + effective dates. Slots can be added after creation. Non-destructive but creates operational structure.",
    vertical: "coaching",
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        batchId: { type: "string", description: "Batch ID" },
        academicYear: { type: "string", description: "Academic year (e.g. '2025-26')" },
        effectiveFrom: { type: "string", description: "Effective from date (ISO)" },
        effectiveTo: { type: "string", description: "Effective to date (optional ISO)" },
      },
      required: ["batchId", "academicYear", "effectiveFrom"],
      additionalProperties: false,
    }),
    outputSchema: JSON.stringify({ type: "object", properties: { timetableId: { type: "string" }, status: { type: "string" } } }),
    handlerRef: "service:coaching-erp/timetable-service.createTimetable",
    method: "service",
    destructive: false,
    requiresConfirmation: true,
    examples: JSON.stringify([{ input: { batchId: "b1", academicYear: "2025-26", effectiveFrom: "2026-04-01" }, output: { timetableId: "tt_1", status: "draft" } }]),
    costEstimate: 2,
    enabled: true,
    rbacRoles: "owner",
  },
  {
    slug: "coaching.request_substitute",
    name: "Request Substitute Faculty",
    description: "Manually schedule a substitute faculty for a class when the original faculty is unavailable. Sends WhatsApp notification to all batch parents (best-effort).",
    vertical: "coaching",
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        originalFacultyId: { type: "string", description: "Original faculty ID" },
        substituteFacultyId: { type: "string", description: "Substitute faculty ID" },
        batchId: { type: "string", description: "Batch ID" },
        subject: { type: "string", description: "Subject for the substituted class" },
        date: { type: "string", description: "Date of substitution (ISO)" },
        reason: { type: "string", description: "Reason for substitution (optional)" },
        leaveRequestId: { type: "string", description: "Linked leave request ID (optional)" },
        timetableSlotId: { type: "string", description: "Linked timetable slot ID (optional)" },
      },
      required: ["originalFacultyId", "substituteFacultyId", "batchId", "subject", "date"],
      additionalProperties: false,
    }),
    outputSchema: JSON.stringify({ type: "object", properties: { substitutionId: { type: "string" }, status: { type: "string" } } }),
    handlerRef: "service:coaching-erp/substitution-service.createSubstitution",
    method: "service",
    destructive: false,
    requiresConfirmation: true,
    examples: JSON.stringify([{ input: { originalFacultyId: "f1", substituteFacultyId: "f2", batchId: "b1", subject: "Physics", date: "2026-04-15" }, output: { substitutionId: "sub_1", status: "scheduled" } }]),
    costEstimate: 1,
    enabled: true,
    rbacRoles: "owner",
  },
  {
    slug: "coaching.run_payroll",
    name: "Run Payroll",
    description: "Generate payroll for all active faculty for a given pay period (YYYY-MM). For per_class payout type: classes × payoutAmount; for monthly_salary: payoutAmount flat. Creates draft payrolls for each faculty. Destructive — bulk financial operation.",
    vertical: "coaching",
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        payPeriod: { type: "string", description: "Pay period in YYYY-MM format (e.g. '2026-04')" },
      },
      required: ["payPeriod"],
      additionalProperties: false,
    }),
    outputSchema: JSON.stringify({ type: "object", properties: { generated: { type: "number" }, payPeriod: { type: "string" } } }),
    handlerRef: "service:coaching-erp/payroll-service.generatePayroll",
    method: "service",
    destructive: true,
    requiresConfirmation: true,
    examples: JSON.stringify([{ input: { payPeriod: "2026-04" }, output: { generated: 12, payPeriod: "2026-04" } }]),
    costEstimate: 5,
    enabled: true,
    rbacRoles: "owner",
  },
  {
    slug: "coaching.send_fee_reminder",
    name: "Send Fee Reminder (WhatsApp)",
    description: "Send a WhatsApp fee reminder to a parent for a specific fee record. Stage = 'T-0' (due today), 'T+3' (3 days overdue), or 'T+7' (7 days overdue + late fee). Creates an AiActionProposal for audit + dispatches the WhatsApp template (best-effort).",
    vertical: "coaching",
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        feeId: { type: "string", description: "Fee record ID" },
        stage: { type: "string", enum: ["T-0", "T+3", "T+7"], description: "Reminder stage" },
      },
      required: ["feeId", "stage"],
      additionalProperties: false,
    }),
    outputSchema: JSON.stringify({
      type: "object",
      properties: {
        success: { type: "boolean" },
        dev: { type: "boolean" },
        messageId: { type: "string" },
        proposalId: { type: "string" },
      },
    }),
    handlerRef: "service:coaching-erp/whatsapp-flows.sendFeeReminder",
    method: "service",
    destructive: false,
    requiresConfirmation: false,
    examples: JSON.stringify([{ input: { feeId: "fee_1", stage: "T-0" }, output: { success: true, dev: true, messageId: "dev_tpl_123", proposalId: "prop_1" } }]),
    costEstimate: 1,
    enabled: true,
    rbacRoles: "owner",
  },
]

async function run() {
  console.log("=== Phase 2 — Coaching tools seed ===")
  console.log(`Seeding ${phase2Tools.length} coaching.* tools...`)
  for (const t of phase2Tools) {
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
