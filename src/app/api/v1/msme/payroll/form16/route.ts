import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { generateForm16 } from "@/lib/msme-erp/payroll-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const employeeContactId = url.searchParams.get("employeeContactId")
  const fy = url.searchParams.get("fy")
  if (!employeeContactId) return errorResponse("employeeContactId is required", 422)
  if (!fy) return errorResponse("fy is required", 422)
  try {
    const result = await generateForm16(ctx.tenant.id, employeeContactId, fy)
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to generate Form 16", 422)
  }
}
