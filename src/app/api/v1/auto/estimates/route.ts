import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { z } from "zod"
import * as svc from "@/lib/auto-erp/auto-service"

export const runtime = "nodejs"

const estSchema = z.object({
  vehicleId: z.string().min(1),
  customerName: z.string().min(1),
  customerPhone: z.string().min(6),
  complaints: z.array(z.string()),
  diagnosis: z.string().optional(),
  items: z.array(z.any()).optional(),
  laborTotal: z.number().min(0).optional(),
  partsTotal: z.number().min(0).optional(),
  gstAmount: z.number().min(0).optional(),
  grandTotal: z.number().min(0).optional(),
  validUntil: z.string().optional(),
})

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "auto_service") return errorResponse("Auto service only", 403)
  const sp = req.nextUrl.searchParams
  const result = await svc.listEstimates(ctx.tenant.id, {
    status: sp.get("status") || undefined,
    vehicleId: sp.get("vehicleId") || undefined,
    customerPhone: sp.get("customerPhone") || undefined,
    search: sp.get("search") || undefined,
    limit: sp.get("limit") ? Number(sp.get("limit")) : 100,
    skip: sp.get("skip") ? Number(sp.get("skip")) : 0,
  })
  return json(result)
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "auto_service") return errorResponse("Auto service only", 403)
  const body = await req.json().catch(() => ({}))
  const parsed = estSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  try {
    const est = await svc.createEstimate(ctx.tenant.id, parsed.data)
    return json({ estimate: est }, 201)
  } catch (e: any) {
    return errorResponse(e.message, 400)
  }
}
