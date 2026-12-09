import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"

export const runtime = "nodejs"

// ─── GET /api/v1/copilot/approvals ─────────────────────────────────────────
// List pending Copilot approvals for the current tenant.
// Used by the frontend <CopilotApprovalCard> component to render the
// approval queue.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const status = url.searchParams.get("status") || "pending"
  try {
    const where: any = { tenantId: ctx.tenant.id }
    if (status !== "all") where.status = status
    const approvals = await db.copilotPendingApproval.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: 20,
    })
    return json({
      approvals: approvals.map((a) => ({
        id: a.id,
        sessionId: a.sessionId,
        proposal: a.proposal ? JSON.parse(a.proposal) : null,
        status: a.status,
        createdAt: a.createdAt,
        expiresAt: a.expiresAt,
      })),
    })
  } catch (err: any) {
    return errorResponse(`Failed to list approvals: ${err?.message || "Unknown error"}`, 500)
  }
}
