import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { assignTechnician } from "@/lib/elec-erp/service-request-service"
export const runtime = "nodejs"

const schema = z.object({
  technicianId: z.string().min(1, "technicianId is required"),
  assignedBy: z.string().optional().nullable(),
})

// ─── POST /api/v1/electronics/service-requests/[id]/assign ──────────────────
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const assignment = await assignTechnician(
      ctx.tenant.id,
      id,
      parsed.data.technicianId,
      parsed.data.assignedBy ?? ctx.user.id,
    )
    return json({ assignment }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to assign technician", 422)
  }
}
