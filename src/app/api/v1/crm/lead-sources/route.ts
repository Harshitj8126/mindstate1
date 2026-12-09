import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { logCrmAudit } from "@/lib/real-estate-audit-log"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/crm/lead-sources — list CrmLeadSource
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const sources = await db.crmLeadSource.findMany({
    where: { tenantId: ctx.tenant.id },
    orderBy: { createdAt: "desc" },
  })
  return json({ sources, count: sources.length })
}

const sourceSchema = z.object({
  name: z.string().min(1),
  type: z.string().optional(),
  costPerLead: z.number().min(0).optional(),
  isActive: z.boolean().optional(),
})

// POST /api/v1/crm/lead-sources — create
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const body = await req.json().catch(() => ({}))
  const parsed = sourceSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const source = await db.crmLeadSource.create({
    data: {
      tenantId: ctx.tenant.id,
      name: parsed.data.name,
      type: parsed.data.type || "organic",
      costPerLead: parsed.data.costPerLead ?? 0,
      isActive: parsed.data.isActive ?? true,
    },
  })

  await logCrmAudit(ctx.tenant.id, "create", "CrmLeadSource", source.id, undefined, source, ctx.user.id)
  return json({ source }, 201)
}
