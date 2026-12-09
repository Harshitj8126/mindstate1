import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { listSubstitutions, createSubstitution } from "@/lib/coaching-erp/substitution-service"

// ─── GET /api/v1/coaching/substitutions ────────────────────────────────────
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const batchId = req.nextUrl.searchParams.get("batchId") || undefined
  const originalFacultyId = req.nextUrl.searchParams.get("originalFacultyId") || undefined
  const substituteFacultyId = req.nextUrl.searchParams.get("substituteFacultyId") || undefined
  const status = req.nextUrl.searchParams.get("status") || undefined
  const fromDate = req.nextUrl.searchParams.get("fromDate") || undefined
  const toDate = req.nextUrl.searchParams.get("toDate") || undefined
  const limit = req.nextUrl.searchParams.get("limit") ? Number(req.nextUrl.searchParams.get("limit")) : 100
  const offset = req.nextUrl.searchParams.get("offset") ? Number(req.nextUrl.searchParams.get("offset")) : 0
  const result = await listSubstitutions(ctx.tenant.id, {
    batchId, originalFacultyId, substituteFacultyId, status, fromDate, toDate, limit, offset,
  })
  return json(result)
}

// ─── POST /api/v1/coaching/substitutions ───────────────────────────────────
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const body = await req.json().catch(() => ({}))
  try {
    const substitution = await createSubstitution(ctx.tenant.id, {
      leaveRequestId: body.leaveRequestId,
      originalFacultyId: body.originalFacultyId,
      substituteFacultyId: body.substituteFacultyId,
      timetableSlotId: body.timetableSlotId,
      batchId: body.batchId,
      subject: body.subject,
      date: body.date,
      reason: body.reason,
    })
    return json({ substitution }, 201)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to create substitution", 422)
  }
}
