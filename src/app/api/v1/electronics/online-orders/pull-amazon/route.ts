import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { pullFromAmazon } from "@/lib/elec-erp/online-order-service"
export const runtime = "nodejs"

// ─── POST /api/v1/electronics/online-orders/pull-amazon ─────────────────────
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const created = await pullFromAmazon(ctx.tenant.id)
    return json({ created, count: created.length })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to pull orders from Amazon", 422)
  }
}
