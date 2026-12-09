import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getOutstandingJobWork } from "@/lib/msme-erp/job-work-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const outstanding = await getOutstandingJobWork(ctx.tenant.id)
    return json({ outstanding })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch outstanding job work", 422)
  }
}
