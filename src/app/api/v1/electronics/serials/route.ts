import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { addSerial, listSerials } from "@/lib/elec-erp/serial-service"
export const runtime = "nodejs"

// ─── POST /api/v1/electronics/serials ────────────────────────────────────────
const addSchema = z.object({
  productId: z.string().min(1),
  serialNumber: z.string().min(1),
  imei1: z.string().optional().nullable(),
  imei2: z.string().optional().nullable(),
  barcode: z.string().optional().nullable(),
  batchNo: z.string().optional().nullable(),
  condition: z.string().optional(),
  receivedFrom: z.string().optional().nullable(),
  receivedPoId: z.string().optional().nullable(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = addSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const serial = await addSerial(ctx.tenant.id, parsed.data)
    return json({ serial }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to add serial", 422)
  }
}

// ─── GET /api/v1/electronics/serials ──────────────────────────────────────────
// list (filter: productId, status, batchNo, dateRange, page, pageSize)
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const page = parseInt(sp.get("page") || "1", 10) || 1
  const pageSize = parseInt(sp.get("pageSize") || "20", 10) || 20
  const dateFrom = sp.get("dateFrom")
  const dateTo = sp.get("dateTo")
  try {
    const result = await listSerials(ctx.tenant.id, {
      productId: sp.get("productId") || undefined,
      status: sp.get("status") || undefined,
      batchNo: sp.get("batchNo") || undefined,
      receivedFrom: sp.get("receivedFrom") || undefined,
      dateRange: (dateFrom || dateTo)
        ? { from: dateFrom ? new Date(dateFrom) : undefined, to: dateTo ? new Date(dateTo) : undefined }
        : undefined,
      page,
      pageSize,
    })
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list serials", 422)
  }
}


