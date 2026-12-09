import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { z } from "zod"

// ─── GET /api/v1/ops/revenue?date=YYYY-MM-DD ──────────────────────────────────
// Returns the revenue target + actual for a given day.
// Defaults to today. Auto-creates a default target if none exists.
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

  let target = await db.revenueTarget.findFirst({
    where: { tenantId: ctx.tenant.id, date: { gte: startOfDay, lt: endOfDay } },
  })

  // Auto-bootstrap a daily target the first time
  if (!target) {
    target = await db.revenueTarget.create({
      data: {
        tenantId: ctx.tenant.id,
        date: startOfDay,
        targetAmount: DEFAULT_DAILY_TARGET,
        actualAmount: 0,
      },
    })
  }

  // Auto-sum today's actual from OrderEvent (last 24h)
  const orderAgg = await db.orderEvent.aggregate({
    where: { tenantId: ctx.tenant.id, createdAt: { gte: startOfDay, lt: endOfDay } },
    _sum: { totalAmount: true },
  })
  const computedActual = Number(orderAgg._sum.totalAmount || 0)

  // If computed actual > stored actual, sync it
  let actual = target.actualAmount
  if (computedActual > target.actualAmount) {
    actual = computedActual
    target = await db.revenueTarget.update({
      where: { id: target.id },
      data: {
        actualAmount: computedActual,
        achievedAt: computedActual >= target.targetAmount ? new Date() : target.achievedAt,
      },
    })
  }

  const progress = target.targetAmount > 0
    ? Math.min(100, Math.round((actual / target.targetAmount) * 100))
    : 0

  return json({
    date: startOfDay.toISOString().slice(0, 10),
    target: {
      id: target.id,
      targetAmount: target.targetAmount,
      actualAmount: actual,
      achievedAt: target.achievedAt,
      progress,
      remaining: Math.max(0, target.targetAmount - actual),
      isAchieved: actual >= target.targetAmount,
    },
  })
}

// ─── POST /api/v1/ops/revenue ────────────────────────────────────────────────
// Set or update today's revenue target (and optional manual actual override).
const createSchema = z.object({
  date: z.string().optional(),
  targetAmount: z.number().min(0).optional(),
  actualAmount: z.number().min(0).optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const date = parsed.data.date ? new Date(parsed.data.date) : new Date()
  if (isNaN(date.getTime())) return errorResponse("Invalid date", 422)
  date.setHours(0, 0, 0, 0)

  const startOfDay = date
  const endOfDay = new Date(startOfDay)
  endOfDay.setDate(endOfDay.getDate() + 1)

  let target = await db.revenueTarget.findFirst({
    where: { tenantId: ctx.tenant.id, date: { gte: startOfDay, lt: endOfDay } },
  })

  const data: any = {}
  if (parsed.data.targetAmount !== undefined) data.targetAmount = parsed.data.targetAmount
  if (parsed.data.actualAmount !== undefined) data.actualAmount = parsed.data.actualAmount

  if (target) {
    target = await db.revenueTarget.update({ where: { id: target.id }, data })
  } else {
    target = await db.revenueTarget.create({
      data: {
        tenantId: ctx.tenant.id,
        date: startOfDay,
        targetAmount: parsed.data.targetAmount ?? DEFAULT_DAILY_TARGET,
        actualAmount: parsed.data.actualAmount ?? 0,
      },
    })
  }

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "session_started",
    properties: { action: "revenue_target_updated", targetId: target.id },
  }).catch(() => {})

  const actual = target.actualAmount
  const progress = target.targetAmount > 0
    ? Math.min(100, Math.round((actual / target.targetAmount) * 100))
    : 0

  return json({
    target: {
      id: target.id,
      targetAmount: target.targetAmount,
      actualAmount: actual,
      progress,
      remaining: Math.max(0, target.targetAmount - actual),
      isAchieved: actual >= target.targetAmount,
    },
  })
}

// Default ₹5000 daily target — owner can edit. Picked conservatively for Indian MSMEs.
const DEFAULT_DAILY_TARGET = 5000
