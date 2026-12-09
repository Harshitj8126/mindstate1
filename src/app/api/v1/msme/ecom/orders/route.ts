import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { createEcomOrder, getOrders } from "@/lib/msme-erp/ecom-order-service"
export const runtime = "nodejs"

const itemSchema = z.object({
  listingId: z.string(),
  qty: z.number().int().positive(),
})

const createSchema = z.object({
  consumerId: z.string().optional(),
  customerName: z.string().min(1),
  customerPhone: z.string().min(4),
  customerEmail: z.string().email().optional(),
  customerAddress: z.string().optional(),
  customerCity: z.string().optional(),
  customerState: z.string().optional(),
  customerPincode: z.string().optional(),
  orderType: z.enum(["b2c", "b2b"]).optional(),
  items: z.array(itemSchema).min(1),
  bookingChannel: z.string().optional(),
  paymentMethod: z.string().optional(),
})

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const filter: any = {}
  const status = url.searchParams.get("status"); if (status) filter.fulfillmentStatus = status
  const paymentStatus = url.searchParams.get("paymentStatus"); if (paymentStatus) filter.paymentStatus = paymentStatus
  const page = url.searchParams.get("page"); if (page) filter.page = parseInt(page, 10)
  const pageSize = url.searchParams.get("pageSize"); if (pageSize) filter.pageSize = parseInt(pageSize, 10)
  try {
    const result = await getOrders(ctx.tenant.id, filter)
    return json({ result })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list orders", 422)
  }
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = createSchema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const order = await createEcomOrder(ctx.tenant.id, parsed.data as any)
    return json({ order }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create order", 422)
  }
}
