import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"

// ─── GET /api/v1/auto/vehicles ───────────────────────────────────────────────
// List vehicles with filters: regNumber, ownerPhone, make, fuelType, search
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "auto_service") {
    return errorResponse("Auto service module is only available for auto service businesses", 403)
  }

  const search = req.nextUrl.searchParams.get("search")
  const regNumber = req.nextUrl.searchParams.get("regNumber")
  const ownerPhone = req.nextUrl.searchParams.get("ownerPhone")
  const make = req.nextUrl.searchParams.get("make")
  const fuelType = req.nextUrl.searchParams.get("fuelType")

  const where: any = { tenantId: ctx.tenant.id }
  if (regNumber) where.regNumber = { contains: regNumber }
  if (ownerPhone) where.ownerPhone = { contains: ownerPhone }
  if (make) where.make = { contains: make }
  if (fuelType) where.fuelType = fuelType
  if (search) {
    where.OR = [
      { regNumber: { contains: search } },
      { make: { contains: search } },
      { model: { contains: search } },
      { ownerName: { contains: search } },
      { ownerPhone: { contains: search } },
    ]
  }

  const [vehicles, total, byFuelType, byMake] = await Promise.all([
    db.autoVehicle.findMany({
      where,
      orderBy: { createdAt: "desc" },
      include: {
        _count: { select: { jobCards: true, serviceHistory: true } },
      },
    }),
    db.autoVehicle.count({ where }),
    db.autoVehicle.groupBy({
      by: ["fuelType"],
      where: { tenantId: ctx.tenant.id },
      _count: true,
    }),
    db.autoVehicle.groupBy({
      by: ["make"],
      where: { tenantId: ctx.tenant.id },
      _count: true,
    }),
  ])

  return json({
    vehicles,
    total,
    byFuelType: byFuelType.reduce((acc, f) => ({ ...acc, [f.fuelType]: f._count }), {}),
    byMake: byMake.reduce((acc, m) => ({ ...acc, [m.make]: m._count }), {}),
  })
}

// ─── POST /api/v1/auto/vehicles ─────────────────────────────────────────────
const vehicleSchema = z.object({
  regNumber: z.string().min(3, "Registration number is required"),
  make: z.string().min(1, "Make is required"),
  model: z.string().min(1, "Model is required"),
  variant: z.string().optional(),
  year: z.number().int().min(1980).max(new Date().getFullYear() + 1).optional(),
  fuelType: z.enum(["petrol", "diesel", "cng", "electric"]).optional(),
  transmission: z.enum(["manual", "automatic"]).optional(),
  ownerName: z.string().min(1, "Owner name is required"),
  ownerPhone: z.string().min(6, "Owner phone is required"),
  ownerEmail: z.string().email().optional().or(z.literal("")),
  odometer: z.number().int().min(0).optional(),
  nextServiceDue: z.string().optional().nullable(),
  notes: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "auto_service") {
    return errorResponse("Auto service module is only available for auto service businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = vehicleSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  // Enforce tenant-unique registration numbers
  const existing = await db.autoVehicle.findFirst({
    where: { tenantId: ctx.tenant.id, regNumber: parsed.data.regNumber },
  })
  if (existing) {
    return errorResponse("A vehicle with this registration number already exists", 409)
  }

  const { nextServiceDue, ownerEmail, ...rest } = parsed.data
  const vehicle = await db.autoVehicle.create({
    data: {
      ...rest,
      tenantId: ctx.tenant.id,
      ownerEmail: ownerEmail || null,
      nextServiceDue: nextServiceDue ? new Date(nextServiceDue) : null,
    },
  })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "auto_vehicle_created",
    properties: { vehicleId: vehicle.id, regNumber: vehicle.regNumber, make: vehicle.make, model: vehicle.model },
  })

  return json({ vehicle }, 201)
}
