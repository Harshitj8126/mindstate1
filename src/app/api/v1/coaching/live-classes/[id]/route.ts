// src/app/api/v1/coaching/live-classes/[id]/route.ts
//
// Phase 4 — Coaching ERP Moat + Scale
// GET /api/v1/coaching/live-classes/[id]  — get with join links

import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getLiveClass } from "@/lib/coaching-erp/live-class-service"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { id } = await params
  const liveClass = await getLiveClass(ctx.tenant.id, id)
  if (!liveClass) return errorResponse("Live class not found", 404)
  return json({ liveClass })
}
