import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getTestSeries, updateTestSeries, deleteTestSeries, enrollStudent } from "@/lib/coaching-erp/test-series-service"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const { id } = await params
  const ts = await getTestSeries(ctx.tenant.id, id)
  if (!ts) return errorResponse("Test series not found", 404)
  return json({ testSeries: ts })
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  // Special-case: enroll action via PATCH ?action=enroll
  const action = req.nextUrl.searchParams.get("action")
  if (action === "enroll" && body.studentId) {
    try {
      const result = await enrollStudent(ctx.tenant.id, id, body.studentId)
      return json(result)
    } catch (e: any) {
      return errorResponse(e.message || "Failed to enroll student", 400)
    }
  }
  try {
    const updated = await updateTestSeries(ctx.tenant.id, id, body)
    return json({ testSeries: updated })
  } catch (e: any) {
    return errorResponse(e.message || "Failed to update test series", 400)
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const { id } = await params
  try {
    const result = await deleteTestSeries(ctx.tenant.id, id)
    return json(result)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to delete test series", 400)
  }
}
