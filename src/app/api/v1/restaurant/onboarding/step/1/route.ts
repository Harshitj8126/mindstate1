import { NextRequest } from "next/server"
import { z } from "zod"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { completeStep1 } from "@/lib/restaurant-erp/onboarding-service"

// ─── POST /api/v1/restaurant/onboarding/step/1 ───────────────────────────────
// PRD §19 Step 1 — Basic Info.
//   Body: { name?, address?, cuisineType?, hours?, fssaiNumber?, turnoverBand?,
//          fssaiType?, fssaiValidUntil?, branchFssaiNumber? }
//
// Updates tenant name (if provided), stores address/cuisine/hours in
// gstConfigJson.onboarding, creates a RestComplianceLicense for the FSSAI,
// ensures default brand + branch exist, marks step 1 complete.
const step1Schema = z.object({
  name: z.string().min(1).max(120).optional(),
  address: z.string().max(500).optional(),
  cuisineType: z.string().max(80).optional(),
  hours: z.string().max(120).optional(),
  fssaiNumber: z
    .string()
    .min(8, "FSSAI number must be at least 8 characters")
    .max(14)
    .optional(),
  turnoverBand: z.enum(["basic", "state", "central"]).optional(),
  fssaiType: z.enum(["fssai_basic", "fssai_state", "fssai_central"]).optional(),
  fssaiValidUntil: z.string().optional(),
  branchFssaiNumber: z.string().optional(),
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
  const parsed = step1Schema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(
      parsed.error.issues[0]?.message || "Invalid step-1 input",
      422
    )
  }

  try {
    const result = await completeStep1(ctx.tenant.id, parsed.data)

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "restaurant_onboarding_step1_complete",
      properties: {
        fssaiLicenseId: result.fssaiLicenseId,
        brandId: result.brandId,
        branchId: result.branchId,
      },
    }).catch(() => {})

    return json({ result }, 200)
  } catch (err: any) {
    console.error("[onboarding][step1] error:", err)
    return errorResponse(
      err.message || "Failed to complete onboarding step 1",
      500
    )
  }
}
