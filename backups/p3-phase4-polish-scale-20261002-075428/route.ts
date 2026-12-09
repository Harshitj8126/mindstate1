// POST /api/v1/asset/promotion       — create a promotion (draft, scheduled, or paid targeted)
// GET  /api/v1/asset/promotion       — list the business's promotions
//
// POST behavior (Phase 3 — extends Phase 2 with paid targeted audience):
//   1. Validate the business has a published ASSET storefront.
//   2. Compute the audience size:
//      - free (followers/past_inquirers/combined): from getAudienceSizes (Phase 2)
//      - targeted (paid): from getTargetedAudienceSize with audienceCriteria
//   3. For free audiences: check the monthly send limit (Phase 2).
//      For paid (targeted): check the wallet balance + deduct on creation.
//   4. Run auto-scan moderation (Phase 3). For free promos, reject if
//      banned content is found. For paid promos:
//      a. If auto-scan fails → status="rejected", reviewReason=<reason>, 422.
//      b. If auto-scan passes AND (trusted tenant OR audienceSize < 10000) → status="approved" (skip human review).
//      c. If auto-scan passes AND (new tenant OR audienceSize >= 10000) → status="pending_review".
//   5. For paid promos: debit the wallet (atomic). If status="pending_review",
//      the wallet is still debited at creation time + refunded if rejected.
//   6. If status="approved" and scheduledAt is now/past, immediately trigger sendAssetPromotion.
//
// Phase 3 also adds: audienceCriteria (JSON), objective (4 enum values),
// isTrustedTenant (cached at creation), reviewStatus, reviewReason.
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
  getTargetedAudienceSize,
  getLookalikeAudience,
  isTenantTrusted,
  isTenantSuspended,
  type AudienceCriteria,
} from "@/lib/asset-promotion-service"
import { calculatePromoCost, formatPaiseAsInr } from "@/lib/asset-promotion-pricing"
import { autoScanPromotion, describeScanFailure } from "@/lib/asset-promotion-moderation"
import { getWalletBalance, debitWalletForPromo } from "@/lib/asset-promotion-wallet"
import { PROMOTION_TEMPLATES, applyTemplate } from "@/lib/asset-promotion-templates"

export const runtime = "nodejs"
export const maxDuration = 60  // up to 1 minute for send-on-create paths

const audienceCriteriaSchema = z.object({
  city: z.string().min(1).max(100).optional(),
  categories: z.array(z.string().min(1).max(50)).max(20).optional(),
  recencyDays: z.number().int().min(1).max(365).optional(),
  excludeFollowers: z.boolean().optional(),
  excludeInquirers: z.boolean().optional(),
  excludeRecentClicks: z.boolean().optional(),
}).strict().optional()

const createSchema = z.object({
  title: z.string().min(1).max(50),
  body: z.string().min(1).max(150),
  imageUrl: z.string().url().max(2048).optional(),
  ctaType: z.enum(["visit_storefront", "order_whatsapp", "call_now", "view_offer"]).default("visit_storefront"),
  audienceType: z.enum(["followers", "past_inquirers", "combined", "targeted", "lookalike", "ab_test"]),
  audienceCriteria: audienceCriteriaSchema,
  objective: z.enum(["footfall", "offer", "listing_spotlight", "event"]).default("footfall"),
  scheduledAt: z.string().datetime().optional(),
  // Phase 4 fields:
  templateKey: z.string().max(50).optional(),  // pre-fills from a template
  lookalikeId: z.string().max(100).optional(),  // for audienceType="lookalike"
  abTestVariants: z.array(z.object({
    title: z.string().min(1).max(50),
    body: z.string().min(1).max(150),
    imageUrl: z.string().url().max(2048).optional(),
    audienceShare: z.number().int().min(1).max(100),
  })).max(5).optional(),  // for audienceType="ab_test" — shares must sum to 100
  isRecurring: z.boolean().optional(),
  recurrenceRule: z.enum(["daily", "weekly", "monthly"]).optional(),
  personalizationFields: z.array(z.string().max(20)).max(10).optional(),
}).refine(
  (data) => {
    if (data.audienceType === "ab_test" && data.abTestVariants) {
      const total = data.abTestVariants.reduce((sum, v) => sum + v.audienceShare, 0)
      return total === 100
    }
    return true
  },
  { message: "A/B test variant shares must sum to 100", path: ["abTestVariants"] },
).refine(
  (data) => {
    if (data.isRecurring) return !!data.recurrenceRule
    return true
  },
  { message: "Recurring promotions require a recurrenceRule", path: ["recurrenceRule"] },
)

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
  const isTargeted = audienceType === "targeted"
  // Phase 4: "lookalike" + "ab_test" are also paid audiences.
  const isPaidAudience = isTargeted || audienceType === "lookalike" || audienceType === "ab_test"

  try {
    // 0. Phase 3: check if the tenant is suspended from the promotion product.
    if (isPaidAudience && await isTenantSuspended(ctx.tenant.id)) {
      return errorResponse("Your account is currently suspended from creating paid promotions. Please contact support.", 403)
    }

    // 1. Validate the business has a published ASSET storefront.
    const storefront = await db.assetStorefront.findUnique({
      where: { tenantId: ctx.tenant.id },
      select: { id: true, slug: true, isPublished: true, name: true },
    })
    if (!storefront || !storefront.isPublished) {
      return errorResponse("Publish your ASSET storefront first", 422)
    }

    // 2. Compute the audience size.
    let audienceSize: number
    const isPaid = isTargeted || audienceType === "lookalike" || audienceType === "ab_test"

    if (isTargeted) {
      const criteria: AudienceCriteria = parsed.data.audienceCriteria || {}
      audienceSize = await getTargetedAudienceSize(ctx.tenant.id, criteria)
    } else if (audienceType === "lookalike") {
      // Phase 4: lookalike audience — load from the cached AssetLookalikeAudience.
      if (!parsed.data.lookalikeId) {
        return errorResponse("lookalikeId is required for audienceType='lookalike'", 422)
      }
      const lookalikeIds = await getLookalikeAudience(ctx.tenant.id, parsed.data.lookalikeId)
      if (!lookalikeIds) {
        return errorResponse("Lookalike audience not found. Create one first via POST /lookalike.", 422)
      }
      audienceSize = lookalikeIds.length
    } else if (audienceType === "ab_test") {
      // Phase 4: A/B test — use the same audience as "targeted" (paid) for the
      // base, then split it across variants at send time.
      const criteria: AudienceCriteria = parsed.data.audienceCriteria || {}
      audienceSize = await getTargetedAudienceSize(ctx.tenant.id, criteria)
    } else {
      const sizes = await getAudienceSizes(ctx.tenant.id)
      audienceSize =
        audienceType === "followers" ? sizes.followers
        : audienceType === "past_inquirers" ? sizes.pastInquirers
        : sizes.combined
    }

    if (audienceSize === 0) {
      return errorResponse(`No consumers in your "${audienceType}" audience yet. ${isPaid ? "Try broadening your filters or wait for more consumers to opt in to promotional offers on the ASSET app." : "Ask customers to follow your storefront on the ASSET app."}`, 422)
    }

    // 3. Check limits + compute cost.
    let costPaise = 0
    if (isPaid) {
      // Paid: compute cost + check wallet balance.
      const cost = calculatePromoCost(audienceSize)
      costPaise = cost.totalPaise
      const walletBalance = await getWalletBalance(ctx.tenant.id)
      if (walletBalance < costPaise) {
        return errorResponse(
          `Insufficient wallet balance. Your wallet has ${formatPaiseAsInr(walletBalance)}; this promotion costs ${formatPaiseAsInr(costPaise)}. Top up at least ${formatPaiseAsInr(costPaise - walletBalance)} to proceed.`,
          422,
        )
      }
    } else {
      // Free: check monthly send limit (Phase 2 path).
      const used = await getMonthlySendUsage(ctx.tenant.id)
      const limit = getPlanConfig(ctx.tenant.planTier).assetPromoSendLimit
      if (used + audienceSize > limit) {
        return errorResponse(
          `Monthly send limit exceeded. Your plan allows ${limit} free sends/month; you've used ${used} + this promotion needs ${audienceSize}. Upgrade your plan or wait until next month.`,
          422,
        )
      }
    }

    // 4. Build the deep-link ctaUrl.
    const ctaUrl = buildCtaUrl(ctaType, storefront.slug, ctx.tenant)

    // 5. Run auto-scan moderation (Phase 3 — runs for both free + paid).
    const scanResult = autoScanPromotion({
      title, body: bodyText, ctaUrl, ctaType,
      imageUrl: imageUrl || null,
      audienceType: isPaidAudience ? "targeted" : audienceType,  // autoScan checks image-required for paid
    })
    if (!scanResult.passed) {
      // Auto-scan failed — reject the promotion outright.
      const reason = scanResult.reason || "auto_scan_failed"
      const promotion = await db.assetPromotion.create({
        data: {
          tenantId: ctx.tenant.id,
          storefrontId: storefront.id,
          objective,
          audienceType,
          audienceSize,
          title, body: bodyText,
          imageUrl: imageUrl || null,
          ctaType, ctaUrl,
          status: "rejected",
          reviewStatus: "rejected",
          reviewReason: reason,
          isTrustedTenant: await isTenantTrusted(ctx.tenant.id),
          costPaise,
          audienceCriteria: isTargeted ? JSON.stringify(parsed.data.audienceCriteria || {}) : null,
        },
      })
      return errorResponse(
        `Your promotion was rejected by content review: ${describeScanFailure(scanResult)}`,
        422,
      )
    }

    // 6. Compute status based on moderation + audience size + trusted status.
    const trusted = await isTenantTrusted(ctx.tenant.id)
    let status: "draft" | "approved" | "pending_review"
    let reviewStatus: "auto_approved" | "pending_human"
    const scheduledDate = scheduledAt ? new Date(scheduledAt) : null
    const isScheduledNow = !scheduledDate || scheduledDate.getTime() <= Date.now()

    if (isPaid) {
      // Paid promos: human review for new/large audiences.
      if (trusted || audienceSize < 10000) {
        status = isScheduledNow ? "approved" : "approved"  // trusted or small → skip review
        reviewStatus = "auto_approved"
      } else {
        status = "pending_review"
        reviewStatus = "pending_human"
      }
    } else {
      // Free promos: no human review (Phase 2 behavior, unchanged).
      status = "approved"
      reviewStatus = "auto_approved"
    }

    // 7. Create the promotion row (+ Phase 4 fields).
    const criteriaJson: any = parsed.data.audienceCriteria || {}
    if (parsed.data.lookalikeId) criteriaJson.lookalikeId = parsed.data.lookalikeId

    const promotion = await db.assetPromotion.create({
      data: {
        tenantId: ctx.tenant.id,
        storefrontId: storefront.id,
        objective,
        audienceType,
        audienceSize,
        title, body: bodyText,
        imageUrl: imageUrl || null,
        ctaType, ctaUrl,
        status,
        reviewStatus,
        isTrustedTenant: trusted,
        costPaise,
        scheduledAt: scheduledDate,
        audienceCriteria: isPaid ? JSON.stringify(criteriaJson) : null,
        // Phase 4 fields:
        isRecurring: parsed.data.isRecurring || false,
        recurrenceRule: parsed.data.recurrenceRule || null,
        personalizationFields: parsed.data.personalizationFields
          ? JSON.stringify(parsed.data.personalizationFields)
          : null,
      },
    })

    // 7b. Phase 4: create A/B test variants.
    if (audienceType === "ab_test" && parsed.data.abTestVariants && parsed.data.abTestVariants.length > 0) {
      const variantKeys = ["A", "B", "C", "D", "E"]
      for (let i = 0; i < parsed.data.abTestVariants.length; i++) {
        const v = parsed.data.abTestVariants[i]
        await db.assetPromotionVariant.create({
          data: {
            promotionId: promotion.id,
            variantKey: variantKeys[i] || `V${i + 1}`,
            title: v.title,
            body: v.body,
            imageUrl: v.imageUrl || null,
            audienceShare: v.audienceShare,
          },
        })
      }
    }

    // 8. For paid promos: debit the wallet (atomic, with txn row).
    if (isPaid && costPaise > 0) {
      try {
        await debitWalletForPromo(ctx.tenant.id, costPaise, promotion.id)
      } catch (err: any) {
        // Wallet debit failed — the promotion is in a non-sent state, but
        // we need to roll back the promotion row.
        await db.assetPromotion.update({
          where: { id: promotion.id },
          data: { status: "cancelled", reviewReason: `Wallet debit failed: ${err?.message || "unknown"}` },
        })
        return errorResponse(`Failed to charge wallet: ${err?.message || "unknown error"}. Please top up your wallet and try again.`, 402)
      }
    }

    // 9. If approved + scheduled-now, send immediately.
    let sendResult = null
    if (status === "approved" && isScheduledNow) {
      try {
        sendResult = await sendAssetPromotion(promotion.id)
      } catch (err: any) {
        console.error("[asset/promotion POST] sendAssetPromotion failed:", err?.message || err)
        sendResult = { error: err?.message || "Send failed" }
      }
    }

    // Re-fetch the promotion to get the updated status (sendAssetPromotion
    // flips it from "approved" → "sending" → "sent").
    const finalPromotion = await db.assetPromotion.findUnique({
      where: { id: promotion.id },
      select: { status: true },
    })

    return json({
      promotion: {
        id: promotion.id,
        status: finalPromotion?.status || promotion.status,
        reviewStatus: promotion.reviewStatus,
        audienceType: promotion.audienceType,
        audienceSize: promotion.audienceSize,
        costPaise: promotion.costPaise,
        costInr: formatPaiseAsInr(promotion.costPaise),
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
          reviewStatus: true,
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
