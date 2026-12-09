import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { logCrmAudit } from "@/lib/real-estate-audit-log"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/crm/notices?leaseId=... — list
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const leaseId = req.nextUrl.searchParams.get("leaseId")
  const type = req.nextUrl.searchParams.get("type")
  const where: any = { tenantId: ctx.tenant.id }
  if (leaseId) where.leaseId = leaseId
  if (type) where.type = type

  const notices = await db.crmNotice.findMany({
    where,
    orderBy: { noticeDate: "desc" },
  })
  return json({ notices, count: notices.length })
}

const noticeSchema = z.object({
  leaseId: z.string().min(1),
  type: z.string().min(1),
  noticeDate: z.string(),
  effectiveDate: z.string(),
  reason: z.string().optional(),
  status: z.string().optional(),
})

// POST /api/v1/crm/notices — create
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const body = await req.json().catch(() => ({}))
  const parsed = noticeSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const lease = await db.crmLease.findFirst({ where: { id: parsed.data.leaseId, tenantId: ctx.tenant.id } })
  if (!lease) return errorResponse("Lease not found", 404)

  const notice = await db.crmNotice.create({
    data: {
      tenantId: ctx.tenant.id,
      leaseId: parsed.data.leaseId,
      type: parsed.data.type,
      noticeDate: new Date(parsed.data.noticeDate),
      effectiveDate: new Date(parsed.data.effectiveDate),
      reason: parsed.data.reason,
      status: parsed.data.status || "issued",
    },
  })

  await logCrmAudit(ctx.tenant.id, "create", "CrmNotice", notice.id, undefined, notice, ctx.user.id)
  return json({ notice }, 201)
}
