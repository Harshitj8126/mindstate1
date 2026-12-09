import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { logCrmAudit } from "@/lib/real-estate-audit-log"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/crm/sales-milestones?bookingId=... — list CrmSalesMilestone for a booking
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const bookingId = req.nextUrl.searchParams.get("bookingId")
  if (!bookingId) return errorResponse("bookingId is required", 422)

  // Verify booking belongs to tenant
  const booking = await db.crmBooking.findFirst({ where: { id: bookingId, tenantId: ctx.tenant.id } })
  if (!booking) return errorResponse("Booking not found", 404)

  const milestones = await db.crmSalesMilestone.findMany({
    where: { tenantId: ctx.tenant.id, bookingId },
    orderBy: { sortOrder: "asc" },
  })
  return json({ milestones, count: milestones.length })
}

const milestoneSchema = z.object({
  bookingId: z.string().min(1),
  name: z.string().min(1),
  code: z.string().min(1),
  targetDate: z.string().optional(),
  owner: z.string().optional(),
  status: z.string().optional(),
  notes: z.string().optional(),
  sortOrder: z.number().int().optional(),
})

// POST /api/v1/crm/sales-milestones — create
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const body = await req.json().catch(() => ({}))
  const parsed = milestoneSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  // Verify booking belongs to tenant
  const booking = await db.crmBooking.findFirst({ where: { id: parsed.data.bookingId, tenantId: ctx.tenant.id } })
  if (!booking) return errorResponse("Booking not found", 404)

  const milestone = await db.crmSalesMilestone.create({
    data: {
      tenantId: ctx.tenant.id,
      bookingId: parsed.data.bookingId,
      name: parsed.data.name,
      code: parsed.data.code,
      targetDate: parsed.data.targetDate ? new Date(parsed.data.targetDate) : null,
      owner: parsed.data.owner,
      status: parsed.data.status || "pending",
      notes: parsed.data.notes,
      sortOrder: parsed.data.sortOrder ?? 0,
    },
  })

  await logCrmAudit(ctx.tenant.id, "create", "CrmSalesMilestone", milestone.id, undefined, milestone, ctx.user.id)
  return json({ milestone }, 201)
}
