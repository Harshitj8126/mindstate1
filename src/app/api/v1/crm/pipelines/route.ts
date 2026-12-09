import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { logCrmAudit } from "@/lib/real-estate-audit-log"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/crm/pipelines — list pipelines + stages for tenant
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const pipelines = await db.crmPipeline.findMany({
    where: { tenantId: ctx.tenant.id },
    include: { stages: { orderBy: { sortOrder: "asc" } } },
    orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
  })
  return json({ pipelines, count: pipelines.length })
}

const stageSchema = z.object({
  name: z.string().min(1),
  code: z.string().min(1),
  probability: z.number().min(0).max(100).optional(),
  sortOrder: z.number().int().optional(),
  color: z.string().optional(),
  isActive: z.boolean().optional(),
})

const pipelineSchema = z.object({
  name: z.string().min(1),
  isDefault: z.boolean().optional(),
  isActive: z.boolean().optional(),
  stages: z.array(stageSchema).optional(),
})

// POST /api/v1/crm/pipelines — create pipeline with optional stages
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const body = await req.json().catch(() => ({}))
  const parsed = pipelineSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  // If this pipeline is being made default, un-default the others
  if (parsed.data.isDefault) {
    await db.crmPipeline.updateMany({
      where: { tenantId: ctx.tenant.id, isDefault: true },
      data: { isDefault: false },
    })
  }

  const pipeline = await db.crmPipeline.create({
    data: {
      tenantId: ctx.tenant.id,
      name: parsed.data.name,
      isDefault: parsed.data.isDefault ?? false,
      isActive: parsed.data.isActive ?? true,
      stages: parsed.data.stages && parsed.data.stages.length > 0
        ? {
            create: parsed.data.stages.map((s, idx) => ({
              name: s.name,
              code: s.code,
              probability: s.probability ?? 0,
              sortOrder: s.sortOrder ?? idx,
              color: s.color,
              isActive: s.isActive ?? true,
            })),
          }
        : undefined,
    },
    include: { stages: { orderBy: { sortOrder: "asc" } } },
  })

  await logCrmAudit(ctx.tenant.id, "create", "CrmPipeline", pipeline.id, undefined, pipeline, ctx.user.id)
  return json({ pipeline }, 201)
}
