import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { triggerSync } from "@/lib/integrations/sync-engine"

export const runtime = "nodejs"
export const maxDuration = 30

// POST /api/v1/integrations/connections/:id/sync — trigger a manual sync job
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") return errorResponse("Only the owner can trigger syncs", 403)

  const { id } = await params
  const body = await req.json().catch(() => ({}))
  const jobType = (body as any).jobType || "fetch_delta"

  const result = await triggerSync(ctx.tenant.id, id, jobType)
  if (result.error) return errorResponse(result.error, 400)

  return json(result)
}
