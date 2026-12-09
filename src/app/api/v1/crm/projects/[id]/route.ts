import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { holdUnit, releaseUnitHold } from "@/lib/real-estate-crm"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/crm/projects/[id]
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)
  const { id } = await params

  const project = await db.crmProject.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    include: {
      units: { orderBy: { unitNumber: "asc" } },
      costSheets: { include: { items: true }, orderBy: { version: "desc" } },
      _count: { select: { bookings: true } },
    },
  })
  if (!project) return errorResponse("Project not found", 404)
  return json({ project })
}
