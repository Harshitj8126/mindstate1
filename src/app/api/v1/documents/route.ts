import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/documents — list all documents for the tenant (with folder info)
//
// NOTE: The POST handler used to live here but has moved to
// `/api/v1/documents/upload/route.ts` so the frontend's
// `api.upload("/api/v1/documents/upload", formData)` calls resolve correctly
// (the old POST-at-/documents form returned 404 because the frontend expected
// `/upload`). The new upload route also supports `?structured=warranty` for
// the electronics warranty-card flow.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const docs = await db.knowledgeDocument.findMany({
    where: { tenantId: ctx.tenant.id },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      filename: true,
      originalName: true,
      fileType: true,
      status: true,
      chunkCount: true,
      pageCount: true,
      errorMessage: true,
      createdAt: true,
      chatbotId: true,
      folderId: true,
      folder: { select: { id: true, name: true, description: true, color: true } },
    },
  })
  return json({ documents: docs })
}

// POST is intentionally NOT defined here — see /api/v1/documents/upload/route.ts.
// (Kept this comment so future readers don't think this is an oversight.)
