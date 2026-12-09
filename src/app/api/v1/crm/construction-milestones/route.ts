import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { logCrmAudit } from "@/lib/real-estate-audit-log"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/crm/construction-milestones?projectId=... — list CrmConstructionMilestone
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const projectId = req.nextUrl.searchParams.get("projectId")
  if (!projectId) return errorResponse("projectId is required", 422)

  const project = await db.crmProject.findFirst({ where: { id: projectId, tenantId: ctx.tenant.id } })
  if (!project) return errorResponse("Project not found", 404)

  const milestones = await db.crmConstructionMilestone.findMany({
    where: { tenantId: ctx.tenant.id, projectId },
    orderBy: { sequence: "asc" },
  })
  return json({ milestones, count: milestones.length })
}

const milestoneSchema = z.object({
  projectId: z.string().min(1),
  name: z.string().min(1),
  code: z.string().min(1),
  sequence: z.number().int().optional(),
  targetDate: z.string().optional(),
  completedDate: z.string().optional(),
  completionPct: z.number().int().min(0).max(100).optional(),
  evidencePhotos: z.array(z.string()).optional(),
  boqRef: z.string().optional(),
  status: z.string().optional(),
  notes: z.string().optional(),
})

// POST /api/v1/crm/construction-milestones — create
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const body = await req.json().catch(() => ({}))
  const parsed = milestoneSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const project = await db.crmProject.findFirst({ where: { id: parsed.data.projectId, tenantId: ctx.tenant.id } })
  if (!project) return errorResponse("Project not found", 404)

  const milestone = await db.crmConstructionMilestone.create({
    data: {
      tenantId: ctx.tenant.id,
      projectId: parsed.data.projectId,
      name: parsed.data.name,
      code: parsed.data.code,
      sequence: parsed.data.sequence ?? 0,
      targetDate: parsed.data.targetDate ? new Date(parsed.data.targetDate) : null,
      completedDate: parsed.data.completedDate ? new Date(parsed.data.completedDate) : null,
      completionPct: parsed.data.completionPct ?? 0,
      evidencePhotos: parsed.data.evidencePhotos ? JSON.stringify(parsed.data.evidencePhotos) : null,
      boqRef: parsed.data.boqRef,
      status: parsed.data.status || "pending",
      notes: parsed.data.notes,
    },
  })

  await logCrmAudit(ctx.tenant.id, "create", "CrmConstructionMilestone", milestone.id, undefined, milestone, ctx.user.id)
  return json({ milestone }, 201)
}
