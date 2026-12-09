import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { pullFromAsset } from "@/lib/elec-erp/online-order-service"
export const runtime = "nodejs"

// ─── POST /api/v1/electronics/online-orders/pull-asset ──────────────────────
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const created = await pullFromAsset(ctx.tenant.id)
    return json({ created, count: created.length })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to pull orders from ASSET", 422)
  }
}
