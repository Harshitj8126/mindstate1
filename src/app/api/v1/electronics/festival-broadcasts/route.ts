import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import {
  scheduleFestivalBroadcast,
  type FestivalBroadcastInput,
  type TargetSegment,
} from "@/lib/elec-erp/festival-broadcast-service"
export const runtime = "nodejs"

const segmentSchema = z.string().refine((s) => {
  return (
    s === "all_buyers" ||
    s === "amc_holders" ||
    s === "warranty_expiring" ||
    s === "exchange_interested" ||
    s.startsWith("past_buyers_category_")
  )
}, "Invalid target segment")

const scheduleSchema = z.object({
  festivalName: z.string().min(1, "festivalName required"),
  festivalDate: z.coerce.date(),
  campaignName: z.string().min(1, "campaignName required"),
  targetSegment: segmentSchema,
  productIds: z.array(z.string()).optional(),
  offerJson: z.record(z.any()).optional(),
  messageTemplate: z.string().optional(),
  scheduledAt: z.coerce.date().optional(),
})

// ─── POST /api/v1/electronics/festival-broadcasts ──────────────────────────────
// Schedule a festival offer broadcast to a target segment.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = scheduleSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  const data = parsed.data
  const input: FestivalBroadcastInput = {
    festivalName: data.festivalName,
    festivalDate: data.festivalDate,
    campaignName: data.campaignName,
    targetSegment: data.targetSegment as TargetSegment,
    productIds: data.productIds,
    offerJson: data.offerJson,
    messageTemplate: data.messageTemplate,
    scheduledAt: data.scheduledAt ?? new Date(),
  }
  try {
    const broadcast = await scheduleFestivalBroadcast(ctx.tenant.id, input)
    return json({ broadcast }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to schedule festival broadcast", 422)
  }
}

// ─── GET /api/v1/electronics/festival-broadcasts ───────────────────────────────
// List festival broadcasts. Filter: status, festivalName, dateRange
// (dateFrom/dateTo on festivalDate), page, pageSize.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const page = Math.max(1, parseInt(sp.get("page") || "1", 10) || 1)
  const pageSize = Math.min(Math.max(parseInt(sp.get("pageSize") || "20", 10) || 20, 1), 100)
  const dateFrom = sp.get("dateFrom")
  const dateTo = sp.get("dateTo")

  const where: any = { tenantId: ctx.tenant.id }
  if (sp.get("status")) where.status = sp.get("status")!
  if (sp.get("festivalName")) where.festivalName = { contains: sp.get("festivalName") }
  if (dateFrom || dateTo) {
    where.festivalDate = {}
    if (dateFrom) where.festivalDate.gte = new Date(dateFrom)
    if (dateTo) where.festivalDate.lte = new Date(dateTo)
  }

  try {
    const [broadcasts, total] = await Promise.all([
      db.elecFestivalBroadcast.findMany({
        where,
        orderBy: { festivalDate: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      db.elecFestivalBroadcast.count({ where }),
    ])
    return json({ broadcasts, total, page, pageSize })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list festival broadcasts", 422)
  }
}
