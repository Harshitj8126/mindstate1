// POST /api/v1/pharmacy/purchase-orders
// GET /api/v1/pharmacy/purchase-orders
import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { createPurchaseOrder, getPurchaseOrders } from "@/lib/pharmacy-erp/supplier-service"
export const runtime = "nodejs"
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const status = url.searchParams.get("status") || undefined
  const pos = await getPurchaseOrders(ctx.tenant.id, status)
  return json({ purchaseOrders: pos })
}
const poSchema = z.object({
  supplierId: z.string(), expectedDeliveryDate: z.string().datetime().optional(), notes: z.string().optional(),
  items: z.array(z.object({
    drugId: z.string(), drugName: z.string(), quantity: z.number().int().positive(),
    unitPrice: z.number().positive(), scheme: z.string().optional(), schemeQuantity: z.number().int().optional(),
  })),
})
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any
  try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = poSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const po = await createPurchaseOrder(ctx.tenant.id, parsed.data)
    return json({ purchaseOrder: po }, 201)
  } catch (err: any) { return errorResponse(err?.message || "Failed to create PO", 500) }
}
