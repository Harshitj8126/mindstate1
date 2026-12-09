import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { listLeads, createLead } from "@/lib/coaching-erp/lead-service"

// ─── GET /api/v1/coaching/leads ─────────────────────────────────────────────
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const status = req.nextUrl.searchParams.get("status") || undefined
  const source = req.nextUrl.searchParams.get("source") || undefined
  const assignedTo = req.nextUrl.searchParams.get("assignedTo") || undefined
  const courseInterest = req.nextUrl.searchParams.get("courseInterest") || undefined
  const search = req.nextUrl.searchParams.get("search") || undefined
  const limit = req.nextUrl.searchParams.get("limit") ? Number(req.nextUrl.searchParams.get("limit")) : 100
  const offset = req.nextUrl.searchParams.get("offset") ? Number(req.nextUrl.searchParams.get("offset")) : 0
  const result = await listLeads(ctx.tenant.id, { status, source, assignedTo, courseInterest, search, limit, offset })
  return json(result)
}

// ─── POST /api/v1/coaching/leads ────────────────────────────────────────────
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const body = await req.json().catch(() => ({}))
  try {
    const lead = await createLead(ctx.tenant.id, {
      name: body.name,
      phone: body.phone,
      email: body.email,
      courseInterest: body.courseInterest,
      source: body.source,
      campaignCode: body.campaignCode,
      assignedTo: body.assignedTo,
    })
    return json({ lead }, 201)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to create lead", 422)
  }
}
