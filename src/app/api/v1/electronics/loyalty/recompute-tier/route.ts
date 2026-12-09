import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { recomputeTier } from "@/lib/elec-erp/loyalty-service"
export const runtime = "nodejs"

const schema = z.object({
  customerPhone: z.string().min(1, "customerPhone required"),
})

// ─── POST /api/v1/electronics/loyalty/recompute-tier ────────────────────────────
// Recompute the loyalty tier for a customer based on lifetimeValue.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const result = await recomputeTier(ctx.tenant.id, parsed.data.customerPhone)
    return json({ result })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to recompute tier", 422)
  }
}
