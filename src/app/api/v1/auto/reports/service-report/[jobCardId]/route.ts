import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { generateServiceReport } from "@/lib/auto-erp/service-report-service"
export const runtime = "nodejs"
export async function GET(req: NextRequest, { params }: { params: Promise<{ jobCardId: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "auto_service") return errorResponse("Auto service only", 403)
  const { jobCardId } = await params
  try { const report = await generateServiceReport(ctx.tenant.id, jobCardId); if (!report) return errorResponse("Not found", 404); return json({ report }) }
  catch (e: any) { return errorResponse(e?.message || "Failed", 500) }
}
