import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import * as svc from "@/lib/auto-erp/auto-service"

export const runtime = "nodejs"

export async function GET(req: NextRequest, { params }: { params: Promise<{ vehicleId: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "auto_service") return errorResponse("Auto service only", 403)
  const { vehicleId } = await params
  try {
    const history = await svc.getVehicleHistory(ctx.tenant.id, vehicleId)
    return json(history)
  } catch (e: any) {
    return errorResponse(e.message, 404)
  }
}
