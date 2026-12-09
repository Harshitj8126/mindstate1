import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"
import * as svc from "@/lib/auto-erp/auto-service"

const updateSchema = z.object({
  serviceType: z.enum(["periodic", "repair", "accident", "warranty", "custom"]).optional(),
  complaints: z.string().optional(),
  diagnosis: z.string().optional(),
  workDone: z.array(z.any()).optional(),
  partsUsed: z.array(z.any()).optional(),
  laborCharge: z.number().min(0).optional(),
  partsTotal: z.number().min(0).optional(),
  totalAmount: z.number().min(0).optional(),
  status: z.enum(["pending", "diagnosed", "in-progress", "completed", "delivered"]).optional(),
  priority: z.enum(["low", "normal", "high", "urgent"]).optional(),
  assignedTech: z.string().optional().nullable(),
  bayNumber: z.string().optional().nullable(),
  estimatedDelivery: z.string().optional().nullable(),
  notes: z.string().optional(),
  customerApproval: z.boolean().optional(),
  estimateAmount: z.number().min(0).optional(),
  discountAmount: z.number().min(0).optional(),
  gstAmount: z.number().min(0).optional(),
  grandTotal: z.number().min(0).optional(),
  paidAmount: z.number().min(0).optional(),
  paymentStatus: z.enum(["unpaid", "partial", "paid"]).optional(),
  paymentMode: z.string().optional(),
})

// ─── GET /api/v1/auto/jobcards/[id] ─────────────────────────────────────────
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  if (ctx.tenant.businessType !== "auto_service") {
    return errorResponse("Auto service module is only available for auto service businesses", 403)
  }
  const jobCard = await svc.getJobCard(ctx.tenant.id, id)
  if (!jobCard) return errorResponse("Job card not found", 404)
  return json({ jobCard })
}

// ─── PATCH /api/v1/auto/jobcards/[id] ────────────────────────────────────────
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  if (ctx.tenant.businessType !== "auto_service") {
    return errorResponse("Auto service module is only available for auto service businesses", 403)
  }
  const body = await req.json().catch(() => ({}))
  const parsed = updateSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const existing = await db.autoJobCard.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    include: { vehicle: true },
  })
  if (!existing) return errorResponse("Job card not found", 404)

  let serviceRecordCreated = false
  const isCompleting = parsed.data.status === "completed" && existing.status !== "completed"

  try {
    const jobCard = await svc.updateJobCard(ctx.tenant.id, id, parsed.data)

    if (isCompleting) {
      await db.autoJobCard.update({ where: { id }, data: { completedAt: new Date() } })
      const existingRecord = await db.autoServiceRecord.findFirst({
        where: { jobCardId: id, tenantId: ctx.tenant.id },
      })
      if (!existingRecord) {
        const workSummary = existing.workDone || existing.diagnosis || existing.complaints
        const nextDueDate = new Date(Date.now() + (existing.vehicle.serviceIntervalDays || 180) * 86400000)
        await db.autoServiceRecord.create({
          data: {
            tenantId: ctx.tenant.id,
            vehicleId: existing.vehicleId,
            jobCardId: id,
            serviceDate: new Date(),
            odometer: existing.vehicle.odometer,
            serviceType: existing.serviceType || "custom",
            workSummary: typeof workSummary === "string" ? workSummary : JSON.stringify(workSummary),
            totalCost: (jobCard as any).grandTotal || (jobCard as any).totalAmount,
            nextServiceDue: nextDueDate,
            nextServiceOdometer: (existing.vehicle.odometer || 0) + (existing.vehicle.serviceIntervalKm || 10000),
          },
        })
        serviceRecordCreated = true
        await db.autoVehicle.update({
          where: { id: existing.vehicleId },
          data: { lastServiceDate: new Date(), lastServiceOdometer: existing.vehicle.odometer },
        })
      }
    }
    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "auto_jobcard_updated",
      properties: { jobCardId: id, jobCardNumber: (jobCard as any).jobCardNumber, prevStatus: existing.status, newStatus: parsed.data.status || existing.status, serviceRecordCreated },
    })
    return json({ jobCard, serviceRecordCreated })
  } catch (e: any) {
    return errorResponse(e.message, 404)
  }
}

// ─── DELETE /api/v1/auto/jobcards/[id] ──────────────────────────────────────
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  if (ctx.tenant.businessType !== "auto_service") {
    return errorResponse("Auto service module is only available for auto service businesses", 403)
  }
  const existing = await db.autoJobCard.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Job card not found", 404)
  await db.autoJobCard.delete({ where: { id } })
  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "auto_jobcard_deleted",
    properties: { jobCardId: id, jobCardNumber: existing.jobCardNumber },
  })
  return json({ success: true })
}
