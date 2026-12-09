// src/app/api/v1/coaching/videos/[id]/route.ts
//
// Phase 4 — Coaching ERP Moat + Scale
// GET    /api/v1/coaching/videos/[id]   — get video
// PATCH  /api/v1/coaching/videos/[id]   — update metadata
// DELETE /api/v1/coaching/videos/[id]   — delete video

import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { getVideo, updateVideo, deleteVideo } from "@/lib/coaching-erp/video-service"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { id } = await params
  const video = await getVideo(ctx.tenant.id, id)
  if (!video) return errorResponse("Video not found", 404)
  return json({ video })
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  try {
    const updated = await updateVideo(ctx.tenant.id, id, {
      title: body.title,
      description: body.description,
      batchIds: body.batchIds,
      subject: body.subject,
      chapter: body.chapter,
      topic: body.topic,
      isDownloadable: body.isDownloadable,
    })
    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "coaching_video_updated",
      properties: { videoId: id },
    })
    return json({ video: updated })
  } catch (e: any) {
    return errorResponse(e.message || "Failed to update video", 422)
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { id } = await params
  try {
    const result = await deleteVideo(ctx.tenant.id, id)
    return json(result)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to delete video", 422)
  }
}
