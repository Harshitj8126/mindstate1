import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { calculateEmi } from "@/lib/elec-erp/emi-service"
export const runtime = "nodejs"

const schema = z.object({
  amount: z.number().min(0.01, "amount must be > 0"),
  partnerCode: z.string().min(1, "partnerCode is required"),
  tenureMonths: z.number().int().min(1, "tenureMonths must be > 0"),
  isNoCostEmi: z.boolean().optional(),
})

// ─── POST /api/v1/electronics/emi/calculate ────────────────────────────────
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const result = await calculateEmi(ctx.tenant.id, parsed.data)
    return json({ result })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to calculate EMI", 422)
  }
}
