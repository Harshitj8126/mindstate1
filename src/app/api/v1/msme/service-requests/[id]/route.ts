import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getServiceRequestDetail, assignServiceRequest } from "@/lib/msme-erp/service-request-service"
import { db } from "@/lib/db"
export const runtime = "nodejs"

const patchSchema = z.object({
  priority: z.string().optional(),
  description: z.string().optional(),
  assignedToContactId: z.string().optional(),
})

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const request = await getServiceRequestDetail(ctx.tenant.id, id)
    if (!request) return errorResponse("Service request not found", 404)
    return json({ request })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch service request", 422)
  }
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = patchSchema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    // If assignedToContactId is changing, delegate to assignServiceRequest so it
    // sets status="assigned" + assignedAt consistently. Otherwise plain update.
    if (parsed.data.assignedToContactId) {
      const request = await assignServiceRequest(ctx.tenant.id, id, parsed.data.assignedToContactId)
      // Apply any additional patch fields (priority/description).
      const update: any = {}
      if (parsed.data.priority !== undefined) update.priority = parsed.data.priority
      if (parsed.data.description !== undefined) update.description = parsed.data.description
      if (Object.keys(update).length > 0) {
        const updated = await db.msmeServiceRequest.update({ where: { id }, data: update })
        return json({ request: updated })
      }
      return json({ request })
    }
    const update: any = {}
    if (parsed.data.priority !== undefined) update.priority = parsed.data.priority
    if (parsed.data.description !== undefined) update.description = parsed.data.description
    if (Object.keys(update).length === 0) return errorResponse("No updatable fields provided", 422)
    const request = await db.msmeServiceRequest.update({ where: { id }, data: update })
    return json({ request })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to update service request", 422)
  }
}
