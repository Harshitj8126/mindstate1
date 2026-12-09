import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { z } from "zod"
import * as svc from "@/lib/auto-erp/auto-service"

export const runtime = "nodejs"

const techSchema = z.object({
  name: z.string().min(1),
  phone: z.string().optional(),
  specialization: z.string().optional(),
  currentBay: z.string().optional(),
  rating: z.number().min(0).max(5).optional(),
})

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "auto_service") return errorResponse("Auto service only", 403)
  const sp = req.nextUrl.searchParams
  const result = await svc.listTechnicians(ctx.tenant.id, {
    specialization: sp.get("specialization") || undefined,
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
  const parsed = techSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  try {
    const tech = await svc.createTechnician(ctx.tenant.id, parsed.data)
    return json({ technician: tech }, 201)
  } catch (e: any) {
    return errorResponse(e.message, 400)
  }
}
