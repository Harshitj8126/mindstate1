import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { autoGradeAttempt } from "@/lib/coaching-erp/attempt-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const { id } = await params
  try {
    const updated = await autoGradeAttempt(ctx.tenant.id, id)
    return json({ attempt: updated })
  } catch (e: any) {
    return errorResponse(e.message || "Failed to auto-grade attempt", 400)
  }
}
