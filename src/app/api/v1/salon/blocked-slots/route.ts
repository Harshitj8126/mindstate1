import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/salon/blocked-slots?from=YYYY-MM-DD&to=YYYY-MM-DD&stylistId=...
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") {
    return errorResponse("Salon module only", 403)
  }

  const from = req.nextUrl.searchParams.get("from")
  const to = req.nextUrl.searchParams.get("to")
  const stylistId = req.nextUrl.searchParams.get("stylistId")

  const where: any = { tenantId: ctx.tenant.id }
  if (stylistId) where.stylistId = stylistId
  if (from || to) {
    where.OR = [
      { startAt: { gte: from ? new Date(from) : undefined, lte: to ? new Date(to) : undefined } },
      { isRecurring: true },
    ]
  }

  const blocks = await db.salonBlockedSlot.findMany({
    where,
    include: { stylist: { select: { id: true, name: true } } },
    orderBy: { startAt: "asc" },
  })
  return json({ blockedSlots: blocks, count: blocks.length })
}

const blockSchema = z.object({
  stylistId: z.string().optional().nullable(),
  startAt: z.string(),
  endAt: z.string(),
  reason: z.string().optional(),
  isRecurring: z.boolean().optional(),
  recurrencePattern: z.any().optional(),
})

// POST /api/v1/salon/blocked-slots — create a blocked slot
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)

  const body = await req.json().catch(() => ({}))
  const parsed = blockSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const block = await db.salonBlockedSlot.create({
    data: {
      tenantId: ctx.tenant.id,
      stylistId: parsed.data.stylistId || null,
      startAt: new Date(parsed.data.startAt),
      endAt: new Date(parsed.data.endAt),
      reason: parsed.data.reason || null,
      isRecurring: parsed.data.isRecurring || false,
      recurrencePattern: parsed.data.recurrencePattern ? JSON.stringify(parsed.data.recurrencePattern) : null,
    },
  })
  return json({ blockedSlot: block }, 201)
}
