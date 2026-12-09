import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { z } from "zod"

// ─── GET /api/v1/order-events?customerId=...&status=...&limit=... ──────────
// List order events for the authenticated tenant with optional filters.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const params = req.nextUrl.searchParams
  const customerId = params.get("customerId") || undefined
  const customerPhone = params.get("customerPhone") || undefined
  const status = params.get("status") || undefined
  const channel = params.get("channel") || undefined
  const limit = Math.min(100, Math.max(1, Number(params.get("limit") || 50)))
  const offset = Math.max(0, Number(params.get("offset") || 0))

  const where: any = { tenantId: ctx.tenant.id }
  if (customerId) where.customerId = customerId
  if (customerPhone) where.customerPhone = customerPhone
  if (status) where.status = status
  if (channel) where.channel = channel

  const [orders, total] = await Promise.all([
    db.orderEvent.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
      include: {
        customer: {
          select: { id: true, name: true, phone: true, segment: true, lifetimeValue: true },
        },
      },
    }),
    db.orderEvent.count({ where }),
  ])

  return json({ orderEvents: orders, total, limit, offset })
}

// ─── POST /api/v1/order-events ──────────────────────────────────────────────
// Create a new order event. Auto-runs the customer intelligence pipeline so:
//   - LTV is recomputed
//   - churn risk + trend are recomputed
//   - next-purchase prediction is updated
//   - autoSegmentCustomer() runs (which may fire segment-change triggers — see
//     customer-intelligence.ts)
// If the customer doesn't exist but a customerPhone is provided, we upsert a
// new Customer row so the order is linked (no orphan orders).
const createSchema = z.object({
  customerId: z.string().optional(),
  customerPhone: z.string().optional(),
  customerName: z.string().optional(),
  items: z.array(z.object({
    name: z.string(),
    qty: z.number(),
    price: z.number(),
    category: z.string().optional(),
  })).min(1),
  totalAmount: z.number().min(0),
  channel: z.enum(["pos", "whatsapp", "widget", "manual"]).default("manual"),
  status: z.enum(["completed", "cancelled", "refunded"]).default("completed"),
  conversationId: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  // ─── Customer resolution ─────────────────────────────────────────────────
  // If customerId is provided, verify it belongs to this tenant. Otherwise,
  // if customerPhone is provided, upsert a customer by phone. If neither is
  // provided, create an unlinked order (customerId=null).
  let customerId = parsed.data.customerId
  if (customerId) {
    const found = await db.customer.findFirst({
      where: { id: customerId, tenantId: ctx.tenant.id },
      select: { id: true, phone: true, name: true },
    })
    if (!found) return errorResponse("customerId not found in this tenant", 404)
    // Backfill customerPhone/customerName from the customer row if not supplied
    if (!parsed.data.customerPhone) parsed.data.customerPhone = found.phone || undefined
    if (!parsed.data.customerName) parsed.data.customerName = found.name || undefined
  } else if (parsed.data.customerPhone) {
    const { upsertCustomerFromConversation } = await import("@/lib/customer-intelligence")
    const { sha256 } = await import("@/lib/auth")
    const customerHash = sha256(parsed.data.customerPhone)
    const upserted = await upsertCustomerFromConversation(
      ctx.tenant.id,
      parsed.data.customerName || null,
      parsed.data.customerPhone,
      customerHash,
    )
    if (upserted) customerId = upserted.id
  }

  // ─── Create the order event ─────────────────────────────────────────────
  const order = await db.orderEvent.create({
    data: {
      tenantId: ctx.tenant.id,
      customerId: customerId || null,
      customerPhone: parsed.data.customerPhone || null,
      customerName: parsed.data.customerName || null,
      items: JSON.stringify(parsed.data.items),
      totalAmount: parsed.data.totalAmount,
      channel: parsed.data.channel,
      status: parsed.data.status,
      conversationId: parsed.data.conversationId || null,
    },
  })

  // ─── Run the customer intelligence pipeline ─────────────────────────────
  // Only for completed orders — cancelled/refunded orders shouldn't bump LTV.
  // Wrapped in try/catch so a pipeline failure never blocks order creation.
  if (customerId && parsed.data.status === "completed") {
    try {
      const {
        computeLTV,
        computeChurnRisk,
        predictNextPurchase,
        autoSegmentCustomer,
      } = await import("@/lib/customer-intelligence")
      await computeLTV(ctx.tenant.id, customerId)
      await computeChurnRisk(ctx.tenant.id, customerId)
      await predictNextPurchase(ctx.tenant.id, customerId)
      await autoSegmentCustomer(ctx.tenant.id, customerId)
      // Bump customer order stats (lastOrderAt, totalOrders)
      await db.customer.update({
        where: { id: customerId },
        data: {
          lastOrderAt: new Date(),
          lastVisitAt: new Date(),
          totalOrders: { increment: 1 },
          visitCount: { increment: 1 },
        },
      })
    } catch (e) {
      console.error("[order-events] intelligence pipeline failed:", e)
    }
  }

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "session_started",
    properties: {
      action: "order_event_created",
      orderId: order.id,
      customerId: customerId || null,
      totalAmount: parsed.data.totalAmount,
      channel: parsed.data.channel,
      status: parsed.data.status,
    },
  }).catch(() => {})

  return json({ orderEvent: order, customerId: customerId || null }, 201)
}

// ─── PATCH /api/v1/order-events ─────────────────────────────────────────────
// Update order status / fulfillment state / payment status / UPI UTR cleanly.
const patchOrderSchema = z.object({
  id: z.string().min(1),
  status: z.enum(["pending", "confirmed", "packed", "dispatched", "completed", "cancelled", "refunded"]).optional(),
  orderState: z.string().max(40).optional(),
  paymentStatus: z.enum(["paid", "unpaid", "partial", "pending"]).optional(),
  paymentMode: z.string().max(30).optional(),
  upiReference: z.string().max(60).optional(),
})

export async function PATCH(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = patchOrderSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const existing = await db.orderEvent.findFirst({
    where: {
      tenantId: ctx.tenant.id,
      OR: [{ id: parsed.data.id }, { invoiceNumber: parsed.data.id }],
    },
  })
  if (!existing) return errorResponse("Order not found", 404)

  const updated = await db.orderEvent.update({
    where: { id: existing.id },
    data: {
      ...(parsed.data.status !== undefined ? { status: parsed.data.status } : {}),
      ...(parsed.data.orderState !== undefined ? { orderState: parsed.data.orderState } : {}),
      ...(parsed.data.paymentStatus !== undefined ? { paymentStatus: parsed.data.paymentStatus } : {}),
      ...(parsed.data.paymentMode !== undefined ? { paymentMode: parsed.data.paymentMode } : {}),
      ...(parsed.data.upiReference !== undefined ? { upiReference: parsed.data.upiReference } : {}),
    },
  })

  return json({ orderEvent: updated })
}
