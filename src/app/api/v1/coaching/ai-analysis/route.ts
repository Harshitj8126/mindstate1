// GET /api/v1/coaching/ai-analysis — list (filter: studentId, analysisType)
import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { listAnalyses } from "@/lib/coaching-erp/ai-analysis-service"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)

  const studentId = req.nextUrl.searchParams.get("studentId") || undefined
  const analysisType = req.nextUrl.searchParams.get("analysisType") || undefined
  const limit = req.nextUrl.searchParams.get("limit") ? Number(req.nextUrl.searchParams.get("limit")) : 20

  const result = await listAnalyses(ctx.tenant.id, { studentId, analysisType, limit })
  return json(result)
}
