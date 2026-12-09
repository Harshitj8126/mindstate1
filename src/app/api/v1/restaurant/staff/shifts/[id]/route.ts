import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import {
  getShift,
  updateShift,
  type StaffRole,
  type ShiftStatus,
} from "@/lib/restaurant-erp/staff-service"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

const patchSchema = z.object({
  branchId: z.string().nullable().optional(),
  userId: z.string().nullable().optional(),
  staffName: z.string().min(1).optional(),
  role: z
    .enum([
      "head_chef",
      "line_cook",
      "server",
      "delivery_rider",
      "cashier",
      "dishwasher",
    ])
    .optional(),
  shiftDate: z.string().min(1).optional(),
  startTime: z.string().min(1).optional(),
  endTime: z.string().nullable().optional(),
  hourlyRate: z.number().min(0).nullable().optional(),
  fixedSalary: z.number().min(0).nullable().optional(),
  status: z
    .enum([
      "scheduled",
      "checked_in",
      "checked_out",
      "no_show",
      "cancelled",
    ])
    .optional(),
  notes: z.string().nullable().optional(),
})

// GET /api/v1/restaurant/staff/shifts/[id] — full shift detail + tips
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }
  const { id } = await params
  const result = await getShift(ctx.tenant.id, id)
  if (!result.success) return errorResponse(result.error, 404)
  return json(result.data)
}

// PATCH /api/v1/restaurant/staff/shifts/[id] — update static properties or
// correct times. If endTime set + startTime present, hoursWorked is
// recomputed.
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }
  const result = await updateShift(
    ctx.tenant.id,
    id,
    parsed.data as any,
  )
  if (!result.success) return errorResponse(result.error, 400)
  return json(result.data)
}

// Re-export the type for type-only consumers (avoids "unused" lint warnings).
export type { StaffRole, ShiftStatus }
