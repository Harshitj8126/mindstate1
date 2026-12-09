import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { z } from "zod"
import * as svc from "@/lib/auto-erp/auto-service"

export const runtime = "nodejs"

const patchSchema = z.object({
  customerName: z.string().optional(),
  customerPhone: z.string().optional(),
  complaints: z.array(z.string()).optional(),
  diagnosis: z.string().optional(),
  items: z.array(z.any()).optional(),
  laborTotal: z.number().min(0).optional(),
  partsTotal: z.number().min(0).optional(),
  gstAmount: z.number().min(0).optional(),
  grandTotal: z.number().min(0).optional(),
  status: z.string().optional(),
  validUntil: z.string().optional(),
})

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "auto_service") return errorResponse("Auto service only", 403)
  const { id } = await params
  const est = await svc.getEstimate(ctx.tenant.id, id)
  if (!est) return errorResponse("Estimate not found", 404)
  return json({ estimate: est })
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "auto_service") return errorResponse("Auto service only", 403)
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  try {
    const est = await svc.updateEstimate(ctx.tenant.id, id, parsed.data)
    return json({ estimate: est })
  } catch (e: any) {
    return errorResponse(e.message, 404)
  }
}
