import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { logCrmAudit } from "@/lib/real-estate-audit-log"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

const resolveSchema = z.object({
  resolution: z.string().min(1),
  rating: z.number().int().min(1).max(5).optional(),
})

// POST /api/v1/crm/service-requests/[id]/resolve — resolve service request
// Sets status = "resolved", resolvedAt = now, resolution, optional rating
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  const parsed = resolveSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const existing = await db.crmServiceRequest.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Service request not found", 404)
  if (existing.status === "resolved" || existing.status === "closed") {
    return errorResponse(`Service request already ${existing.status}`, 400)
  }

  const updated = await db.crmServiceRequest.update({
    where: { id },
    data: {
      status: "resolved",
      resolvedAt: new Date(),
      resolution: parsed.data.resolution,
      rating: parsed.data.rating,
    },
  })

  await logCrmAudit(ctx.tenant.id, "resolve", "CrmServiceRequest", id, existing, updated, ctx.user.id)
  return json({ serviceRequest: updated })
}
