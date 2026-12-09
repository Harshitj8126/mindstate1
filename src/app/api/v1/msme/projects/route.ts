import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { createProject, getProjects } from "@/lib/msme-erp/project-service"
export const runtime = "nodejs"

const milestoneSchema = z.object({
  name: z.string(),
  description: z.string().optional(),
  dueDate: z.coerce.date().optional(),
  paymentPct: z.number(),
})

const schema = z.object({
  serviceId: z.string().optional(),
  contactId: z.string().optional(),
  customerName: z.string(),
  title: z.string(),
  scopeDescription: z.string().optional(),
  totalContractValue: z.number(),
  advanceReceived: z.number().optional(),
  startDate: z.coerce.date(),
  dueDate: z.coerce.date().optional(),
  projectManagerId: z.string().optional(),
  milestones: z.array(milestoneSchema).optional(),
})

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const filter: any = {}
  const status = url.searchParams.get("status"); if (status) filter.status = status
  const contactId = url.searchParams.get("contactId"); if (contactId) filter.contactId = contactId
  const projectManagerId = url.searchParams.get("projectManagerId"); if (projectManagerId) filter.projectManagerId = projectManagerId
  const startDate = url.searchParams.get("startDate")
  const endDate = url.searchParams.get("endDate")
  if (startDate) filter.startDate = new Date(startDate)
  if (endDate) filter.endDate = new Date(endDate)
  try {
    const projects = await getProjects(ctx.tenant.id, filter)
    return json({ projects })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list projects", 422)
  }
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const project = await createProject(ctx.tenant.id, parsed.data as any)
    return json({ project }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create project", 422)
  }
}
