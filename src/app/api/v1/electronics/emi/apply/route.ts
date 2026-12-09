import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { applyEmi } from "@/lib/elec-erp/emi-service"
export const runtime = "nodejs"

const schema = z.object({
  saleId: z.string().min(1, "saleId is required").optional(),
  schemeId: z.string().min(1, "schemeId is required"),
  tenureMonths: z.number().int().min(1),
  downPayment: z.number().min(0),
  emiAmountMonthly: z.number().min(0),
  processingFee: z.number().min(0),
  partnerReferenceNo: z.string().optional().nullable(),
})

// We also accept saleId via the path-style query for cases where the route is
// invoked from the sale screen. To stay simple, body must include saleId.
// ─── POST /api/v1/electronics/emi/apply ─────────────────────────────────────
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  if (!parsed.data.saleId) return errorResponse("saleId is required", 422)
  try {
    const sale = await applyEmi(ctx.tenant.id, parsed.data.saleId!, {
      schemeId: parsed.data.schemeId,
      tenureMonths: parsed.data.tenureMonths,
      downPayment: parsed.data.downPayment,
      emiAmountMonthly: parsed.data.emiAmountMonthly,
      processingFee: parsed.data.processingFee,
      partnerReferenceNo: parsed.data.partnerReferenceNo ?? null,
    })
    return json({ sale })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to apply EMI", 422)
  }
}
