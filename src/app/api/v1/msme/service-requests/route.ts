import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { createServiceRequest, getServiceRequests } from "@/lib/msme-erp/service-request-service"
export const runtime = "nodejs"

const schema = z.object({
  serviceId: z.string().optional(),
  contactId: z.string().optional(),
  customerName: z.string(),
  customerPhone: z.string().optional(),
  customerEmail: z.string().optional(),
  title: z.string(),
  description: z.string().optional(),
  priority: z.string().optional(),
  assignedToContactId: z.string().optional(),
  bookingChannel: z.string().optional(),
  bookingChannelId: z.string().optional(),
  projectId: z.string().optional(),
})

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const filter: any = {}
  const status = url.searchParams.get("status"); if (status) filter.status = status
  const priority = url.searchParams.get("priority"); if (priority) filter.priority = priority
  const assignedToContactId = url.searchParams.get("assignedToContactId"); if (assignedToContactId) filter.assignedToContactId = assignedToContactId
  const contactId = url.searchParams.get("contactId"); if (contactId) filter.contactId = contactId
  const projectId = url.searchParams.get("projectId"); if (projectId) filter.projectId = projectId
  const startDate = url.searchParams.get("startDate")
  const endDate = url.searchParams.get("endDate")
  if (startDate) filter.startDate = new Date(startDate)
  if (endDate) filter.endDate = new Date(endDate)
  try {
    const requests = await getServiceRequests(ctx.tenant.id, filter)
    return json({ requests })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list service requests", 422)
  }
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const request = await createServiceRequest(ctx.tenant.id, parsed.data as any)
    return json({ request }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create service request", 422)
  }
}
