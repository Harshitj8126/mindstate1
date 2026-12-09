import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { acceptAssignment } from "@/lib/elec-erp/service-request-service"
export const runtime = "nodejs"

// ─── POST /api/v1/electronics/service-assignments/[id]/accept ──────────────
// technician accepts (mobile app)
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const assignment = await acceptAssignment(ctx.tenant.id, id)
    return json({ assignment })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to accept assignment", 422)
  }
}
