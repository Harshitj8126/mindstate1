import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { logCrmAudit } from "@/lib/real-estate-audit-log"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

const assignSchema = z.object({
  assignedTo: z.string().min(1),
})

// POST /api/v1/crm/service-requests/[id]/assign — assign service request
// Sets status = "assigned", assignedTo = body.assignedTo
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  const parsed = assignSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const existing = await db.crmServiceRequest.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Service request not found", 404)
  if (existing.status === "resolved" || existing.status === "closed") {
    return errorResponse(`Service request already ${existing.status}`, 400)
  }

  const updated = await db.crmServiceRequest.update({
    where: { id },
    data: {
      assignedTo: parsed.data.assignedTo,
      status: "assigned",
    },
  })

  await logCrmAudit(ctx.tenant.id, "status_change", "CrmServiceRequest", id, existing, updated, ctx.user.id)
  return json({ serviceRequest: updated })
}
