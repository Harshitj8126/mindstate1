// GET /api/v1/coaching/doubts/[id] — return a single doubt
import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getDoubt } from "@/lib/coaching-erp/ai-doubt-service"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)

  const { id } = await params
  const doubt = await getDoubt(ctx.tenant.id, id)
  if (!doubt) return errorResponse("Doubt not found", 404)
  return json(doubt)
}
