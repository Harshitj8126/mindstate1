// prisma/seed-coaching-tools-phase4.ts
//
// Phase 4 — Coaching ERP Moat + Scale
// Registers 2 new `coaching.*` Copilot tools in the CopilotTool table:
//   1. coaching.substitute_faculty — destructive: true, requiresConfirmation: true
//   2. coaching.book_doubt_session — destructive: false, requiresConfirmation: false
//      (this slug was registered in Phase 3 AI Employee configs but the actual
//      tool row is only seeded in Phase 4 — Phase 3 only added the autonomy
//      default)
//
// Run via: `bun run db:seed:coaching-tools-phase4`
//
// Idempotent — slug column is @unique so upsert on conflict.
//
// See: backups/COACHING-ERP-20261008/MASTER-PROMPT.md Step 4.6

import { db } from "../src/lib/db"

const phase4Tools = [
  {
    slug: "coaching.substitute_faculty",
    name: "Substitute Faculty (AI)",
    description: "AI-proposed timetable substitution. When a faculty goes on leave, the R7 Personal Assistant proposes top-3 substitute candidates based on subject match, availability (no clash), rating, and classesTaken. The owner approves → the timetable slot's facultyId is updated + a CoachSubstitution row is created + students are notified via WhatsApp. Destructive (modifies timetable) + requires confirmation.",
    vertical: "coaching",
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        originalFacultyId: { type: "string", description: "Faculty ID going on leave" },
        leaveRequestId: { type: "string", description: "Optional CoachLeaveRequest ID" },
        timetableSlotId: { type: "string", description: "Optional CoachTimetableSlot ID for the affected slot" },
        date: { type: "string", description: "ISO date of the substitution" },
      },
      required: ["originalFacultyId", "date"],
      additionalProperties: false,
    }),
    outputSchema: JSON.stringify({
      type: "object",
      properties: {
        proposalId: { type: "string" },
        candidateCount: { type: "number" },
      },
    }),
    handlerRef: "service:coaching-erp/ai-timetable-substitution-service.approveProposal",
    method: "service",
    destructive: true,
    requiresConfirmation: true,
    examples: JSON.stringify([
      {
        input: { originalFacultyId: "f1", timetableSlotId: "s1", date: "2026-10-12" },
        output: { proposalId: "p1", candidateCount: 3 },
      },
    ]),
    costEstimate: 2,
    enabled: true,
    rbacRoles: "owner",
  },
  {
    slug: "coaching.book_doubt_session",
    name: "Book Doubt Session",
    description: "Book a one-on-one doubt-resolution session between a student and a faculty. Routes the doubt to the assigned faculty for in-class follow-up. Non-destructive (creates a calendar invite only). Phase 4 wires the actual tool row — Phase 3 only added the AI Employee autonomy default.",
    vertical: "coaching",
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        doubtId: { type: "string", description: "CoachDoubt ID" },
        facultyId: { type: "string", description: "Faculty ID for the session" },
        scheduledAt: { type: "string", description: "ISO datetime for the session" },
        durationMinutes: { type: "number", description: "Session duration (default 15)" },
      },
      required: ["doubtId", "facultyId", "scheduledAt"],
      additionalProperties: false,
    }),
    outputSchema: JSON.stringify({
      type: "object",
      properties: {
        sessionId: { type: "string" },
        calendarInviteUrl: { type: "string" },
      },
    }),
    handlerRef: "service:coaching-erp/ai-doubt-service.facultyReply",
    method: "service",
    destructive: false,
    requiresConfirmation: false,
    examples: JSON.stringify([
      {
        input: { doubtId: "d1", facultyId: "f1", scheduledAt: "2026-10-12T15:00:00Z", durationMinutes: 15 },
        output: { sessionId: "s1", calendarInviteUrl: "https://cal.example.com/s1" },
      },
    ]),
    costEstimate: 1,
    enabled: true,
    rbacRoles: "owner",
  },
]

async function run() {
  console.log("=== Phase 4 — Coaching tools seed ===")
  console.log(`Seeding ${phase4Tools.length} coaching.* tools...`)
  for (const t of phase4Tools) {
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
