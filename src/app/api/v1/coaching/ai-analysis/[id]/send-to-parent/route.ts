// POST /api/v1/coaching/ai-analysis/[id]/send-to-parent — dispatch WhatsApp narrative
import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { sendToParent } from "@/lib/coaching-erp/ai-analysis-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)

  const { id } = await params
  try {
    const result = await sendToParent(ctx.tenant.id, id)
    return json(result)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to send to parent", 422)
  }
}
