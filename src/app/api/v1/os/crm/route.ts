import { NextRequest } from "next/server"
import { z } from "zod"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"

export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const [deals, quotes, customers] = await Promise.all([
      db.salesDeal.findMany({
        where: { tenantId: ctx.tenant.id },
        orderBy: { updatedAt: "desc" },
        take: 100,
      }),
      db.salesQuote.findMany({
        where: { tenantId: ctx.tenant.id },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      db.customer.count({ where: { tenantId: ctx.tenant.id } }),
    ])
    const pipelineValue = deals
      .filter((d) => d.stage !== "lost")
      .reduce((s, d) => s + d.valueInr, 0)
    const weightedForecast = deals
      .filter((d) => d.stage !== "lost" && d.stage !== "won")
      .reduce((s, d) => s + d.valueInr * (d.probability / 100), 0)
    return json({ deals, quotes, customerCount: customers, pipelineValue, weightedForecast })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to load CRM data", 500)
  }
}

const createSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("deal"),
    title: z.string().min(1),
    customerName: z.string().min(1),
    customerPhone: z.string().optional(),
    customerEmail: z.string().optional(),
    stage: z.enum(["lead", "qualified", "proposal", "negotiation", "won", "lost"]).optional(),
    valueInr: z.number().nonnegative().optional(),
    probability: z.number().int().min(0).max(100).optional(),
    assignedTo: z.string().optional(),
    notes: z.string().optional(),
  }),
  z.object({
    kind: z.literal("quote"),
    dealId: z.string().optional(),
    customerName: z.string().min(1),
    items: z.array(
      z.object({
        name: z.string().min(1),
        qty: z.number().positive(),
        unitPrice: z.number().nonnegative(),
        taxRate: z.number().nonnegative().optional(),
      })
    ).min(1),
    validUntil: z.string().optional(),
  }),
])

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const body = await req.json().catch(() => ({}))
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  try {
    if (parsed.data.kind === "deal") {
      const deal = await db.salesDeal.create({
        data: {
          tenantId: ctx.tenant.id,
          title: parsed.data.title,
          customerName: parsed.data.customerName,
          customerPhone: parsed.data.customerPhone || null,
          customerEmail: parsed.data.customerEmail || null,
          stage: parsed.data.stage || "qualified",
          valueInr: parsed.data.valueInr ?? 0,
          probability: parsed.data.probability ?? 40,
          assignedTo: parsed.data.assignedTo || ctx.user.name || null,
          lastContactedAt: new Date(),
          notes: parsed.data.notes || null,
        },
      })
      return json({ deal }, 201)
    }

    const subtotal = parsed.data.items.reduce((s, it) => s + it.qty * it.unitPrice, 0)
    const taxAmount = parsed.data.items.reduce(
      (s, it) => s + it.qty * it.unitPrice * ((it.taxRate || 0) / 100),
      0
    )
    const count = await db.salesQuote.count({ where: { tenantId: ctx.tenant.id } })
    const quoteNumber = `QT-${new Date().getUTCFullYear()}-${String(count + 1).padStart(4, "0")}`

    const quote = await db.salesQuote.create({
      data: {
        tenantId: ctx.tenant.id,
        dealId: parsed.data.dealId || null,
        quoteNumber,
        customerName: parsed.data.customerName,
        itemsJson: JSON.stringify(parsed.data.items),
        subtotal,
        taxAmount,
        totalAmount: subtotal + taxAmount,
        validUntil: parsed.data.validUntil ? new Date(parsed.data.validUntil) : null,
      },
    })
    return json({ quote }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create CRM record", 500)
  }
}

export async function PATCH(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const body = await req.json().catch(() => ({}))
  const { kind, id, stage, status, touchContact } = body || {}
  if (!id) return errorResponse("id is required", 422)

  try {
    if (kind === "quote") {
      const quote = await db.salesQuote.findFirst({ where: { id, tenantId: ctx.tenant.id } })
      if (!quote) return errorResponse("Quote not found", 404)
      const updated = await db.salesQuote.update({
        where: { id },
        data: { status: status || quote.status },
      })
      return json({ quote: updated })
    }

    const deal = await db.salesDeal.findFirst({ where: { id, tenantId: ctx.tenant.id } })
    if (!deal) return errorResponse("Deal not found", 404)
    const probMap: Record<string, number> = {
      lead: 15,
      qualified: 40,
      proposal: 60,
      negotiation: 80,
      won: 100,
      lost: 0,
    }
    const updated = await db.salesDeal.update({
      where: { id },
      data: {
        ...(stage ? { stage, probability: probMap[stage] ?? deal.probability } : {}),
        ...(touchContact ? { lastContactedAt: new Date() } : {}),
      },
    })
    return json({ deal: updated })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to update CRM record", 500)
  }
}
