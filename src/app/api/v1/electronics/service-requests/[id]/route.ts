import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"

const updateSchema = z.object({
  customerName: z.string().optional(),
  customerPhone: z.string().optional(),
  productBrand: z.string().optional(),
  productModel: z.string().optional(),
  serialNumber: z.string().nullable().optional(),
  issueDescription: z.string().optional(),
  serviceType: z.enum(["repair", "installation", "warranty_claim", "amc_service", "general"]).optional(),
  status: z.enum(["pending", "diagnosed", "in_progress", "completed", "rejected", "escalated"]).optional(),
  priority: z.enum(["low", "normal", "high", "urgent"]).optional(),
  assignedTech: z.string().nullable().optional(),
  estimatedCost: z.number().min(0).nullable().optional(),
  actualCost: z.number().min(0).nullable().optional(),
  warrantyClaim: z.boolean().optional(),
  scheduledDate: z.string().nullable().optional(),
  completedDate: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
})

// ─── PATCH /api/v1/electronics/service-requests/[id] ─────────────────────────
// Update status, assigned tech, costs, etc.
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  if (ctx.tenant.businessType !== "electronics") {
    return errorResponse("Electronics module is only available for electronics businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = updateSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const existing = await db.elecServiceRequest.findFirst({
    where: { id, tenantId: ctx.tenant.id },
  })
  if (!existing) return errorResponse("Service request not found", 404)

  const { scheduledDate, completedDate, ...rest } = parsed.data
  const updateData: any = { ...rest }

  // Date conversions
  if (scheduledDate === null || scheduledDate === "") {
    updateData.scheduledDate = null
  } else if (scheduledDate) {
    const dt = new Date(scheduledDate)
    if (!isNaN(dt.getTime())) updateData.scheduledDate = dt
  }
  if (completedDate === null || completedDate === "") {
    updateData.completedDate = null
  } else if (completedDate) {
    const dt = new Date(completedDate)
    if (!isNaN(dt.getTime())) updateData.completedDate = dt
  }

  // Auto-set completedDate when status transitions to "completed"
  if (parsed.data.status === "completed" && !existing.completedDate) {
    updateData.completedDate = new Date()
  }
  // Clear completedDate when status moves away from "completed"
  if (existing.status === "completed" && parsed.data.status && parsed.data.status !== "completed") {
    updateData.completedDate = null
  }

  const serviceRequest = await db.elecServiceRequest.update({ where: { id }, data: updateData })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "elec_service_request_updated",
    properties: {
      requestId: serviceRequest.id,
      status: serviceRequest.status,
      priority: serviceRequest.priority,
      assignedTech: serviceRequest.assignedTech,
    },
  })

  return json({ serviceRequest })
}

// ─── DELETE /api/v1/electronics/service-requests/[id] ───────────────────────
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  if (ctx.tenant.businessType !== "electronics") {
    return errorResponse("Electronics module is only available for electronics businesses", 403)
  }

  const existing = await db.elecServiceRequest.findFirst({
    where: { id, tenantId: ctx.tenant.id },
  })
  if (!existing) return errorResponse("Service request not found", 404)

  await db.elecServiceRequest.delete({ where: { id } })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "elec_service_request_deleted",
    properties: { requestId: id, customerName: existing.customerName },
  })

  return json({ success: true })
}
