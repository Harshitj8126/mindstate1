import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { listTimetables, createTimetable } from "@/lib/coaching-erp/timetable-service"

// ─── GET /api/v1/coaching/timetables ───────────────────────────────────────
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const batchId = req.nextUrl.searchParams.get("batchId") || undefined
  const status = req.nextUrl.searchParams.get("status") || undefined
  const limit = req.nextUrl.searchParams.get("limit") ? Number(req.nextUrl.searchParams.get("limit")) : 100
  const result = await listTimetables(ctx.tenant.id, { batchId, status, limit })
  return json(result)
}

// ─── POST /api/v1/coaching/timetables ──────────────────────────────────────
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const body = await req.json().catch(() => ({}))
  try {
    const timetable = await createTimetable(ctx.tenant.id, {
      batchId: body.batchId,
      academicYear: body.academicYear,
      effectiveFrom: body.effectiveFrom,
      effectiveTo: body.effectiveTo,
    })
    return json({ timetable }, 201)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to create timetable", 422)
  }
}
