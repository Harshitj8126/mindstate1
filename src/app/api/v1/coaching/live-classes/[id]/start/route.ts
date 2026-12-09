// src/app/api/v1/coaching/live-classes/[id]/start/route.ts
//
// Phase 4 — Coaching ERP Moat + Scale
// POST /api/v1/coaching/live-classes/[id]/start  — set status = "live"

import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { startLiveClass } from "@/lib/coaching-erp/live-class-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { id } = await params
  try {
    const updated = await startLiveClass(ctx.tenant.id, id)
    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "coaching_live_class_started",
      properties: { liveClassId: id },
    })
    return json({ liveClass: updated })
  } catch (e: any) {
    return errorResponse(e.message || "Failed to start live class", 422)
  }
}
