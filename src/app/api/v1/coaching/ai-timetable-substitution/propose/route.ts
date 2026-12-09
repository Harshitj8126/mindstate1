// src/app/api/v1/coaching/ai-timetable-substitution/propose/route.ts
//
// Phase 4 — Coaching ERP Moat + Scale
// POST /api/v1/coaching/ai-timetable-substitution/propose  — R7 PA proposes substitute
// body: { originalFacultyId, leaveRequestId?, timetableSlotId?, date }

import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { proposeSubstitute } from "@/lib/coaching-erp/ai-timetable-substitution-service"

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)

  const body = await req.json().catch(() => ({}))
  if (!body.originalFacultyId) return errorResponse("originalFacultyId is required", 400)
  if (!body.date) return errorResponse("date is required", 400)
  try {
    const proposalId = await proposeSubstitute(ctx.tenant.id, {
      originalFacultyId: body.originalFacultyId,
      leaveRequestId: body.leaveRequestId ?? null,
      timetableSlotId: body.timetableSlotId ?? null,
      date: body.date,
    })
    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "coaching_ai_substitution_proposed_api",
      properties: { proposalId, originalFacultyId: body.originalFacultyId },
    })
    return json({ proposalId }, 201)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to propose substitute", 422)
  }
}
