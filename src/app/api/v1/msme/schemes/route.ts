import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getEligibilityList } from "@/lib/msme-erp/scheme-eligibility-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const list = await getEligibilityList(ctx.tenant.id)
    return json({ list })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list schemes", 422)
  }
}
