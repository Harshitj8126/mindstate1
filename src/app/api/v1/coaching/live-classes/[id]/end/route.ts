// src/app/api/v1/coaching/live-classes/[id]/end/route.ts
//
// Phase 4 — Coaching ERP Moat + Scale
// POST /api/v1/coaching/live-classes/[id]/end  — set status = "completed"
// body: { recordingUrl?, attendanceJson?, chatTranscriptJson? }

import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { endLiveClass } from "@/lib/coaching-erp/live-class-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  try {
    const updated = await endLiveClass(ctx.tenant.id, id, {
      recordingUrl: body.recordingUrl ?? null,
      attendanceJson: body.attendanceJson ?? null,
      chatTranscriptJson: body.chatTranscriptJson ?? null,
    })
    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "coaching_live_class_ended_api",
      properties: { liveClassId: id, hasRecording: !!body.recordingUrl },
    })
    return json({ liveClass: updated })
  } catch (e: any) {
    return errorResponse(e.message || "Failed to end live class", 422)
  }
}
