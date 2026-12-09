// src/app/api/v1/coaching/ai-timetable-substitution/[id]/approve/route.ts
//
// Phase 4 — Coaching ERP Moat + Scale
// POST /api/v1/coaching/ai-timetable-substitution/[id]/approve  — body: { userId }

import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { approveProposal } from "@/lib/coaching-erp/ai-timetable-substitution-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  // Prefer the userId from the body, fallback to the authenticated user
  const userId = body.userId || ctx.user.id
  try {
    const result = await approveProposal(ctx.tenant.id, id, userId)
    return json(result)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to approve proposal", 422)
  }
}
