import { NextRequest } from "next/server"
import { z } from "zod"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { completeStep5 } from "@/lib/restaurant-erp/onboarding-service"

// ─── POST /api/v1/restaurant/onboarding/step/5 ───────────────────────────────
// PRD §19 Step 5 — Channel Connect.
//   Body: { whatsappNumber?: string,
//           aggregatorPlatforms?: Array<{ platform, apiKey?, apiSecret?,
//                                         restaurantIdOnPlatform? }> }
//
// Updates the tenant's whatsappNumber column + stores aggregator credentials
// in gstConfigJson.aggregatorCredentials. The existing WhatsApp webhook flow
// + aggregator-service read from these locations.
const aggregatorPlatformSchema = z.object({
  platform: z.enum(["zomato", "swiggy", "magicpin"]),
  apiKey: z.string().optional(),
  apiSecret: z.string().optional(),
  restaurantIdOnPlatform: z.string().optional(),
})

const step5Schema = z.object({
  whatsappNumber: z
    .string()
    .min(6, "WhatsApp number too short")
    .max(20)
    .optional(),
  aggregatorPlatforms: z.array(aggregatorPlatformSchema).optional(),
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
  const parsed = step5Schema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(
      parsed.error.issues[0]?.message || "Invalid step-5 input",
      422
    )
  }

  try {
    const result = await completeStep5(ctx.tenant.id, parsed.data)

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "restaurant_onboarding_step5_complete",
      properties: {
        whatsappNumber: result.whatsappNumber,
        aggregatorPlatformsStored: result.aggregatorPlatformsStored,
      },
    }).catch(() => {})

    return json({ result }, 200)
  } catch (err: any) {
    console.error("[onboarding][step5] error:", err)
    return errorResponse(
      err.message || "Failed to complete onboarding step 5",
      500
    )
  }
}
