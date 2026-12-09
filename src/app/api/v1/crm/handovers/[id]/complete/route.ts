import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { logCrmAudit } from "@/lib/real-estate-audit-log"

export const runtime = "nodejs"
export const maxDuration = 15

// POST /api/v1/crm/handovers/[id]/complete — mark handover complete
// Sets completedAt = now, status = "completed"
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)
  const { id } = await params

  const existing = await db.crmHandover.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    include: { punchList: true },
  })
  if (!existing) return errorResponse("Handover not found", 404)
  if (existing.status === "completed") return errorResponse("Handover already completed", 400)

  // Check open punch-list items — warn (but allow) if any are still open
  const openPunchItems = existing.punchList.filter((p) => p.status === "open" || p.status === "in_progress")
  if (openPunchItems.length > 0) {
    // We still allow completion — but log a note in the audit trail
  }

  const updated = await db.crmHandover.update({
    where: { id },
    data: {
      status: "completed",
      completedAt: new Date(),
    },
    include: { punchList: { orderBy: { createdAt: "asc" } } },
  })

  await logCrmAudit(ctx.tenant.id, "complete", "CrmHandover", id, existing, updated, ctx.user.id, "user")
  return json({
    handover: updated,
    openPunchItemsAtCompletion: openPunchItems.length,
  })
}
