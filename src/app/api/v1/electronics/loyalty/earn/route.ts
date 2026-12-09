import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { earnPoints } from "@/lib/elec-erp/loyalty-service"
export const runtime = "nodejs"

const schema = z.object({
  customerPhone: z.string().min(1, "customerPhone required"),
  amount: z.number().min(0, "amount must be >= 0"),
  referenceType: z.string().min(1, "referenceType required"), // sale | amc | service | exchange
  referenceId: z.string().min(1, "referenceId required"),
})

// ─── POST /api/v1/electronics/loyalty/earn ──────────────────────────────────────
// Earn loyalty points for a customer. The tier multiplier is applied; tier is
// recomputed (and bumped if applicable).
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const result = await earnPoints(
      ctx.tenant.id,
      parsed.data.customerPhone,
      parsed.data.amount,
      parsed.data.referenceType,
      parsed.data.referenceId,
    )
    return json({ result })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to earn points", 422)
  }
}
