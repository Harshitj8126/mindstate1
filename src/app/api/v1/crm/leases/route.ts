import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { createLease } from "@/lib/real-estate-crm"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/crm/leases?status=active
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const status = req.nextUrl.searchParams.get("status")
  const where: any = { tenantId: ctx.tenant.id }
  if (status) where.status = status

  const leases = await db.crmLease.findMany({
    where, include: { _count: { select: { rentSchedules: true } } },
    orderBy: { createdAt: "desc" }, take: 50,
  })
  return json({ leases, count: leases.length })
}

const leaseSchema = z.object({
  leadId: z.string().optional(), propertyId: z.string().optional(),
  tenantName: z.string().min(1), tenantPhone: z.string().min(6),
  landlordName: z.string().min(1), landlordPhone: z.string().min(6),
  startDate: z.string(), endDate: z.string(),
  monthlyRent: z.number().min(1), securityDeposit: z.number().min(0),
  rentEscalation: z.number().optional(),
  brokerageAmount: z.number().optional(), brokerId: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const body = await req.json().catch(() => ({}))
  const parsed = leaseSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message, 422)

  const result = await createLease(ctx.tenant.id, parsed.data)
  if (!result.success) return errorResponse(result.error, 400)
  return json({ lease: result.data }, 201)
}
