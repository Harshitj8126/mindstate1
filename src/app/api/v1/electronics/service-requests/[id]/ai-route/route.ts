import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { routeServiceRequest } from "@/lib/elec-erp/service-routing-service"
export const runtime = "nodejs"

const schema = z.object({
  autoApply: z.boolean().optional(),
})

// ─── POST /api/v1/electronics/service-requests/[id]/ai-route ────────────────────
// AI-recommend top technicians for a service request. Body: { autoApply? }
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any = {}
  try { body = await req.json() } catch { /* autoApply optional */ }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const result = await routeServiceRequest(ctx.tenant.id, id, {
      autoApply: parsed.data.autoApply,
      assignedBy: ctx.user.id,
    })
    return json({ result })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to route service request", 422)
  }
}
