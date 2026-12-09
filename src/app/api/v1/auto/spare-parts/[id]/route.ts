import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { z } from "zod"
import * as svc from "@/lib/auto-erp/auto-service"

export const runtime = "nodejs"

const patchSchema = z.object({
  name: z.string().optional(),
  partNumber: z.string().optional(),
  category: z.string().optional(),
  brand: z.string().optional(),
  vehicleModels: z.array(z.string()).optional(),
  unitPrice: z.number().min(0).optional(),
  costPrice: z.number().min(0).optional(),
  stockQuantity: z.number().int().min(0).optional(),
  reorderLevel: z.number().int().min(0).optional(),
  hsnCode: z.string().optional(),
  gstRate: z.number().min(0).max(100).optional(),
  isActive: z.boolean().optional(),
})

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "auto_service") return errorResponse("Auto service only", 403)
  const { id } = await params
  const part = await svc.getPart(ctx.tenant.id, id)
  if (!part) return errorResponse("Spare part not found", 404)
  return json({ part })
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
    const part = await svc.updatePart(ctx.tenant.id, id, parsed.data)
    return json({ part })
  } catch (e: any) {
    return errorResponse(e.message, 404)
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "auto_service") return errorResponse("Auto service only", 403)
  const { id } = await params
  try {
    const part = await svc.deletePart(ctx.tenant.id, id)
    return json({ part })
  } catch (e: any) {
    return errorResponse(e.message, 404)
  }
}
