import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { tool_check_due_services } from "@/lib/auto-erp/auto-ai-tools"
export const runtime = "nodejs"
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "auto_service") return errorResponse("Auto service only", 403)
  try { const result = await tool_check_due_services(ctx.tenant.id, {}); return json(result) }
  catch (e: any) { return errorResponse(e?.message || "Failed", 500) }
}
