import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/service-requests/[id]/visits ──────────────────
// list visits for a service request
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const visits = await db.elecServiceVisit.findMany({
      where: { tenantId: ctx.tenant.id, serviceRequestId: id },
      orderBy: { scheduledAt: "desc" },
      include: {
        assignment: {
          select: {
            id: true, status: true,
            technician: { select: { id: true, name: true, phone: true } },
          },
        },
      },
    })
    return json({ visits })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list visits", 422)
  }
}
