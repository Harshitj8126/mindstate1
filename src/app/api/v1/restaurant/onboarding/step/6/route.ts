import { NextRequest } from "next/server"
import { z } from "zod"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { completeStep6 } from "@/lib/restaurant-erp/onboarding-service"

// ─── POST /api/v1/restaurant/onboarding/step/6 ───────────────────────────────
// PRD §19 Step 6 — Test Order.
//   Body: { testOrderConfirmed?: boolean, testOrderNumber?: string }
//
// Records the owner's confirmation that the test order round-trip worked
// end-to-end (WhatsApp → chatbot → KDS → payment). Sets completedAt on
// OnboardingProgress. The actual test-order verification is a frontend flow.
const step6Schema = z.object({
  testOrderConfirmed: z.boolean().optional(),
  testOrderNumber: z.string().max(80).optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse(
      "Restaurant onboarding is only available for restaurant businesses",
      403
    )
  }

  const body = await req.json().catch(() => ({}))
  const parsed = step6Schema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(
      parsed.error.issues[0]?.message || "Invalid step-6 input",
      422
    )
  }

  try {
    const result = await completeStep6(ctx.tenant.id, parsed.data)

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "restaurant_onboarding_step6_complete",
      properties: {
        completedAt: result.completedAt.toISOString(),
        fullyComplete: result.onboardingState.fullyComplete,
        testOrderNumber: parsed.data.testOrderNumber ?? null,
      },
    }).catch(() => {})

    return json({ result }, 200)
  } catch (err: any) {
    console.error("[onboarding][step6] error:", err)
    return errorResponse(
      err.message || "Failed to complete onboarding step 6",
      500
    )
  }
}
