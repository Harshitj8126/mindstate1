import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { createProject, addUnit, createCostSheet, holdUnit, releaseUnitHold } from "@/lib/real-estate-crm"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 30

// GET /api/v1/crm/projects
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const projects = await db.crmProject.findMany({
    where: { tenantId: ctx.tenant.id, isActive: true },
    include: { _count: { select: { units: true } } },
    orderBy: { createdAt: "desc" },
  })
  return json({ projects, count: projects.length })
}

const projectSchema = z.object({
  name: z.string().min(1), description: z.string().optional(),
  type: z.string().optional(), reraNumber: z.string().optional(),
  location: z.string().min(1), city: z.string().optional(),
  state: z.string().optional(), pincode: z.string().optional(),
  totalUnits: z.number().optional(), projectStatus: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const body = await req.json().catch(() => ({}))
  const parsed = projectSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message, 422)

  const result = await createProject(ctx.tenant.id, parsed.data)
  if (!result.success) return errorResponse(result.error, 400)
  return json({ project: result.data }, 201)
}
