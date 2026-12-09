import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import * as svc from "@/lib/auto-erp/auto-service"

export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "auto_service") return errorResponse("Auto service only", 403)
  const bays = await svc.listBays(ctx.tenant.id)
  const status = bays.map((b) => ({
    id: b.id,
    bayNumber: b.bayNumber,
    bayType: b.bayType,
    isActive: b.isActive,
    occupied: !!b.currentJobCardId,
    currentJobCardId: b.currentJobCardId,
  }))
  const occupied = status.filter((b) => b.occupied).length
  const available = status.filter((b) => b.isActive && !b.occupied).length
  return json({ total: status.length, occupied, available, bays: status })
}
