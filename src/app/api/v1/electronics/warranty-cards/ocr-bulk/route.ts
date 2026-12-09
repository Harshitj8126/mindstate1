import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { bulkRunWarrantyOcr } from "@/lib/elec-erp/warranty-ocr-service"
export const runtime = "nodejs"

const schema = z.object({
  saleId: z.string().optional(),
  customerPhone: z.string().optional(),
  limit: z.number().int().min(1).max(200).optional(),
})

// ─── POST /api/v1/electronics/warranty-cards/ocr-bulk ──────────────────────────
// Bulk-run warranty OCR across cards that have not yet been processed.
// Body: filter { saleId?, customerPhone?, limit? }
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any = {}
  try { body = await req.json() } catch { /* body optional — empty filter is fine */ }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const result = await bulkRunWarrantyOcr(ctx.tenant.id, parsed.data)
    return json({ result })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to bulk-run warranty OCR", 422)
  }
}
