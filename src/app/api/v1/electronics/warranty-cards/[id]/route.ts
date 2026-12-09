import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getWarrantyCard, updateWarrantyCardFields } from "@/lib/elec-erp/warranty-card-service"
export const runtime = "nodejs"

const patchSchema = z.object({
  brand: z.string().optional(),
  model: z.string().optional(),
  serialNumber: z.string().optional(),
  warrantyStartDate: z.coerce.date().optional(),
  warrantyEndDate: z.coerce.date().optional(),
  warrantyMonths: z.number().int().optional(),
  terms: z.string().optional(),
  exclusions: z.string().optional(),
  inclusions: z.string().optional(),
  provider: z.string().optional(),
  ocrRawText: z.string().optional(),
  ocrConfidence: z.number().optional(),
  ocrProcessedAt: z.coerce.date().optional(),
  saleId: z.string().optional(),
  productId: z.string().optional(),
  serialId: z.string().optional(),
})

// ─── GET /api/v1/electronics/warranty-cards/[id] ──────────────────────────────
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const card = await getWarrantyCard(ctx.tenant.id, id)
    if (!card) return errorResponse("Warranty card not found", 404)
    return json({ card })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch warranty card", 422)
  }
}

// ─── PATCH /api/v1/electronics/warranty-cards/[id] ───────────────────────────
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const card = await updateWarrantyCardFields(ctx.tenant.id, id, parsed.data)
    return json({ card })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to update warranty card", 422)
  }
}
