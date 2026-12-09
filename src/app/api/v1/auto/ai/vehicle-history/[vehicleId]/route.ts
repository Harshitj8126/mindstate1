import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { tool_get_vehicle_history } from "@/lib/auto-erp/auto-ai-tools"
export const runtime = "nodejs"
export async function GET(req: NextRequest, { params }: { params: Promise<{ vehicleId: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "auto_service") return errorResponse("Auto service only", 403)
  const { vehicleId } = await params
  try { const result = await tool_get_vehicle_history(ctx.tenant.id, { vehicleId }); return json(result) }
  catch (e: any) { return errorResponse(e?.message || "Failed", 500) }
}
