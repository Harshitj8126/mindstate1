import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import * as svc from "@/lib/auto-erp/auto-service"

export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "auto_service") return errorResponse("Auto service only", 403)
  const { technicians } = await svc.listTechnicians(ctx.tenant.id, { isActive: true, limit: 500 })
  const workloads: any[] = []
  for (const t of technicians) {
    const w = await svc.getTechnicianWorkload(ctx.tenant.id, t.id)
    workloads.push({
      technician: t,
      activeJobs: w.activeJobs,
      completedJobs: w.completedJobs,
      totalAssigned: w.totalAssigned,
    })
  }
  workloads.sort((a, b) => b.activeJobs - a.activeJobs)
  return json({ total: workloads.length, workloads })
}
