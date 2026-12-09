import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { json, errorResponse } from "@/lib/api-helpers"

// ─── GET /api/v1/public/asset/storefront/[slug] ──────────────────────────────
// Public, no-auth endpoint. Returns a published storefront by slug. Increments
// the storefront viewCount on each load (cheap — single UPDATE). Returns 404 if
// the storefront is not found OR not published.
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug } = await params
  if (!slug || slug.length < 2 || slug.length > 80) {
    return errorResponse("Storefront not found", 404)
  }

  const storefront = await db.assetStorefront.findUnique({
    where: { slug },
  })
  if (!storefront || !storefront.isPublished) {
    return errorResponse("Storefront not found", 404)
  }

  // Increment view count (best-effort — don't fail the request if this errors)
  try {
    await db.assetStorefront.update({
      where: { id: storefront.id },
      data: { viewCount: { increment: 1 } },
    })
  } catch {}

  // Strip tenantId from the public response — it's an internal ID.
  const {
    tenantId: _tenantId,
    ...publicStorefront
  } = storefront

  return NextResponse.json(
    { storefront: { ...publicStorefront, viewCount: storefront.viewCount + 1 } },
    {
      headers: {
        // Cache for 60s at the CDN/edge, but always revalidate (so newly
        // published storefronts show up reasonably quickly).
        "Cache-Control": "public, s-maxage=60, stale-while-revalidate=600",
      },
    },
  )
}
