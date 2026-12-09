import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import * as svc from "@/lib/auto-erp/auto-service"

export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "auto_service") return errorResponse("Auto service only", 403)
  const date = req.nextUrl.searchParams.get("date") || new Date().toISOString().slice(0, 10)
  const slots = await svc.getAvailableSlots(ctx.tenant.id, date)
  return json({ date, available: slots, allSlots: ["09:00-11:00", "11:00-13:00", "14:00-16:00", "16:00-18:00"] })
}
