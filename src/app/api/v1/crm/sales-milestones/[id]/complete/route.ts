import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { logCrmAudit } from "@/lib/real-estate-audit-log"

export const runtime = "nodejs"
export const maxDuration = 15

// POST /api/v1/crm/sales-milestones/[id]/complete — mark milestone complete
// Sets completedDate = now, status = "completed"
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)
  const { id } = await params

  const existing = await db.crmSalesMilestone.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Milestone not found", 404)
  if (existing.status === "completed") return errorResponse("Milestone already completed", 400)

  const updated = await db.crmSalesMilestone.update({
    where: { id },
    data: {
      status: "completed",
      completedDate: new Date(),
    },
  })

  await logCrmAudit(ctx.tenant.id, "complete", "CrmSalesMilestone", id, existing, updated, ctx.user.id)
  return json({ milestone: updated })
}
