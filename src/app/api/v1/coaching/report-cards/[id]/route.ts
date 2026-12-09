import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getReportCard } from "@/lib/coaching-erp/report-card-service"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const { id } = await params
  const rc = await getReportCard(ctx.tenant.id, id)
  if (!rc) return errorResponse("Report card not found", 404)
  return json({ reportCard: rc })
}
