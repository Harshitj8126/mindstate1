import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getDueRefills } from "@/lib/pharmacy-erp/chronic-patient-service"
export const runtime = "nodejs"
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const patients = await getDueRefills(ctx.tenant.id)
  return json({ dueRefills: patients, count: patients.length })
}
