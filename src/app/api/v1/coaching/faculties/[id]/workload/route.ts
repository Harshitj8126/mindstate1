import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getFacultyWorkload } from "@/lib/coaching-erp/faculty-service"

// ─── GET /api/v1/coaching/faculties/[id]/workload ────────────────────────────
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { id } = await params
  const month = req.nextUrl.searchParams.get("month") || new Date().toISOString().slice(0, 7)
  try {
    const workload = await getFacultyWorkload(ctx.tenant.id, id, month)
    return json({ workload })
  } catch (e: any) {
    return errorResponse(e.message || "Failed to get workload", 422)
  }
}
