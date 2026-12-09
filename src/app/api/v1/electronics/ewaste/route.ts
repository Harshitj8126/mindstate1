import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { logEwaste, listEwaste } from "@/lib/elec-erp/ewaste-service"
export const runtime = "nodejs"

const logSchema = z.object({
  sourceType: z.string().min(1, "sourceType is required"),
  sourceId: z.string().optional().nullable(),
  customerPhone: z.string().optional().nullable(),
  customerName: z.string().optional().nullable(),
  category: z.string().min(1, "category is required"),
  brand: z.string().optional().nullable(),
  model: z.string().optional().nullable(),
  serialNumber: z.string().optional().nullable(),
  weightKg: z.number().min(0).optional().nullable(),
  condition: z.string().optional().nullable(),
  photosJson: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
  collectedBy: z.string().optional().nullable(),
  recyclingPartnerId: z.string().optional().nullable(),
})

// ─── POST /api/v1/electronics/ewaste ──────────────────────────────────────────
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = logSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const log = await logEwaste(ctx.tenant.id, parsed.data)
    return json({ log }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to log e-waste", 422)
  }
}

// ─── GET /api/v1/electronics/ewaste ───────────────────────────────────────────
// list (filter: category, disposalStatus, dateFrom, dateTo, page, pageSize)
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const page = parseInt(sp.get("page") || "1", 10) || 1
  const pageSize = parseInt(sp.get("pageSize") || "20", 10) || 20
  const dateFrom = sp.get("dateFrom")
  const dateTo = sp.get("dateTo")
  try {
    const result = await listEwaste(ctx.tenant.id, {
      category: sp.get("category") || undefined,
      disposalStatus: sp.get("disposalStatus") || undefined,
      dateRange: (dateFrom || dateTo)
        ? { from: dateFrom ? new Date(dateFrom) : undefined, to: dateTo ? new Date(dateTo) : undefined }
        : undefined,
      page,
      pageSize,
    })
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list e-waste", 422)
  }
}
