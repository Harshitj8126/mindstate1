import { NextRequest } from "next/server"
import { z } from "zod"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { completeStep4 } from "@/lib/restaurant-erp/onboarding-service"

// ─── POST /api/v1/restaurant/onboarding/step/4 ───────────────────────────────
// PRD §19 Step 4 — Payment Setup.
//   Body: { provider: "razorpay"|"cashfree",
//           apiKey: string, apiSecret: string,
//           webhookSecret?: string, merchantId?: string }
//
// Stores the gateway config in gstConfigJson.paymentGateway. Stubs the
// actual gateway verification (returns verified=true in this phase).
const step4Schema = z.object({
  provider: z.enum(["razorpay", "cashfree"]),
  apiKey: z.string().min(1, "apiKey is required"),
  apiSecret: z.string().min(1, "apiSecret is required"),
  webhookSecret: z.string().optional(),
  merchantId: z.string().optional(),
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
  const parsed = step4Schema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(
      parsed.error.issues[0]?.message || "Invalid step-4 input",
      422
    )
  }

  try {
    const result = await completeStep4(ctx.tenant.id, parsed.data)

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "restaurant_onboarding_step4_complete",
      properties: {
        provider: result.provider,
        verified: result.verified,
      },
    }).catch(() => {})

    return json({ result }, 200)
  } catch (err: any) {
    console.error("[onboarding][step4] error:", err)
    return errorResponse(
      err.message || "Failed to complete onboarding step 4",
      500
    )
  }
}
