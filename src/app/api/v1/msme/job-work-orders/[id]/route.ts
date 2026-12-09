import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
export const runtime = "nodejs"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const workOrder = await db.msmeJobWorkOrder.findFirst({ where: { id, tenantId: ctx.tenant.id } })
    if (!workOrder) return errorResponse("Job work order not found", 404)
    return json({ workOrder })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch job work order", 422)
  }
}
