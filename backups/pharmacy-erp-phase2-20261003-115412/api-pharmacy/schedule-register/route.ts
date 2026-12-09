// GET /api/v1/pharmacy/schedule-register
import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getScheduleRegister, exportScheduleRegisterPDF } from "@/lib/pharmacy-erp/schedule-register-service"
export const runtime = "nodejs"
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const type = (url.searchParams.get("type") || "H") as "H" | "H1" | "X"
  const startDate = url.searchParams.get("startDate") ? new Date(url.searchParams.get("startDate")!) : undefined
  const endDate = url.searchParams.get("endDate") ? new Date(url.searchParams.get("endDate")!) : undefined
  const entries = await getScheduleRegister(ctx.tenant.id, type, startDate, endDate)
  return json({ entries })
}
