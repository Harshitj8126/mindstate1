import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { correctWarrantyOcr } from "@/lib/elec-erp/warranty-ocr-service"
export const runtime = "nodejs"

const schema = z.object({
  brand: z.string().optional(),
  model: z.string().optional(),
  serialNumber: z.string().optional(),
  warrantyStartDate: z.string().optional(), // ISO
  warrantyEndDate: z.string().optional(), // ISO
  warrantyMonths: z.number().int().optional(),
  terms: z.string().optional(),
  exclusions: z.string().optional(),
  inclusions: z.string().optional(),
  provider: z.string().optional(),
  customerName: z.string().optional(),
  customerPhone: z.string().optional(),
})

// ─── POST /api/v1/electronics/warranty-cards/[id]/ocr-correct ───────────────────
// Apply manual corrections to OCR-extracted fields; the diff is recorded for
// AI accuracy reporting (getOcrAccuracy).
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const result = await correctWarrantyOcr(ctx.tenant.id, id, parsed.data)
    return json({ result })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to apply OCR corrections", 422)
  }
}
