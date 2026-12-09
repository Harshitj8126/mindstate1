import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import {
  createShift,
  listShifts,
  type StaffRole,
  type ShiftStatus,
} from "@/lib/restaurant-erp/staff-service"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// ─── GET /api/v1/restaurant/staff/shifts ──────────────────────────────────────
// List with filters: branchId, role, status, dateFrom, dateTo
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }

  const sp = req.nextUrl.searchParams
  const result = await listShifts(ctx.tenant.id, {
    branchId: sp.get("branchId") || undefined,
    role: (sp.get("role") as StaffRole) || undefined,
    status: (sp.get("status") as ShiftStatus) || undefined,
    dateFrom: sp.get("dateFrom") ? new Date(sp.get("dateFrom")!) : undefined,
    dateTo: sp.get("dateTo") ? new Date(sp.get("dateTo")!) : undefined,
    limit: sp.get("limit") ? Number(sp.get("limit")) : undefined,
    offset: sp.get("offset") ? Number(sp.get("offset")) : undefined,
  })
  if (!result.success) return errorResponse(result.error, 400)
  return json(result.data)
}

// ─── POST /api/v1/restaurant/staff/shifts ─────────────────────────────────────
// Create a scheduled shift. Validates role enum; if hourlyRate provided AND
// endTime provided, computes fixedSalary = hourlyRate × expected hours.
const createShiftSchema = z.object({
  branchId: z.string().optional(),
  userId: z.string().optional(),
  staffName: z.string().min(1, "staffName is required"),
  role: z.enum([
    "head_chef",
    "line_cook",
    "server",
    "delivery_rider",
    "cashier",
    "dishwasher",
  ]),
  shiftDate: z.string().min(1, "shiftDate is required"),
  startTime: z.string().min(1, "startTime is required"),
  endTime: z.string().nullable().optional(),
  hourlyRate: z.number().min(0).nullable().optional(),
  fixedSalary: z.number().min(0).nullable().optional(),
  notes: z.string().nullable().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = createShiftSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  const result = await createShift(ctx.tenant.id, parsed.data)
  if (!result.success) return errorResponse(result.error, 400)
  return json(result.data, 201)
}
