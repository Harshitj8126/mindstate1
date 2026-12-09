import { NextRequest } from "next/server"
import { z } from "zod"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { completeStep3 } from "@/lib/restaurant-erp/onboarding-service"

// ─── POST /api/v1/restaurant/onboarding/step/3 ───────────────────────────────
// PRD §19 Step 3 — Table Setup.
//   Body: { tableCount?: number, isCloudKitchen?: boolean, seatsPerTable?: number,
//           branchId?: string }
//
// If isCloudKitchen=true, skips table creation entirely. Otherwise creates
// `tableCount` RestTable rows with default seats + a simple 4-column grid
// layout. Either way marks step 3 complete.
const step3Schema = z
  .object({
    tableCount: z.number().int().min(0).max(500).optional(),
    isCloudKitchen: z.boolean().optional(),
    seatsPerTable: z.number().int().min(1).max(20).optional(),
    branchId: z.string().optional(),
  })
  .refine(
    (d) => d.isCloudKitchen === true || (d.tableCount !== undefined && d.tableCount > 0),
    "Provide tableCount (> 0) OR set isCloudKitchen=true"
  )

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
  const parsed = step3Schema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(
      parsed.error.issues[0]?.message || "Invalid step-3 input",
      422
    )
  }

  try {
    const result = await completeStep3(ctx.tenant.id, parsed.data)

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "restaurant_onboarding_step3_complete",
      properties: {
        tablesCreated: result.tablesCreated,
        isCloudKitchen: result.isCloudKitchen,
      },
    }).catch(() => {})

    return json({ result }, 200)
  } catch (err: any) {
    console.error("[onboarding][step3] error:", err)
    return errorResponse(
      err.message || "Failed to complete onboarding step 3",
      500
    )
  }
}
