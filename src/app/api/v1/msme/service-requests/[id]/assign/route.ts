import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { assignServiceRequest } from "@/lib/msme-erp/service-request-service"
export const runtime = "nodejs"

const schema = z.object({ assignedToContactId: z.string() })

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const request = await assignServiceRequest(ctx.tenant.id, id, parsed.data.assignedToContactId)
    return json({ request })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to assign service request", 422)
  }
}
