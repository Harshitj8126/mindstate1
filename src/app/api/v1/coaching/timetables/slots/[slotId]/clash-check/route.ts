import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { clashCheck } from "@/lib/coaching-erp/timetable-service"

// ─── POST /api/v1/coaching/timetables/slots/[slotId]/clash-check ────────────
// Preview clash for slot — returns { clashes, canSave }.
export async function POST(req: NextRequest, { params }: { params: Promise<{ slotId: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { slotId } = await params
  try {
    const result = await clashCheck(ctx.tenant.id, slotId)
    return json(result)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to check clashes", 422)
  }
}
