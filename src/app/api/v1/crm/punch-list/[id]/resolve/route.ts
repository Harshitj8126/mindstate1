import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { logCrmAudit } from "@/lib/real-estate-audit-log"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

const resolveSchema = z.object({
  resolution: z.string().min(1),
  assignedTo: z.string().optional(),
})

// POST /api/v1/crm/punch-list/[id]/resolve — mark punch-list item resolved
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  const parsed = resolveSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const existing = await db.crmPunchListItem.findUnique({
    where: { id },
    include: { handover: { select: { id: true, tenantId: true } } },
  })
  if (!existing || existing.handover?.tenantId !== ctx.tenant.id) {
    return errorResponse("Punch list item not found", 404)
  }
  if (existing.status === "resolved" || existing.status === "closed") {
    return errorResponse(`Punch list item already ${existing.status}`, 400)
  }

  const updated = await db.crmPunchListItem.update({
    where: { id },
    data: {
      status: "resolved",
      resolution: parsed.data.resolution,
      resolvedAt: new Date(),
      assignedTo: parsed.data.assignedTo ?? existing.assignedTo,
    },
  })

  await logCrmAudit(ctx.tenant.id, "resolve", "CrmPunchListItem", id, existing, updated, ctx.user.id)
  return json({ punchListItem: updated })
}
