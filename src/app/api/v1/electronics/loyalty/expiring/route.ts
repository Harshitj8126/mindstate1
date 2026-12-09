import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getExpiringPoints } from "@/lib/elec-erp/loyalty-service"
export const runtime = "nodejs"

const schema = z.object({
  customerPhone: z.string().min(1, "customerPhone required"),
})

// ─── GET /api/v1/electronics/loyalty/expiring ───────────────────────────────────
// Points expiring in the next 30 days for a customer. Body: { customerPhone }
// (some clients send a body on GET — we also accept the customerPhone as a
// query param fallback for compatibility).
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any = {}
  try { body = await req.json() } catch { /* body optional — fall back to query */ }
  const queryPhone = req.nextUrl.searchParams.get("customerPhone")
  const phone = body.customerPhone || queryPhone
  const parsed = schema.safeParse({ customerPhone: phone })
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const result = await getExpiringPoints(ctx.tenant.id, parsed.data.customerPhone)
    return json({ result })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch expiring points", 422)
  }
}
