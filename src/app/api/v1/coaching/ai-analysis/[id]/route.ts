// GET /api/v1/coaching/ai-analysis/[id] — return analysis with parent narrative
import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getAnalysis } from "@/lib/coaching-erp/ai-analysis-service"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)

  const { id } = await params
  const analysis = await getAnalysis(ctx.tenant.id, id)
  if (!analysis) return errorResponse("Analysis not found", 404)
  return json(analysis)
}
