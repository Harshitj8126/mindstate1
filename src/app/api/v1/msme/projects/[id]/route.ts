import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getProjectDetail, updateProject } from "@/lib/msme-erp/project-service"
export const runtime = "nodejs"

const milestoneSchema = z.object({
  name: z.string(),
  description: z.string().optional(),
  dueDate: z.coerce.date().optional(),
  paymentPct: z.number(),
})

const patchSchema = z.object({
  serviceId: z.string().optional(),
  contactId: z.string().optional(),
  customerName: z.string().optional(),
  title: z.string().optional(),
  scopeDescription: z.string().optional(),
  totalContractValue: z.number().optional(),
  advanceReceived: z.number().optional(),
  startDate: z.coerce.date().optional(),
  dueDate: z.coerce.date().optional(),
  projectManagerId: z.string().optional(),
  status: z.string().optional(),
  milestones: z.array(milestoneSchema).optional(),
})

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const project = await getProjectDetail(ctx.tenant.id, id)
    if (!project) return errorResponse("Project not found", 404)
    return json({ project })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch project", 422)
  }
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = patchSchema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const project = await updateProject(ctx.tenant.id, id, parsed.data as any)
    return json({ project })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to update project", 422)
  }
}
