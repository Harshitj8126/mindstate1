import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"

// ─── GET /api/v1/travel/customers ───────────────────────────────────────────
// List travel customers with filters: search, hasPassport, hasBookings
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "travel") {
    return errorResponse("Travel module is only available for travel businesses", 403)
  }

  const search = req.nextUrl.searchParams.get("search")
  const hasPassport = req.nextUrl.searchParams.get("hasPassport")
  const hasBookings = req.nextUrl.searchParams.get("hasBookings")

  const where: any = { tenantId: ctx.tenant.id }
  if (hasPassport === "true") where.passportNumber = { not: null }
  if (hasBookings === "true") where.totalBookings = { gt: 0 }
  if (search) {
    where.OR = [
      { name: { contains: search } },
      { phone: { contains: search } },
      { email: { contains: search } },
      { passportNumber: { contains: search } },
    ]
  }

  const [customers, total] = await Promise.all([
    db.travelCustomer.findMany({
      where,
      orderBy: [{ createdAt: "desc" }],
      take: 200,
    }),
    db.travelCustomer.count({ where }),
  ])

  return json({ customers, total })
}

// ─── POST /api/v1/travel/customers ────────────────────────────────────────────
const customerSchema = z.object({
  name: z.string().min(1, "Customer name is required"),
  phone: z.string().min(1, "Customer phone is required"),
  email: z.string().optional(),
  address: z.string().optional(),
  passportNumber: z.string().optional(),
  passportExpiry: z.string().optional(),
  dietaryPrefs: z.string().optional(),          // JSON string: ["vegetarian","no seafood"]
  specialNeeds: z.string().optional(),          // wheelchair, infant, etc.
  notes: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "travel") {
    return errorResponse("Travel module is only available for travel businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = customerSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const { passportExpiry, dietaryPrefs, ...rest } = parsed.data
  const data: any = { ...rest, tenantId: ctx.tenant.id }
  if (passportExpiry) {
    const d = new Date(passportExpiry)
    if (!isNaN(d.getTime())) data.passportExpiry = d
  }
  // Persist dietaryPrefs as JSON string
  if (dietaryPrefs) data.dietaryPrefs = dietaryPrefs

  const customer = await db.travelCustomer.create({ data })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "travel_customer_created",
    properties: { customerId: customer.id, name: customer.name, phone: customer.phone },
  })

  return json({ customer }, 201)
}
