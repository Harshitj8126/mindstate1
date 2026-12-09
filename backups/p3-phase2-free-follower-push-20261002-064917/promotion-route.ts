// POST /api/v1/asset/promotion       — create a promotion (draft or scheduled)
// GET  /api/v1/asset/promotion       — list the business's promotions
//
// POST behavior:
//   1. Validate the business has an active (published) ASSET storefront.
//   2. Compute the audience size for the requested audienceType.
//   3. Check the monthly send limit: if monthlySendsUsed + audienceSize >
//      monthlySendLimit, return 422.
//   4. Create the AssetPromotion row with status="draft" (if scheduledAt
//      is null) or status="approved" (if scheduledAt is set — Phase 2 free
//      promos skip moderation; Phase 3 paid promos go through review).
//   5. If status="approved" and scheduledAt is in the past or now,
//      immediately trigger sendAssetPromotion.
//
// GET behavior: paginated list, newest first, with optional ?status filter.
//
// Phase 3 will extend POST to accept `audienceType="targeted"` with
// `audienceCriteria` + handle paid promotions (wallet debit + moderation).
//
// Auth: business JWT via getAuthContext.

import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext, getPlanConfig } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import {
  getAudienceSizes,
  getMonthlySendUsage,
  sendAssetPromotion,
  getPromotionStats,
} from "@/lib/asset-promotion-service"

export const runtime = "nodejs"
export const maxDuration = 60  // up to 1 minute for send-on-create paths

const createSchema = z.object({
  title: z.string().min(1).max(50),
  body: z.string().min(1).max(150),
  imageUrl: z.string().url().max(2048).optional(),
  ctaType: z.enum(["visit_storefront", "order_whatsapp", "call_now", "view_offer"]).default("visit_storefront"),
  audienceType: z.enum(["followers", "past_inquirers", "combined"]),
  objective: z.enum(["footfall", "offer", "listing_spotlight", "event"]).default("footfall"),
  scheduledAt: z.string().datetime().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  let body: any
  try {
    body = await req.json()
  } catch {
    return errorResponse("Invalid JSON body", 422)
  }

  const parsed = createSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(`Invalid input: ${parsed.error.issues[0]?.message || "validation failed"}`, 422)
  }
  const { title, body: bodyText, imageUrl, ctaType, audienceType, objective, scheduledAt } = parsed.data

  try {
    // 1. Validate the business has a published ASSET storefront.
    const storefront = await db.assetStorefront.findUnique({
      where: { tenantId: ctx.tenant.id },
      select: { id: true, slug: true, isPublished: true, name: true },
    })
    if (!storefront || !storefront.isPublished) {
      return errorResponse("Publish your ASSET storefront first", 422)
    }

    // 2. Compute the audience size.
    const sizes = await getAudienceSizes(ctx.tenant.id)
    const audienceSize =
      audienceType === "followers" ? sizes.followers
      : audienceType === "past_inquirers" ? sizes.pastInquirers
      : sizes.combined

    if (audienceSize === 0) {
      return errorResponse(`No consumers in your "${audienceType}" audience yet. Ask customers to follow your storefront on the ASSET app.`, 422)
    }

    // 3. Check the monthly send limit.
    const used = await getMonthlySendUsage(ctx.tenant.id)
    const limit = getPlanConfig(ctx.tenant.planTier).assetPromoSendLimit
    if (used + audienceSize > limit) {
      return errorResponse(
        `Monthly send limit exceeded. Your plan allows ${limit} free sends/month; you've used ${used} + this promotion needs ${audienceSize}. Upgrade your plan or wait until next month.`,
        422,
      )
    }

    // 4. Build the deep-link ctaUrl.
    const ctaUrl = buildCtaUrl(ctaType, storefront.slug, ctx.tenant)

    // 5. Compute status.
    const scheduledDate = scheduledAt ? new Date(scheduledAt) : null
    const isScheduledNow = !scheduledDate || scheduledDate.getTime() <= Date.now()
    const status = isScheduledNow ? "approved" : "approved"  // Phase 2: no moderation — always "approved" once scheduled/at-send-now

    // 6. Create the promotion row.
    const promotion = await db.assetPromotion.create({
      data: {
        tenantId: ctx.tenant.id,
        storefrontId: storefront.id,
        objective,
        audienceType,
        audienceSize,
        title,
        body: bodyText,
        imageUrl: imageUrl || null,
        ctaType,
        ctaUrl,
        status,
        scheduledAt: scheduledDate,
      },
    })

    // 7. If scheduled now (or no schedule), immediately send.
    let sendResult = null
    if (isScheduledNow) {
      try {
        sendResult = await sendAssetPromotion(promotion.id)
      } catch (err: any) {
        console.error("[asset/promotion POST] sendAssetPromotion failed:", err?.message || err)
        // Don't fail the whole request — the promotion row was created. The
        // business can re-send via POST /:id/send.
        sendResult = { error: err?.message || "Send failed" }
      }
    }

    return json({
      promotion: {
        id: promotion.id,
        status: promotion.status,
        audienceType: promotion.audienceType,
        audienceSize: promotion.audienceSize,
        scheduledAt: promotion.scheduledAt,
        createdAt: promotion.createdAt,
      },
      sendResult,
    }, 201)
  } catch (err: any) {
    console.error("[asset/promotion POST] failed:", err?.message || err)
    return errorResponse("Failed to create promotion: " + (err?.message || "unknown error"), 500)
  }
}

// Build the deep-link URL the consumer's notification opens.
// Phase 2: always links to the storefront page on the ASSET web URL (the
// ASSET mobile app intercepts this URL via Universal Links / App Links).
// Phase 3: support per-listing deep links for "listing_spotlight" objective.
function buildCtaUrl(ctaType: string, storefrontSlug: string, tenant: { whatsappNumber: string | null }): string {
  const baseAssetUrl = process.env.NEXT_PUBLIC_ASSET_APP_URL || `https://${process.env.NEXT_PUBLIC_APP_DOMAIN || "asset.mindstack.ai"}`
  const storefrontUrl = `${baseAssetUrl}/asset/${storefrontSlug}`
  switch (ctaType) {
    case "visit_storefront":
    case "view_offer":
      return storefrontUrl
    case "order_whatsapp": {
      const phone = (tenant.whatsappNumber || "").replace(/[^\d]/g, "")
      const msg = encodeURIComponent("Hi! I saw your promotion on the ASSET app and would like to order.")
      return phone ? `https://wa.me/${phone}?text=${msg}` : storefrontUrl
    }
    case "call_now": {
      const phone = (tenant.whatsappNumber || "").replace(/[^\d]/g, "")
      return phone ? `tel:+${phone}` : storefrontUrl
    }
    default:
      return storefrontUrl
  }
}

// ─── GET (list) ────────────────────────────────────────────────────────────

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const url = new URL(req.url)
  const status = url.searchParams.get("status") || undefined
  const limit = Math.min(parseInt(url.searchParams.get("limit") || "20", 10), 100)
  const offset = parseInt(url.searchParams.get("offset") || "0", 10)

  try {
    const where: any = { tenantId: ctx.tenant.id }
    if (status) where.status = status

    const [promotions, total] = await Promise.all([
      db.assetPromotion.findMany({
        where,
        orderBy: { createdAt: "desc" },
        take: limit,
        skip: offset,
        select: {
          id: true,
          title: true,
          body: true,
          audienceType: true,
          audienceSize: true,
          status: true,
          scheduledAt: true,
          sentAt: true,
          costPaise: true,
          ctaType: true,
          objective: true,
          imageUrl: true,
          createdAt: true,
        },
      }),
      db.assetPromotion.count({ where }),
    ])

    // Batch-fetch stats for all promotions to avoid N+1 queries.
    const statsPromises = promotions.map((p) => getPromotionStats(p.id))
    const stats = await Promise.all(statsPromises)

    return json({
      promotions: promotions.map((p, i) => ({
        ...p,
        stats: {
          sent: stats[i].sent,
          delivered: stats[i].delivered,
          clicked: stats[i].clicked,
          clickRate: stats[i].clickRate,
          failed: stats[i].failed,
          capped: stats[i].capped,
          optedOut: stats[i].optedOut,
        },
      })),
      total,
    })
  } catch (err: any) {
    console.error("[asset/promotion GET] failed:", err?.message || err)
    return errorResponse("Failed to fetch promotions", 500)
  }
}
