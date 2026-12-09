import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { addTip, getTipPoolSummary } from "@/lib/restaurant-erp/staff-service"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// ─── GET /api/v1/restaurant/staff/tips ────────────────────────────────────────
// Tip pool summary: total collected, total distributed, per-staff breakdown.
// Query: ?branchId=&dateFrom=&dateTo=
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }

  const sp = req.nextUrl.searchParams
  const result = await getTipPoolSummary(ctx.tenant.id, {
    branchId: sp.get("branchId") || undefined,
    dateFrom: sp.get("dateFrom") ? new Date(sp.get("dateFrom")!) : undefined,
    dateTo: sp.get("dateTo") ? new Date(sp.get("dateTo")!) : undefined,
  })
  if (!result.success) return errorResponse(result.error, 400)
  return json(result.data)
}

// ─── POST /api/v1/restaurant/staff/tips ───────────────────────────────────────
// Add a tip. poolOrIndividual="individual" credits the staff's shift
// immediately; "pool" holds for distribution at shift checkout.
const addTipSchema = z.object({
  shiftId: z.string().optional(),
  staffId: z.string().optional(),
  orderId: z.string().optional(),
  amount: z.number().positive("amount must be > 0"),
  poolOrIndividual: z.enum(["individual", "pool"]),
  distributionMethod: z.enum(["hours_worked", "equal_split"]).optional(),
  hoursWorked: z.number().min(0).optional(),
  notes: z.string().nullable().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = addTipSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  const result = await addTip(ctx.tenant.id, parsed.data)
  if (!result.success) return errorResponse(result.error, 400)
  return json(result.data, 201)
}
