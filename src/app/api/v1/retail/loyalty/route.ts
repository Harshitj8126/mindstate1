import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"

// Tier thresholds based on total spent (₹)
const TIER_THRESHOLDS: Record<string, number> = {
  bronze: 0,
  silver: 5000,
  gold: 15000,
  platinum: 40000,
}

export function deriveTier(totalSpent: number): string {
  if (totalSpent >= TIER_THRESHOLDS.platinum) return "platinum"
  if (totalSpent >= TIER_THRESHOLDS.gold) return "gold"
  if (totalSpent >= TIER_THRESHOLDS.silver) return "silver"
  return "bronze"
}

// ─── GET /api/v1/retail/loyalty ────────────────────────────────────────────
// List loyalty customers with filters: tier, search (name/phone/email)
// Returns customers + total + byTier aggregate
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "retail") {
    return errorResponse("Retail Loyalty module is only available for kirana / retail stores", 403)
  }

  const search = req.nextUrl.searchParams.get("search")
  const tier = req.nextUrl.searchParams.get("tier")

  const where: any = { tenantId: ctx.tenant.id }
  if (tier) where.tier = tier
  if (search) {
    where.OR = [
      { name: { contains: search } },
      { phone: { contains: search } },
      { email: { contains: search } },
      { address: { contains: search } },
    ]
  }

  const [customers, total, byTier, pointsAgg, spentAgg] = await Promise.all([
    db.kiranaLoyaltyCustomer.findMany({
      where,
      orderBy: { createdAt: "desc" },
    }),
    db.kiranaLoyaltyCustomer.count({ where }),
    db.kiranaLoyaltyCustomer.groupBy({ by: ["tier"], where: { tenantId: ctx.tenant.id }, _count: true }),
    db.kiranaLoyaltyCustomer.aggregate({
      where: { tenantId: ctx.tenant.id },
      _sum: { pointsBalance: true },
    }),
    db.kiranaLoyaltyCustomer.aggregate({
      where: { tenantId: ctx.tenant.id },
      _sum: { totalSpent: true },
    }),
  ])

  return json({
    customers,
    total,
    byTier: byTier.reduce((acc, t) => ({ ...acc, [t.tier || "bronze"]: t._count }), {}),
    totalPoints: pointsAgg._sum.pointsBalance || 0,
    totalSpent: spentAgg._sum.totalSpent || 0,
  })
}

// ─── POST /api/v1/retail/loyalty ────────────────────────────────────────────
const customerSchema = z.object({
  name: z.string().min(1, "Customer name is required"),
  phone: z.string().min(6, "Valid phone number is required"),
  email: z.string().email().optional().nullable(),
  address: z.string().optional().nullable(),
  pointsBalance: z.number().int().min(0).optional(),
  totalSpent: z.number().min(0).optional(),
  visitsCount: z.number().int().min(0).optional(),
  lastVisit: z.string().optional().nullable(),
  tier: z.enum(["bronze", "silver", "gold", "platinum"]).optional(),
  notes: z.string().optional().nullable(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "retail") {
    return errorResponse("Retail Loyalty module is only available for kirana / retail stores", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = customerSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  // Enforce tenant-unique phone numbers (one loyalty account per phone)
  const existing = await db.kiranaLoyaltyCustomer.findFirst({
    where: { tenantId: ctx.tenant.id, phone: parsed.data.phone },
  })
  if (existing) {
    return errorResponse("A loyalty customer with this phone number already exists", 409)
  }

  const { lastVisit, email, address, notes, tier, ...rest } = parsed.data
  // Auto-derive tier from totalSpent if not explicitly provided
  const totalSpent = parsed.data.totalSpent || 0
  const finalTier = tier || deriveTier(totalSpent)

  const customer = await db.kiranaLoyaltyCustomer.create({
    data: {
      ...rest,
      tenantId: ctx.tenant.id,
      email: email || null,
      address: address || null,
      notes: notes || null,
      tier: finalTier,
      lastVisit: lastVisit ? new Date(lastVisit) : null,
    },
  })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "retail_loyalty_customer_created",
    properties: {
      customerId: customer.id,
      name: customer.name,
      phone: customer.phone,
      tier: customer.tier,
      pointsBalance: customer.pointsBalance,
    },
  })

  return json({ customer }, 201)
}
