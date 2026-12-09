// src/app/api/v1/coaching/ai-timetable-substitution/route.ts
//
// Phase 4 — Coaching ERP Moat + Scale
// GET /api/v1/coaching/ai-timetable-substitution  — list (filter: status)

import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { listProposals } from "@/lib/coaching-erp/ai-timetable-substitution-service"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)

  const status = req.nextUrl.searchParams.get("status") || undefined
  const limit = req.nextUrl.searchParams.get("limit") ? Number(req.nextUrl.searchParams.get("limit")) : 100
  const offset = req.nextUrl.searchParams.get("offset") ? Number(req.nextUrl.searchParams.get("offset")) : 0

  const result = await listProposals(ctx.tenant.id, { status, limit, offset })
  return json(result)
}
