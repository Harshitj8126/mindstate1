import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import {
  createOrder,
  listOrders,
  type OrderChannel,
  type OrderStatus,
} from "@/lib/restaurant-erp/order-service"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// ─── GET /api/v1/restaurant/orders ────────────────────────────────────────────
// List with filters: channel, status, brandId, branchId, dateFrom, dateTo
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }

  const sp = req.nextUrl.searchParams
  const result = await listOrders(ctx.tenant.id, {
    channel: (sp.get("channel") as OrderChannel) || undefined,
    status: (sp.get("status") as OrderStatus) || undefined,
    brandId: sp.get("brandId") || undefined,
    branchId: sp.get("branchId") || undefined,
    dateFrom: sp.get("dateFrom") ? new Date(sp.get("dateFrom")!) : undefined,
    dateTo: sp.get("dateTo") ? new Date(sp.get("dateTo")!) : undefined,
    limit: sp.get("limit") ? Number(sp.get("limit")) : undefined,
    offset: sp.get("offset") ? Number(sp.get("offset")) : undefined,
  })
  if (!result.success) return errorResponse(result.error, 400)
  return json(result.data)
}

// ─── POST /api/v1/restaurant/orders ───────────────────────────────────────────
// Create → returns the order with an empty kdsTickets array (tickets are
// generated at confirm time, not create time, per the order-service spec).
const createOrderSchema = z.object({
  brandId: z.string().optional(),
  branchId: z.string().optional(),
  tableId: z.string().optional(),
  channel: z.enum([
    "dine_in",
    "takeaway",
    "delivery",
    "aggregator",
    "chatbot",
    "website",
    "instagram",
  ]),
  aggregatorPlatform: z.enum(["zomato", "swiggy", "magicpin", "own"]).optional(),
  aggregatorOrderId: z.string().optional(),
  customerName: z.string().optional(),
  customerPhone: z.string().optional(),
  customerEmail: z.string().optional(),
  items: z
    .array(
      z.object({
        menuItemId: z.string().min(1),
        quantity: z.number().int().min(1),
        modifiers: z
          .array(
            z.object({
              name: z.string().min(1),
              priceDelta: z.number(),
            }),
          )
          .optional(),
        courseNumber: z.number().int().min(1).optional(),
      }),
    )
    .min(1, "Order must contain at least one item"),
  discountAmount: z.number().min(0).optional(),
  discountReason: z.string().optional(),
  serviceChargePct: z.number().min(0).max(100).optional(),
  reservationId: z.string().optional(),
  conversationId: z.string().optional(),
  createdBy: z.string().optional(),
  notes: z.string().optional(),
  sourceChannelCommissionPct: z.number().min(0).max(100).optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = createOrderSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  const result = await createOrder(ctx.tenant.id, parsed.data)
  if (!result.success) {
    // Channel/capacity validation errors are 400; capacity errors are 409.
    if (result.error.includes("capacity") || result.error.includes("Table hold expired")) {
      return errorResponse(result.error, 409)
    }
    return errorResponse(result.error, 400)
  }
  return json(result.data, 201)
}
