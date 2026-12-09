// src/app/api/v1/coaching/videos/[id]/view/route.ts
//
// Phase 4 — Coaching ERP Moat + Scale
// POST /api/v1/coaching/videos/[id]/view  — track view
// body: { studentId, watchedSeconds, lastPosition }

import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { trackView } from "@/lib/coaching-erp/video-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  if (!body.studentId) return errorResponse("studentId is required", 400)
  try {
    const view = await trackView(ctx.tenant.id, {
      videoId: id,
      studentId: body.studentId,
      watchedSeconds: Number(body.watchedSeconds) || 0,
      lastPosition: Number(body.lastPosition) || 0,
    })
    return json({ view }, 201)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to track view", 422)
  }
}
