import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getBayUtilization } from "@/lib/auto-erp/bay-optimizer-service"
export const runtime = "nodejs"
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "auto_service") return errorResponse("Auto service only", 403)
  const sp = req.nextUrl.searchParams
  const from = sp.get("from") ? new Date(sp.get("from")!) : undefined
  const to = sp.get("to") ? new Date(sp.get("to")!) : undefined
  try { const result = await getBayUtilization(ctx.tenant.id, { from, to }); return json({ bays: result }) }
  catch (e: any) { return errorResponse(e?.message || "Failed", 500) }
}
