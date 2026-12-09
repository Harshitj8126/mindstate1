// festival-broadcast-service.ts — Festival offer broadcast via WhatsApp.
//
// Electronics ERP Phase 2.
//
// Festival-time is when electronics retailers see the biggest sales spikes
// (Diwali, Dussehra, Pongal, Eid, Raksha Bandhan). Phase 2 lets the owner
// schedule a festival offer broadcast to a target segment of customers:
//   - all_buyers: everyone who has ever bought
//   - past_buyers_category_X: customers who bought product.category == X
//   - amc_holders: active AMC contract holders
//   - warranty_expiring: customers whose warranty ends in next 30 days
//   - exchange_interested: customers who started an exchange in the past
//
// scheduleFestivalBroadcast creates the ElecFestivalBroadcast row.
// executeFestivalBroadcast sends the message template via WhatsApp to every
// phone in the segment + updates sendCount + deliveredCount.

import { db } from "../db"
import { sendMessage } from "../whatsapp-service"
import { FESTIVALS, getFestivalForDate, type Festival } from "../kirana-festivals"

// ─── Types ────────────────────────────────────────────────────────────────────

export type TargetSegment =
  | "all_buyers"
  | `past_buyers_category_${string}`
  | "amc_holders"
  | "warranty_expiring"
  | "exchange_interested"

export interface FestivalBroadcastInput {
  festivalName: string
  festivalDate: Date
  campaignName: string
  targetSegment: TargetSegment
  productIds?: string[]
  offerJson?: Record<string, any>
  messageTemplate?: string
  scheduledAt: Date
}

export interface SegmentCustomersResult {
  segment: string
  count: number
  phones: string[]
}

export interface BroadcastStatsResult {
  broadcastId: string
  festivalName: string
  campaignName: string
  targetCount: number
  sendCount: number
  deliveredCount: number
  readCount: number
  clickCount: number
  orderCount: number
  revenueGenerated: number
  status: string
  roi: number // revenueGenerated / spend (best-effort; spend=0 → ROI=∞ shown as 0)
}

export interface UpcomingFestival {
  name: string
  nameHi: string
  date: Date
  daysAway: number
  suggestedCampaigns: string[]
}

// ─── scheduleFestivalBroadcast ────────────────────────────────────────────────

export async function scheduleFestivalBroadcast(
  tenantId: string,
  input: FestivalBroadcastInput,
) {
  // Validate the segment + compute target count up-front so the dashboard
  // has a real number to show before "send".
  const seg = parseSegment(input.targetSegment)
  const phones = await getTargetSegmentCustomers(tenantId, seg)

  const broadcast = await db.elecFestivalBroadcast.create({
    data: {
      tenantId,
      festivalName: input.festivalName,
      festivalDate: input.festivalDate,
      campaignName: input.campaignName,
      targetSegment: input.targetSegment,
      targetCount: phones.count,
      productIds: input.productIds && input.productIds.length
        ? JSON.stringify(input.productIds)
        : null,
      offerJson: input.offerJson ? JSON.stringify(input.offerJson) : null,
      messageTemplate: input.messageTemplate ?? null,
      scheduledAt: input.scheduledAt,
      status: "scheduled",
    },
  })

  return broadcast
}

// ─── executeFestivalBroadcast ──────────────────────────────────────────────────

export async function executeFestivalBroadcast(
  tenantId: string,
  broadcastId: string,
): Promise<{ broadcastId: string; status: string; sent: number; failed: number; delivered: number }> {
  const broadcast = await db.elecFestivalBroadcast.findFirst({
    where: { id: broadcastId, tenantId },
  })
  if (!broadcast) throw new Error(`Broadcast ${broadcastId} not found`)
  if (broadcast.status === "sent" || broadcast.status === "sending") {
    return {
      broadcastId,
      status: broadcast.status,
      sent: broadcast.sendCount,
      failed: 0,
      delivered: broadcast.deliveredCount,
    }
  }

  // Mark sending.
  await db.elecFestivalBroadcast.update({
    where: { id: broadcastId },
    data: { status: "sending" },
  })

  const seg = parseSegment(broadcast.targetSegment as TargetSegment)
  const customers = await getTargetSegmentCustomers(tenantId, seg)
  const message = broadcast.messageTemplate || buildDefaultMessage(broadcast)

  let sent = 0
  let failed = 0
  let delivered = 0
  // Send sequentially to respect WhatsApp rate limits. A production
  // implementation would batch via a queue — Phase 2 keeps it inline for
  // simplicity; broadcast jobs run on a worker so the synchronous send is
  // fine for typical segment sizes (a few hundred phones).
  for (const phone of customers.phones) {
    try {
      const res = await sendMessage(phone, message)
      if (res?.success) {
        sent++
        // We don't have delivery receipts in Phase 2; assume sent == delivered.
        delivered++
      } else {
        failed++
      }
    } catch {
      failed++
    }
  }

  await db.elecFestivalBroadcast.update({
    where: { id: broadcastId },
    data: {
      status: "sent",
      sentAt: new Date(),
      sendCount: sent,
      deliveredCount: delivered,
    },
  })

  return { broadcastId, status: "sent", sent, failed, delivered }
}

// ─── getTargetSegmentCustomers ────────────────────────────────────────────────

export async function getTargetSegmentCustomers(
  tenantId: string,
  segment: string,
): Promise<SegmentCustomersResult> {
  let phones: string[] = []

  if (segment === "all_buyers") {
    const rows = await db.elecSale.findMany({
      where: { tenantId, status: { in: ["sold", "delivered"] } },
      select: { customerPhone: true },
      distinct: ["customerPhone"],
    })
    phones = rows.map((r) => r.customerPhone).filter(Boolean)
  } else if (segment.startsWith("past_buyers_category_")) {
    const category = segment.slice("past_buyers_category_".length)
    const rows = await db.elecSale.findMany({
      where: {
        tenantId,
        status: { in: ["sold", "delivered"] },
        product: { category },
      },
      select: { customerPhone: true },
      distinct: ["customerPhone"],
    })
    phones = rows.map((r) => r.customerPhone).filter(Boolean)
  } else if (segment === "amc_holders") {
    const rows = await db.elecAmcContract.findMany({
      where: { tenantId, status: "active" },
      select: { customerPhone: true },
      distinct: ["customerPhone"],
    })
    phones = rows.map((r) => r.customerPhone).filter(Boolean)
  } else if (segment === "warranty_expiring") {
    const from = new Date()
    const to = new Date(from.getTime() + 30 * 24 * 60 * 60 * 1000)
    const rows = await db.elecSale.findMany({
      where: {
        tenantId,
        warrantyEndDate: { gte: from, lte: to },
      },
      select: { customerPhone: true },
      distinct: ["customerPhone"],
    })
    phones = rows.map((r) => r.customerPhone).filter(Boolean)
  } else if (segment === "exchange_interested") {
    const rows = await db.elecExchange.findMany({
      where: { tenantId },
      select: { customerPhone: true },
      distinct: ["customerPhone"],
    })
    phones = rows.map((r) => r.customerPhone).filter(Boolean)
  }

  return { segment, count: phones.length, phones }
}

// ─── getBroadcastStats ────────────────────────────────────────────────────────

export async function getBroadcastStats(
  tenantId: string,
  broadcastId: string,
): Promise<BroadcastStatsResult> {
  const b = await db.elecFestivalBroadcast.findFirst({
    where: { id: broadcastId, tenantId },
  })
  if (!b) throw new Error(`Broadcast ${broadcastId} not found`)

  // Spend = best-effort: sum of (offerJson.spend if present, else 0). For now
  // Phase 2 we only track send counts — actual marketing spend tracking is
  // wired in the marketing-service when it lands.
  const offer: any = b.offerJson ? safeParse(b.offerJson, {}) : {}
  const spend = typeof offer.spend === "number" ? offer.spend : 0
  const roi = spend > 0 ? Math.round((b.revenueGenerated / spend) * 100) / 100 : 0

  return {
    broadcastId: b.id,
    festivalName: b.festivalName,
    campaignName: b.campaignName,
    targetCount: b.targetCount,
    sendCount: b.sendCount,
    deliveredCount: b.deliveredCount,
    readCount: b.readCount,
    clickCount: b.clickCount,
    orderCount: b.orderCount,
    revenueGenerated: b.revenueGenerated,
    status: b.status,
    roi,
  }
}

// ─── getUpcomingFestivals ──────────────────────────────────────────────────────

export async function getUpcomingFestivals(
  tenantId: string,
): Promise<UpcomingFestival[]> {
  const now = new Date()
  const horizon = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000)

  // Walk the next 30 days, return festivals that fall in the window.
  const out: UpcomingFestival[] = []
  const seen = new Set<string>()
  const cursor = new Date(now)
  while (cursor <= horizon) {
    const f = getFestivalForDate(cursor)
    if (f) {
      const key = `${f.name}-${cursor.toISOString().slice(0, 10)}`
      if (!seen.has(key)) {
        seen.add(key)
        const daysAway = Math.ceil(
          (cursor.getTime() - now.getTime()) / (24 * 60 * 60 * 1000),
        )
        out.push({
          name: f.name,
          nameHi: f.nameHi,
          date: new Date(cursor),
          daysAway,
          suggestedCampaigns: suggestCampaignsFor(f),
        })
      }
    }
    cursor.setDate(cursor.getDate() + 1)
  }

  // If nothing landed in the window, surface the next festival from the static
  // list (so the dashboard always has at least one suggestion).
  if (out.length === 0) {
    const next = findNextStaticFestival(now)
    if (next) {
      out.push({
        name: next.festival.name,
        nameHi: next.festival.nameHi,
        date: next.date,
        daysAway: next.daysAway,
        suggestedCampaigns: suggestCampaignsFor(next.festival),
      })
    }
  }

  return out
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function parseSegment(segment: TargetSegment | string): string {
  return String(segment)
}

function buildDefaultMessage(b: {
  festivalName: string
  campaignName: string
  offerJson: string | null
}): string {
  let offerLine = ""
  if (b.offerJson) {
    const o = safeParse(b.offerJson, {})
    if (o?.discountPct) offerLine = ` Flat ${o.discountPct}% off on selected items.`
    else if (o?.upTo) offerLine = ` Up to ${o.upTo} off on TVs, ACs, mobiles.`
  }
  return `${b.festivalName} special at our store! ${b.campaignName}.${offerLine} Visit us today — offer valid while stocks last.`
}

function suggestCampaignsFor(f: Festival): string[] {
  // Map the kirana demand signals → electronics campaign suggestions.
  const s = f.demandSignals.join(" ").toLowerCase()
  const campaigns: string[] = []
  if (s.includes("sweet") || s.includes("dry fruit") || s.includes("chocolate")) {
    campaigns.push("Gift a Smart Home appliance — special price on microwave + air fryer bundles.")
  }
  if (s.includes("decoration") || s.includes("candle") || s.includes("diya")) {
    campaigns.push("Brighten your home — Diwali offer on LED TVs + smart lighting combos.")
  }
  if (s.includes("gift")) {
    campaigns.push("Festival gifting — phone + accessory bundles at festive prices.")
  }
  if (s.includes("party") || s.includes("snack") || s.includes("cold drink")) {
    campaigns.push("Big-screen sports season — soundbar + 55-inch TV bundle offer.")
  }
  // Generic fallback.
  if (campaigns.length === 0) {
    campaigns.push(`Festive offer — up to 15% off on selected electronics for ${f.name}.`)
  }
  return campaigns
}

function findNextStaticFestival(from: Date): { festival: Festival; date: Date; daysAway: number } | null {
  // Find the next festival from the static list. Use the year of `from`.
  const candidates = FESTIVALS.map((f) => {
    const [mm, dd] = f.date.split("-").map(Number)
    const date = new Date(from.getFullYear(), mm - 1, dd)
    if (date < from) date.setFullYear(date.getFullYear() + 1)
    const daysAway = Math.ceil((date.getTime() - from.getTime()) / (24 * 60 * 60 * 1000))
    return { festival: f, date, daysAway }
  })
  candidates.sort((a, b) => a.daysAway - b.daysAway)
  return candidates[0] ?? null
}

function safeParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}
