import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"

// ─── POST /api/v1/asset/listings/[id]/publish ────────────────────────────────
// Toggles the listing's published state. If currently published → unpublish
// (set isPublished=false, publishedAt=null). If currently unpublished → publish
// (set isPublished=true, publishedAt=now).
//
// Optionally accepts a body { publish: boolean } to set an explicit state
// instead of toggling.
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const existing = await db.assetListing.findFirst({
    where: { id, tenantId: ctx.tenant.id },
  })
  if (!existing) return errorResponse("Listing not found", 404)

  // Optional explicit state from request body
  let explicitPublish: boolean | null = null
  try {
    const body = await req.json()
    if (typeof body?.publish === "boolean") explicitPublish = body.publish
  } catch {
    // Empty body is fine — default to toggling
  }

  const newPublished = explicitPublish !== null ? explicitPublish : !existing.isPublished
  const now = new Date()

  const listing = await db.assetListing.update({
    where: { id },
    data: {
      isPublished: newPublished,
      publishedAt: newPublished ? (existing.publishedAt ?? now) : null,
    },
  })

  return json({ listing })
}
