import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { createDeliveryOrder, getDeliveryOrders } from "@/lib/pharmacy-erp/delivery-service"
export const runtime = "nodejs"
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url); const status = url.searchParams.get("status") || undefined
  const orders = await getDeliveryOrders(ctx.tenant.id, status)
  return json({ orders })
}
const schema = z.object({
  customerId: z.string().optional(), customerName: z.string(), customerPhone: z.string(),
  customerAddress: z.string(), customerCity: z.string().optional(),
  items: z.array(z.object({ drugName: z.string(), quantity: z.number().int().positive(), batchId: z.string().optional() })),
  totalAmount: z.number().positive(), paymentMethod: z.string().optional(),
  prescriptionId: z.string().optional(), notes: z.string().optional(),
})
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try { const result = await createDeliveryOrder(ctx.tenant.id, parsed.data); return json(result, 201) }
  catch (err: any) { return errorResponse(err?.message || "Failed to create delivery order", 422) }
}
