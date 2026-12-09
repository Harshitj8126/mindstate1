import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { z } from "zod"
import * as svc from "@/lib/auto-erp/auto-service"

export const runtime = "nodejs"

const createSchema = z.object({
  name: z.string().min(1),
  category: z.string().min(1),
  description: z.string().optional(),
  vehicleType: z.string().optional(),
  basePrice: z.number().min(0),
  estimatedHours: z.number().min(0).optional(),
  includesParts: z.array(z.any()).optional(),
  includesLabor: z.array(z.any()).optional(),
  warrantyDays: z.number().int().min(0).optional(),
  isActive: z.boolean().optional(),
})

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "auto_service") return errorResponse("Auto service only", 403)
  const sp = req.nextUrl.searchParams
  const result = await svc.listServicePackages(ctx.tenant.id, {
    category: sp.get("category") || undefined,
    vehicleType: sp.get("vehicleType") || undefined,
    search: sp.get("search") || undefined,
    isActive: sp.get("isActive") === "false" ? false : true,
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
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  try {
    const pkg = await svc.createServicePackage(ctx.tenant.id, parsed.data)
    return json({ package: pkg }, 201)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to create service package", 400)
  }
}
