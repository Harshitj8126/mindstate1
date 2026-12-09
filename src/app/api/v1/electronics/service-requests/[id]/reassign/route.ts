import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { reassignTechnician } from "@/lib/elec-erp/service-request-service"
export const runtime = "nodejs"

const schema = z.object({
  newTechnicianId: z.string().min(1, "newTechnicianId is required"),
  reason: z.string().optional(),
  reassignedBy: z.string().optional().nullable(),
})

// ─── POST /api/v1/electronics/service-requests/[id]/reassign ────────────────
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const assignment = await reassignTechnician(
      ctx.tenant.id,
      id,
      parsed.data.newTechnicianId,
      parsed.data.reassignedBy ?? ctx.user.id,
    )
    return json({ assignment })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to reassign technician", 422)
  }
}
