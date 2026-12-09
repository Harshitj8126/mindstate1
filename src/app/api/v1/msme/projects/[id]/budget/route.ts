import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getProjectBudgetConsumed } from "@/lib/msme-erp/timesheet-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const budget = await getProjectBudgetConsumed(ctx.tenant.id, id)
    return json(budget)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch project budget", 422)
  }
}
