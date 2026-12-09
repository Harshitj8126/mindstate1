import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { logCrmAudit } from "@/lib/real-estate-audit-log"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

const verifySchema = z.object({
  certifiedBy: z.string().min(1),
  photos: z.array(z.string()).optional(),
  notes: z.string().optional(),
})

// POST /api/v1/crm/construction-milestones/[id]/verify — verify milestone
// Sets certifiedBy, certifiedAt = now, status = "verified", completionPct = 100, photos
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  const parsed = verifySchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const existing = await db.crmConstructionMilestone.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Milestone not found", 404)
  if (existing.status === "verified") return errorResponse("Milestone already verified", 400)

  const updated = await db.crmConstructionMilestone.update({
    where: { id },
    data: {
      certifiedBy: parsed.data.certifiedBy,
      certifiedAt: new Date(),
      status: "verified",
      completionPct: 100,
      completedDate: existing.completedDate ?? new Date(),
      evidencePhotos: parsed.data.photos
        ? JSON.stringify(parsed.data.photos)
        : existing.evidencePhotos,
      notes: parsed.data.notes ?? existing.notes,
    },
  })

  await logCrmAudit(ctx.tenant.id, "verify", "CrmConstructionMilestone", id, existing, updated, ctx.user.id)
  return json({ milestone: updated })
}
