import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { createCart } from "@/lib/kirana-cart"
import { z } from "zod"

// ─── GET /api/v1/kirana/cart?status=&limit= ───────────────────────────────────
// List carts for the tenant (optionally filtered by status).
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const params = req.nextUrl.searchParams
  const status = params.get("status") || undefined
  const customerId = params.get("customerId") || undefined
  const limit = Math.min(200, Math.max(1, Number(params.get("limit") || 50)))
  const offset = Math.max(0, Number(params.get("offset") || 0))

  const where: {
    tenantId: string
    status?: string
    customerId?: string
  } = { tenantId: ctx.tenant.id }
  if (status) where.status = status
  if (customerId) where.customerId = customerId

  const [carts, total] = await Promise.all([
    db.cart.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
      select: {
        id: true,
        customerId: true,
        customerPhone: true,
        customerName: true,
        subtotal: true,
        taxAmount: true,
        discountAmount: true,
        totalAmount: true,
        status: true,
        expiresAt: true,
        aiConversationId: true,
        createdAt: true,
        updatedAt: true,
      },
    }),
    db.cart.count({ where }),
  ])

  return json({ carts, total, limit, offset })
}

// ─── POST /api/v1/kirana/cart ─────────────────────────────────────────────────
// Create a new server-side cart. Optional customerId / customerPhone /
// customerName / sessionId / aiConversationId are persisted on the row so the
// eventual checkout can attribute the sale correctly.
const createSchema = z.object({
  customerId: z.string().optional(),
  customerPhone: z.string().max(20).optional(),
  customerName: z.string().max(120).optional(),
  sessionId: z.string().max(120).optional(),
  aiConversationId: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  try {
    const cart = await createCart({
      tenantId: ctx.tenant.id,
      customerId: parsed.data.customerId,
      customerPhone: parsed.data.customerPhone,
      customerName: parsed.data.customerName,
      sessionId: parsed.data.sessionId,
      aiConversationId: parsed.data.aiConversationId,
      createdBy: ctx.user.id,
    })

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "session_started",
      properties: { action: "kirana_cart_created", cartId: cart.id },
    }).catch(() => {})

    return json({ cart }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create cart", 500)
  }
}
