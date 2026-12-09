// src/app/api/v1/coaching/live-classes/route.ts
//
// Phase 4 — Coaching ERP Moat + Scale
// GET  /api/v1/coaching/live-classes  — list (filter: batchId, status, dateRange)
// POST /api/v1/coaching/live-classes  — schedule + create Jitsi room

import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { scheduleLiveClass, listLiveClasses } from "@/lib/coaching-erp/live-class-service"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)

  const batchId = req.nextUrl.searchParams.get("batchId") || undefined
  const status = req.nextUrl.searchParams.get("status") || undefined
  const fromDate = req.nextUrl.searchParams.get("fromDate") || undefined
  const toDate = req.nextUrl.searchParams.get("toDate") || undefined
  const limit = req.nextUrl.searchParams.get("limit") ? Number(req.nextUrl.searchParams.get("limit")) : 100
  const offset = req.nextUrl.searchParams.get("offset") ? Number(req.nextUrl.searchParams.get("offset")) : 0

  const result = await listLiveClasses(ctx.tenant.id, { batchId, status, fromDate, toDate, limit, offset })
  return json(result)
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)

  const body = await req.json().catch(() => ({}))
  try {
    const liveClass = await scheduleLiveClass(ctx.tenant.id, {
      batchId: body.batchId,
      facultyId: body.facultyId ?? null,
      title: body.title,
      subject: body.subject,
      scheduledStartAt: body.scheduledStartAt,
      scheduledEndAt: body.scheduledEndAt,
      recordingEnabled: body.recordingEnabled ?? true,
    })

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "coaching_live_class_scheduled_api",
      properties: { liveClassId: liveClass.id, batchId: body.batchId, title: body.title },
    })

    return json({ liveClass }, 201)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to schedule live class", 422)
  }
}
