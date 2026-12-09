import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { generateForm16A } from "@/lib/msme-erp/tds-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const deducteeContactId = url.searchParams.get("deducteeContactId")
  const quarter = url.searchParams.get("quarter")
  const fy = url.searchParams.get("fy")
  if (!deducteeContactId || !quarter || !fy) return errorResponse("deducteeContactId, quarter, fy are required", 422)
  try {
    const result = await generateForm16A(ctx.tenant.id, deducteeContactId, parseInt(quarter), fy)
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to generate Form 16A", 422)
  }
}
