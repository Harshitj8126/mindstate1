import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { checkIn, checkOut } from "@/lib/salon-payroll"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/salon/attendance?stylistId=...&date=YYYY-MM-DD
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)

  const stylistId = req.nextUrl.searchParams.get("stylistId")
  const dateParam = req.nextUrl.searchParams.get("date")
  const where: any = { tenantId: ctx.tenant.id }
  if (stylistId) where.stylistId = stylistId
  if (dateParam) {
    const d = new Date(dateParam)
    where.date = { gte: new Date(d.setHours(0, 0, 0, 0)), lte: new Date(d.setHours(23, 59, 59, 999)) }
  }
  const records = await db.salonAttendance.findMany({
    where,
    include: { stylist: { select: { name: true, role: true } } },
    orderBy: { date: "desc" },
    take: 100,
  })
  return json({ attendance: records, count: records.length })
}

const checkInSchema = z.object({
  stylistId: z.string(),
  lat: z.number().optional(),
  lng: z.number().optional(),
  selfieUrl: z.string().optional(),
})

// POST /api/v1/salon/attendance?action=check-in|check-out
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)

  const action = req.nextUrl.searchParams.get("action") || "check-in"
  const body = await req.json().catch(() => ({}))
  const parsed = checkInSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message, 422)

  if (action === "check-in") {
    const result = await checkIn(ctx.tenant.id, parsed.data.stylistId, parsed.data.lat, parsed.data.lng, parsed.data.selfieUrl)
    if (!result.success) return errorResponse(result.error, 400)
    return json({ attendance: result.data })
  }
  if (action === "check-out") {
    const result = await checkOut(ctx.tenant.id, parsed.data.stylistId)
    if (!result.success) return errorResponse(result.error, 400)
    return json({ attendance: result.data })
  }
  return errorResponse("Unknown action", 400)
}
