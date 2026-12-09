import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { addConstructionUpdate } from "@/lib/real-estate-crm"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/crm/construction-updates?projectId=...
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const projectId = req.nextUrl.searchParams.get("projectId")
  const where: any = { tenantId: ctx.tenant.id }
  if (projectId) where.projectId = projectId

  const updates = await db.crmConstructionUpdate.findMany({
    where, orderBy: { scheduledDate: "desc" }, take: 50,
  })
  return json({ updates, count: updates.length })
}

const updateSchema = z.object({
  projectId: z.string().optional(), title: z.string().min(1),
  description: z.string().optional(), milestone: z.string().min(1),
  completionPct: z.number().min(0).max(100),
  scheduledDate: z.string(), actualDate: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const body = await req.json().catch(() => ({}))
  const parsed = updateSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message, 422)

  const result = await addConstructionUpdate(ctx.tenant.id, parsed.data)
  if (!result.success) return errorResponse(result.error, 400)
  return json({ update: result.data }, 201)
}
