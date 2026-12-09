// GET /api/v1/pharmacy/prescriptions
import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getPrescriptions } from "@/lib/pharmacy-erp/prescription-service"
export const runtime = "nodejs"
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const status = url.searchParams.get("status") || undefined
  const prescriptions = await getPrescriptions(ctx.tenant.id, status)
  return json({ prescriptions })
}
