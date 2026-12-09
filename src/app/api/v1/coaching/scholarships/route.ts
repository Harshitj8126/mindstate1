import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { createScholarship, listScholarships } from "@/lib/coaching-erp/scholarship-service"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const studentId = req.nextUrl.searchParams.get("studentId") || undefined
  const type = req.nextUrl.searchParams.get("type") || undefined
  const status = req.nextUrl.searchParams.get("status") || undefined
  const limit = req.nextUrl.searchParams.get("limit") ? parseInt(req.nextUrl.searchParams.get("limit")!, 10) : 100
  const offset = req.nextUrl.searchParams.get("offset") ? parseInt(req.nextUrl.searchParams.get("offset")!, 10) : 0
  const result = await listScholarships(ctx.tenant.id, { studentId, type, status, limit, offset })
  return json(result)
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const body = await req.json().catch(() => ({}))
  if (!body.studentId || !body.type || body.percentage === undefined || !body.validFrom) {
    return errorResponse("studentId, type, percentage, validFrom are required", 422)
  }
  try {
    const s = await createScholarship(ctx.tenant.id, { ...body, approvedBy: ctx.user.id })
    return json({ scholarship: s }, 201)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to create scholarship", 400)
  }
}
