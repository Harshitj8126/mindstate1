import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { logCrmAudit } from "@/lib/real-estate-audit-log"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

const rescheduleSchema = z.object({
  newScheduledAt: z.string().min(1),
  reason: z.string().min(1),
})

// POST /api/v1/crm/site-visits/[id]/reschedule — reschedule a site visit
// Sets previousScheduledAt = current scheduledAt, updates scheduledAt to new value,
// status = "rescheduled", rescheduleReason = body.reason
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  const parsed = rescheduleSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const existing = await db.crmSiteVisit.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Site visit not found", 404)
  if (existing.status === "completed" || existing.status === "cancelled") {
    return errorResponse(`Cannot reschedule a ${existing.status} site visit`, 400)
  }

  const newDate = new Date(parsed.data.newScheduledAt)
  if (isNaN(newDate.getTime())) return errorResponse("Invalid newScheduledAt date", 422)

  const updated = await db.crmSiteVisit.update({
    where: { id },
    data: {
      previousScheduledAt: existing.scheduledAt,
      scheduledAt: newDate,
      status: "rescheduled",
      rescheduleReason: parsed.data.reason,
    },
    include: {
      lead: { select: { id: true, name: true, phone: true } },
      property: { select: { id: true, title: true, location: true } },
    },
  })

  await logCrmAudit(ctx.tenant.id, "status_change", "CrmSiteVisit", id, existing, updated, ctx.user.id)
  return json({ visit: updated })
}
