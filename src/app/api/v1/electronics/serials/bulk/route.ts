import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { bulkAddSerials } from "@/lib/elec-erp/serial-service"
export const runtime = "nodejs"

// ─── POST /api/v1/electronics/serials/bulk ─────────────────────────────────────
const bulkSchema = z.object({
  productId: z.string().min(1),
  serials: z.array(
    z.object({
      serialNumber: z.string().min(1),
      imei1: z.string().optional().nullable(),
      imei2: z.string().optional().nullable(),
      barcode: z.string().optional().nullable(),
      batchNo: z.string().optional().nullable(),
      condition: z.string().optional(),
      receivedFrom: z.string().optional().nullable(),
      receivedPoId: z.string().optional().nullable(),
    }),
  ).min(1).max(1000),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = bulkSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const result = await bulkAddSerials(ctx.tenant.id, parsed.data.productId, parsed.data.serials)
    return json(result, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to bulk add serials", 422)
  }
}
