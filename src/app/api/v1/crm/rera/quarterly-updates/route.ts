import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { generateQuarterlyUpdate } from "@/lib/real-estate-rera"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 30

// GET /api/v1/crm/rera/quarterly-updates?projectId=...&year=...&quarter=...
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const projectId = req.nextUrl.searchParams.get("projectId")
  const yearStr = req.nextUrl.searchParams.get("year")
  const quarterStr = req.nextUrl.searchParams.get("quarter")
  const status = req.nextUrl.searchParams.get("status")

  const where: any = { tenantId: ctx.tenant.id }
  if (projectId) where.projectId = projectId
  if (yearStr) where.year = parseInt(yearStr, 10)
  if (quarterStr) where.quarter = parseInt(quarterStr, 10)
  if (status) where.status = status

  const updates = await db.crmReraQuarterlyUpdate.findMany({
    where,
    orderBy: [{ year: "desc" }, { quarter: "desc" }],
  })

  // CrmReraQuarterlyUpdate has no @relation to CrmProject (schema uses a plain
  // projectId field), so we resolve project names in a second query.
  const projectIds = Array.from(new Set(updates.map((u) => u.projectId)))
  const projects = projectIds.length > 0
    ? await db.crmProject.findMany({
        where: { id: { in: projectIds } },
        select: { id: true, name: true, reraNumber: true, state: true },
      })
    : []
  const projectMap = new Map(projects.map((p) => [p.id, p]))

  const updatesWithProject = updates.map((u) => ({
    ...u,
    project: projectMap.get(u.projectId) ?? null,
  }))

  return json({ updates: updatesWithProject, count: updatesWithProject.length })
}

const generateSchema = z.object({
  projectId: z.string().min(1),
  quarter: z.number().int().min(1).max(4).optional(),
  year: z.number().int().min(2016).max(2100).optional(),
})

// POST /api/v1/crm/rera/quarterly-updates/generate
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const body = await req.json().catch(() => ({}))
  const parsed = generateSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const result = await generateQuarterlyUpdate(ctx.tenant.id, parsed.data.projectId, parsed.data.quarter, parsed.data.year)
  if (!result.success) return errorResponse(result.error, 400)
  return json({ update: result.data }, 201)
}
