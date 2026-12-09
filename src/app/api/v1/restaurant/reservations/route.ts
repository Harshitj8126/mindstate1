import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { createReservation, listWaitlist } from "@/lib/restaurant-erp/reservation-service"
import { db } from "@/lib/db"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// ─── GET /api/v1/restaurant/reservations ────────────────────────────────────
// List reservations with filters: status, search, upcoming.
// Excludes waitlist entries by default (status !== "waitlist"); pass
// ?includeWaitlist=true to include them, or use the waitlist route.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }

  const status = req.nextUrl.searchParams.get("status")
  const search = req.nextUrl.searchParams.get("search")
  const upcoming = req.nextUrl.searchParams.get("upcoming")
  const includeWaitlist = req.nextUrl.searchParams.get("includeWaitlist") === "true"

  const where: any = { tenantId: ctx.tenant.id }
  if (status) where.status = status
  if (!includeWaitlist) where.status = where.status || { not: "waitlist" }
  if (upcoming === "true") {
    where.scheduledAt = { gte: new Date() }
    if (!status) where.status = { not: "waitlist" }
  }
  if (search) {
    where.OR = [
      { customerName: { contains: search } },
      { customerPhone: { contains: search } },
      { notes: { contains: search } },
    ]
  }

  const [reservations, total, byStatus] = await Promise.all([
    db.restReservation.findMany({
      where,
      orderBy: { scheduledAt: "asc" },
      take: 100,
    }),
    db.restReservation.count({ where }),
    db.restReservation.groupBy({
      by: ["status"],
      where: { tenantId: ctx.tenant.id },
      _count: true,
    }),
  ])

  // Surface the parsed noShowRiskScore for each reservation (so the dashboard
  // can show "high risk — requires deposit" badges without re-parsing notes).
  const decorated = reservations.map((r: any) => {
    let meta: any = null
    try {
      const parsed = JSON.parse(r.notes || "{}")
      meta = parsed._meta || null
    } catch {
      meta = null
    }
    return {
      ...r,
      noShowRiskScore: meta?.noShowRiskScore ?? null,
      requiresDeposit: meta?.requiresDeposit ?? false,
    }
  })

  // Waitlist count is surfaced separately so the dashboard can show
  // "5 on waitlist" even when not included in the main list.
  const waitlistResult = await listWaitlist(ctx.tenant.id)

  return json({
    reservations: decorated,
    total,
    statusCounts: byStatus.reduce((acc, s) => ({ ...acc, [s.status]: s._count }), {}),
    waitlistCount: waitlistResult.success ? waitlistResult.data.length : 0,
  })
}

// ─── POST /api/v1/restaurant/reservations ────────────────────────────────────
// Create → soft-locks the table + computes noShowRiskScore + stores it in
// the reservation's notes JSON (no schema change in Phase 2). Returns the
// reservation with the score + requiresDeposit flag surfaced.
const reservationSchema = z.object({
  customerName: z.string().min(1, "Customer name is required"),
  customerPhone: z.string().min(1, "Customer phone is required"),
  partySize: z.number().int().min(1, "Party size must be >= 1"),
  tableId: z.string().optional(),
  tableNumber: z.string().optional(),
  scheduledAt: z.string().min(1, "Scheduled time is required"),
  duration: z.number().int().min(15).optional(),
  notes: z.string().optional(),
  source: z.string().optional(),
  conversationId: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = reservationSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const scheduled = new Date(parsed.data.scheduledAt)
  if (isNaN(scheduled.getTime())) {
    return errorResponse("Invalid scheduledAt date", 422)
  }

  const result = await createReservation(ctx.tenant.id, {
    customerName: parsed.data.customerName,
    customerPhone: parsed.data.customerPhone,
    partySize: parsed.data.partySize,
    tableId: parsed.data.tableId,
    tableNumber: parsed.data.tableNumber,
    scheduledAt: scheduled,
    duration: parsed.data.duration,
    notes: parsed.data.notes,
    source: parsed.data.source,
    conversationId: parsed.data.conversationId,
  })

  if (!result.success) {
    // "No table available" → 409 with a hint to join the waitlist.
    if (result.error.includes("waitlist")) return errorResponse(result.error, 409)
    // Table conflicts → 409.
    if (result.error.includes("Table") && result.error.includes("held")) {
      return errorResponse(result.error, 409)
    }
    return errorResponse(result.error, 400)
  }

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "reservation_created",
    properties: {
      reservationId: result.data.id,
      customerName: result.data.customerName,
      tableNumber: result.data.tableNumber,
    },
  })

  // Surface the no-show score in the response.
  let meta: any = null
  try {
    meta = JSON.parse(result.data.notes || "{}")._meta || null
  } catch {
    meta = null
  }
  return json(
    {
      reservation: result.data,
      noShowRiskScore: meta?.noShowRiskScore ?? null,
      requiresDeposit: meta?.requiresDeposit ?? false,
    },
    201,
  )
}
