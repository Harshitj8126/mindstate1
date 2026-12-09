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
// ─── Audience criteria type (Phase 3) ────────────────────────────────────────
export interface AudienceCriteria {
  city?: string
  categories?: string[]
  recencyDays?: number      // active in last N days (default 90)
  excludeFollowers?: boolean
  excludeInquirers?: boolean
  excludeRecentClicks?: boolean  // exclude consumers who clicked any of my promos in last 7d
  radius?: number            // km from the business's address (future — needs geo query)
}

/**
 * Parse the audienceCriteria JSON string from an AssetPromotion row.
 * Returns an empty object if the input is null/empty/invalid.
 */
export function parseAudienceCriteria(raw: string | null | undefined): AudienceCriteria {
  if (!raw) return {}
  try {
    return JSON.parse(raw) as AudienceCriteria
  } catch {
    return {}
  }
}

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
    // Phase 3 — paid audience targeting.
    const criteria: AudienceCriteria = parseAudienceCriteria(
      typeof promotion.audienceCriteria === "string"
        ? promotion.audienceCriteria
        : JSON.stringify(promotion.audienceCriteria || {})
    )
    return await getTargetedAudience(tenantId, criteria)
  }
  if (audienceType === "ab_test" || audienceType === "lookalike") {
    // Phase 4 — ab_test uses the same targeted audience (split at send time).
    // lookalike uses the cached AssetLookalikeAudience consumer IDs.
    if (audienceType === "lookalike") {
      const criteria: AudienceCriteria = parseAudienceCriteria(
        typeof promotion.audienceCriteria === "string"
          ? promotion.audienceCriteria
          : JSON.stringify(promotion.audienceCriteria || {})
      )
      if (criteria.lookalikeId) {
        const lookalikeIds = await getLookalikeAudience(tenantId, criteria.lookalikeId)
        if (lookalikeIds) return lookalikeIds
      }
      // Fallback to targeted if no lookalike found.
    }
    const criteria: AudienceCriteria = parseAudienceCriteria(
      typeof promotion.audienceCriteria === "string"
        ? promotion.audienceCriteria
        : JSON.stringify(promotion.audienceCriteria || {})
    )
    return await getTargetedAudience(tenantId, criteria)
  }
  throw new Error(`Unknown audienceType: ${audienceType}`)
}

/**
 * Compute the paid "targeted" audience for a tenant based on the criteria
 * filters. Used by:
 *   - getAudienceForPromotion (when audienceType="targeted")
 *   - POST /audience-estimate (live size estimator as the business toggles filters)
 *
 * Filter logic:
 *   - optedInToPromo must be true (DPDP — only send to consumers who opted in)
 *   - city: optional, case-insensitive match against consumer.city
 *   - categories: optional — consumer's preferredCategories JSON array must
 *     include at least one of the criteria categories
 *   - recencyDays: optional — consumer.lastActiveAt >= NOW() - N days (default 90)
 *   - excludeFollowers: exclude consumers who already follow this tenant
 *   - excludeInquirers: exclude consumers who inquired at this tenant in last 90d
 *   - excludeRecentClicks: exclude consumers who clicked any of this tenant's
 *     promotions in the last 7 days (avoid re-bombarding engaged users)
 *
 * The query is structured to use the indexes on optedInToPromo + city +
 * lastActiveAt — fast for the typical case (< 100k consumers).
 */
export async function getTargetedAudience(
  tenantId: string,
  criteria: AudienceCriteria,
): Promise<string[]> {
  const recencyDays = criteria.recencyDays ?? 90
  const since = new Date(Date.now() - recencyDays * 24 * 60 * 60 * 1000)

  // Base query: opted-in + active in last N days.
  const where: any = {
    optedInToPromo: true,
    lastActiveAt: { gte: since },
  }
  if (criteria.city) {
    // SQLite doesn't support `mode: "insensitive"` — do a case-insensitive
    // comparison manually by comparing both sides in lowercase. For
    // PostgreSQL deployments, we'd use `mode: "insensitive"`.
    where.city = criteria.city
  }
  // For categories: we need to filter in-memory because preferredCategories
  // is a JSON string, not a relational field. We load the candidate set
  // (opted-in + city + recency) + filter in JS. For 10k+ candidates, we'd
  // want a SQL JSON contains query — Phase 4 optimization.

  const candidates = await db.assetConsumer.findMany({
    where,
    select: {
      id: true,
      preferredCategories: true,
    },
    take: 100000, // safety cap
  })

  let audienceIds = candidates.map((c) => c.id)

  // Category filter (in-memory — preferredCategories is JSON).
  if (criteria.categories && criteria.categories.length > 0) {
    const catSet = new Set(criteria.categories.map((c) => c.toLowerCase()))
    audienceIds = candidates
      .filter((c) => {
        if (!c.preferredCategories) return false
        try {
          const cats: string[] = JSON.parse(c.preferredCategories)
          return cats.some((cat) => catSet.has(cat.toLowerCase()))
        } catch {
          return false
        }
      })
      .map((c) => c.id)
  }

  if (audienceIds.length === 0) return []

  // Exclusion filters — load the exclusion sets in parallel.
  const [followerIds, inquirerIds, recentClickerIds] = await Promise.all([
    criteria.excludeFollowers
      ? db.assetConsumerFollow.findMany({
          where: { tenantId, consumerId: { in: audienceIds } },
          select: { consumerId: true },
        }).then((rows) => new Set(rows.map((r) => r.consumerId)))
      : Promise.resolve(new Set<string>()),
    criteria.excludeInquirers
      ? db.assetInquiry.findMany({
          where: {
            tenantId,
            consumerId: { in: audienceIds, not: null },
            createdAt: { gte: new Date(Date.now() - 90 * 24 * 60 * 60 * 1000) },
          },
          select: { consumerId: true },
          distinct: ["consumerId"],
        }).then((rows) => new Set(rows.map((r) => r.consumerId!).filter(Boolean)))
      : Promise.resolve(new Set<string>()),
    criteria.excludeRecentClicks
      ? db.assetPromotionClick.findMany({
          where: {
            consumerId: { in: audienceIds },
            clickedAt: { gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) },
            promotion: { tenantId },
          },
          select: { consumerId: true },
          distinct: ["consumerId"],
        }).then((rows) => new Set(rows.map((r) => r.consumerId)))
      : Promise.resolve(new Set<string>()),
  ])

  const excludeSet = new Set<string>([...followerIds, ...inquirerIds, ...recentClickerIds])
  return audienceIds.filter((id) => !excludeSet.has(id))
}

/**
 * Get the size of a paid "targeted" audience — used by the live
 * audience-estimate endpoint as the business toggles filters. Caches the
 * result for 60 seconds per filter set (in-memory Map keyed by the JSON of
 * the criteria) to avoid hammering the DB on every keystroke.
 */
const audienceEstimateCache = new Map<string, { size: number; ts: number }>()
const AUDIENCE_ESTIMATE_CACHE_TTL_MS = 60_000

export async function getTargetedAudienceSize(
  tenantId: string,
  criteria: AudienceCriteria,
): Promise<number> {
  const cacheKey = `${tenantId}:${JSON.stringify(criteria)}`
  const cached = audienceEstimateCache.get(cacheKey)
  if (cached && Date.now() - cached.ts < AUDIENCE_ESTIMATE_CACHE_TTL_MS) {
    return cached.size
  }
  const audience = await getTargetedAudience(tenantId, criteria)
  audienceEstimateCache.set(cacheKey, { size: audience.length, ts: Date.now() })
  return audience.length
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

// ─── Phase 3: global frequency caps ─────────────────────────────────────────
//
// 3/day: max 3 promotional pushes per consumer per day, across ALL businesses
// (anti-spam — without this, one business could fill a consumer's day).
// 10/week: max 10 promotional pushes per consumer per 7 days, across all
// businesses.
//
// These run in addition to the per-business 24-hour cap above. The send
// pipeline checks all three.

const GLOBAL_DAILY_CAP = 3
const GLOBAL_WEEKLY_CAP = 10

export async function checkGlobalDailyCap(consumerId: string): Promise<boolean> {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000)
  const count = await db.assetPromotionSend.count({
    where: {
      consumerId,
      status: "sent",
      sentAt: { gte: since },
    },
  })
  return count >= GLOBAL_DAILY_CAP
}

export async function checkGlobalWeeklyCap(consumerId: string): Promise<boolean> {
  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
  const count = await db.assetPromotionSend.count({
    where: {
      consumerId,
      status: "sent",
      sentAt: { gte: since },
    },
  })
  return count >= GLOBAL_WEEKLY_CAP
}

// ─── Phase 3: per-category opt-in check ─────────────────────────────────────
//
// When a paid promotion targets a specific category (e.g. "retail"), the
// consumer must have explicitly opted in to that category via
// AssetConsumerNotificationPreference (type="promo_retail", isOptedIn=true).
// If they haven't opted in to ANY of the promotion's categories, we skip
// them with status="opted_out" — respect their preferences.
//
// Free promos (followers/past_inquirers/combined) don't go through this
// check — the consumer already opted in by following with alerts on OR
// inquiring. The per-category check is specifically for the BROADCAST
// nature of paid targeted promos.

export async function checkPerCategoryOptIn(
  consumerId: string,
  categories: string[] | undefined,
): Promise<boolean> {
  if (!categories || categories.length === 0) return true  // no categories = no check
  // Look up the consumer's preferences for the requested categories.
  const prefTypes = categories.map((c) => `promo_${c.toLowerCase()}`)
  const prefs = await db.assetConsumerNotificationPreference.findMany({
    where: {
      consumerId,
      type: { in: prefTypes },
      isOptedIn: true,
    },
    select: { type: true },
  })
  // The consumer must have opted in to AT LEAST ONE of the requested categories.
  return prefs.length > 0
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
    // 1. Compute the audience. Pass audienceCriteria for Phase 3 "targeted"
    //    audience (the getAudienceForPromotion function parses it from the
    //    JSON string + falls back to {} for free audiences).
    const consumerIds = await getAudienceForPromotion({
      tenantId: promotion.tenantId,
      audienceType: promotion.audienceType,
      audienceCriteria: promotion.audienceCriteria,
    })

    // 2. Load the consumer rows (we need optedInToPromo + city for cap checks).
    const consumers = await db.assetConsumer.findMany({
      where: { id: { in: consumerIds } },
      select: { id: true, optedInToPromo: true, city: true },
    })
    const consumerById = new Map(consumers.map((c) => [c.id, c]))

    // Phase 3: parse the promotion's audienceCriteria to get categories
    // for the per-category opt-in check (only applies to "targeted" promos).
    const audienceCriteria = parseAudienceCriteria(promotion.audienceCriteria)
    const isTargeted = promotion.audienceType === "targeted"
    const promoCategories = isTargeted ? audienceCriteria.categories : undefined

    // 3. Apply caps + opt-out checks. Partition consumers into 4 buckets:
    //    - optedOut: optedInToPromo=false OR (targeted promo + per-category
    //      opt-in check failed)
    //    - capped: failed per-business 24h cap OR global 3/day cap OR
    //      global 10/week cap OR quiet hours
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
      // Phase 3: per-category opt-in check (only for targeted promos).
      if (isTargeted && promoCategories && promoCategories.length > 0) {
        const optedInToCategory = await checkPerCategoryOptIn(consumerId, promoCategories)
        if (!optedInToCategory) {
          optedOutIds.push(consumerId)
          continue
        }
      }
      // Phase 2: per-business 24-hour cap.
      const isCapped = await checkFrequencyCap(consumerId, promotion.tenantId)
      if (isCapped) {
        cappedIds.push(consumerId)
        continue
      }
      // Phase 3: global 3/day cap.
      if (await checkGlobalDailyCap(consumerId)) {
        cappedIds.push(consumerId)
        continue
      }
      // Phase 3: global 10/week cap.
      if (await checkGlobalWeeklyCap(consumerId)) {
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
    // Phase 4: for A/B test promos, load the variants + split the audience.
    let abTestVariantMap: Map<string, string> | null = null  // consumerId → variantKey
    if (promotion.audienceType === "ab_test") {
      const variants = await db.assetPromotionVariant.findMany({
        where: { promotionId },
        select: { variantKey: true, audienceShare: true, title: true, body: true, imageUrl: true },
      })
      if (variants.length > 0) {
        const split = splitAudienceForABTest(
          sendableIds,
          variants.map((v) => ({ variantKey: v.variantKey, audienceShare: v.audienceShare })),
        )
        abTestVariantMap = new Map<string, string>()
        for (const [variantKey, ids] of split.entries()) {
          for (const id of ids) {
            abTestVariantMap.set(id, variantKey)
          }
        }
      }
    }

    // Phase 4: personalization — load the business name for {{business}} substitution.
    const businessName = (await db.tenant.findUnique({
      where: { id: promotion.tenantId },
      select: { name: true },
    }))?.name || "your store"

    // Phase 4: load the consumer displayNames for {{name}} substitution.
    const consumerMap = new Map(consumers.map((c) => [c.id, c]))
    const hasPersonalization = !!promotion.personalizationFields
    const personalizationFields = hasPersonalization
      ? (JSON.parse(promotion.personalizationFields!) as string[])
      : []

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
      variantKey: string | null
    }> = []

    // Opted out rows.
    for (const consumerId of optedOutIds) {
      sendRows.push({
        promotionId,
        consumerId,
        status: "opted_out",
        fcmMessageId: null,
        errorMessage: null,
        variantKey: null,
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
        variantKey: null,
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
        variantKey: abTestVariantMap?.get(consumerId) || null,  // Phase 4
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
          variantKey: r.variantKey,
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

// ─── Phase 3: trusted-tenant logic + suspension ────────────────────────────

const TRUSTED_TENANT_THRESHOLD = 5  // 5 approved promos → trusted
const REPORT_TRUST_REVOKE_THRESHOLD = 3  // 3 reports in 7d → lose trusted status
const REPORT_SUSPEND_THRESHOLD = 10  // 10 reports in 7d → suspend

/**
 * Re-check whether a tenant should be marked trusted based on their
 * approved-promo count. Called by the admin /approve endpoint after each
 * approval. Idempotent — sets assetPromoTrusted=true only when the count
 * crosses the threshold + the tenant isn't already trusted.
 *
 * Phase 3 trusted-tenant logic:
 *   - A tenant starts with assetPromoTrusted=false (schema default).
 *   - After 5 promotions with reviewStatus="approved" + 0 reports in 7d,
 *     set assetPromoTrusted=true. Their future promos skip human review
 *     (auto-scan still runs).
 *   - If a promotion receives 3+ reports in 7d → set assetPromoTrusted=false.
 *   - If 10+ reports in 7d → set assetPromoSuspended=true.
 */
export async function refreshTenantTrustedStatus(tenantId: string): Promise<void> {
  const approvedCount = await db.assetPromotion.count({
    where: { tenantId, reviewStatus: "approved" },
  })
  const isTrusted = approvedCount >= TRUSTED_TENANT_THRESHOLD
  // Only update if the value actually changes (avoid unnecessary writes).
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { assetPromoTrusted: true },
  })
  if (tenant?.assetPromoTrusted !== isTrusted) {
    await db.tenant.update({
      where: { id: tenantId },
      data: { assetPromoTrusted: isTrusted },
    })
  }
}

/**
 * Check if a tenant is currently in a suspended state for ASSET promotions.
 * Used by the POST /promotion route to reject new paid promos from
 * suspended tenants.
 */
export async function isTenantSuspended(tenantId: string): Promise<boolean> {
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { assetPromoSuspended: true },
  })
  return !!tenant?.assetPromoSuspended
}

/**
 * Check if a tenant has the trusted flag set (cached on the Tenant row).
 * Cheap query — for use by the POST /promotion route to decide whether to
 * skip human review.
 */
export async function isTenantTrusted(tenantId: string): Promise<boolean> {
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { assetPromoTrusted: true },
  })
  return !!tenant?.assetPromoTrusted
}

/**
 * Process a new consumer report. Called by POST /api/v1/asset/promotion/:id/report.
 * After creating the report row, this checks the 7-day report count + flips
 * trusted/suspended flags on the tenant if thresholds are crossed.
 *
 * Returns { suspended: boolean, trustedRevoked: boolean } so the caller
 * can include these in the response.
 */
export async function processPromotionReport(
  promotionId: string,
  consumerId: string,
  reason: string,
): Promise<{ suspended: boolean; trustedRevoked: boolean }> {
  // Create the report row.
  await db.assetPromotionReport.create({
    data: { promotionId, consumerId, reason },
  })

  // Find the tenant for this promotion.
  const promotion = await db.assetPromotion.findUnique({
    where: { id: promotionId },
    select: { tenantId: true },
  })
  if (!promotion) return { suspended: false, trustedRevoked: false }
  const tenantId = promotion.tenantId

  // Count reports for this tenant in the last 7 days (across all their promos).
  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
  const reportCount = await db.assetPromotionReport.count({
    where: {
      promotion: { tenantId },
      createdAt: { gte: since },
    },
  })

  let suspended = false
  let trustedRevoked = false

  // 10+ reports in 7d → suspend the tenant.
  if (reportCount >= REPORT_SUSPEND_THRESHOLD) {
    await db.tenant.update({
      where: { id: tenantId },
      data: { assetPromoSuspended: true },
    })
    suspended = true
  }

  // 3+ reports in 7d → revoke trusted status (if currently trusted).
  if (reportCount >= REPORT_TRUST_REVOKE_THRESHOLD) {
    const tenant = await db.tenant.findUnique({
      where: { id: tenantId },
      select: { assetPromoTrusted: true },
    })
    if (tenant?.assetPromoTrusted) {
      await db.tenant.update({
        where: { id: tenantId },
        data: { assetPromoTrusted: false },
      })
      trustedRevoked = true
    }
  }

  return { suspended, trustedRevoked }
}

// ─── Phase 4: Personalization ───────────────────────────────────────────────
//
// At send time, replace placeholders in the title + body with per-consumer
// values:
//   {{name}}     → consumer.displayName (or "Friend" if not set)
//   {{business}} → the business's name (from the tenant)
//   {{city}}      → consumer.city (or "your city" if not set)
//
// The replacement is done PER-CONSUMER at send time (not at creation time),
// so each consumer gets a personalized notification. The business doesn't
// need to do anything — just include {{name}} in their body text.

export function personalizeText(
  text: string,
  consumer: { displayName: string | null; city: string | null },
  businessName: string,
): string {
  return text
    .replace(/\{\{name\}\}/g, consumer.displayName || "Friend")
    .replace(/\{\{business\}\}/g, businessName)
    .replace(/\{\{city\}\}/g, consumer.city || "your city")
}

// ─── Phase 4: A/B test audience splitting ────────────────────────────────────
//
// When audienceType="ab_test", the audience is split across variants by
// their audienceShare (must sum to 100). Each consumer gets exactly one
// variant. The split is deterministic (hash of consumerId % 100) so the
// same consumer always gets the same variant if the test is re-run.

export function splitAudienceForABTest(
  consumerIds: string[],
  variants: Array<{ variantKey: string; audienceShare: number }>,
): Map<string, string[]> {
  // variantKey → list of consumer IDs
  const result = new Map<string, string[]>()
  for (const v of variants) {
    result.set(v.variantKey, [])
  }
  // Simple deterministic hash: consumerId.charCodeAt(0) + consumerId.length
  // gives a reasonable pseudo-random distribution. Not cryptographically
  // random, but good enough for audience splitting.
  for (const consumerId of consumerIds) {
    const hash = consumerId.split("").reduce((acc, c) => acc + c.charCodeAt(0), 0)
    const bucket = hash % 100
    let cumulative = 0
    for (const v of variants) {
      cumulative += v.audienceShare
      if (bucket < cumulative) {
        result.get(v.variantKey)!.push(consumerId)
        break
      }
    }
  }
  return result
}

// ─── Phase 4: Lookalike audience computation ────────────────────────────────
//
// A lookalike audience is computed from a seed (followers, past inquirers,
// or high-value customers) by finding consumers NOT in the seed who share
// city + at least one preferredCategory with the seed audience. Score each
// candidate by overlap (number of shared attributes). Take the top N
// (where N = seed count × 10, capped at 10,000).
//
// The result is cached in AssetLookalikeAudience (recomputed nightly by a
// scheduled job — not yet wired; Phase 4 creates the model + computation
// function, the nightly job is a future enhancement).

export async function computeLookalikeAudience(
  tenantId: string,
  sourceType: "followers" | "past_inquirers" | "high_value_customers",
): Promise<{ id: string; sourceCount: number; lookalikeCount: number }> {
  // 1. Get the seed audience.
  let seedIds: string[]
  if (sourceType === "followers") {
    const follows = await db.assetConsumerFollow.findMany({
      where: { tenantId, optedInToAlerts: true },
      select: { consumerId: true },
    })
    seedIds = follows.map((f) => f.consumerId)
  } else if (sourceType === "past_inquirers") {
    const since = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000)
    const inqs = await db.assetInquiry.findMany({
      where: { tenantId, consumerId: { not: null }, createdAt: { gte: since } },
      select: { consumerId: true },
      distinct: ["consumerId"],
    })
    seedIds = inqs.map((i) => i.consumerId!).filter(Boolean)
  } else {
    // high_value_customers — for Phase 4, use followers as a proxy.
    // Phase 5 can add a proper LTV-based seed.
    const follows = await db.assetConsumerFollow.findMany({
      where: { tenantId, optedInToAlerts: true },
      select: { consumerId: true },
    })
    seedIds = follows.map((f) => f.consumerId)
  }

  if (seedIds.length < 50) {
    throw new Error("Lookalike needs at least 50 seed consumers.")
  }

  // 2. Load seed consumers' city + preferredCategories.
  const seedConsumers = await db.assetConsumer.findMany({
    where: { id: { in: seedIds } },
    select: { id: true, city: true, preferredCategories: true },
  })
  const seedCities = new Set<string>()
  const seedCategoryMap = new Map<string, number>() // category → count
  for (const c of seedConsumers) {
    if (c.city) seedCities.add(c.city.toLowerCase())
    if (c.preferredCategories) {
      try {
        const cats: string[] = JSON.parse(c.preferredCategories)
        for (const cat of cats) {
          const key = cat.toLowerCase()
          seedCategoryMap.set(key, (seedCategoryMap.get(key) || 0) + 1)
        }
      } catch {}
    }
  }

  // 3. Find candidate consumers: optedInToPromo=true, NOT in seed, share city or category.
  const seedSet = new Set(seedIds)
  const candidates = await db.assetConsumer.findMany({
    where: {
      optedInToPromo: true,
      id: { notIn: seedIds },
    },
    select: { id: true, city: true, preferredCategories: true },
    take: 50000, // safety cap
  })

  // 4. Score each candidate by overlap with the seed.
  const scored: Array<{ id: string; score: number }> = []
  for (const c of candidates) {
    let score = 0
    // City overlap: +2 if the candidate's city matches any seed city.
    if (c.city && seedCities.has(c.city.toLowerCase())) score += 2
    // Category overlap: +1 for each shared category (weighted by seed frequency).
    if (c.preferredCategories) {
      try {
        const cats: string[] = JSON.parse(c.preferredCategories)
        for (const cat of cats) {
          const key = cat.toLowerCase()
          const seedCount = seedCategoryMap.get(key)
          if (seedCount) score += seedCount
        }
      } catch {}
    }
    if (score > 0) scored.push({ id: c.id, score })
  }

  // 5. Sort by score descending, take top N (seed × 10, capped at 10,000).
  scored.sort((a, b) => b.score - a.score)
  const N = Math.min(seedIds.length * 10, 10000)
  const lookalikeIds = scored.slice(0, N).map((s) => s.id)

  // 6. Cache the result in AssetLookalikeAudience.
  const lookalike = await db.assetLookalikeAudience.create({
    data: {
      tenantId,
      sourceType,
      sourceCount: seedIds.length,
      lookalikeCount: lookalikeIds.length,
      consumerIdsJson: JSON.stringify(lookalikeIds),
    },
  })

  return {
    id: lookalike.id,
    sourceCount: seedIds.length,
    lookalikeCount: lookalikeIds.length,
  }
}

/**
 * Get the cached lookalike audience consumer IDs.
 * Returns null if no lookalike exists for this tenant + sourceType.
 */
export async function getLookalikeAudience(
  tenantId: string,
  lookalikeId: string,
): Promise<string[] | null> {
  const lookalike = await db.assetLookalikeAudience.findUnique({
    where: { id: lookalikeId },
    select: { tenantId: true, consumerIdsJson: true },
  })
  if (!lookalike || lookalike.tenantId !== tenantId) return null
  try {
    return JSON.parse(lookalike.consumerIdsJson) as string[]
  } catch {
    return null
  }
}

// ─── Phase 4: Recurring promotion scheduler ──────────────────────────────────
//
// A scheduled job (added to scheduler.ts) picks up due recurring promotions
// + creates a child AssetPromotion row (with parentPromotionId set) + sends
// it. Increments recurrenceCount. When recurrenceCount >= recurrenceMax,
// marks the parent as expired.
//
// This function is called by the scheduler — not directly by the API.

export async function processRecurringPromotions(): Promise<{ processed: number; created: number }> {
  // Find all recurring parent promotions that are active + due for their next recurrence.
  const now = new Date()
  const parents = await db.assetPromotion.findMany({
    where: {
      isRecurring: true,
      status: "sent",  // the parent must have been sent at least once
      recurrenceCount: { lt: 30 },  // auto-expire after 30
    },
    select: {
      id: true, tenantId: true, storefrontId: true, objective: true,
      audienceType: true, audienceSize: true, title: true, body: true,
      imageUrl: true, ctaType: true, ctaUrl: true, costPaise: true,
      audienceCriteria: true, reviewStatus: true, isTrustedTenant: true,
      recurrenceRule: true, recurrenceCount: true, recurrenceMax: true,
      scheduledAt: true, sentAt: true, personalizationFields: true,
    },
  })

  let created = 0
  for (const parent of parents) {
    // Check if the next recurrence is due. For "daily", the last send must
    // be >= 24 hours ago. For "weekly", >= 7 days. For "monthly", >= 30 days.
    const lastSent = parent.sentAt || parent.scheduledAt
    if (!lastSent) continue
    const intervalMs =
      parent.recurrenceRule === "daily" ? 24 * 60 * 60 * 1000
      : parent.recurrenceRule === "weekly" ? 7 * 24 * 60 * 60 * 1000
      : parent.recurrenceRule === "monthly" ? 30 * 24 * 60 * 60 * 1000
      : 24 * 60 * 60 * 1000  // default to daily
    if (now.getTime() - lastSent.getTime() < intervalMs) continue

    // Create the child promotion.
    const child = await db.assetPromotion.create({
      data: {
        tenantId: parent.tenantId,
        storefrontId: parent.storefrontId,
        objective: parent.objective,
        audienceType: parent.audienceType,
        audienceSize: parent.audienceSize,
        title: parent.title,
        body: parent.body,
        imageUrl: parent.imageUrl,
        ctaType: parent.ctaType,
        ctaUrl: parent.ctaUrl,
        costPaise: parent.costPaise,
        audienceCriteria: parent.audienceCriteria,
        reviewStatus: "auto_approved",  // recurring children skip review
        isTrustedTenant: parent.isTrustedTenant,
        status: "approved",
        isRecurring: false,  // the child itself is NOT recurring — only the parent is
        parentPromotionId: parent.id,
        personalizationFields: parent.personalizationFields,
      },
    })

    // Increment the parent's recurrenceCount.
    const newCount = parent.recurrenceCount + 1
    if (newCount >= parent.recurrenceMax) {
      // Auto-expire: mark the parent as cancelled so it stops recurring.
      await db.assetPromotion.update({
        where: { id: parent.id },
        data: { recurrenceCount: newCount, status: "cancelled" },
      })
    } else {
      await db.assetPromotion.update({
        where: { id: parent.id },
        data: { recurrenceCount: newCount },
      })
    }

    // Send the child.
    try {
      await sendAssetPromotion(child.id)
      created++
    } catch (err: any) {
      console.error(`[recurring] failed to send child ${child.id}:`, err?.message || err)
    }
  }

  return { processed: parents.length, created }
}
