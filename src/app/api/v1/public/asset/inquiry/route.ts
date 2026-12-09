import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { json, errorResponse } from "@/lib/api-helpers"
import { z } from "zod"

// ─── POST /api/v1/public/asset/inquiry ────────────────────────────────────────
// Public, no-auth endpoint. A customer on the public storefront page submits
// an inquiry for a specific listing. We verify the listing exists + is
// published before recording the inquiry (so a malicious caller can't spam
// inquiries for unpublished / unrelated listings).
//
// Rate-limiting is intentionally NOT enforced here at the route layer — the
// Caddy gateway + the in-app frontend dialog cap requests per session. If
// abuse becomes a problem, add a per-IP cap.
const inquirySchema = z.object({
  listingId: z.string().min(1).max(60),
  customerName: z.string().max(120).optional().nullable(),
  customerPhone: z.string().max(40).optional().nullable(),
  customerEmail: z.string().max(160).optional().nullable(),
  message: z.string().max(5000).optional().nullable(),
  inquiryType: z.enum(["view", "call", "whatsapp", "message", "order"]).default("message"),
})

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const parsed = inquirySchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }
  const data = parsed.data

  // Look up the listing to verify it exists and is published.
  const listing = await db.assetListing.findUnique({
    where: { id: data.listingId },
    select: { id: true, tenantId: true, isPublished: true, inquiryCount: true },
  })
  if (!listing || !listing.isPublished) {
    return errorResponse("Listing not found or no longer available", 404)
  }

  // Validate that at least one contact channel is provided for non-"view" inquiries
  if (
    data.inquiryType !== "view" &&
    !data.customerPhone &&
    !data.customerEmail &&
    !data.message
  ) {
    return errorResponse("Please provide your phone, email, or a message", 422)
  }

  // Create the inquiry + bump the listing's inquiryCount in a single transaction
  const [inquiry] = await db.$transaction([
    db.assetInquiry.create({
      data: {
        listingId: listing.id,
        tenantId: listing.tenantId,
        customerName: data.customerName ?? null,
        customerPhone: data.customerPhone ?? null,
        customerEmail: data.customerEmail ?? null,
        message: data.message ?? null,
        inquiryType: data.inquiryType,
      },
    }),
    db.assetListing.update({
      where: { id: listing.id },
      data: { inquiryCount: { increment: 1 } },
    }),
  ])

  return json({ inquiry: { id: inquiry.id, createdAt: inquiry.createdAt } }, 201)
}
