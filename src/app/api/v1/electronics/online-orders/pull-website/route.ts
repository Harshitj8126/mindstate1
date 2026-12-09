import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { pullFromOwnWebsite } from "@/lib/elec-erp/online-order-service"
export const runtime = "nodejs"

// ─── POST /api/v1/electronics/online-orders/pull-website ────────────────────
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const created = await pullFromOwnWebsite(ctx.tenant.id)
    return json({ created, count: created.length })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to pull orders from own website", 422)
  }
}
