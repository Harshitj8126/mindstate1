import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"
import { adjustStock } from "@/lib/restaurant-erp/inventory-service"

// ─── POST /api/v1/restaurant/inventory/[id]/adjust ─────────────────────────────
// Body: { delta: number, reason: string, notes?: string, loggedBy?: string }
//   delta > 0  → stock received (e.g. from a GRN, transfer in, or initial count)
//   delta < 0  → stock deducted (wastage or sale-driven deduction)
//   reason = spillage|spoilage|over_prep|expired|breakage  → logs to RestWastageLog
//   reason = sale|receipt|transfer|adjustment               → adjusts stock, no log
//
// Returns the updated inventory row + the wastage log row (if any).
const adjustSchema = z.object({
  delta: z.number(),
  reason: z.string().min(1, "Reason is required"),
  notes: z.string().nullable().optional(),
  loggedBy: z.string().nullable().optional(),
  branchId: z.string().nullable().optional(),
})

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  const parsed = adjustSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  try {
    const { inventory, wastageLog } = await adjustStock(
      ctx.tenant.id,
      id,
      parsed.data.delta,
      parsed.data.reason,
      {
        notes: parsed.data.notes ?? null,
        loggedBy: parsed.data.loggedBy ?? null,
        branchId: parsed.data.branchId ?? null,
      }
    )

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "restaurant_inventory_adjusted",
      properties: {
        inventoryId: id,
        delta: parsed.data.delta,
        reason: parsed.data.reason,
        wastageLogged: wastageLog !== null,
      },
    })

    return json({ inventory, wastageLog })
  } catch (err: any) {
    return errorResponse(err.message || "Adjustment failed", 404)
  }
}
