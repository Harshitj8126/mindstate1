// src/app/api/v1/coaching/videos/[id]/stream/route.ts
//
// Phase 4 — Coaching ERP Moat + Scale
// GET /api/v1/coaching/videos/[id]/stream  — 302 redirect to signed stream URL

import { NextRequest, NextResponse } from "next/server"
import { getAuthContext, errorResponse } from "@/lib/api-helpers"
import { getSignedStreamUrl } from "@/lib/coaching-erp/video-service"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { id } = await params
  try {
    const url = await getSignedStreamUrl(ctx.tenant.id, id, 3600) // 1-hour expiry
    return NextResponse.redirect(url, 302)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to get stream URL", 422)
  }
}
