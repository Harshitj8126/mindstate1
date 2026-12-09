// online-order-service.ts — Online order intake from multiple channels (Phase 3).
//
// Electronics ERP Phase 3.
//
// Electronics retailers in India sell on many channels simultaneously:
//   - Amazon India, Flipkart (marketplaces)
//   - ONDC (open network)
//   - Their own website (Shopify / WooCommerce / custom)
//   - ASSET (MindStack's consumer app — click & collect)
//
// This service pulls orders from each channel into a single unified
// ElecOnlineOrder table, then drives them through the standard fulfillment
// lifecycle:
//   new → accepted → packed → shipped → delivered
//                  ↘ cancelled
//
// IMPORTANT: this is the intake + fulfillment layer only. It does NOT create
// ElecSale or UniversalInvoice records (that happens in a separate "convert
// to invoice" step owned by another agent — keeps this module lightweight
// and avoids cross-agent coupling).
//
// Mock behaviour:
//   - pullFromAmazon / pullFromFlipkart / pullFromOndc / pullFromOwnWebsite
//     return canned sample orders. Each call is IDEMPOTENT: if an order with
//     the same channelOrderId already exists, it's skipped (and not included
//     in the returned array). This mirrors real channel polling — you'd only
//     ingest NEW orders each poll.
//   - pullFromAsset looks up ElecAssetOrder rows with status='placed' and no
//     linked ElecOnlineOrder yet, then creates a linked ElecOnlineOrder for
//     each, marks the asset order's onlineOrderId, and returns the new
//     ElecOnlineOrders.
//   - Channel API calls are mocked (no real network calls). channelApiResponse
//     stores the (mock) raw payload for debugging.

import { db } from "../db"

// ─── Types ────────────────────────────────────────────────────────────────────

export type OnlineOrderChannel =
  | "amazon"
  | "flipkart"
  | "ondc"
  | "own_website"
  | "asset"
  | "instagram"
  | "tata_neu"
  | "jiomart"

export interface OnlineOrderItem {
  productName: string
  productId?: string | null
  qty: number
  unitPrice: number
  lineTotal: number
}

export interface OnlineOrderListFilter {
  channel?: string
  status?: string
  dateRange?: { from?: Date; to?: Date }
  page: number
  pageSize: number
}

export interface PackInput {
  trackingNumber: string
  trackingCarrier: string
}

export interface ChannelStats {
  channel: string
  total: number
  new: number
  accepted: number
  packed: number
  shipped: number
  delivered: number
  cancelled: number
  revenue: number
}

export interface OnlineOrderStatsResult {
  byChannel: ChannelStats[]
  totals: {
    total: number
    new: number
    accepted: number
    packed: number
    shipped: number
    delivered: number
    cancelled: number
    revenue: number
    conversionRate: number
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

// Builds the ElecOnlineOrder create payload from a sample order definition.
// Computes subtotalProducts, subtotalDiscount, totalTaxable, IGST (intra-state
// simplified to 0 for mock), grandTotal = subtotal - discount + shipping.
function buildOrderCreateData(
  tenantId: string,
  channel: string,
  channelOrderId: string,
  customer: { name: string; phone: string; email?: string | null; address: string; city?: string | null; state?: string | null; pincode?: string | null },
  items: OnlineOrderItem[],
  opts: {
    paymentMethod?: string
    shippingCharges?: number
    placedAt?: Date
  } = {}
) {
  const subtotalProducts = items.reduce((s, i) => s + i.lineTotal, 0)
  const subtotalDiscount = 0 // mock
  const shippingCharges = opts.shippingCharges ?? 0
  const totalTaxable = subtotalProducts - subtotalDiscount
  // Mock: no GST breakdown for marketplace orders (the channel handles GST);
  // intra-state = 0 for simplicity.
  const cgstAmount = 0
  const sgstAmount = 0
  const igstAmount = 0
  const grandTotal = totalTaxable + shippingCharges + cgstAmount + sgstAmount + igstAmount

  return {
    tenantId,
    channel,
    channelOrderId,
    customerName: customer.name,
    customerPhone: customer.phone,
    customerEmail: customer.email || null,
    customerAddress: customer.address,
    customerCity: customer.city || null,
    customerState: customer.state || null,
    customerPincode: customer.pincode || null,
    itemsJson: JSON.stringify(items),
    subtotalProducts,
    subtotalDiscount,
    shippingCharges,
    totalTaxable,
    cgstAmount,
    sgstAmount,
    igstAmount,
    grandTotal,
    paymentMethod: opts.paymentMethod || "prepaid",
    paymentStatus: "paid",
    paidAmount: grandTotal,
    fulfillmentMode: "ship",
    fulfillmentStatus: "new",
    channelApiResponse: JSON.stringify({ source: "mock", channelOrderId }),
    placedAt: opts.placedAt || new Date(Date.now() - 24 * 60 * 60 * 1000),
  }
}

// Find existing order by (tenantId, channel, channelOrderId) composite unique.
async function findExistingByChannelOrderId(
  tenantId: string,
  channel: string,
  channelOrderId: string
) {
  return db.elecOnlineOrder.findUnique({
    where: { tenantId_channel_channelOrderId: { tenantId, channel, channelOrderId } },
    select: { id: true },
  })
}

// ─── pullFromAmazon ───────────────────────────────────────────────────────────
// MOCK: returns up to 3 sample Amazon orders (skips duplicates).

export async function pullFromAmazon(tenantId: string) {
  const samples: Array<{
    channelOrderId: string
    customer: { name: string; phone: string; email: string | null; address: string; city: string | null; state: string | null; pincode: string | null }
    items: OnlineOrderItem[]
  }> = [
    {
      channelOrderId: "AMZ-1",
      customer: {
        name: "Rahul Sharma",
        phone: "9876543210",
        email: "rahul.s@example.com",
        address: "12 MG Road, Indiranagar",
        city: "Bengaluru",
        state: "Karnataka",
        pincode: "560038",
      },
      items: [
        { productName: "Samsung 1.5T 5★ Inverter AC", qty: 1, unitPrice: 52000, lineTotal: 52000 },
      ],
    },
    {
      channelOrderId: "AMZ-2",
      customer: {
        name: "Priya Iyer",
        phone: "9820011223",
        email: "priya.iyer@example.com",
        address: "45 Anna Salai, T Nagar",
        city: "Chennai",
        state: "Tamil Nadu",
        pincode: "600017",
      },
      items: [
        { productName: "LG 7kg Front Load Washing Machine", qty: 1, unitPrice: 38000, lineTotal: 38000 },
        { productName: "Voltas 1.5T AC", qty: 1, unitPrice: 35000, lineTotal: 35000 },
      ],
    },
    {
      channelOrderId: "AMZ-3",
      customer: {
        name: "Imran Khan",
        phone: "9700044556",
        email: "imran.k@example.com",
        address: "78 Banjara Hills Road 12",
        city: "Hyderabad",
        state: "Telangana",
        pincode: "500034",
      },
      items: [
        { productName: "Sony Bravia 55\" 4K TV", qty: 1, unitPrice: 62000, lineTotal: 62000 },
      ],
    },
  ]

  const created = []
  for (const s of samples) {
    const existing = await findExistingByChannelOrderId(tenantId, "amazon", s.channelOrderId)
    if (existing) continue
    const order = await db.elecOnlineOrder.create({
      data: buildOrderCreateData(tenantId, "amazon", s.channelOrderId, s.customer, s.items, {
        shippingCharges: 0,
      }),
    })
    created.push(order)
  }
  return created
}

// ─── pullFromFlipkart ──────────────────────────────────────────────────────────
// MOCK: 2 sample Flipkart orders (skips duplicates).

export async function pullFromFlipkart(tenantId: string) {
  const samples = [
    {
      channelOrderId: "FK-1",
      customer: {
        name: "Anita Desai",
        phone: "9830011224",
        email: "anita.d@example.com",
        address: "23 Park Street",
        city: "Kolkata",
        state: "West Bengal",
        pincode: "700016",
      },
      items: [
        { productName: "Whirlpool 290L Double Door Fridge", qty: 1, unitPrice: 28000, lineTotal: 28000 },
      ],
    },
    {
      channelOrderId: "FK-2",
      customer: {
        name: "Vikram Reddy",
        phone: "9840055667",
        email: "vikram.r@example.com",
        address: "56 Jubilee Hills",
        city: "Hyderabad",
        state: "Telangana",
        pincode: "500033",
      },
      items: [
        { productName: "Bosch Dishwasher 12 Settings", qty: 1, unitPrice: 45000, lineTotal: 45000 },
      ],
    },
  ]

  const created = []
  for (const s of samples) {
    const existing = await findExistingByChannelOrderId(tenantId, "flipkart", s.channelOrderId)
    if (existing) continue
    const order = await db.elecOnlineOrder.create({
      data: buildOrderCreateData(tenantId, "flipkart", s.channelOrderId, s.customer, s.items, {
        shippingCharges: 50,
      }),
    })
    created.push(order)
  }
  return created
}

// ─── pullFromOndc ──────────────────────────────────────────────────────────────
// MOCK: 1 sample ONDC order.

export async function pullFromOndc(tenantId: string) {
  const sample = {
    channelOrderId: "ONDC-1",
    customer: {
      name: "Suresh Patel",
      phone: "9825612340",
      email: "suresh.p@example.com",
      address: "89 Satellite Road, Bodakdev",
      city: "Ahmedabad",
      state: "Gujarat",
      pincode: "380054",
    },
    items: [
      { productName: "Blue Star Water Purifier 8L", qty: 1, unitPrice: 16500, lineTotal: 16500 },
    ],
  }

  const existing = await findExistingByChannelOrderId(tenantId, "ondc", sample.channelOrderId)
  if (existing) return []
  const order = await db.elecOnlineOrder.create({
    data: buildOrderCreateData(tenantId, "ondc", sample.channelOrderId, sample.customer, sample.items, {
      shippingCharges: 0,
    }),
  })
  return [order]
}

// ─── pullFromOwnWebsite ────────────────────────────────────────────────────────
// MOCK: 2 sample own-website orders.

export async function pullFromOwnWebsite(tenantId: string) {
  const samples = [
    {
      channelOrderId: "WEB-1",
      customer: {
        name: "Meera Joshi",
        phone: "9870012345",
        email: "meera.j@example.com",
        address: "12 FC Road, Shivajinagar",
        city: "Pune",
        state: "Maharashtra",
        pincode: "411005",
      },
      items: [
        { productName: "Panasonic 1.5T AC", qty: 1, unitPrice: 41000, lineTotal: 41000 },
        ],
    },
    {
      channelOrderId: "WEB-2",
      customer: {
        name: "Arjun Nair",
        phone: "9847012346",
        email: "arjun.n@example.com",
        address: "34 Marine Drive",
        city: "Kochi",
        state: "Kerala",
        pincode: "682031",
      },
      items: [
        { productName: "Daikin 1.8T Inverter AC", qty: 1, unitPrice: 58000, lineTotal: 58000 },
        { productName: "Havells Ceiling Fan 1200mm", qty: 2, unitPrice: 1900, lineTotal: 3800 },
      ],
    },
  ]

  const created = []
  for (const s of samples) {
    const existing = await findExistingByChannelOrderId(tenantId, "own_website", s.channelOrderId)
    if (existing) continue
    const order = await db.elecOnlineOrder.create({
      data: buildOrderCreateData(tenantId, "own_website", s.channelOrderId, s.customer, s.items, {
        shippingCharges: 100,
      }),
    })
    created.push(order)
  }
  return created
}

// ─── pullFromAsset ─────────────────────────────────────────────────────────────
// Looks up ElecAssetOrder rows with status='placed' and no linked
// ElecOnlineOrder (onlineOrderId is null). For each, creates an
// ElecOnlineOrder with channel='asset', copies customer + items + total, and
// links the asset order's onlineOrderId back to the new online order.

export async function pullFromAsset(tenantId: string) {
  const pendingAssetOrders = await db.elecAssetOrder.findMany({
    where: { tenantId, status: "placed", onlineOrderId: null },
    orderBy: { placedAt: "asc" },
  })

  const created = []
  for (const ao of pendingAssetOrders) {
    let items: OnlineOrderItem[] = []
    try {
      items = JSON.parse(ao.itemsJson || "[]")
    } catch {
      items = [{ productName: "Asset order items", qty: 1, unitPrice: ao.totalAmount, lineTotal: ao.totalAmount }]
    }

    // Use the asset order's id as the channelOrderId for uniqueness.
    const channelOrderId = `ASSET-${ao.id.slice(-8).toUpperCase()}`
    // Skip if somehow a linked online order already exists (shouldn't, since
    // we filtered onlineOrderId = null, but defensive).
    const existing = await findExistingByChannelOrderId(tenantId, "asset", channelOrderId)
    if (existing) continue

    const onlineOrder = await db.elecOnlineOrder.create({
      data: {
        tenantId,
        channel: "asset",
        channelOrderId,
        customerName: ao.customerName,
        customerPhone: ao.customerPhone,
        customerEmail: ao.customerEmail,
        customerAddress: ao.customerAddress || "Pickup at store",
        customerPincode: ao.customerPincode,
        itemsJson: ao.itemsJson || "[]",
        subtotalProducts: ao.totalAmount,
        subtotalDiscount: 0,
        shippingCharges: 0,
        totalTaxable: ao.totalAmount,
        cgstAmount: 0,
        sgstAmount: 0,
        igstAmount: 0,
        grandTotal: ao.totalAmount,
        paymentMethod: ao.paymentMethod || "upi",
        paymentStatus: ao.paymentStatus || "pending",
        paidAmount: ao.totalAmount,
        fulfillmentMode: ao.fulfillmentMode || "click_collect",
        fulfillmentStatus: "new",
        channelApiResponse: JSON.stringify({ source: "asset", assetOrderId: ao.id }),
        placedAt: ao.placedAt,
      },
    })

    // Link the asset order back to the online order.
    await db.elecAssetOrder.update({
      where: { id: ao.id },
      data: { onlineOrderId: onlineOrder.id },
    })

    created.push(onlineOrder)
  }
  return created
}

// ─── acceptOrder ──────────────────────────────────────────────────────────────

export async function acceptOrder(tenantId: string, onlineOrderId: string) {
  const order = await db.elecOnlineOrder.findFirst({
    where: { id: onlineOrderId, tenantId },
  })
  if (!order) throw new Error("Online order not found")
  if (order.fulfillmentStatus !== "new") {
    throw new Error(`Order cannot be accepted (current status: ${order.fulfillmentStatus})`)
  }
  return db.elecOnlineOrder.update({
    where: { id: order.id },
    data: {
      fulfillmentStatus: "accepted",
      acceptedAt: new Date(),
    },
  })
}

// ─── markPacked ────────────────────────────────────────────────────────────────

export async function markPacked(
  tenantId: string,
  onlineOrderId: string,
  input: PackInput
) {
  const order = await db.elecOnlineOrder.findFirst({
    where: { id: onlineOrderId, tenantId },
  })
  if (!order) throw new Error("Online order not found")
  if (order.fulfillmentStatus !== "accepted") {
    throw new Error(`Order must be accepted before packing (current: ${order.fulfillmentStatus})`)
  }
  if (!input.trackingNumber || !input.trackingCarrier) {
    throw new Error("trackingNumber and trackingCarrier are required to pack")
  }
  return db.elecOnlineOrder.update({
    where: { id: order.id },
    data: {
      fulfillmentStatus: "packed",
      packedAt: new Date(),
      trackingNumber: input.trackingNumber,
      trackingCarrier: input.trackingCarrier,
    },
  })
}

// ─── markShipped ───────────────────────────────────────────────────────────────

export async function markShipped(tenantId: string, onlineOrderId: string) {
  const order = await db.elecOnlineOrder.findFirst({
    where: { id: onlineOrderId, tenantId },
  })
  if (!order) throw new Error("Online order not found")
  if (order.fulfillmentStatus !== "packed") {
    throw new Error(`Order must be packed before shipping (current: ${order.fulfillmentStatus})`)
  }
  return db.elecOnlineOrder.update({
    where: { id: order.id },
    data: {
      fulfillmentStatus: "shipped",
      shippedAt: new Date(),
    },
  })
}

// ─── markDelivered ─────────────────────────────────────────────────────────────

export async function markDelivered(tenantId: string, onlineOrderId: string) {
  const order = await db.elecOnlineOrder.findFirst({
    where: { id: onlineOrderId, tenantId },
  })
  if (!order) throw new Error("Online order not found")
  if (order.fulfillmentStatus !== "shipped") {
    throw new Error(`Order must be shipped before delivery (current: ${order.fulfillmentStatus})`)
  }
  return db.elecOnlineOrder.update({
    where: { id: order.id },
    data: {
      fulfillmentStatus: "delivered",
      deliveredAt: new Date(),
    },
  })
}

// ─── cancelOrder ───────────────────────────────────────────────────────────────

export async function cancelOrder(tenantId: string, onlineOrderId: string, reason: string) {
  const order = await db.elecOnlineOrder.findFirst({
    where: { id: onlineOrderId, tenantId },
  })
  if (!order) throw new Error("Online order not found")
  if (order.fulfillmentStatus === "delivered" || order.fulfillmentStatus === "cancelled") {
    throw new Error(`Cannot cancel order in status '${order.fulfillmentStatus}'`)
  }
  return db.elecOnlineOrder.update({
    where: { id: order.id },
    data: {
      fulfillmentStatus: "cancelled",
      notes: reason,
    },
  })
}

// ─── getOnlineOrders ───────────────────────────────────────────────────────────

export async function getOnlineOrders(tenantId: string, filter: OnlineOrderListFilter) {
  const where: Record<string, unknown> = { tenantId }
  if (filter.channel) where.channel = filter.channel
  if (filter.status) where.fulfillmentStatus = filter.status
  if (filter.dateRange) {
    const dr: Record<string, Date> = {}
    if (filter.dateRange.from) dr.gte = filter.dateRange.from
    if (filter.dateRange.to) dr.lte = filter.dateRange.to
    if (Object.keys(dr).length) where.placedAt = dr
  }

  const [items, total] = await Promise.all([
    db.elecOnlineOrder.findMany({
      where,
      orderBy: { placedAt: "desc" },
      skip: (filter.page - 1) * filter.pageSize,
      take: filter.pageSize,
    }),
    db.elecOnlineOrder.count({ where }),
  ])

  return {
    items,
    total,
    page: filter.page,
    pageSize: filter.pageSize,
    totalPages: Math.ceil(total / filter.pageSize),
  }
}

// ─── getOnlineOrderById ────────────────────────────────────────────────────────

export async function getOnlineOrderById(tenantId: string, id: string) {
  return db.elecOnlineOrder.findFirst({
    where: { id, tenantId },
    include: {
      assetOrders: true,
      sale: { select: { id: true, invoiceNumber: true } },
    },
  })
}

// ─── getOnlineOrderStats ──────────────────────────────────────────────────────
// Aggregates by channel: total/new/accepted/packed/shipped/delivered/cancelled
// counts + revenue (sum of grandTotal where status='delivered'). Returns
// per-channel rows + a totals row (with conversionRate = delivered/total).

export async function getOnlineOrderStats(
  tenantId: string,
  dateRange?: { from?: Date; to?: Date }
): Promise<OnlineOrderStatsResult> {
  const where: Record<string, unknown> = { tenantId }
  if (dateRange) {
    const dr: Record<string, Date> = {}
    if (dateRange.from) dr.gte = dateRange.from
    if (dateRange.to) dr.lte = dateRange.to
    if (Object.keys(dr).length) where.placedAt = dr
  }

  // Fetch all orders in the range (group-by-channel + count-by-status would be
  // ideal with Prisma groupBy, but we also need revenue sums — easier to do in
  // memory given the order volume is small for an MSME).
  const orders = await db.elecOnlineOrder.findMany({
    where,
    select: {
      channel: true,
      fulfillmentStatus: true,
      grandTotal: true,
    },
  })

  const channelMap = new Map<string, ChannelStats>()
  const totals = {
    total: 0,
    new: 0,
    accepted: 0,
    packed: 0,
    shipped: 0,
    delivered: 0,
    cancelled: 0,
    revenue: 0,
    conversionRate: 0,
  }

  const ensureChannel = (channel: string): ChannelStats => {
    let cs = channelMap.get(channel)
    if (!cs) {
      cs = {
        channel,
        total: 0,
        new: 0,
        accepted: 0,
        packed: 0,
        shipped: 0,
        delivered: 0,
        cancelled: 0,
        revenue: 0,
      }
      channelMap.set(channel, cs)
    }
    return cs
  }

  for (const o of orders) {
    const cs = ensureChannel(o.channel)
    cs.total += 1
    totals.total += 1
    switch (o.fulfillmentStatus) {
      case "new":
        cs.new += 1; totals.new += 1; break
      case "accepted":
        cs.accepted += 1; totals.accepted += 1; break
      case "packed":
        cs.packed += 1; totals.packed += 1; break
      case "shipped":
        cs.shipped += 1; totals.shipped += 1; break
      case "delivered":
        cs.delivered += 1; totals.delivered += 1
        cs.revenue += o.grandTotal
        totals.revenue += o.grandTotal
        break
      case "cancelled":
        cs.cancelled += 1; totals.cancelled += 1; break
    }
  }

  totals.conversionRate = totals.total > 0 ? totals.delivered / totals.total : 0

  const byChannel = Array.from(channelMap.values()).map((cs) => ({
    ...cs,
    revenue: Math.round(cs.revenue * 100) / 100,
  }))

  return {
    byChannel,
    totals: {
      ...totals,
      revenue: Math.round(totals.revenue * 100) / 100,
    },
  }
}
