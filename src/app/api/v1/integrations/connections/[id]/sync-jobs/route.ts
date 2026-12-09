import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { listSyncJobs } from "@/lib/integrations/connection-service"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/integrations/connections/:id/sync-jobs — sync history for this connection
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") return errorResponse("Only the owner can view sync history", 403)

  const { id } = await params
  const jobs = await listSyncJobs(ctx.tenant.id, id)
  return json({
    syncJobs: jobs.map((j: any) => ({
      id: j.id, jobType: j.jobType, status: j.status,
      recordsProcessed: j.recordsProcessed, recordsFailed: j.recordsFailed,
      attemptCount: j.attemptCount, errorDetail: j.errorDetail,
      startedAt: j.startedAt?.toISOString() ?? null,
      finishedAt: j.finishedAt?.toISOString() ?? null,
      createdAt: j.createdAt.toISOString(),
    })),
  })
}
