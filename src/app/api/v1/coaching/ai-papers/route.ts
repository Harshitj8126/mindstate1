// GET /api/v1/coaching/ai-papers — list AI papers (filter: status, batchId)
import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { listAiPapers } from "@/lib/coaching-erp/ai-paper-service"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)

  const status = req.nextUrl.searchParams.get("status") || undefined
  const batchId = req.nextUrl.searchParams.get("batchId") || undefined
  const limit = req.nextUrl.searchParams.get("limit") ? Number(req.nextUrl.searchParams.get("limit")) : 50

  const result = await listAiPapers(ctx.tenant.id, { status, batchId, limit })
  return json(result)
}
