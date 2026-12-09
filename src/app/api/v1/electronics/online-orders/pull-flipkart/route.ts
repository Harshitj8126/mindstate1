import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { pullFromFlipkart } from "@/lib/elec-erp/online-order-service"
export const runtime = "nodejs"

// ─── POST /api/v1/electronics/online-orders/pull-flipkart ───────────────────
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const created = await pullFromFlipkart(ctx.tenant.id)
    return json({ created, count: created.length })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to pull orders from Flipkart", 422)
  }
}
