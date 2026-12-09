import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getPayrollRunDetail } from "@/lib/msme-erp/payroll-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const run = await getPayrollRunDetail(ctx.tenant.id, id)
    if (!run) return errorResponse("Payroll run not found", 404)
    return json({ run })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch payroll run", 422)
  }
}
