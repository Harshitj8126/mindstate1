import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { logCrmAudit } from "@/lib/real-estate-audit-log"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/crm/email-templates?type=... — list CrmEmailTemplate
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const type = req.nextUrl.searchParams.get("type")
  const where: any = { tenantId: ctx.tenant.id }
  if (type) where.type = type

  const templates = await db.crmEmailTemplate.findMany({
    where,
    orderBy: { createdAt: "desc" },
  })
  return json({ templates, count: templates.length })
}

const templateSchema = z.object({
  name: z.string().min(1),
  type: z.string().min(1),
  subject: z.string().min(1),
  body: z.string().min(1),
  variables: z.string().optional(),
  channel: z.string().optional(),
  isActive: z.boolean().optional(),
})

// POST /api/v1/crm/email-templates — create
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const body = await req.json().catch(() => ({}))
  const parsed = templateSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const template = await db.crmEmailTemplate.create({
    data: {
      tenantId: ctx.tenant.id,
      name: parsed.data.name,
      type: parsed.data.type,
      subject: parsed.data.subject,
      body: parsed.data.body,
      variables: parsed.data.variables,
      channel: parsed.data.channel || "email",
      isActive: parsed.data.isActive ?? true,
    },
  })

  await logCrmAudit(ctx.tenant.id, "create", "CrmEmailTemplate", template.id, undefined, template, ctx.user.id)
  return json({ template }, 201)
}
