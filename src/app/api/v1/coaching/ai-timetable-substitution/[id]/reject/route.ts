// src/app/api/v1/coaching/ai-timetable-substitution/[id]/reject/route.ts
//
// Phase 4 — Coaching ERP Moat + Scale
// POST /api/v1/coaching/ai-timetable-substitution/[id]/reject  — body: { reason? }

import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { rejectProposal } from "@/lib/coaching-erp/ai-timetable-substitution-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  try {
    const updated = await rejectProposal(ctx.tenant.id, id, body.reason)
    return json({ proposal: updated })
  } catch (e: any) {
    return errorResponse(e.message || "Failed to reject proposal", 422)
  }
}
