// src/lib/cross-vertical-intelligence-service.ts
//
// ASSET marketplace cross-vertical intelligence — Phase 5.
//
// The ASSET consumer browses + buys across multiple businesses (tenants) on the
// network. This service produces recommendation surfaces that exploit the
// cross-tenant graph:
//
//   1. getCrossStoreRecommendations(consumerId)
//      — "You ordered from A (meds) — try B (kirana) + C (salon) in your city"
//      — Score: order frequency at A × recency × vertical-complementarity bonus
//
//   2. getSimilarConsumersRecommendations(consumerId)
//      — Find consumers who share ≥ 1 tenant with this consumer (Jaccard
//        similarity on the tenant-id set), then recommend tenants those
//        neighbours bought from that THIS consumer hasn't yet.
//
//   3. getStoreRecommendationsForConsumer(tenantId, consumerId)
//      — Single-store: "based on what you bought here, try these other
//        listings at THIS store". Items most frequently co-purchased by
//        same-consumer baskets + recent trending at this store.
//
//   4. getCitywideTrending(consumerId)
//      — Aggregate order count per listing in the consumer's city in the
//        last 7 days, compute trend (rising/stable/falling) by comparing
//        last-3d vs prior-4d counts.
//
// All functions are read-only against MarketplaceOrder + AssetListing +
// AssetConsumer. No new tables.

import { db } from "@/lib/db"

// ─── Types ───────────────────────────────────────────────────────────────────

export interface CrossStoreRecommendation {
  tenantId: string
  tenantName: string
  businessType: string
  city: string | null
  score: number
  reason: string
}

export interface SimilarConsumerRecommendation {
  tenantId: string
  tenantName: string
  businessType: string
  similarity: number
  neighbourCount: number
}

export interface StoreRecommendation {
  listingId: string
  title: string
  price: number
  score: number
  reason: string
}

export interface CitywideTrendingItem {
  listingId: string
  title: string
  tenantName: string
  orderCount7d: number
  trend: "rising" | "stable" | "falling"
  recent3dCount: number
  prior4dCount: number
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

const VERTICAL_COMPLEMENT_BONUS: Record<string, Record<string, number>> = {
  medical_store: { retail: 1.3, salon: 1.1, restaurant: 0.9 },
  retail: { medical_store: 1.2, restaurant: 1.1, salon: 1.0 },
  restaurant: { retail: 1.1, salon: 1.0 },
  salon: { retail: 1.0, restaurant: 1.0 },
}

function complementBonus(srcVertical: string, dstVertical: string): number {
  return VERTICAL_COMPLEMENT_BONUS[srcVertical]?.[dstVertical] ?? 0.8
}

function jaccard<T>(a: Set<T>, b: Set<T>): number {
  if (a.size === 0 && b.size === 0) return 0
  let inter = 0
  for (const x of a) if (b.has(x)) inter += 1
  return inter / (a.size + b.size - inter)
}

// ─── getCrossStoreRecommendations ────────────────────────────────────────────
export async function getCrossStoreRecommendations(
  consumerId: string,
  limit = 10,
): Promise<CrossStoreRecommendation[]> {
  const consumer = await db.assetConsumer.findUnique({
    where: { id: consumerId },
    select: { id: true, city: true },
  })
  if (!consumer) return []

  // Gather the consumer's order history — distinct tenants + count + last order.
  const orders = await db.marketplaceOrder.findMany({
    where: { consumerId },
    select: {
      tenantId: true,
      placedAt: true,
      grandTotalPaise: true,
    },
  })
  if (orders.length === 0) return []

  const tenantStats = new Map<string, { count: number; lastAt: Date; totalPaise: number }>()
  for (const o of orders) {
    const s = tenantStats.get(o.tenantId) ?? { count: 0, lastAt: o.placedAt, totalPaise: 0 }
    s.count += 1
    s.totalPaise += o.grandTotalPaise
    if (o.placedAt > s.lastAt) s.lastAt = o.placedAt
    tenantStats.set(o.tenantId, s)
  }
  const knownTenants = new Set(tenantStats.keys())

  // Fetch tenant metadata for the consumer's known tenants (so we can
  // derive vertical complementarity for scoring candidate tenants).
  const knownTenantRows = await db.tenant.findMany({
    where: { id: { in: Array.from(knownTenants) } },
    select: { id: true, businessType: true, city: true },
  })
  const knownVerticals = new Set(knownTenantRows.map((t) => t.businessType))

  // Candidate tenants: same city as the consumer + NOT already known.
  const candidates = await db.tenant.findMany({
    where: {
      id: { notIn: Array.from(knownTenants) },
      status: "active",
      ...(consumer.city ? { city: consumer.city } : {}),
    },
    select: { id: true, name: true, businessType: true, city: true },
  })

  const now = Date.now()
  const recs: CrossStoreRecommendation[] = []
  for (const c of candidates) {
    let score = 1.0
    // Vertical complementarity: bonus based on the consumer's existing verticals.
    let maxComplement = 0.8
    for (const v of knownVerticals) {
      const b = complementBonus(v, c.businessType)
      if (b > maxComplement) maxComplement = b
    }
    score *= maxComplement
    // Frequency boost: more orders at known tenants → stronger signal.
    const totalKnownOrders = Array.from(tenantStats.values()).reduce((s, x) => s + x.count, 0)
    score *= Math.min(2, 1 + totalKnownOrders / 10)
    // Recency boost: recent activity = hotter signal.
    const daysSinceLast = (now - Math.max(...Array.from(tenantStats.values()).map((x) => x.lastAt.getTime()))) / (24 * 60 * 60 * 1000)
    score *= Math.max(0.5, 1 - daysSinceLast / 90)
    recs.push({
      tenantId: c.id,
      tenantName: c.name,
      businessType: c.businessType,
      city: c.city ?? null,
      score: Math.round(score * 100) / 100,
      reason: `You've ordered ${totalKnownOrders}× from ${knownTenantRows.length} ${knownTenantRows.length === 1 ? "store" : "stores"} — try this ${c.businessType} store in ${c.city ?? "your city"}`,
    })
  }
  recs.sort((a, b) => b.score - a.score)
  return recs.slice(0, limit)
}

// ─── getSimilarConsumersRecommendations ──────────────────────────────────────
export async function getSimilarConsumersRecommendations(
  consumerId: string,
  limit = 10,
): Promise<SimilarConsumerRecommendation[]> {
  // 1. Collect this consumer's tenant set.
  const myOrders = await db.marketplaceOrder.findMany({
    where: { consumerId },
    select: { tenantId: true },
  })
  if (myOrders.length === 0) return []
  const myTenants = new Set(myOrders.map((o) => o.tenantId))

  // 2. Find consumers who share ≥ 1 tenant with me — they're candidates for
  //    neighbour similarity. We do this by finding all orders at MY tenants
  //    by other consumers (excluding me). This is O(orders at my tenants) but
  //    it's bounded by the consumer's own footprint (max ~100 orders for a
  //    heavy user → at most ~10k neighbours scanned, which is acceptable).
  const neighbours = await db.marketplaceOrder.findMany({
    where: {
      tenantId: { in: Array.from(myTenants) },
      consumerId: { not: consumerId },
    },
    select: { consumerId: true, tenantId: true },
  })
  // Build per-neighbour tenant sets.
  const neighbourTenants = new Map<string, Set<string>>()
  for (const n of neighbours) {
    if (!n.consumerId) continue
    const s = neighbourTenants.get(n.consumerId) ?? new Set<string>()
    s.add(n.tenantId)
    neighbourTenants.set(n.consumerId, s)
  }

  // 3. Compute Jaccard similarity for each neighbour + collect the union of
  //    tenants they bought from that I haven't (recommendation pool).
  const tenantCounts = new Map<string, { sumSim: number; neighbours: Set<string> }>()
  for (const [nId, nSet] of neighbourTenants.entries()) {
    const sim = jaccard(myTenants, nSet)
    if (sim <= 0) continue
    for (const tId of nSet) {
      if (myTenants.has(tId)) continue
      const entry = tenantCounts.get(tId) ?? { sumSim: sim, neighbours: new Set<string>([nId]) }
      entry.sumSim += sim
      entry.neighbours.add(nId)
      tenantCounts.set(tId, entry)
    }
  }

  // 4. Fetch tenant metadata + sort by total similarity.
  const candidateIds = Array.from(tenantCounts.keys())
  if (candidateIds.length === 0) return []
  const tenantRows = await db.tenant.findMany({
    where: { id: { in: candidateIds }, status: "active" },
    select: { id: true, name: true, businessType: true },
  })
  const out: SimilarConsumerRecommendation[] = tenantRows.map((t) => ({
    tenantId: t.id,
    tenantName: t.name,
    businessType: t.businessType,
    similarity: Math.round(tenantCounts.get(t.id)!.sumSim * 100) / 100,
    neighbourCount: tenantCounts.get(t.id)!.neighbours.size,
  }))
  out.sort((a, b) => b.similarity - a.similarity)
  return out.slice(0, limit)
}

// ─── getStoreRecommendationsForConsumer ──────────────────────────────────────
export async function getStoreRecommendationsForConsumer(
  tenantId: string,
  consumerId: string,
  limit = 10,
): Promise<StoreRecommendation[]> {
  // Find all listings the consumer has previously bought at this tenant.
  const myOrders = await db.marketplaceOrder.findMany({
    where: { tenantId, consumerId },
    select: { itemsSnapshotJson: true },
  })
  const purchasedListingIds = new Set<string>()
  for (const o of myOrders) {
    const items: any[] = JSON.parse(o.itemsSnapshotJson || "[]")
    for (const it of items) if (it.listingId) purchasedListingIds.add(it.listingId)
  }

  // Find OTHER consumers who bought the same listings at this tenant, then
  // collect the listings THEY bought (co-purchase graph).
  const siblingOrders = await db.marketplaceOrder.findMany({
    where: {
      tenantId,
      consumerId: { not: consumerId },
      OR: [
        { itemsSnapshotJson: { contains: Array.from(purchasedListingIds)[0] ?? "__no_match__" } },
      ],
    },
    select: { itemsSnapshotJson: true, placedAt: true },
    take: 500,
  })
  const copurchaseCounts = new Map<string, { count: number; lastAt: Date }>()
  for (const o of siblingOrders) {
    const items: any[] = JSON.parse(o.itemsSnapshotJson || "[]")
    for (const it of items) {
      if (!it.listingId) continue
      if (purchasedListingIds.has(it.listingId)) continue // already bought
      const entry = copurchaseCounts.get(it.listingId) ?? { count: 0, lastAt: o.placedAt }
      entry.count += 1
      if (o.placedAt > entry.lastAt) entry.lastAt = o.placedAt
      copurchaseCounts.set(it.listingId, entry)
    }
  }

  // Trending at the store (last 7d) — for stores where the consumer hasn't
  // bought anything yet (cold-start), use trending as the fallback signal.
  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
  const recentOrders = await db.marketplaceOrder.findMany({
    where: { tenantId, placedAt: { gte: since } },
    select: { itemsSnapshotJson: true },
    take: 500,
  })
  const trendingCounts = new Map<string, number>()
  for (const o of recentOrders) {
    const items: any[] = JSON.parse(o.itemsSnapshotJson || "[]")
    for (const it of items) {
      if (!it.listingId) continue
      trendingCounts.set(it.listingId, (trendingCounts.get(it.listingId) ?? 0) + 1)
    }
  }

  // Merge — co-purchase score dominates, trending is the tie-breaker / cold-start.
  const candidateIds = new Set<string>([...copurchaseCounts.keys(), ...trendingCounts.keys()])
  const listings = await db.assetListing.findMany({
    where: { id: { in: Array.from(candidateIds) }, tenantId, isPublished: true },
    select: { id: true, title: true, price: true, sellingPrice: true },
  })
  const now = Date.now()
  const out: StoreRecommendation[] = listings.map((l) => {
    const co = copurchaseCounts.get(l.id)
    const tr = trendingCounts.get(l.id) ?? 0
    const coScore = co ? co.count * 2 : 0
    const recencyScore = co ? Math.max(0, 1 - (now - co.lastAt.getTime()) / (30 * 24 * 60 * 60 * 1000)) : 0
    const score = coScore + tr + recencyScore
    const reason = co
      ? `${co.count} shopper${co.count === 1 ? "" : "s"} who bought what you bought also bought this`
      : `Trending at this store (${tr} orders this week)`
    return {
      listingId: l.id,
      title: l.title,
      price: l.sellingPrice > 0 ? l.sellingPrice : l.price,
      score: Math.round(score * 100) / 100,
      reason,
    }
  })
  out.sort((a, b) => b.score - a.score)
  return out.slice(0, limit)
}

// ─── getCitywideTrending ─────────────────────────────────────────────────────
export async function getCitywideTrending(
  consumerId: string,
  limit = 20,
): Promise<CitywideTrendingItem[]> {
  const consumer = await db.assetConsumer.findUnique({
    where: { id: consumerId },
    select: { city: true },
  })
  if (!consumer || !consumer.city) return []
  // Find all tenants in this city + their orders in the last 7d.
  const tenants = await db.tenant.findMany({
    where: { city: consumer.city, status: "active" },
    select: { id: true, name: true },
  })
  if (tenants.length === 0) return []
  const tenantNameById = new Map(tenants.map((t) => [t.id, t.name]))
  const since7d = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
  const since3d = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000)
  const since4d = new Date(Date.now() - 4 * 24 * 60 * 60 * 1000)
  const [orders7d, orders3d, ordersPrior4d] = await Promise.all([
    db.marketplaceOrder.findMany({
      where: { tenantId: { in: Array.from(tenantNameById.keys()) }, placedAt: { gte: since7d } },
      select: { itemsSnapshotJson: true, placedAt: true, tenantId: true },
    }),
    db.marketplaceOrder.findMany({
      where: { tenantId: { in: Array.from(tenantNameById.keys()) }, placedAt: { gte: since3d } },
      select: { itemsSnapshotJson: true, tenantId: true },
    }),
    db.marketplaceOrder.findMany({
      where: {
        tenantId: { in: Array.from(tenantNameById.keys()) },
        placedAt: { gte: since4d, lt: since3d },
      },
      select: { itemsSnapshotJson: true, tenantId: true },
    }),
  ])
  const count7d = new Map<string, number>()
  const tenantOfListing = new Map<string, string>()
  for (const o of orders7d) {
    const items: any[] = JSON.parse(o.itemsSnapshotJson || "[]")
    for (const it of items) {
      if (!it.listingId) continue
      count7d.set(it.listingId, (count7d.get(it.listingId) ?? 0) + 1)
      tenantOfListing.set(it.listingId, o.tenantId)
    }
  }
  const count3d = new Map<string, number>()
  for (const o of orders3d) {
    const items: any[] = JSON.parse(o.itemsSnapshotJson || "[]")
    for (const it of items) {
      if (!it.listingId) continue
      count3d.set(it.listingId, (count3d.get(it.listingId) ?? 0) + 1)
    }
  }
  const countPrior4d = new Map<string, number>()
  for (const o of ordersPrior4d) {
    const items: any[] = JSON.parse(o.itemsSnapshotJson || "[]")
    for (const it of items) {
      if (!it.listingId) continue
      countPrior4d.set(it.listingId, (countPrior4d.get(it.listingId) ?? 0) + 1)
    }
  }
  const topListingIds = Array.from(count7d.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit * 2)
    .map(([id]) => id)
  const listings = await db.assetListing.findMany({
    where: { id: { in: topListingIds }, isPublished: true },
    select: { id: true, title: true },
  })
  const listingTitle = new Map(listings.map((l) => [l.id, l.title]))
  const out: CitywideTrendingItem[] = []
  for (const [listingId, total7d] of count7d.entries()) {
    if (!listingTitle.has(listingId)) continue
    const recent3d = count3d.get(listingId) ?? 0
    const prior4d = countPrior4d.get(listingId) ?? 0
    const trend: "rising" | "stable" | "falling" =
      recent3d > prior4d * 1.25 ? "rising" :
      recent3d < prior4d * 0.75 ? "falling" :
      "stable"
    out.push({
      listingId,
      title: listingTitle.get(listingId)!,
      tenantName: tenantNameById.get(tenantOfListing.get(listingId) ?? "") ?? "",
      orderCount7d: total7d,
      trend,
      recent3dCount: recent3d,
      prior4dCount: prior4d,
    })
  }
  out.sort((a, b) => b.orderCount7d - a.orderCount7d)
  return out.slice(0, limit)
}
