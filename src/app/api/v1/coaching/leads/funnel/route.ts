import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getFunnel } from "@/lib/coaching-erp/lead-service"

// ─── GET /api/v1/coaching/leads/funnel ──────────────────────────────────────
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const funnel = await getFunnel(ctx.tenant.id)
  return json(funnel)
}
