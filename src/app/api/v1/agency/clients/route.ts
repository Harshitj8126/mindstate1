import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"

// ─── GET /api/v1/agency/clients ────────────────────────────────────────────
// List agency reseller clients with filters: status, clientType, search
// Returns clients + total + aggregates (by status / by type / revenue / margin)
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "agency") {
    return errorResponse("Agency module is only available for reseller / agency businesses", 403)
  }

  const search = req.nextUrl.searchParams.get("search")
  const status = req.nextUrl.searchParams.get("status")
  const clientType = req.nextUrl.searchParams.get("clientType")

  const where: any = { tenantId: ctx.tenant.id }
  if (status) where.status = status
  if (clientType) where.clientType = clientType
  if (search) {
    where.OR = [
      { clientName: { contains: search } },
      { contactName: { contains: search } },
      { contactEmail: { contains: search } },
      { contactPhone: { contains: search } },
    ]
  }

  const [clients, total, byStatus, byType, revenueAgg, marginAgg, costAgg] = await Promise.all([
    db.agencyClient.findMany({
      where,
      orderBy: { createdAt: "desc" },
    }),
    db.agencyClient.count({ where }),
    db.agencyClient.groupBy({ by: ["status"], where: { tenantId: ctx.tenant.id }, _count: true }),
    db.agencyClient.groupBy({ by: ["clientType"], where: { tenantId: ctx.tenant.id }, _count: true }),
    db.agencyClient.aggregate({
      where: { tenantId: ctx.tenant.id, status: { in: ["active", "trial"] } },
      _sum: { monthlyFee: true },
    }),
    db.agencyClient.aggregate({
      where: { tenantId: ctx.tenant.id, status: { in: ["active", "trial"] } },
      _sum: { margin: true },
    }),
    db.agencyClient.aggregate({
      where: { tenantId: ctx.tenant.id, status: { in: ["active", "trial"] } },
      _sum: { costPrice: true },
    }),
  ])

  return json({
    clients,
    total,
    byStatus: byStatus.reduce((acc, s) => ({ ...acc, [s.status || "active"]: s._count }), {}),
    byType: byType.reduce((acc, c) => ({ ...acc, [c.clientType || "unspecified"]: c._count }), {}),
    monthlyRevenue: revenueAgg._sum.monthlyFee || 0,
    monthlyMargin: marginAgg._sum.margin || 0,
    monthlyCost: costAgg._sum.costPrice || 0,
  })
}

// ─── POST /api/v1/agency/clients ────────────────────────────────────────────
const clientSchema = z.object({
  clientName: z.string().min(1, "Client business name is required"),
  clientType: z.enum([
    "restaurant", "medical_store", "retail", "salon", "electronics",
    "auto_service", "travel", "real_estate", "agency",
  ]),
  contactName: z.string().min(1, "Contact person name is required"),
  contactEmail: z.string().email("Valid contact email is required"),
  contactPhone: z.string().min(6, "Valid contact phone is required"),
  planTier: z.enum(["starter", "growth", "professional", "business"]).optional(),
  monthlyFee: z.number().min(0, "Monthly fee must be ≥ 0"),
  costPrice: z.number().min(0, "Cost price must be ≥ 0").optional(),
  status: z.enum(["active", "trial", "churned", "suspended"]).optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional().nullable(),
  chatbotId: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "agency") {
    return errorResponse("Agency module is only available for reseller / agency businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = clientSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  // Enforce tenant-unique contact email
  const existing = await db.agencyClient.findFirst({
    where: { tenantId: ctx.tenant.id, contactEmail: parsed.data.contactEmail },
  })
  if (existing) {
    return errorResponse("A client with this contact email already exists in your book", 409)
  }

  const monthlyFee = parsed.data.monthlyFee
  const costPrice = parsed.data.costPrice ?? 0
  const margin = monthlyFee - costPrice

  const { startDate, endDate, chatbotId, notes, ...rest } = parsed.data

  const client = await db.agencyClient.create({
    data: {
      ...rest,
      tenantId: ctx.tenant.id,
      monthlyFee,
      costPrice,
      margin,
      startDate: startDate ? new Date(startDate) : new Date(),
      endDate: endDate ? new Date(endDate) : null,
      chatbotId: chatbotId || null,
      notes: notes || null,
    },
  })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "agency_client_created",
    properties: {
      clientId: client.id,
      clientName: client.clientName,
      clientType: client.clientType,
      planTier: client.planTier,
      monthlyFee: client.monthlyFee,
      margin: client.margin,
    },
  })

  return json({ client }, 201)
}
