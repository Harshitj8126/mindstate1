import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { createTestSeries, listTestSeries } from "@/lib/coaching-erp/test-series-service"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const courseName = req.nextUrl.searchParams.get("courseName") || undefined
  const status = req.nextUrl.searchParams.get("status") || undefined
  const limit = req.nextUrl.searchParams.get("limit") ? parseInt(req.nextUrl.searchParams.get("limit")!, 10) : 100
  const offset = req.nextUrl.searchParams.get("offset") ? parseInt(req.nextUrl.searchParams.get("offset")!, 10) : 0
  const result = await listTestSeries(ctx.tenant.id, { courseName, status, limit, offset })
  return json(result)
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const body = await req.json().catch(() => ({}))
  if (!body.name || !body.courseName || !body.startDate || !body.endDate) {
    return errorResponse("name, courseName, startDate, endDate are required", 422)
  }
  try {
    const ts = await createTestSeries(ctx.tenant.id, body)
    return json({ testSeries: ts }, 201)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to create test series", 400)
  }
}
