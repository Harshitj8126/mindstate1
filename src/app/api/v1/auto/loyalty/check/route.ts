import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import * as svc from "@/lib/auto-erp/auto-service"

export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "auto_service") return errorResponse("Auto service only", 403)
  const phone = req.nextUrl.searchParams.get("customerPhone")
  if (!phone) return errorResponse("customerPhone query param is required", 422)
  const result = await svc.checkFreeServiceEligibility(ctx.tenant.id, phone)
  return json(result)
}
