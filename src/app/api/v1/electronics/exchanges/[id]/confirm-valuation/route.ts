import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { confirmValuation } from "@/lib/elec-erp/exchange-valuation-service"
export const runtime = "nodejs"

const schema = z.object({
  finalValuation: z.number().min(0, "finalValuation must be >= 0"),
})

// ─── POST /api/v1/electronics/exchanges/[id]/confirm-valuation ───────────────────
// Confirm the dealer's final valuation; stamps the latest AI valuation log
// so the accuracy report can compute AI-vs-dealer delta.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const exchange = await confirmValuation(ctx.tenant.id, id, parsed.data.finalValuation)
    return json({ exchange })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to confirm valuation", 422)
  }
}
