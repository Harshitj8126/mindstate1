import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { z } from "zod"
import * as svc from "@/lib/auto-erp/auto-service"

export const runtime = "nodejs"

const patchSchema = z.object({
  name: z.string().optional(),
  category: z.string().optional(),
  description: z.string().optional(),
  vehicleType: z.string().optional(),
  basePrice: z.number().min(0).optional(),
  estimatedHours: z.number().min(0).optional(),
  includesParts: z.array(z.any()).optional(),
  includesLabor: z.array(z.any()).optional(),
  warrantyDays: z.number().int().min(0).optional(),
  isActive: z.boolean().optional(),
})

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "auto_service") return errorResponse("Auto service only", 403)
  const { id } = await params
  const pkg = await svc.getServicePackage(ctx.tenant.id, id)
  if (!pkg) return errorResponse("Service package not found", 404)
  return json({ package: pkg })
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
    const pkg = await svc.updateServicePackage(ctx.tenant.id, id, parsed.data)
    return json({ package: pkg })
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
    const pkg = await svc.deleteServicePackage(ctx.tenant.id, id)
    return json({ package: pkg })
  } catch (e: any) {
    return errorResponse(e.message, 404)
  }
}
