import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { applyLeave, approveLeave, rejectLeave } from "@/lib/salon-payroll"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/salon/leaves?stylistId=...&status=pending|approved|rejected
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)

  const stylistId = req.nextUrl.searchParams.get("stylistId")
  const status = req.nextUrl.searchParams.get("status")
  const where: any = { tenantId: ctx.tenant.id }
  if (stylistId) where.stylistId = stylistId
  if (status) where.status = status

  const leaves = await db.salonLeave.findMany({
    where,
    include: { stylist: { select: { name: true, role: true } } },
    orderBy: { createdAt: "desc" },
    take: 100,
  })
  return json({ leaves, count: leaves.length })
}

const applySchema = z.object({
  stylistId: z.string(),
  fromDate: z.string(),
  toDate: z.string(),
  leaveType: z.enum(["casual", "sick", "earned", "unpaid", "maternity"]).default("casual"),
  reason: z.string().optional(),
})

// POST /api/v1/salon/leaves — apply for leave
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)

  const body = await req.json().catch(() => ({}))
  const parsed = applySchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message, 422)

  const result = await applyLeave({
    tenantId: ctx.tenant.id,
    stylistId: parsed.data.stylistId,
    fromDate: new Date(parsed.data.fromDate),
    toDate: new Date(parsed.data.toDate),
    leaveType: parsed.data.leaveType,
    reason: parsed.data.reason,
  })
  if (!result.success) return errorResponse(result.error, 400)
  return json({ leave: result.data }, 201)
}
