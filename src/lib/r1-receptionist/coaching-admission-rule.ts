// src/lib/r1-receptionist/coaching-admission-rule.ts
//
// R1 Receptionist — Phase 2: Coaching Admission Flow Variant.
//
// For coaching verticals, "booking" maps to "admission" (not a time slot).
// The flow is different from salon booking:
//   1. Customer: "I want to enroll my child in 10th class batch"
//   2. R1: lists available batches (CoachBatch)
//   3. Customer picks a batch
//   4. R1: initiates the admission (creates CoachAdmission record, status:
//      "initiated") — Phase 2 stretch goal
//   5. R1: asks for parent phone + sends OTP (via coaching-erp parent-otp-service)
//      — Phase 2 stretch goal
//   6. Customer enters OTP
//   7. R1: verifies OTP + completes admission (enrollAdmission) — Phase 2 stretch goal
//
// For Phase 2, this is a stub: list the active batches (informational) +
// escalate to the owner so they can complete the admission manually via the
// coaching-erp admin UI. The full OTP verification + admission completion
// flow is a Phase 2 stretch goal (or Phase 3+).

import { db } from "@/lib/db"
import { sendList } from "@/lib/whatsapp-service"
import { createEscalation } from "./escalation-service"
import type {
  ConversationContext,
  HandlerResult,
  HandleMessageParams,
  IntentDetectionResult,
} from "./types"

export async function handleCoachingAdmission(
  ctx: ConversationContext,
  params: HandleMessageParams,
  intentResult: IntentDetectionResult,
): Promise<HandlerResult> {
  // List the active batches for this tenant
  const batches = await db.coachingBatch.findMany({
    where: { tenantId: ctx.tenantId, status: "active" },
    take: 10,
  })

  if (batches.length === 0) {
    // No active batches — escalate so the owner can tell the customer about
    // upcoming batches OR start a new batch.
    return {
      response: `I couldn't find any active batches for ${ctx.businessName}. Let me connect you with them.`,
      escalated: true,
      escalationId: await createEscalation({
        tenantId: ctx.tenantId,
        conversationId: ctx.conversationId,
        customerPhone: ctx.customerPhone,
        customerMessage: params.message,
        aiConfidence: intentResult.confidence,
        triggerReason: "unsupported_flow",
      }),
    }
  }

  // Send the batch list (Phase 2: just informational — the customer needs to
  // call the office to complete the admission with parent OTP verification).
  const sections = [
    {
      title: "Active Batches",
      rows: batches.map((b) => ({
        id: `batch:${b.id}`,
        title: b.name,
        description: `${b.course} • ${b.timing || "Time TBA"}`,
      })),
    },
  ]
  await sendList(
    params.customerPhone,
    `Here are the active batches at ${ctx.businessName}. Reply with the batch name and your child's name to enroll, or call the office to complete the admission.`,
    "Pick a batch",
    "Active Batches",
    sections,
  )

  return {
    response: null, // already sent via sendList
    escalated: false,
    updatedFlow: "coaching_admission",
  }
}
