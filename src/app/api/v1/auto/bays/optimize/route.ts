import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { optimizeBayAssignment } from "@/lib/auto-erp/bay-optimizer-service"
export const runtime = "nodejs"
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "auto_service") return errorResponse("Auto service only", 403)
  try { const result = await optimizeBayAssignment(ctx.tenant.id); return json(result) }
  catch (e: any) { return errorResponse(e?.message || "Failed", 500) }
}
