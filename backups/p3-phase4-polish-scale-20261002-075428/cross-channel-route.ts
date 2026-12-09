// GET /api/v1/asset/promotion/cross-channel
//
// Cross-channel view for the Marketing section: compares WhatsApp broadcasts
// vs ASSET promotions.
//
// Response: {
//   channels: [
//     { channel: "whatsapp", sentCount, clickedCount, inquiryCount, costPaise, costPerInquiryPaise },
//     { channel: "asset_push", sentCount, clickedCount, inquiryCount, costPaise, costPerInquiryPaise },
//   ],
//   benchmark: "ASSET promos are X% cheaper per inquiry than WhatsApp broadcasts" | null,
// }
//
// Auth: business JWT via getAuthContext.

import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"

export const runtime = "nodejs"
export const maxDuration = 15

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  try {
    // 1. WhatsApp broadcast stats — count Broadcast rows for this tenant
    //    in the last 30 days. We don't have a direct cost field on broadcasts,
    //    so we estimate: 1 broadcast = ₹99/100 messages (per the ADDON_PRICES).
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
    const whatsappBroadcasts = await db.broadcast.findMany({
      where: { tenantId: ctx.tenant.id, status: "sent", createdAt: { gte: since } },
      select: { id: true, sentCount: true, recipientCount: true },
    })
    const whatsappSent = whatsappBroadcasts.reduce((sum, b) => sum + b.sentCount, 0)
    // WhatsApp broadcast cost: ₹99 per 100 messages (from ADDON_PRICES.broadcasts)
    const whatsappCostPaise = Math.ceil(whatsappSent / 100) * 9900
    // Clicked/read proxy: we don't track read receipts on broadcasts in the
    // current schema. Use 0 for now — Phase 5 can add a readCount field.
    const whatsappClicked = 0
    // Inquiry count: count AssetInquiry rows from the last 30 days that mention
    // WhatsApp (inquiryType = "whatsapp").
    const whatsappInquiries = await db.assetInquiry.count({
      where: { tenantId: ctx.tenant.id, inquiryType: "whatsapp", createdAt: { gte: since } },
    })

    // 2. ASSET promotion stats.
    const assetPromos = await db.assetPromotion.findMany({
      where: { tenantId: ctx.tenant.id, status: "sent", sentAt: { gte: since } },
      select: { id: true, costPaise: true, audienceSize: true },
    })
    const assetPromoIds = assetPromos.map((p) => p.id)
    const [assetSent, assetClicked] = await Promise.all([
      db.assetPromotionSend.count({
        where: { promotionId: { in: assetPromoIds }, status: "sent" },
      }),
      db.assetPromotionClick.count({
        where: { promotionId: { in: assetPromoIds } },
      }),
    ])
    const assetCostPaise = assetPromos.reduce((sum, p) => sum + p.costPaise, 0)
    const assetInquiries = await db.assetInquiry.count({
      where: { tenantId: ctx.tenant.id, createdAt: { gte: since } },
    }) - whatsappInquiries  // non-WhatsApp inquiries are attributed to ASSET

    // 3. Compute per-inquiry costs.
    const whatsappCostPerInquiry = whatsappInquiries > 0 ? Math.round(whatsappCostPaise / whatsappInquiries) : 0
    const assetCostPerInquiry = assetInquiries > 0 ? Math.round(assetCostPaise / assetInquiries) : 0

    // 4. Benchmark.
    let benchmark: string | null = null
    if (whatsappCostPerInquiry > 0 && assetCostPerInquiry > 0 && assetCostPerInquiry < whatsappCostPerInquiry) {
      const ratio = Math.round(whatsappCostPerInquiry / assetCostPerInquiry)
      benchmark = `ASSET promos are ${ratio}× cheaper per inquiry than WhatsApp broadcasts this month`
    } else if (assetCostPerInquiry > 0 && whatsappCostPerInquiry > 0 && assetCostPerInquiry > whatsappCostPerInquiry) {
      const ratio = Math.round(assetCostPerInquiry / whatsappCostPerInquiry)
      benchmark = `WhatsApp broadcasts are ${ratio}× cheaper per inquiry than ASSET promos this month`
    }

    return json({
      channels: [
        {
          channel: "whatsapp",
          sentCount: whatsappSent,
          clickedCount: whatsappClicked,
          inquiryCount: whatsappInquiries,
          costPaise: whatsappCostPaise,
          costPerInquiryPaise: whatsappCostPerInquiry,
        },
        {
          channel: "asset_push",
          sentCount: assetSent,
          clickedCount: assetClicked,
          inquiryCount: Math.max(0, assetInquiries),
          costPaise: assetCostPaise,
          costPerInquiryPaise: assetCostPerInquiry,
        },
      ],
      benchmark,
      dateRange: { since: since.toISOString(), until: new Date().toISOString() },
    })
  } catch (err: any) {
    console.error("[asset/promotion/cross-channel] failed:", err?.message || err)
    return errorResponse("Failed to fetch cross-channel stats", 500)
  }
}
