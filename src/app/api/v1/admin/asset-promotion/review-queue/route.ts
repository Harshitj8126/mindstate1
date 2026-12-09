// GET /api/v1/admin/asset-promotion/review-queue
//
// List promotions with status="pending_review" for human moderation.
//
// Response: {
//   promotions: [{ id, tenantName, title, body, audienceSize, costPaise, createdAt, reviewReason? }],
//   total: number,
// }
//
// Auth: owner role (the business owner reviews their own pending promos —
// in production with platform-level moderation, this would be a MindStack
// staff admin role, but for now we use the tenant owner).

import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"

export const runtime = "nodejs"
export const maxDuration = 15

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") {
    return errorResponse("Only the owner can view the review queue", 403)
  }

  try {
    // Show pending_review promos for THIS tenant (not all tenants — we're
    // per-tenant for now; platform-wide moderation is a future enhancement
    // that would require a MindStack staff auth system).
    const where = {
      tenantId: ctx.tenant.id,
      status: "pending_review" as const,
    }
    const [promotions, total] = await Promise.all([
      db.assetPromotion.findMany({
        where,
        orderBy: { createdAt: "asc" },  // oldest first — review in order
        take: 50,
        select: {
          id: true,
          title: true,
          body: true,
          audienceSize: true,
          costPaise: true,
          reviewReason: true,
          createdAt: true,
          audienceType: true,
          ctaType: true,
          imageUrl: true,
        },
      }),
      db.assetPromotion.count({ where }),
    ])

    return json({
      promotions: promotions.map((p) => ({
        ...p,
        tenantName: ctx.tenant.name,  // include for the UI's display
      })),
      total,
    })
  } catch (err: any) {
    console.error("[admin/asset-promotion/review-queue] failed:", err?.message || err)
    return errorResponse("Failed to fetch review queue", 500)
  }
}
