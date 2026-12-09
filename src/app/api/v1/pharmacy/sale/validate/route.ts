// POST /api/v1/pharmacy/sale/validate
import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { validateSale } from "@/lib/pharmacy-erp/billing-service"
export const runtime = "nodejs"
const saleSchema = z.object({
  items: z.array(z.object({ drugId: z.string(), quantity: z.number().int().positive(), unitPrice: z.number().positive(), batchId: z.string().optional() })),
  prescriptionId: z.string().optional(),
  pharmacistRegNumber: z.string(),
  patientName: z.string().optional(),
  patientPhone: z.string().optional(),
  prescriberName: z.string().optional(),
  discountPercent: z.number().optional(),
})
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any
  try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = saleSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  const result = await validateSale(ctx.tenant.id, parsed.data as any)
  return json(result)
}
