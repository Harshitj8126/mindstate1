// POST /api/v1/pharmacy/purchase-returns
import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { createPurchaseReturn, getPurchaseReturns } from "@/lib/pharmacy-erp/supplier-service"
export const runtime = "nodejs"
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const status = url.searchParams.get("status") || undefined
  const returns = await getPurchaseReturns(ctx.tenant.id, status)
  return json({ returns })
}
const returnSchema = z.object({
  supplierId: z.string(), reason: z.string(), notes: z.string().optional(),
  items: z.array(z.object({
    batchId: z.string().optional(), drugName: z.string(), batchNumber: z.string(),
    expiryDate: z.string().datetime().optional(), quantity: z.number().int().positive(), unitPrice: z.number().positive(),
  })),
})
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any
  try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = returnSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try { const result = await createPurchaseReturn(ctx.tenant.id, parsed.data); return json({ return: result }, 201) }
  catch (err: any) { return errorResponse(err?.message || "Failed to create return", 500) }
}
