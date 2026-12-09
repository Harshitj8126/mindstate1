// GET /api/v1/asset/promotion/:id
//
// Returns one promotion's full details + per-consumer send log (paginated).
//
// Privacy note: the consumerId in the send log + click log is hashed via
// SHA-256(consumerId + ":" + tenantId) before returning to the business —
// the business sees a stable per-consumer identifier (same hash across
// promotions) but can't reverse-engineer it back to the actual consumerId.
//
// Query: ?sendStatus=sent|failed|capped|opted_out&limit=50&offset=0
//
// Auth: business JWT via getAuthContext. Only the promotion's owning tenant
// can fetch details (403 otherwise).

import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { getPromotionStats, hashConsumerIdForDisplay } from "@/lib/asset-promotion-service"

export const runtime = "nodejs"
export const maxDuration = 15

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const { id } = await params
  const url = new URL(req.url)
  const sendStatus = url.searchParams.get("sendStatus") || undefined
  const limit = Math.min(parseInt(url.searchParams.get("limit") || "50", 10), 200)
  const offset = parseInt(url.searchParams.get("offset") || "0", 10)

  try {
    const promotion = await db.assetPromotion.findUnique({
      where: { id },
      select: {
        id: true,
        tenantId: true,
        storefrontId: true,
        objective: true,
        audienceType: true,
        audienceSize: true,
        title: true,
        body: true,
        imageUrl: true,
        ctaType: true,
        ctaUrl: true,
        status: true,
        scheduledAt: true,
        sentAt: true,
        costPaise: true,
        createdAt: true,
      },
    })

    if (!promotion) return errorResponse("Promotion not found", 404)
    if (promotion.tenantId !== ctx.tenant.id) return errorResponse("Forbidden", 403)

    // Fetch stats + paginated sends + paginated clicks in parallel.
    const sendsWhere: any = { promotionId: id }
    if (sendStatus) sendsWhere.status = sendStatus

    const [stats, sends, clicks] = await Promise.all([
      getPromotionStats(id),
      db.assetPromotionSend.findMany({
        where: sendsWhere,
        orderBy: { sentAt: "desc" },
        take: limit,
        skip: offset,
        select: {
          consumerId: true,
          status: true,
          fcmMessageId: true,
          errorMessage: true,
          sentAt: true,
        },
      }),
      db.assetPromotionClick.findMany({
        where: { promotionId: id },
        orderBy: { clickedAt: "desc" },
        take: limit,
        skip: offset,
        select: {
          consumerId: true,
          ctaType: true,
          clickedAt: true,
        },
      }),
    ])

    return json({
      promotion: {
        ...promotion,
        stats: {
          audienceSize: stats.audienceSize,
          sent: stats.sent,
          delivered: stats.delivered,
          clicked: stats.clicked,
          clickRate: stats.clickRate,
          failed: stats.failed,
          capped: stats.capped,
          optedOut: stats.optedOut,
        },
        // Hash consumerId for display — the business sees a stable
        // per-consumer hash, not the actual consumerId.
        sends: sends.map((s) => ({
          consumerId: hashConsumerIdForDisplay(s.consumerId, ctx.tenant.id),
          status: s.status,
          errorMessage: s.errorMessage,
          sentAt: s.sentAt,
        })),
        clicks: clicks.map((c) => ({
          consumerId: hashConsumerIdForDisplay(c.consumerId, ctx.tenant.id),
          ctaType: c.ctaType,
          clickedAt: c.clickedAt,
        })),
      },
    })
  } catch (err: any) {
    console.error("[asset/promotion/:id GET] failed:", err?.message || err)
    return errorResponse("Failed to fetch promotion", 500)
  }
}
