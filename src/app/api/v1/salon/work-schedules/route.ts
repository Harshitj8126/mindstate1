import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/salon/work-schedules?stylistId=...
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)

  const stylistId = req.nextUrl.searchParams.get("stylistId")
  const where: any = { tenantId: ctx.tenant.id }
  if (stylistId) where.stylistId = stylistId

  const schedules = await db.salonWorkSchedule.findMany({
    where,
    include: { stylist: { select: { id: true, name: true, color: true } } },
    orderBy: [{ stylistId: "asc" }, { dayOfWeek: "asc" }],
  })
  return json({ schedules, count: schedules.length })
}

const scheduleSchema = z.object({
  stylistId: z.string().min(1),
  dayOfWeek: z.number().int().min(0).max(6),
  startTime: z.string(),
  endTime: z.string(),
  isDayOff: z.boolean().default(false),
  breakStart: z.string().optional().nullable(),
  breakEnd: z.string().optional().nullable(),
})

// POST /api/v1/salon/work-schedules — upsert a schedule for a stylist + day
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)

  const body = await req.json().catch(() => ({}))
  const parsed = scheduleSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  // Verify stylist belongs to tenant
  const stylist = await db.salonStylist.findFirst({
    where: { id: parsed.data.stylistId, tenantId: ctx.tenant.id },
  })
  if (!stylist) return errorResponse("Stylist not found", 404)

  const schedule = await db.salonWorkSchedule.upsert({
    where: { stylistId_dayOfWeek: { stylistId: parsed.data.stylistId, dayOfWeek: parsed.data.dayOfWeek } },
    update: {
      startTime: parsed.data.startTime,
      endTime: parsed.data.endTime,
      isDayOff: parsed.data.isDayOff,
      breakStart: parsed.data.breakStart || null,
      breakEnd: parsed.data.breakEnd || null,
    },
    create: {
      tenantId: ctx.tenant.id,
      ...parsed.data,
      breakStart: parsed.data.breakStart || null,
      breakEnd: parsed.data.breakEnd || null,
    },
  })
  return json({ schedule }, 201)
}
