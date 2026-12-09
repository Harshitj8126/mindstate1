import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"

// ─── GET /api/v1/asset/inquiries ─────────────────────────────────────────────
// Returns all AssetInquiry rows for the current tenant, joined with the
// listing title (so the dashboard can show "Inquiry on <listing title>" without
// a second round-trip). Optional filters:
//   ?inquiryType=view|call|whatsapp|message|order
//   ?listingId=…      — filter by listing
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const sp = req.nextUrl.searchParams
  const inquiryType = sp.get("inquiryType")
  const listingId = sp.get("listingId")

  const where: any = { tenantId: ctx.tenant.id }
  if (inquiryType) where.inquiryType = inquiryType
  if (listingId) where.listingId = listingId

  const inquiries = await db.assetInquiry.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: 500, // safety cap — inquiries are append-only and can grow large
  })

  // Lookup listing titles in a single batch to avoid N+1
  const listingIds = Array.from(new Set(inquiries.map((i) => i.listingId)))
  const listings = listingIds.length
    ? await db.assetListing.findMany({
        where: { id: { in: listingIds } },
        select: { id: true, title: true },
      })
    : []
  const titleById = new Map(listings.map((l) => [l.id, l.title]))

  const enriched = inquiries.map((i) => ({
    ...i,
    listingTitle: titleById.get(i.listingId) ?? null,
  }))

  return json({ inquiries: enriched })
}
