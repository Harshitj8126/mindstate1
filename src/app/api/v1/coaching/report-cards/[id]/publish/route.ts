import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { publishReportCard } from "@/lib/coaching-erp/report-card-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const { id } = await params
  try {
    const updated = await publishReportCard(ctx.tenant.id, id)
    return json({ reportCard: updated })
  } catch (e: any) {
    return errorResponse(e.message || "Failed to publish report card", 400)
  }
}
