import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { createEmiScheme, getEmiSchemes } from "@/lib/elec-erp/emi-service"
export const runtime = "nodejs"

const createSchema = z.object({
  partnerName: z.string().min(1, "partnerName is required"),
  partnerCode: z.string().min(1, "partnerCode is required"),
  schemeName: z.string().min(1, "schemeName is required"),
  isNoCostEmi: z.boolean().optional(),
  interestRatePct: z.number().min(0).optional().nullable(),
  tenures: z.array(z.number().int().min(1)).min(1),
  minAmount: z.number().min(0).optional(),
  maxAmount: z.number().min(0).optional(),
  processingFeePct: z.number().min(0).optional().nullable(),
  processingFeeFlat: z.number().min(0).optional().nullable(),
  downPaymentPct: z.number().min(0).optional(),
  effectiveFrom: z.coerce.date().optional(),
  effectiveUntil: z.coerce.date().optional().nullable(),
  partnerMerchantId: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
})

// ─── POST /api/v1/electronics/emi-schemes ──────────────────────────────────
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const scheme = await createEmiScheme(ctx.tenant.id, parsed.data)
    return json({ scheme }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create EMI scheme", 422)
  }
}

// ─── GET /api/v1/electronics/emi-schemes ────────────────────────────────────
// list (filter: partnerCode, isActive)
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const page = parseInt(sp.get("page") || "1", 10) || 1
  const pageSize = parseInt(sp.get("pageSize") || "20", 10) || 20
  const isActiveRaw = sp.get("isActive")
  try {
    const result = await getEmiSchemes(ctx.tenant.id, {
      partnerCode: sp.get("partnerCode") || undefined,
      isActive: isActiveRaw === "true" ? true : isActiveRaw === "false" ? false : undefined,
      page,
      pageSize,
    })
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list EMI schemes", 422)
  }
}
