// bulk-wa-broadcast-service.ts — Bulk WhatsApp broadcast for electronics
// retailers.
//
// Electronics ERP Phase 3.
//
// Different from the festival-broadcast-service (Phase 2): festival broadcasts
// are TIED to a specific festival date + use AssetPromotion for ROI tracking.
// Bulk WhatsApp broadcasts are general-purpose campaigns (product launches,
// clearance, AMC renewals, exchange drives, festive bursts) — they target a
// customer segment, "send" WhatsApp messages to every phone in the segment,
// then simulate response processing for the funnel (sent → delivered → read →
// clicked → ordered → revenue).
//
// Mock behaviors (per spec — for test convenience):
//   - executeBroadcast does NOT call whatsapp-service.sendMessage per phone.
//     It just records sendCount = targetCount + sets status='sent'. This keeps
//     tests fast + avoids hitting the WhatsApp provider.
//   - processBroadcastResponses simulates 90% delivered, 60% read, 10% clicked,
//     2% ordered. revenueGenerated = orderCount × 1999 (mock avg order value).
//   - cost = sendCount × ₹0.5 (mock per-send cost).
//
// Segment mappings (shared with festival-broadcast-service):
//   - all_buyers: distinct customerPhone from ElecSale where status='sold'
//   - past_buyers_category_X: filter ElecSale by ElecProduct.category=X (X is
//     part after 'past_buyers_category_'). Join through productId.
//   - amc_holders: distinct customerPhone from ElecAmcContract where status='active'
//   - warranty_expiring: distinct customerPhone from ElecSale where
//     warrantyEndDate in next 60 days + extendedWarrantyPurchased=false
//   - exchange_interested: distinct customerPhone from ElecExchange where
//     status in ['requested','valued']
//   - custom_segment: empty list (Phase 3 stored as JSON query; returns count 0).
//
// Schema (DO NOT MODIFY):
//   ElecBulkWaBroadcast: id, tenantId, broadcastName, targetSegment,
//     targetCount, messageTemplate, productIds?, campaignType (default 'general'),
//     scheduledAt, sentAt?, sendCount, deliveredCount, readCount, clickCount,
//     orderCount, revenueGenerated, costIncurred, status (default 'draft'),
//     notes?, createdAt, updatedAt

import { db } from "../db"

// ─── Types ────────────────────────────────────────────────────────────────────

export interface CreateBroadcastInput {
  broadcastName: string
  targetSegment: string
  messageTemplate: string
  productIds?: string[]
  campaignType?: string
  scheduledAt: Date
}

export interface SegmentCustomersResult {
  count: number
  phones: string[]
  sample: string[]
}

export interface BroadcastListFilter {
  campaignType?: string
  status?: string
  dateRange?: { from?: Date; to?: Date }
  page: number
  pageSize: number
}

export interface BroadcastStatsResult {
  broadcastId: string
  broadcastName: string
  targetCount: number
  sent: number
  delivered: number
  read: number
  clicked: number
  ordered: number
  revenue: number
  cost: number
  roi: number
  status: string
}

// ─── Constants ──────────────────────────────────────────────────────────────────

const MOCK_DELIVERED_PCT = 0.90
const MOCK_READ_PCT = 0.60
const MOCK_CLICKED_PCT = 0.10
const MOCK_ORDERED_PCT = 0.02
const MOCK_AVG_ORDER_VALUE = 1999
const MOCK_COST_PER_SEND = 0.50

// ─── createBroadcast ──────────────────────────────────────────────────────────

export async function createBroadcast(tenantId: string, input: CreateBroadcastInput) {
  // status='scheduled' if scheduledAt is in the future, else 'draft'.
  const now = new Date()
  const isFuture = input.scheduledAt.getTime() > now.getTime()

  return db.elecBulkWaBroadcast.create({
    data: {
      tenantId,
      broadcastName: input.broadcastName,
      targetSegment: input.targetSegment,
      targetCount: 0, // populated by executeBroadcast via getSegmentCustomers
      messageTemplate: input.messageTemplate,
      productIds:
        input.productIds && input.productIds.length
          ? JSON.stringify(input.productIds)
          : null,
      campaignType: input.campaignType ?? "general",
      scheduledAt: input.scheduledAt,
      status: isFuture ? "scheduled" : "draft",
    },
  })
}

// ─── getSegmentCustomers ──────────────────────────────────────────────────────

export async function getSegmentCustomers(
  tenantId: string,
  segment: string,
): Promise<SegmentCustomersResult> {
  let phones: string[] = []

  if (segment === "all_buyers") {
    const rows = await db.elecSale.findMany({
      where: { tenantId, status: "sold" },
      select: { customerPhone: true },
      distinct: ["customerPhone"],
    })
    phones = rows.map((r) => r.customerPhone).filter(Boolean)
  } else if (segment.startsWith("past_buyers_category_")) {
    const category = segment.slice("past_buyers_category_".length)
    const rows = await db.elecSale.findMany({
      where: { tenantId, status: "sold", product: { category } },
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
    const to = new Date(from.getTime() + 60 * 24 * 60 * 60 * 1000)
    const rows = await db.elecSale.findMany({
      where: {
        tenantId,
        warrantyEndDate: { gte: from, lte: to },
        extendedWarrantyPurchased: false,
      },
      select: { customerPhone: true },
      distinct: ["customerPhone"],
    })
    phones = rows.map((r) => r.customerPhone).filter(Boolean)
  } else if (segment === "exchange_interested") {
    const rows = await db.elecExchange.findMany({
      where: { tenantId, status: { in: ["requested", "valued"] } },
      select: { customerPhone: true },
      distinct: ["customerPhone"],
    })
    phones = rows.map((r) => r.customerPhone).filter(Boolean)
  } else if (segment === "custom_segment") {
    // Phase 3 stored as JSON query — return count 0 for now.
    phones = []
  }

  return {
    count: phones.length,
    phones,
    sample: phones.slice(0, 10),
  }
}

// ─── executeBroadcast ──────────────────────────────────────────────────────────

export async function executeBroadcast(tenantId: string, broadcastId: string) {
  const broadcast = await db.elecBulkWaBroadcast.findFirst({
    where: { id: broadcastId, tenantId },
  })
  if (!broadcast) throw new Error(`Broadcast ${broadcastId} not found`)

  // Compute target count via getSegmentCustomers.
  const segment = await getSegmentCustomers(tenantId, broadcast.targetSegment)
  const targetCount = segment.count
  const sendCount = targetCount // mock: "send" to every phone in segment

  const updated = await db.elecBulkWaBroadcast.update({
    where: { id: broadcastId },
    data: {
      targetCount,
      sendCount,
      status: "sent",
      sentAt: new Date(),
      costIncurred: Math.round(sendCount * MOCK_COST_PER_SEND * 100) / 100,
    },
  })

  return {
    broadcastId,
    status: "sent",
    targetCount,
    sendCount,
    costIncurred: updated.costIncurred,
  }
}

// ─── processBroadcastResponses ────────────────────────────────────────────────

export async function processBroadcastResponses(tenantId: string, broadcastId: string) {
  const broadcast = await db.elecBulkWaBroadcast.findFirst({
    where: { id: broadcastId, tenantId },
    select: { id: true, sendCount: true },
  })
  if (!broadcast) throw new Error(`Broadcast ${broadcastId} not found`)

  const base = broadcast.sendCount
  const deliveredCount = Math.round(base * MOCK_DELIVERED_PCT)
  const readCount = Math.round(base * MOCK_READ_PCT)
  const clickCount = Math.round(base * MOCK_CLICKED_PCT)
  const orderCount = Math.round(base * MOCK_ORDERED_PCT)
  const revenueGenerated = Math.round(orderCount * MOCK_AVG_ORDER_VALUE)

  const updated = await db.elecBulkWaBroadcast.update({
    where: { id: broadcastId },
    data: {
      deliveredCount,
      readCount,
      clickCount,
      orderCount,
      revenueGenerated,
      status: "completed",
    },
  })

  return {
    broadcastId,
    status: "completed",
    sent: base,
    delivered: deliveredCount,
    read: readCount,
    clicked: clickCount,
    ordered: orderCount,
    revenue: revenueGenerated,
  }
}

// ─── cancelBroadcast ──────────────────────────────────────────────────────────

export async function cancelBroadcast(
  tenantId: string,
  broadcastId: string,
  reason?: string,
) {
  const broadcast = await db.elecBulkWaBroadcast.findFirst({
    where: { id: broadcastId, tenantId },
    select: { id: true, status: true },
  })
  if (!broadcast) throw new Error(`Broadcast ${broadcastId} not found`)

  return db.elecBulkWaBroadcast.update({
    where: { id: broadcastId },
    data: {
      status: "cancelled",
      notes: reason ?? null,
    },
  })
}

// ─── getBroadcastStats ────────────────────────────────────────────────────────

export async function getBroadcastStats(
  tenantId: string,
  broadcastId: string,
): Promise<BroadcastStatsResult> {
  const b = await db.elecBulkWaBroadcast.findFirst({
    where: { id: broadcastId, tenantId },
  })
  if (!b) throw new Error(`Broadcast ${broadcastId} not found`)

  const cost = Math.round(b.sendCount * MOCK_COST_PER_SEND * 100) / 100
  const roi = cost > 0 ? Math.round((b.revenueGenerated / cost) * 100) / 100 : 0

  return {
    broadcastId: b.id,
    broadcastName: b.broadcastName,
    targetCount: b.targetCount,
    sent: b.sendCount,
    delivered: b.deliveredCount,
    read: b.readCount,
    clicked: b.clickCount,
    ordered: b.orderCount,
    revenue: b.revenueGenerated,
    cost,
    roi,
    status: b.status,
  }
}

// ─── getBroadcastById ─────────────────────────────────────────────────────────

export async function getBroadcastById(tenantId: string, id: string) {
  return db.elecBulkWaBroadcast.findFirst({
    where: { id, tenantId },
  })
}

// ─── listBroadcasts ────────────────────────────────────────────────────────────

export async function listBroadcasts(tenantId: string, filter: BroadcastListFilter) {
  const where: {
    tenantId: string
    campaignType?: string
    status?: string
    createdAt?: { gte?: Date; lte?: Date }
  } = { tenantId }
  if (filter.campaignType) where.campaignType = filter.campaignType
  if (filter.status) where.status = filter.status
  if (filter.dateRange?.from || filter.dateRange?.to) {
    where.createdAt = {}
    if (filter.dateRange.from) where.createdAt.gte = filter.dateRange.from
    if (filter.dateRange.to) where.createdAt.lte = filter.dateRange.to
  }

  const [broadcasts, total] = await Promise.all([
    db.elecBulkWaBroadcast.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (filter.page - 1) * filter.pageSize,
      take: filter.pageSize,
    }),
    db.elecBulkWaBroadcast.count({ where }),
  ])

  return { broadcasts, total, page: filter.page, pageSize: filter.pageSize }
}

// ─── getBroadcastHistory ──────────────────────────────────────────────────────

// Alias of listBroadcasts — same impl, just for the /history endpoint.
export async function getBroadcastHistory(
  tenantId: string,
  filter: BroadcastListFilter,
) {
  return listBroadcasts(tenantId, filter)
}
