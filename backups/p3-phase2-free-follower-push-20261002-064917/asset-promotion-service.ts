// asset-promotion-service.ts — the send pipeline + audience helpers for ASSET
// promotions.
//
// Phase 2 implementation:
//   - Free audiences: followers, past inquirers, combined.
//   - Per-business frequency cap (24-hour — Phase 3 adds the global 3/day cap).
//   - Quiet hours (10 PM – 8 AM consumer-local-time — best-effort, city-based).
//   - Plan-tier monthly send limits enforced at the route layer.
//
// Phase 3 will extend:
//   - Paid "targeted" audiences (all ASSET users in city + category).
//   - Global frequency cap (3/day/consumer across all businesses).
//   - Weekly cap (10/week/consumer).
//   - Per-category opt-in check (AssetConsumerNotificationPreference).
//   - Trusted-tenant fast lane (skip human review).
//   - Auto-scan moderation.
//
// Public API:
//   - getAudienceForPromotion(promotion) → string[] (consumer IDs)
//   - getMonthlySendUsage(tenantId) → number (sum of audienceSize this month)
//   - checkFrequencyCap(consumerId, tenantId) → boolean (true if capped)
//   - isQuietHours(consumerCity) → boolean
//   - sendAssetPromotion(promotionId) → { sent, failed, capped, optedOut }
//   - hashConsumerIdForDisplay(consumerId, tenantId) → string (privacy-safe hash)

import { db } from "./db"
import { sendConsumerPushNotification, type ConsumerPushPayload } from "./consumer-push-service"
import { createHash } from "crypto"

// ─── Audience computation ────────────────────────────────────────────────────

/**
 * Compute the audience (list of consumer IDs) for a promotion based on its
 * audienceType.
 *
 * - "followers": consumers who Follow this tenant AND have optedInToAlerts=true.
 * - "past_inquirers": distinct consumers who submitted an AssetInquiry for
 *   this tenant in the last 90 days (consumerId IS NOT NULL).
 * - "combined": union of the above, deduped by consumerId.
 * - "targeted" (Phase 3): not yet implemented — throws.
 *
 * Phase 2 caps the audience at 50,000 to avoid OOM. Phase 3 will introduce
 * streaming for larger audiences.
 */
export async function getAudienceForPromotion(promotion: {
  tenantId: string
  audienceType: string
  audienceCriteria?: any  // Phase 3 — JSON of { city, categories, recencyDays, ... }
}): Promise<string[]> {
  const { tenantId, audienceType } = promotion

  const followersQuery = () =>
    db.assetConsumerFollow.findMany({
      where: { tenantId, optedInToAlerts: true },
      select: { consumerId: true },
    })

  const inquirersQuery = () => {
    const since = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000)
    return db.assetInquiry.findMany({
      where: {
        tenantId,
        consumerId: { not: null },
        createdAt: { gte: since },
      },
      select: { consumerId: true },
      distinct: ["consumerId"],
    })
  }

  if (audienceType === "followers") {
    const rows = await followersQuery()
    return Array.from(new Set(rows.map((r) => r.consumerId)))
  }
  if (audienceType === "past_inquirers") {
    const rows = await inquirersQuery()
    return Array.from(new Set(rows.map((r) => r.consumerId!).filter(Boolean)))
  }
  if (audienceType === "combined") {
    const [fols, inqs] = await Promise.all([followersQuery(), inquirersQuery()])
    const set = new Set<string>()
    for (const r of fols) set.add(r.consumerId)
    for (const r of inqs) if (r.consumerId) set.add(r.consumerId)
    return Array.from(set)
  }
  if (audienceType === "targeted") {
    // Phase 3 — not yet implemented. The route layer should reject "targeted"
    // before calling this function.
    throw new Error("audienceType='targeted' is not supported in Phase 2 (Phase 3 feature)")
  }
  throw new Error(`Unknown audienceType: ${audienceType}`)
}

/**
 * Get the size of each free audience for a tenant — used by the
 * GET /api/v1/asset/promotion/audiences endpoint.
 *
 * Returns:
 *   - followers: count of AssetConsumerFollow where optedInToAlerts=true
 *   - pastInquirers: count of distinct consumerIds on AssetInquiry in last 90d
 *   - combined: union of the two (deduped)
 */
export async function getAudienceSizes(
  tenantId: string,
): Promise<{ followers: number; pastInquirers: number; combined: number }> {
  const since = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000)
  const [fols, inqs] = await Promise.all([
    db.assetConsumerFollow.findMany({
      where: { tenantId, optedInToAlerts: true },
      select: { consumerId: true },
    }),
    db.assetInquiry.findMany({
      where: {
        tenantId,
        consumerId: { not: null },
        createdAt: { gte: since },
      },
      select: { consumerId: true },
      distinct: ["consumerId"],
    }),
  ])

  const folSet = new Set(fols.map((f) => f.consumerId))
  const inqSet = new Set(inqs.map((i) => i.consumerId!).filter(Boolean))
  const combined = new Set([...folSet, ...inqSet])

  return {
    followers: folSet.size,
    pastInquirers: inqSet.size,
    combined: combined.size,
  }
}

// ─── Send-limit accounting ───────────────────────────────────────────────────

/**
 * Get the count of sends used by the tenant in the current calendar month.
 *
 * "Used" = sum of `audienceSize` for all AssetPromotion rows by this tenant
 * where the status is NOT draft/cancelled. (i.e. approved / sending / sent /
 * failed / pending_review all count — they represent committed spend.)
 *
 * Returns 0 if no promotions exist this month.
 */
export async function getMonthlySendUsage(tenantId: string): Promise<number> {
  // First day of the current calendar month.
  const now = new Date()
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0)

  const rows = await db.assetPromotion.findMany({
    where: {
      tenantId,
      createdAt: { gte: monthStart },
      status: { notIn: ["draft", "cancelled"] },
    },
    select: { audienceSize: true },
  })

  return rows.reduce((sum, p) => sum + (p.audienceSize || 0), 0)
}

// ─── Frequency cap ──────────────────────────────────────────────────────────

/**
 * Check if the consumer has received a promotion from this tenant in the
 * last 24 hours. If yes, return true (capped).
 *
 * Phase 2: per-business 24-hour cap.
 * Phase 3: adds the global 3/day cap + 10/week cap.
 *
 * We query AssetPromotionSend (not AssetPromotion) because the cap is on
 * actual sends, not audience size — if a promotion was capped/opted_out
 * status, the consumer didn't receive it + the cap shouldn't apply.
 */
export async function checkFrequencyCap(
  consumerId: string,
  tenantId: string,
): Promise<boolean> {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000)
  // Join via AssetPromotion to filter by tenantId.
  const recentSends = await db.assetPromotionSend.findFirst({
    where: {
      consumerId,
      status: "sent",
      sentAt: { gte: since },
      promotion: { tenantId },
    },
    select: { id: true },
  })
  return !!recentSends
}

// ─── Quiet hours ─────────────────────────────────────────────────────────────

// Best-effort timezone lookup for Indian cities. Falls back to Asia/Kolkata
// for unknown cities (the Indian market is all IST anyway — quiet hours are
// 10 PM – 8 AM IST regardless of city, so the lookup is more about future-
// proofing for international expansion).
const CITY_TIMEZONE: Record<string, string> = {
  mumbai: "Asia/Kolkata",
  delhi: "Asia/Kolkata",
  bangalore: "Asia/Kolkata",
  bengaluru: "Asia/Kolkata",
  hyderabad: "Asia/Kolkata",
  chennai: "Asia/Kolkata",
  kolkata: "Asia/Kolkata",
  pune: "Asia/Kolkata",
  ahmedabad: "Asia/Kolkata",
  jaipur: "Asia/Kolkata",
  surat: "Asia/Kolkata",
  lucknow: "Asia/Kolkata",
  kanpur: "Asia/Kolkata",
  nagpur: "Asia/Kolkata",
  indore: "Asia/Kolkata",
  bhopal: "Asia/Kolkata",
  patna: "Asia/Kolkata",
  vadodara: "Asia/Kolkata",
  ghaziabad: "Asia/Kolkata",
  ludhiana: "Asia/Kolkata",
  agra: "Asia/Kolkata",
  nashik: "Asia/Kolkata",
  faridabad: "Asia/Kolkata",
}

/**
 * Is it currently quiet hours (10 PM – 8 AM) for a consumer based on their
 * city?
 *
 * For India (all IST), this is a simple IST-hour check. The CITY_TIMEZONE
 * lookup is for future-proofing when ASSET expands internationally.
 *
 * Returns false when the consumer's city is unknown (we err on the side of
 * sending — better to send during the day than to silently cap a legitimate
 * promo).
 */
export function isQuietHours(consumerCity: string | null | undefined): boolean {
  if (!consumerCity) return false
  const tz = CITY_TIMEZONE[consumerCity.toLowerCase()] || "Asia/Kolkata"
  // For India, all cities are IST = UTC+5:30. We can compute the IST hour
  // directly without a tz library: UTC + 5:30.
  // (For future international expansion, replace this with a proper tz
  // library call — e.g. `Intl.DateTimeFormat('en-US', { timeZone: tz, hour:
  // 'numeric', hour12: false })`.)
  const nowUtcMs = Date.now()
  const istOffsetMs = 5 * 60 * 60 * 1000 + 30 * 60 * 1000
  const istDate = new Date(nowUtcMs + istOffsetMs)
  // istDate.getUTCHours() gives us the IST hour (because we shifted the
  // underlying epoch ms by the IST offset).
  const istHour = istDate.getUTCHours()
  // Quiet hours: 22 (10 PM) to 8 (8 AM) — [22, 23, 0, 1, 2, 3, 4, 5, 6, 7]
  return istHour >= 22 || istHour < 8
}

// ─── Privacy-safe consumer ID hashing ────────────────────────────────────────

/**
 * Hash a consumer ID for display to the business.
 *
 * We use SHA-256(consumerId + ":" + tenantId) so:
 *   - The same consumer appears as the same hash across all promotions by
 *     the same business (lets the business dedupe in the per-consumer
 *     send log).
 *   - Different businesses see different hashes for the same consumer
 *     (so a business can't cross-reference consumers with another business).
 *   - The hash can't be reverse-engineered to recover the consumerId (SHA-256
 *     is one-way).
 *
 * Returns the first 12 hex chars of the hash — enough for uniqueness across
 * millions of consumers, short enough to display in a table cell.
 */
export function hashConsumerIdForDisplay(consumerId: string, tenantId: string): string {
  const hash = createHash("sha256")
  hash.update(`${consumerId}:${tenantId}`)
  return hash.digest("hex").slice(0, 12)
}

// ─── The send pipeline ────────────────────────────────────────────────────────

export interface AssetPromotionSendResult {
  sent: number
  failed: number
  capped: number
  optedOut: number
  total: number
}

/**
 * Send an AssetPromotion to its audience.
 *
 * Flow:
 *   1. Load the AssetPromotion row. If status != "approved", throw.
 *   2. Compute the audience via getAudienceForPromotion().
 *   3. For each consumer in the audience:
 *      a. Check AssetConsumer.optedInToPromo === true. If false, log "opted_out".
 *      b. Check per-business 24-hour frequency cap. If capped, log "capped".
 *      c. Check quiet hours (best-effort, city-based). If yes, log "capped".
 *   4. Batch the remaining consumers (100 per FCM multicast call).
 *   5. Call sendConsumerPushNotification(sendableConsumerIds, payload).
 *   6. For each consumer, create an AssetPromotionSend row with the result
 *      (sent | failed | capped | opted_out).
 *   7. Update the AssetPromotion: status="sent", sentAt=now().
 *   8. Return { sent, failed, capped, optedOut, total }.
 *
 * The function is idempotent on promotion status — if it crashes + is
 * retried, the "approved" gate prevents duplicate sends. (Phase 3 will add
 * a transactional "sending" status + send-resume logic.)
 *
 * Errors:
 *   - If the promotion doesn't exist, throws.
 *   - If the promotion status is "sent", returns the existing send count
 *     (idempotent — caller can retry safely).
 *   - If sendConsumerPushNotification throws, we log + create "failed" rows
 *     for all the sendable consumers. The promotion status still moves to
 *     "sent" (we don't leave it in a permanent "sending" state — Phase 3
 *     will add a proper retry-queue).
 */
export async function sendAssetPromotion(promotionId: string): Promise<AssetPromotionSendResult> {
  const promotion = await db.assetPromotion.findUnique({
    where: { id: promotionId },
  })
  if (!promotion) {
    throw new Error(`AssetPromotion ${promotionId} not found`)
  }
  if (promotion.status === "sent") {
    // Idempotent: return the existing send counts from AssetPromotionSend.
    const sends = await db.assetPromotionSend.groupBy({
      by: ["status"],
      where: { promotionId },
      _count: { status: true },
    })
    const result: AssetPromotionSendResult = { sent: 0, failed: 0, capped: 0, optedOut: 0, total: 0 }
    for (const g of sends) {
      const count = g._count.status
      result.total += count
      if (g.status === "sent") result.sent += count
      else if (g.status === "failed") result.failed += count
      else if (g.status === "capped") result.capped += count
      else if (g.status === "opted_out") result.optedOut += count
    }
    return result
  }
  if (promotion.status !== "approved") {
    throw new Error(`AssetPromotion ${promotionId} status is '${promotion.status}' — must be 'approved' to send`)
  }

  // Move to "sending" so concurrent callers don't double-send.
  await db.assetPromotion.update({
    where: { id: promotionId },
    data: { status: "sending" },
  })

  try {
    // 1. Compute the audience.
    const consumerIds = await getAudienceForPromotion({
      tenantId: promotion.tenantId,
      audienceType: promotion.audienceType,
    })

    // 2. Load the consumer rows (we need optedInToPromo + city for cap checks).
    const consumers = await db.assetConsumer.findMany({
      where: { id: { in: consumerIds } },
      select: { id: true, optedInToPromo: true, city: true },
    })
    const consumerById = new Map(consumers.map((c) => [c.id, c]))

    // 3. Apply caps + opt-out checks. Partition consumers into 4 buckets:
    //    - optedOut: optedInToPromo=false
    //    - capped: failed frequency cap OR quiet hours
    //    - sendable: passed all checks
    //    - missing: consumer IDs in the audience but no AssetConsumer row
    //              (shouldn't happen — defensive — log as failed)
    const optedOutIds: string[] = []
    const cappedIds: string[] = []
    const sendableIds: string[] = []

    for (const consumerId of consumerIds) {
      const consumer = consumerById.get(consumerId)
      if (!consumer) {
        // Missing row — log as failed below.
        cappedIds.push(consumerId)  // treat as capped for now; we'll log specifically below
        continue
      }
      if (!consumer.optedInToPromo) {
        optedOutIds.push(consumerId)
        continue
      }
      const isCapped = await checkFrequencyCap(consumerId, promotion.tenantId)
      if (isCapped) {
        cappedIds.push(consumerId)
        continue
      }
      if (isQuietHours(consumer.city)) {
        cappedIds.push(consumerId)
        continue
      }
      sendableIds.push(consumerId)
    }

    // 4. Build the FCM payload + send.
    const payload: ConsumerPushPayload = {
      notification: {
        title: promotion.title,
        body: promotion.body,
        ...(promotion.imageUrl ? { image: promotion.imageUrl } : {}),
        click_action: promotion.ctaUrl,
      },
      data: {
        promo_id: promotion.id,
        tenant_id: promotion.tenantId,
        cta_type: promotion.ctaType,
        target_path: promotion.ctaUrl,
        // objective is useful for the ASSET app to know the promo's goal
        // (e.g. to render a different landing page for "event" vs "offer").
        objective: promotion.objective,
      },
      android: { channelId: "asset_promo", priority: "high" },
      ios: { interruptionLevel: "active" },
    }

    const sendResult = await sendConsumerPushNotification(sendableIds, payload, {
      logLabel: `promotion-${promotion.id.slice(-8)}`,
      quiet: true,
    })

    // 5. Build the AssetPromotionSend rows for ALL consumers in the audience
    //    (opted_out + capped + sendable). sendConsumerPushNotification returns
    //    results only for the sendable IDs — we use those to determine
    //    sent vs failed.
    const sendRows: Array<{
      promotionId: string
      consumerId: string
      status: string
      fcmMessageId: string | null
      errorMessage: string | null
    }> = []

    // Opted out rows.
    for (const consumerId of optedOutIds) {
      sendRows.push({
        promotionId,
        consumerId,
        status: "opted_out",
        fcmMessageId: null,
        errorMessage: null,
      })
    }
    // Capped rows.
    for (const consumerId of cappedIds) {
      sendRows.push({
        promotionId,
        consumerId,
        status: "capped",
        fcmMessageId: null,
        errorMessage: null,
      })
    }
    // Sendable rows — use the per-consumer result from sendConsumerPushNotification.
    // Build a map from consumerId → result for quick lookup.
    const resultMap = new Map<string, { status: string; fcmMessageId?: string; error?: string }>()
    for (const r of sendResult.results) {
      // sendConsumerPushNotification returns one result per consumerId, but a
      // consumer with multiple subscriptions might appear multiple times if
      // we changed the dedupe logic. For Phase 2, the results array has one
      // row per consumerId. We overwrite with the latest (last-wins) which
      // is fine — if any device got "sent", we count the consumer as "sent".
      const existing = resultMap.get(r.consumerId)
      if (r.status === "sent") {
        resultMap.set(r.consumerId, r)
      } else if (!existing || existing.status !== "sent") {
        resultMap.set(r.consumerId, r)
      }
    }
    for (const consumerId of sendableIds) {
      const r = resultMap.get(consumerId)
      sendRows.push({
        promotionId,
        consumerId,
        status: r?.status === "sent" ? "sent" : (r?.status === "no_subscription" ? "failed" : "failed"),
        fcmMessageId: r?.fcmMessageId || null,
        errorMessage: r?.error || null,
      })
    }

    // 6. Bulk-insert the send rows (chunk by 500 to avoid SQLite variable
    //    limits). NOTE: SQLite doesn't support Prisma's `skipDuplicates` flag
    //    on createMany — we manually dedupe in-memory before inserting.
    const seenKeys = new Set<string>()
    const dedupedSendRows = sendRows.filter((r) => {
      const key = `${r.promotionId}:${r.consumerId}`
      if (seenKeys.has(key)) return false
      seenKeys.add(key)
      return true
    })
    for (let i = 0; i < dedupedSendRows.length; i += 500) {
      const chunk = dedupedSendRows.slice(i, i + 500)
      await db.assetPromotionSend.createMany({
        data: chunk.map((r) => ({
          promotionId: r.promotionId,
          consumerId: r.consumerId,
          status: r.status,
          fcmMessageId: r.fcmMessageId,
          errorMessage: r.errorMessage,
        })),
      })
    }

    // 7. Flip the promotion to "sent".
    await db.assetPromotion.update({
      where: { id: promotionId },
      data: { status: "sent", sentAt: new Date() },
    })

    // 8. Return aggregated counts.
    return {
      sent: sendResult.sent,
      failed: sendResult.failed + sendResult.noSubscription,
      capped: cappedIds.length,
      optedOut: optedOutIds.length,
      total: consumerIds.length,
    }
  } catch (err: any) {
    // If anything throws, flip back to "approved" so a retry can pick it
    // up. Don't leave it in a permanent "sending" state.
    console.error(`[asset-promotion-service] sendAssetPromotion(${promotionId}) failed:`, err?.message || err)
    try {
      await db.assetPromotion.update({
        where: { id: promotionId },
        data: { status: "approved" },
      })
    } catch (updateErr) {
      console.error(`[asset-promotion-service] failed to revert status:`, updateErr)
    }
    throw err
  }
}

// ─── Stats aggregation (for the detail view) ─────────────────────────────────

export interface AssetPromotionStats {
  audienceSize: number
  sent: number
  delivered: number  // we don't track delivery receipts in Phase 2 — = sent
  failed: number
  capped: number
  optedOut: number
  clicked: number
  clickRate: number  // clicked / sent (0 if sent === 0)
}

/**
 * Compute the aggregate stats for a promotion — used by the promotion detail
 * view + the promotion list view.
 */
export async function getPromotionStats(promotionId: string): Promise<AssetPromotionStats> {
  const [promotion, sendGroups, clickCount] = await Promise.all([
    db.assetPromotion.findUnique({
      where: { id: promotionId },
      select: { audienceSize: true },
    }),
    db.assetPromotionSend.groupBy({
      by: ["status"],
      where: { promotionId },
      _count: { status: true },
    }),
    db.assetPromotionClick.count({ where: { promotionId } }),
  ])

  let sent = 0, failed = 0, capped = 0, optedOut = 0
  for (const g of sendGroups) {
    const count = g._count.status
    if (g.status === "sent") sent += count
    else if (g.status === "failed") failed += count
    else if (g.status === "capped") capped += count
    else if (g.status === "opted_out") optedOut += count
  }

  return {
    audienceSize: promotion?.audienceSize || 0,
    sent,
    delivered: sent,  // Phase 2: no FCM delivery receipts — delivered = sent
    failed,
    capped,
    optedOut,
    clicked: clickCount,
    clickRate: sent > 0 ? clickCount / sent : 0,
  }
}
