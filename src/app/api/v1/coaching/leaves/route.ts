import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { listLeaves, requestLeave } from "@/lib/coaching-erp/leave-service"

// ─── GET /api/v1/coaching/leaves ───────────────────────────────────────────
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const facultyId = req.nextUrl.searchParams.get("facultyId") || undefined
  const status = req.nextUrl.searchParams.get("status") || undefined
  const fromDate = req.nextUrl.searchParams.get("fromDate") || undefined
  const toDate = req.nextUrl.searchParams.get("toDate") || undefined
  const limit = req.nextUrl.searchParams.get("limit") ? Number(req.nextUrl.searchParams.get("limit")) : 100
  const offset = req.nextUrl.searchParams.get("offset") ? Number(req.nextUrl.searchParams.get("offset")) : 0
  const result = await listLeaves(ctx.tenant.id, { facultyId, status, fromDate, toDate, limit, offset })
  return json(result)
}

// ─── POST /api/v1/coaching/leaves ──────────────────────────────────────────
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const body = await req.json().catch(() => ({}))
  try {
    const leave = await requestLeave(ctx.tenant.id, {
      facultyId: body.facultyId,
      leaveType: body.leaveType,
      fromDate: body.fromDate,
      toDate: body.toDate,
      reason: body.reason,
    })
    return json({ leave }, 201)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to request leave", 422)
  }
}
