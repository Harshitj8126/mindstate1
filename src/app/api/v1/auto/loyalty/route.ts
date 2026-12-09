import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { z } from "zod"
import * as svc from "@/lib/auto-erp/auto-service"

export const runtime = "nodejs"

const bodySchema = z.object({
  customerPhone: z.string().min(6),
  customerName: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "auto_service") return errorResponse("Auto service only", 403)
  const body = await req.json().catch(() => ({}))
  const parsed = bodySchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  try {
    const card = await svc.getOrCreateLoyaltyCard(ctx.tenant.id, parsed.data.customerPhone, parsed.data.customerName)
    return json({ card }, 201)
  } catch (e: any) {
    return errorResponse(e.message, 400)
  }
}

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "auto_service") return errorResponse("Auto service only", 403)
  const phone = req.nextUrl.searchParams.get("customerPhone")
  if (!phone) return errorResponse("customerPhone query param is required", 422)
  const card = await svc.getOrCreateLoyaltyCard(ctx.tenant.id, phone)
  return json({ card })
}
