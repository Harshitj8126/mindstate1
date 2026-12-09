import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { logCrmAudit } from "@/lib/real-estate-audit-log"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

const completeSchema = z.object({
  customerRating: z.number().int().min(1).max(5),
  customerFeedback: z.string().optional(),
  photos: z.array(z.string()).optional(),
  agentNotes: z.string().optional(),
})

// POST /api/v1/crm/site-visits/[id]/complete — complete a site visit
// Sets status = "completed", customerRating, customerFeedback, photos, agentNotes,
// checkOutAt = now (if not already set)
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  const parsed = completeSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const existing = await db.crmSiteVisit.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Site visit not found", 404)
  if (existing.status === "completed") return errorResponse("Site visit already completed", 400)
  if (existing.status === "cancelled") return errorResponse("Cannot complete a cancelled site visit", 400)

  const updated = await db.crmSiteVisit.update({
    where: { id },
    data: {
      status: "completed",
      customerRating: parsed.data.customerRating,
      customerFeedback: parsed.data.customerFeedback,
      photos: parsed.data.photos ? JSON.stringify(parsed.data.photos) : existing.photos,
      agentNotes: parsed.data.agentNotes ?? existing.agentNotes,
      checkOutAt: existing.checkOutAt ?? new Date(),
    },
    include: {
      lead: { select: { id: true, name: true, phone: true } },
      property: { select: { id: true, title: true, location: true } },
    },
  })

  await logCrmAudit(ctx.tenant.id, "status_change", "CrmSiteVisit", id, existing, updated, ctx.user.id)
  return json({ visit: updated })
}
