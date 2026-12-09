import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import * as svc from "@/lib/auto-erp/auto-service"

export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "auto_service") return errorResponse("Auto service only", 403)
  const vehicleId = req.nextUrl.searchParams.get("vehicleId")
  if (!vehicleId) return errorResponse("vehicleId query param is required", 422)
  try {
    const packages = await svc.listPackagesForVehicle(ctx.tenant.id, vehicleId)
    return json({ packages })
  } catch (e: any) {
    return errorResponse(e.message, 404)
  }
}
