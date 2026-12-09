import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { z } from "zod"

// ─── GET /api/v1/ops/staff?date=YYYY-MM-DD ────────────────────────────────────
// Returns today's staff shifts (defaults to today).
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const dateParam = req.nextUrl.searchParams.get("date")
  const date = dateParam ? new Date(dateParam) : new Date()
  if (isNaN(date.getTime())) return errorResponse("Invalid date", 400)

  const startOfDay = new Date(date)
  startOfDay.setHours(0, 0, 0, 0)
  const endOfDay = new Date(startOfDay)
  endOfDay.setDate(endOfDay.getDate() + 1)

  const shifts = await db.staffSchedule.findMany({
    where: {
      tenantId: ctx.tenant.id,
      shiftStart: { gte: startOfDay, lt: endOfDay },
    },
    orderBy: { shiftStart: "asc" },
  })

  const present = shifts.filter((s) => s.status === "present").length
  const scheduled = shifts.filter((s) => s.status === "scheduled").length
  const absent = shifts.filter((s) => s.status === "absent").length

  return json({
    date: startOfDay.toISOString().slice(0, 10),
    shifts,
    summary: { total: shifts.length, present, scheduled, absent },
  })
}

// ─── POST /api/v1/ops/staff ──────────────────────────────────────────────────
const createSchema = z.object({
  staffName: z.string().min(1).max(120),
  role: z.string().max(120).optional(),
  shiftStart: z.string(), // ISO
  shiftEnd: z.string(),   // ISO
  status: z.enum(["scheduled", "present", "absent", "completed"]).default("scheduled"),
  notes: z.string().max(500).optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const start = new Date(parsed.data.shiftStart)
  const end = new Date(parsed.data.shiftEnd)
  if (isNaN(start.getTime()) || isNaN(end.getTime())) return errorResponse("Invalid shift dates", 422)
  if (end <= start) return errorResponse("shiftEnd must be after shiftStart", 422)

  const shift = await db.staffSchedule.create({
    data: {
      tenantId: ctx.tenant.id,
      staffName: parsed.data.staffName,
      role: parsed.data.role || null,
      shiftStart: start,
      shiftEnd: end,
      status: parsed.data.status,
      notes: parsed.data.notes || null,
    },
  })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "session_started",
    properties: { action: "staff_shift_created", shiftId: shift.id, staffName: shift.staffName },
  }).catch(() => {})

  return json({ shift }, 201)
}
