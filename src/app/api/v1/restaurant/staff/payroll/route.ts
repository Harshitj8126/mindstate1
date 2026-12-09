import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { computePayroll, listPayrollRecords } from "@/lib/restaurant-erp/payroll-service"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 20

// ─── GET /api/v1/restaurant/staff/payroll ─────────────────────────────────────
// List computed payroll records in the given date range. Computed on the fly
// from shifts — no separate payroll table. Grouped by staffName.
// Query: ?staffName=&dateFrom=&dateTo=
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }

  const sp = req.nextUrl.searchParams
  const result = await listPayrollRecords(ctx.tenant.id, {
    staffName: sp.get("staffName") || undefined,
    dateFrom: sp.get("dateFrom") || undefined,
    dateTo: sp.get("dateTo") || undefined,
  })
  if (!result.success) return errorResponse(result.error, 400)
  return json(result.data)
}

// ─── POST /api/v1/restaurant/staff/payroll ────────────────────────────────────
// Compute a full payslip for one staff + date range. Returns the gross +
// tips + PF + ESIC + PT + TDS + netPayable breakdown (PRD §11.4).
const computeSchema = z.object({
  staffId: z.string().optional(),
  staffName: z.string().optional(),
  dateFrom: z.string().min(1, "dateFrom is required"),
  dateTo: z.string().min(1, "dateTo is required"),
}).refine((d) => d.staffId || d.staffName, {
  message: "Either staffId or staffName must be provided",
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = computeSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  const result = await computePayroll(ctx.tenant.id, parsed.data)
  if (!result.success) {
    if (result.error.includes("No shifts found")) return errorResponse(result.error, 404)
    return errorResponse(result.error, 400)
  }
  return json(result.data, 200)
}
