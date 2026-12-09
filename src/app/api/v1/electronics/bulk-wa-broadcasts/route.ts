import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import {
  createBroadcast,
  listBroadcasts,
  type CreateBroadcastInput,
} from "@/lib/elec-erp/bulk-wa-broadcast-service"
export const runtime = "nodejs"

const createSchema = z.object({
  broadcastName: z.string().min(1, "broadcastName required"),
  targetSegment: z.string().min(1, "targetSegment required"),
  messageTemplate: z.string().min(1, "messageTemplate required"),
  productIds: z.array(z.string()).optional(),
  campaignType: z.string().optional(),
  scheduledAt: z.coerce.date(),
})

// ─── POST /api/v1/electronics/bulk-wa-broadcasts ─────────────────────────────
// Create a bulk WhatsApp broadcast. status='scheduled' if scheduledAt is in
// the future, else 'draft'.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  const d = parsed.data
  const input: CreateBroadcastInput = {
    broadcastName: d.broadcastName,
    targetSegment: d.targetSegment,
    messageTemplate: d.messageTemplate,
    productIds: d.productIds,
    campaignType: d.campaignType,
    scheduledAt: d.scheduledAt,
  }
  try {
    const broadcast = await createBroadcast(ctx.tenant.id, input)
    return json({ broadcast }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create bulk WA broadcast", 422)
  }
}

// ─── GET /api/v1/electronics/bulk-wa-broadcasts ──────────────────────────────
// List bulk WA broadcasts. Filter: campaignType, status, dateFrom, dateTo,
// page, pageSize.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const page = Math.max(1, parseInt(sp.get("page") || "1", 10) || 1)
  const pageSize = Math.min(Math.max(parseInt(sp.get("pageSize") || "20", 10) || 20, 1), 100)
  const campaignType = sp.get("campaignType") || undefined
  const status = sp.get("status") || undefined
  const dateFrom = sp.get("dateFrom")
  const dateTo = sp.get("dateTo")
  const dateRange =
    dateFrom || dateTo ? {
      from: dateFrom ? new Date(dateFrom) : undefined,
      to: dateTo ? new Date(dateTo) : undefined,
    } : undefined

  try {
    const result = await listBroadcasts(ctx.tenant.id, {
      campaignType, status, dateRange, page, pageSize,
    })
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list bulk WA broadcasts", 422)
  }
}
