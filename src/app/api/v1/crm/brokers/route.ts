import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { onboardBroker, approveCommission, payCommission } from "@/lib/real-estate-crm"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/crm/brokers?status=active
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const status = req.nextUrl.searchParams.get("status")
  const where: any = { tenantId: ctx.tenant.id }
  if (status) where.status = status

  const brokers = await db.crmBroker.findMany({
    where,
    include: { _count: { select: { commissionAccruals: true } } },
    orderBy: { createdAt: "desc" },
  })
  return json({ brokers, count: brokers.length })
}

const brokerSchema = z.object({
  name: z.string().min(1), firmName: z.string().optional(),
  phone: z.string().min(6), email: z.string().email().optional(),
  reraNumber: z.string().optional(), pan: z.string().optional(),
  gstin: z.string().optional(), tier: z.string().optional(),
  commissionSlabs: z.array(z.object({
    fromAmount: z.number().optional(), toAmount: z.number().optional(),
    ratePct: z.number(),
  })).optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const body = await req.json().catch(() => ({}))
  const parsed = brokerSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message, 422)

  const result = await onboardBroker(ctx.tenant.id, parsed.data)
  if (!result.success) return errorResponse(result.error, 400)
  return json({ broker: result.data }, 201)
}
