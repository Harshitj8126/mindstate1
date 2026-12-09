import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { z } from "zod"
import * as svc from "@/lib/auto-erp/auto-service"

export const runtime = "nodejs"

const partSchema = z.object({
  name: z.string().min(1),
  partNumber: z.string().optional(),
  category: z.string().optional(),
  brand: z.string().optional(),
  vehicleModels: z.array(z.string()).optional(),
  unitPrice: z.number().min(0),
  costPrice: z.number().min(0).optional(),
  stockQuantity: z.number().int().min(0).optional(),
  reorderLevel: z.number().int().min(0).optional(),
  hsnCode: z.string().optional(),
  gstRate: z.number().min(0).max(100).optional(),
})

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "auto_service") return errorResponse("Auto service only", 403)
  const sp = req.nextUrl.searchParams
  const result = await svc.listParts(ctx.tenant.id, {
    category: sp.get("category") || undefined,
    brand: sp.get("brand") || undefined,
    partNumber: sp.get("partNumber") || undefined,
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
  const parsed = partSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  try {
    const part = await svc.createPart(ctx.tenant.id, parsed.data)
    return json({ part }, 201)
  } catch (e: any) {
    return errorResponse(e.message, 400)
  }
}
