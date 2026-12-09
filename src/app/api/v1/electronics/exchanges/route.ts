import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { createExchange, getExchanges } from "@/lib/elec-erp/exchange-service"
export const runtime = "nodejs"

const createSchema = z.object({
  customerPhone: z.string().min(1, "customerPhone is required"),
  customerName: z.string().optional().nullable(),
  oldProductBrand: z.string().min(1, "oldProductBrand is required"),
  oldProductModel: z.string().min(1, "oldProductModel is required"),
  oldProductCategory: z.string().min(1, "oldProductCategory is required"),
  oldProductAgeYears: z.number().min(0).optional().nullable(),
  oldProductCondition: z.string().min(1, "oldProductCondition is required"),
  oldProductImageUrls: z.array(z.string()).optional().nullable(),
  oldProductSpecsJson: z.string().optional().nullable(),
  newProductId: z.string().optional().nullable(),
})

// ─── POST /api/v1/electronics/exchanges ─────────────────────────────────────
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const exchange = await createExchange(ctx.tenant.id, parsed.data)
    return json({ exchange }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create exchange", 422)
  }
}

// ─── GET /api/v1/electronics/exchanges ──────────────────────────────────────
// list (filter: status, customerPhone, dateRange, page, pageSize)
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const page = parseInt(sp.get("page") || "1", 10) || 1
  const pageSize = parseInt(sp.get("pageSize") || "20", 10) || 20
  const dateFrom = sp.get("dateFrom")
  const dateTo = sp.get("dateTo")
  try {
    const result = await getExchanges(ctx.tenant.id, {
      status: sp.get("status") || undefined,
      customerPhone: sp.get("customerPhone") || undefined,
      dateRange: (dateFrom || dateTo)
        ? { from: dateFrom ? new Date(dateFrom) : undefined, to: dateTo ? new Date(dateTo) : undefined }
        : undefined,
      page,
      pageSize,
    })
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list exchanges", 422)
  }
}
