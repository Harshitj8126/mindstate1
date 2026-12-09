import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { z } from "zod"

// ─── GET /api/v1/customers?segment=...&search=...&limit=... ─────────────────
// List customers for the authenticated tenant with optional filters.
//   - segment=new|regular|vip|at_risk|churned|chronic|inactive
//   - search=free-text on name/phone/email
//   - limit=1-100 (default 50)
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const params = req.nextUrl.searchParams
  const segment = params.get("segment") || undefined
  const search = params.get("search") || undefined
  const limit = Math.min(100, Math.max(1, Number(params.get("limit") || 50)))
  const offset = Math.max(0, Number(params.get("offset") || 0))

  const where: any = { tenantId: ctx.tenant.id }
  if (segment) where.segment = segment
  if (search) {
    where.OR = [
      { name: { contains: search } },
      { phone: { contains: search } },
      { email: { contains: search } },
    ]
  }

  const [customers, total] = await Promise.all([
    db.customer.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
      select: {
        id: true,
        name: true,
        phone: true,
        email: true,
        city: true,
        segment: true,
        lifetimeValue: true,
        totalOrders: true,
        averageOrderValue: true,
        lastVisitAt: true,
        lastOrderAt: true,
        visitCount: true,
        churnRiskScore: true,
        churnRiskTrend: true,
        isOptedIn: true,
        nextPurchasePredictedAt: true,
        lastSegmentChangeAt: true,
        preferredLanguage: true,
        preferredChannel: true,
        tags: true,
        createdAt: true,
        updatedAt: true,
      },
    }),
    db.customer.count({ where }),
  ])

  return json({ customers, total, limit, offset })
}

// ─── POST /api/v1/customers ─────────────────────────────────────────────────
// Create a new customer. Auto-segments via autoSegmentCustomer() + computes
// LTV/churn/next-purchase so the row is intelligence-ready on insert.
const createSchema = z.object({
  name: z.string().min(1).max(120),
  phone: z.string().min(4).max(20),
  email: z.string().email().optional(),
  address: z.string().optional(),
  city: z.string().optional(),
  preferredLanguage: z.string().optional(),
  preferredChannel: z.enum(["whatsapp", "widget", "sms"]).optional(),
  tags: z.array(z.string()).optional(),
  isOptedIn: z.boolean().optional(),
  notes: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  // Deduplicate by phone — if a customer with the same phone already exists
  // for this tenant, return 409 instead of creating a duplicate.
  if (parsed.data.phone) {
    const existing = await db.customer.findFirst({
      where: { tenantId: ctx.tenant.id, phone: parsed.data.phone },
      select: { id: true },
    })
    if (existing) return errorResponse(`Customer with phone ${parsed.data.phone} already exists`, 409)
  }

  const { autoSegmentCustomer } = await import("@/lib/customer-intelligence")
  const { sha256 } = await import("@/lib/auth")

  const customerHash = sha256(parsed.data.phone)
  const now = new Date()
  const customer = await db.customer.create({
    data: {
      tenantId: ctx.tenant.id,
      name: parsed.data.name,
      phone: parsed.data.phone,
      email: parsed.data.email,
      address: parsed.data.address,
      city: parsed.data.city,
      customerHash,
      preferredLanguage: parsed.data.preferredLanguage || "auto",
      preferredChannel: parsed.data.preferredChannel || "whatsapp",
      tags: parsed.data.tags ? JSON.stringify(parsed.data.tags) : null,
      isOptedIn: parsed.data.isOptedIn ?? true,
      notes: parsed.data.notes,
      firstVisitAt: now,
      lastVisitAt: now,
      visitCount: 1,
    },
  })

  // Run the intelligence pipeline so segment + LTV + churn-risk + next-purchase
  // are populated on insert. Wrapped in try/catch so a pipeline failure never
  // blocks customer creation.
  try {
    const { computeLTV, computeChurnRisk, predictNextPurchase, autoSegmentCustomer } = await import("@/lib/customer-intelligence")
    await computeLTV(ctx.tenant.id, customer.id)
    await computeChurnRisk(ctx.tenant.id, customer.id)
    await predictNextPurchase(ctx.tenant.id, customer.id)
    await autoSegmentCustomer(ctx.tenant.id, customer.id)
  } catch (e) {
    console.error("[customers] intelligence pipeline failed on create:", e)
  }

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "session_started",
    properties: { action: "customer_created", customerId: customer.id, phone: parsed.data.phone },
  }).catch(() => {})

  return json({ customer }, 201)
}
