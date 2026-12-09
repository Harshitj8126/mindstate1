import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"

const updateSchema = z.object({
  regNumber: z.string().min(3).optional(),
  make: z.string().min(1).optional(),
  model: z.string().min(1).optional(),
  variant: z.string().optional(),
  year: z.number().int().min(1980).max(new Date().getFullYear() + 1).optional(),
  fuelType: z.enum(["petrol", "diesel", "cng", "electric"]).optional(),
  transmission: z.enum(["manual", "automatic"]).optional(),
  ownerName: z.string().min(1).optional(),
  ownerPhone: z.string().min(6).optional(),
  ownerEmail: z.string().email().optional().or(z.literal("")),
  odometer: z.number().int().min(0).optional(),
  nextServiceDue: z.string().optional().nullable(),
  notes: z.string().optional(),
})

// ─── GET /api/v1/auto/vehicles/[id] ─────────────────────────────────────────
// Vehicle detail with job cards + service history
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  if (ctx.tenant.businessType !== "auto_service") {
    return errorResponse("Auto service module is only available for auto service businesses", 403)
  }

  const vehicle = await db.autoVehicle.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    include: {
      jobCards: { orderBy: { createdAt: "desc" }, take: 50 },
      serviceHistory: { orderBy: { serviceDate: "desc" }, take: 50 },
    },
  })
  if (!vehicle) return errorResponse("Vehicle not found", 404)

  return json({ vehicle })
}

// ─── PATCH /api/v1/auto/vehicles/[id] ────────────────────────────────────────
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

  const existing = await db.autoVehicle.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Vehicle not found", 404)

  // If regNumber changing, enforce uniqueness
  if (parsed.data.regNumber && parsed.data.regNumber !== existing.regNumber) {
    const conflict = await db.autoVehicle.findFirst({
      where: { tenantId: ctx.tenant.id, regNumber: parsed.data.regNumber, NOT: { id } },
    })
    if (conflict) return errorResponse("Another vehicle already uses this registration number", 409)
  }

  const { nextServiceDue, ownerEmail, ...rest } = parsed.data
  const data: any = { ...rest }
  if (ownerEmail !== undefined) data.ownerEmail = ownerEmail || null
  if (nextServiceDue !== undefined) data.nextServiceDue = nextServiceDue ? new Date(nextServiceDue) : null

  const vehicle = await db.autoVehicle.update({ where: { id }, data })
  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "auto_vehicle_updated",
    properties: { vehicleId: id, regNumber: vehicle.regNumber },
  })
  return json({ vehicle })
}

// ─── DELETE /api/v1/auto/vehicles/[id] ──────────────────────────────────────
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  if (ctx.tenant.businessType !== "auto_service") {
    return errorResponse("Auto service module is only available for auto service businesses", 403)
  }

  const existing = await db.autoVehicle.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Vehicle not found", 404)

  await db.autoVehicle.delete({ where: { id } })
  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "auto_vehicle_deleted",
    properties: { vehicleId: id, regNumber: existing.regNumber },
  })
  return json({ success: true })
}
