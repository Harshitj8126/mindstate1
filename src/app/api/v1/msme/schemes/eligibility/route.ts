import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { checkAllSchemes } from "@/lib/msme-erp/scheme-eligibility-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const results = await checkAllSchemes(ctx.tenant.id)
    return json({ results })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to check schemes", 422)
  }
}
