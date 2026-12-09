import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { compareEmi } from "@/lib/elec-erp/emi-service"
export const runtime = "nodejs"

const schema = z.object({
  amount: z.number().min(0.01, "amount must be > 0"),
  partnerCodes: z.array(z.string().min(1)).min(1, "at least one partnerCode is required"),
})

// ─── POST /api/v1/electronics/emi/compare ───────────────────────────────────
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const results = await compareEmi(ctx.tenant.id, parsed.data.amount, parsed.data.partnerCodes)
    return json({ results })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to compare EMI", 422)
  }
}
