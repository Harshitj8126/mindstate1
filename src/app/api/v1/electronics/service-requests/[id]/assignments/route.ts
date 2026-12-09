import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/service-requests/[id]/assignments ─────────────
// list assignments for a service request
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const assignments = await db.elecServiceAssignment.findMany({
      where: { tenantId: ctx.tenant.id, serviceRequestId: id },
      orderBy: { assignedAt: "desc" },
      include: {
        technician: { select: { id: true, name: true, phone: true, rating: true } },
        visit: { select: { id: true, scheduledAt: true, arrivedAt: true, completedAt: true, status: true } },
      },
    })
    return json({ assignments })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list assignments", 422)
  }
}
