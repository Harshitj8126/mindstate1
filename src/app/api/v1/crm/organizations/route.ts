import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { logCrmAudit } from "@/lib/real-estate-audit-log"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/crm/organizations?type=... — list CrmOrganization
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const type = req.nextUrl.searchParams.get("type")
  const where: any = { tenantId: ctx.tenant.id }
  if (type) where.type = type

  const organizations = await db.crmOrganization.findMany({
    where,
    orderBy: { createdAt: "desc" },
  })
  return json({ organizations, count: organizations.length })
}

const orgSchema = z.object({
  name: z.string().min(1),
  type: z.string().min(1),
  gstin: z.string().optional(),
  pan: z.string().optional(),
  phone: z.string().optional(),
  email: z.string().email().optional(),
  address: z.string().optional(),
  city: z.string().optional(),
  state: z.string().optional(),
  contactPerson: z.string().optional(),
  isActive: z.boolean().optional(),
})

// POST /api/v1/crm/organizations — create
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const body = await req.json().catch(() => ({}))
  const parsed = orgSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const org = await db.crmOrganization.create({
    data: {
      tenantId: ctx.tenant.id,
      name: parsed.data.name,
      type: parsed.data.type,
      gstin: parsed.data.gstin,
      pan: parsed.data.pan,
      phone: parsed.data.phone,
      email: parsed.data.email,
      address: parsed.data.address,
      city: parsed.data.city,
      state: parsed.data.state,
      contactPerson: parsed.data.contactPerson,
      isActive: parsed.data.isActive ?? true,
    },
  })

  await logCrmAudit(ctx.tenant.id, "create", "CrmOrganization", org.id, undefined, org, ctx.user.id)
  return json({ organization: org }, 201)
}
