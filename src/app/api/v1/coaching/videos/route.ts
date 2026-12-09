// src/app/api/v1/coaching/videos/route.ts
//
// Phase 4 — Coaching ERP Moat + Scale
// GET  /api/v1/coaching/videos          — list (filter: batchId, subject, chapter, status)
// POST /api/v1/coaching/videos          — multipart upload (Next.js req.formData())

import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { listVideos, uploadVideo } from "@/lib/coaching-erp/video-service"

// ─── GET /api/v1/coaching/videos ──────────────────────────────────────────
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)

  const batchId = req.nextUrl.searchParams.get("batchId") || undefined
  const subject = req.nextUrl.searchParams.get("subject") || undefined
  const chapter = req.nextUrl.searchParams.get("chapter") || undefined
  const status = req.nextUrl.searchParams.get("status") || undefined
  const limit = req.nextUrl.searchParams.get("limit") ? Number(req.nextUrl.searchParams.get("limit")) : 100
  const offset = req.nextUrl.searchParams.get("offset") ? Number(req.nextUrl.searchParams.get("offset")) : 0

  const result = await listVideos(ctx.tenant.id, { batchId, subject, chapter, status, limit, offset })
  return json(result)
}

// ─── POST /api/v1/coaching/videos ─────────────────────────────────────────
// Multipart upload: formData has "file" (Blob) + metadata fields.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)

  try {
    const formData = await req.formData()
    const file = formData.get("file")
    if (!file || !(file instanceof File)) {
      return errorResponse("file is required (multipart upload)", 400)
    }
    const title = formData.get("title") as string
    if (!title) return errorResponse("title is required", 400)
    const subject = (formData.get("subject") as string) || null
    const chapter = (formData.get("chapter") as string) || null
    const topic = (formData.get("topic") as string) || null
    const description = (formData.get("description") as string) || null
    const batchIdsRaw = formData.get("batchIds")
    let batchIds: string[] = []
    if (batchIdsRaw) {
      try {
        const parsed = JSON.parse(batchIdsRaw as string)
        if (Array.isArray(parsed)) batchIds = parsed.filter((x) => typeof x === "string")
      } catch {
        batchIds = []
      }
    }

    const fileBuffer = Buffer.from(await file.arrayBuffer())
    const result = await uploadVideo(ctx.tenant.id, {
      title,
      batchIds,
      subject,
      chapter,
      topic,
      description,
      fileBuffer,
      fileName: file.name,
      uploadedBy: ctx.user.id,
    })

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "coaching_video_uploaded_api",
      properties: { videoId: result.videoId, title },
    })

    return json(result, 201)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to upload video", 422)
  }
}
