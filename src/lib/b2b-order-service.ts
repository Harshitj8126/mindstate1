// src/lib/b2b-order-service.ts
//
// ASSET B2B ordering — inter-tenant wholesale orders — Phase 5.
//
// A B2B order is placed by a BUYER tenant (a business registered on MindStack
// with a GSTIN) against a SELLER tenant (another MindStack tenant). The seller
// drafts an order, the buyer accepts (or the seller pre-accepts), goods are
// shipped (optionally via Porter), and an e-invoice is auto-generated against
// the buyer's GSTIN so the buyer can claim input credit.
//
// Payment terms: net_15 / net_30 / net_60 — the seller extends credit; the
// buyer pays within the term window. paymentStatus flows:
//   pending → partial → paid (as recordB2BPayment is called)
//
// GST split:
//   - The buyer's GSTIN state code (first 2 chars) determines place-of-supply.
//   - If buyer's state == seller's state → intra-state → CGST + SGST (50/50)
//   - Else → inter-state → IGST (full)
//
// All money in paise (Int).

import { db } from "@/lib/db"

// ─── Types ───────────────────────────────────────────────────────────────────

export interface B2BOrderItemInput {
  listingId: string
  title: string
  quantity: number
  unitPricePaise: number
  hsn?: string
  gstRate?: number
}

export interface CreateB2BOrderInput {
  sellerTenantId: string
  buyerTenantId: string
  items: B2BOrderItemInput[]
  buyerGstin: string
  deliveryAddress?: any
  paymentTerms?: "net_15" | "net_30" | "net_60"
  notes?: string
  createdBy?: string
}

export interface B2BOrderDetail {
  id: string
  orderNumber: string
  status: string
  paymentStatus: string
  paymentTerms: string
  totalAmountPaise: number
  cgstAmountPaise: number
  sgstAmountPaise: number
  igstAmountPaise: number
  grandTotalPaise: number
  buyerGstin: string
  placeOfSupply: string
  isIntraState: boolean
  dueAt: Date | null
  paidAmountPaise: number
  invoiceId: string | null
  deliveryOrderId: string | null
}

const PAYMENT_TERMS_DAYS: Record<string, number> = {
  net_15: 15,
  net_30: 30,
  net_60: 60,
}

const GSTIN_STATE_CODES: Record<string, string> = {
  "01": "Jammu and Kashmir",
  "02": "Himachal Pradesh",
  "03": "Punjab",
  "04": "Chandigarh",
  "05": "Uttarakhand",
  "06": "Haryana",
  "07": "Delhi",
  "08": "Rajasthan",
  "09": "Uttar Pradesh",
  "10": "Bihar",
  "11": "Sikkim",
  "12": "Arunachal Pradesh",
  "13": "Nagaland",
  "14": "Manipur",
  "15": "Mizoram",
  "16": "Tripura",
  "17": "Meghalaya",
  "18": "Assam",
  "19": "West Bengal",
  "20": "Jharkhand",
  "21": "Odisha",
  "22": "Chhattisgarh",
  "23": "Madhya Pradesh",
  "24": "Gujarat",
  "25": "Daman and Diu",
  "26": "Dadra and Nagar Haveli and Daman and Diu",
  "27": "Maharashtra",
  "28": "Andhra Pradesh (Old)",
  "29": "Karnataka",
  "30": "Goa",
  "31": "Lakshadweep",
  "32": "Kerala",
  "33": "Tamil Nadu",
  "34": "Puducherry",
  "35": "Andaman and Nicobar Islands",
  "36": "Telangana",
  "37": "Andhra Pradesh",
  "38": "Ladakh",
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** Validates an Indian GSTIN: 15 chars, format NNAAAAAXXXXZ#Z. */
function validateGstin(gstin: string): { ok: boolean; stateCode?: string; error?: string } {
  if (!gstin || gstin.length !== 15) {
    return { ok: false, error: "GSTIN must be 15 characters" }
  }
  const stateCode = gstin.slice(0, 2)
  if (!GSTIN_STATE_CODES[stateCode]) {
    return { ok: false, error: `Invalid GSTIN state code: ${stateCode}` }
  }
  const pattern = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/
  if (!pattern.test(gstin)) {
    return { ok: false, error: "GSTIN format invalid" }
  }
  return { ok: true, stateCode }
}

function stateNameFromGstin(gstin: string): string | null {
  const code = gstin.slice(0, 2)
  return GSTIN_STATE_CODES[code] ?? null
}

/** Sequential B2B order number per seller tenant per year. */
async function nextB2BOrderNumber(sellerTenantId: string): Promise<string> {
  const year = new Date().getFullYear()
  const yearStart = new Date(`${year}-01-01T00:00:00Z`)
  const count = await db.b2BOrder.count({
    where: { tenantId: sellerTenantId, placedAt: { gte: yearStart } },
  })
  return `B2B-${year}-${String(count + 1).padStart(4, "0")}`
}

/** Maps a state name → place-of-supply rule (intra vs inter-state). */
function isIntraStateBuyerVsSeller(
  buyerState: string | null,
  sellerState: string | null,
): boolean {
  if (!buyerState || !sellerState) return false
  return buyerState.toLowerCase() === sellerState.toLowerCase()
}

function parseJson<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

// ─── createB2BOrder ──────────────────────────────────────────────────────────
export async function createB2BOrder(
  input: CreateB2BOrderInput,
): Promise<B2BOrderDetail> {
  // Validate buyer GSTIN
  const gstinCheck = validateGstin(input.buyerGstin)
  if (!gstinCheck.ok) {
    throw new Error(`Invalid buyer GSTIN: ${gstinCheck.error}`)
  }
  const buyerState = stateNameFromGstin(input.buyerGstin)

  // Validate seller + buyer tenants exist + are different
  const [seller, buyer] = await Promise.all([
    db.tenant.findUnique({
      where: { id: input.sellerTenantId },
      select: { id: true, state: true, name: true, gstin: true },
    }),
    db.tenant.findUnique({
      where: { id: input.buyerTenantId },
      select: { id: true, state: true, name: true, gstin: true },
    }),
  ])
  if (!seller) throw new Error("Seller tenant not found")
  if (!buyer) throw new Error("Buyer tenant not found")
  if (seller.id === buyer.id) throw new Error("Seller and buyer cannot be the same tenant")
  if (!seller.gstin) throw new Error("Seller tenant has no GSTIN — cannot raise B2B invoice")

  const isIntraState = isIntraStateBuyerVsSeller(buyerState, seller.state ?? null)

  // Compute totals + per-line tax.
  let totalAmountPaise = 0
  let cgstAmountPaise = 0
  let sgstAmountPaise = 0
  let igstAmountPaise = 0
  const itemsJson = input.items.map((it) => {
    const lineTotal = it.unitPricePaise * it.quantity
    totalAmountPaise += lineTotal
    const rate = (it.gstRate ?? 0) / 100
    const taxPaise = Math.round(lineTotal * rate)
    if (isIntraState) {
      cgstAmountPaise += Math.round(taxPaise / 2)
      sgstAmountPaise += taxPaise - Math.round(taxPaise / 2)
    } else {
      igstAmountPaise += taxPaise
    }
    return {
      ...it,
      lineTotalPaise: lineTotal,
      taxPaise,
    }
  })

  const grandTotalPaise = totalAmountPaise + cgstAmountPaise + sgstAmountPaise + igstAmountPaise

  // Determine dueAt based on payment terms.
  const terms = input.paymentTerms ?? "net_30"
  const dueDays = PAYMENT_TERMS_DAYS[terms] ?? 30
  const dueAt = new Date(Date.now() + dueDays * 24 * 60 * 60 * 1000)

  const orderNumber = await nextB2BOrderNumber(input.sellerTenantId)

  const order = await db.b2BOrder.create({
    data: {
      tenantId: input.sellerTenantId,
      buyerTenantId: input.buyerTenantId,
      orderNumber,
      itemsJson: JSON.stringify(itemsJson),
      totalAmountPaise,
      cgstAmountPaise,
      sgstAmountPaise,
      igstAmountPaise,
      grandTotalPaise,
      buyerGstin: input.buyerGstin,
      placeOfSupply: buyerState ?? "",
      isIntraState,
      paymentTerms: terms,
      paymentStatus: "pending",
      paidAmountPaise: 0,
      dueAt,
      status: "draft",
      notes: input.notes ?? null,
      createdBy: input.createdBy ?? null,
    },
  })

  // Auto-generate an e-invoice for the B2B order (NIC IRP mandate ≥ ₹50k).
  let invoiceId: string | null = null
  try {
    invoiceId = await generateB2BInvoice(order.id)
  } catch (e: any) {
    console.warn(`[b2b-order] Auto-invoice generation failed for ${orderNumber}: ${e?.message}`)
  }

  return {
    id: order.id,
    orderNumber: order.orderNumber,
    status: order.status,
    paymentStatus: order.paymentStatus,
    paymentTerms: order.paymentTerms,
    totalAmountPaise: order.totalAmountPaise,
    cgstAmountPaise: order.cgstAmountPaise,
    sgstAmountPaise: order.sgstAmountPaise,
    igstAmountPaise: order.igstAmountPaise,
    grandTotalPaise: order.grandTotalPaise,
    buyerGstin: order.buyerGstin,
    placeOfSupply: order.placeOfSupply,
    isIntraState: order.isIntraState,
    dueAt: order.dueAt,
    paidAmountPaise: order.paidAmountPaise,
    invoiceId,
    deliveryOrderId: order.deliveryOrderId,
  }
}

// ─── listB2BOrders ────────────────────────────────────────────────────────────
export async function listB2BOrders(
  tenantId: string,
  role: "seller" | "buyer",
  filters: { status?: string; paymentStatus?: string } = {},
  pagination: { page: number; pageSize: number },
): Promise<{ items: B2BOrderDetail[]; total: number }> {
  const where: any = role === "seller" ? { tenantId } : { buyerTenantId: tenantId }
  if (filters.status) where.status = filters.status
  if (filters.paymentStatus) where.paymentStatus = filters.paymentStatus
  const [rows, total] = await Promise.all([
    db.b2BOrder.findMany({
      where,
      orderBy: { placedAt: "desc" },
      skip: (pagination.page - 1) * pagination.pageSize,
      take: pagination.pageSize,
    }),
    db.b2BOrder.count({ where }),
  ])
  return {
    items: rows.map(toDetail),
    total,
  }
}

// ─── getB2BOrder ─────────────────────────────────────────────────────────────
export async function getB2BOrder(
  orderId: string,
  tenantId: string,
): Promise<B2BOrderDetail | null> {
  const order = await db.b2BOrder.findUnique({ where: { id: orderId } })
  if (!order) return null
  if (order.tenantId !== tenantId && order.buyerTenantId !== tenantId) return null
  return toDetail(order)
}

// ─── acceptB2BOrder ──────────────────────────────────────────────────────────
export async function acceptB2BOrder(
  tenantId: string,
  orderId: string,
): Promise<B2BOrderDetail> {
  const order = await db.b2BOrder.findUnique({ where: { id: orderId } })
  if (!order) throw new Error("Order not found")
  if (order.buyerTenantId !== tenantId) {
    throw new Error("Only the buyer can accept a B2B order")
  }
  if (order.status !== "draft") {
    throw new Error(`Cannot accept order in status ${order.status}`)
  }
  const updated = await db.b2BOrder.update({
    where: { id: orderId },
    data: { status: "accepted" },
  })
  return toDetail(updated)
}

// ─── shipB2BOrder ────────────────────────────────────────────────────────────
export async function shipB2BOrder(
  tenantId: string,
  orderId: string,
  trackingInfo: { trackingNumber?: string; carrier?: string; trackingUrl?: string } = {},
): Promise<B2BOrderDetail> {
  const order = await db.b2BOrder.findUnique({ where: { id: orderId } })
  if (!order) throw new Error("Order not found")
  if (order.tenantId !== tenantId) {
    throw new Error("Only the seller can ship a B2B order")
  }
  if (order.status !== "accepted") {
    throw new Error(`Cannot ship order in status ${order.status}`)
  }
  // Optionally trigger Porter delivery — if the seller has Porter configured
  // + the delivery address is set, create a DeliveryOrder for the shipment.
  let deliveryOrderId: string | null = order.deliveryOrderId
  if (!deliveryOrderId && trackingInfo.trackingNumber) {
    try {
      const doRow = await db.deliveryOrder.create({
        data: {
          tenantId: order.tenantId,
          orderInvoiceNumber: order.orderNumber,
          status: "created",
          pickupLat: 0,
          pickupLng: 0,
          pickupAddress: "Seller warehouse",
          dropLat: 0,
          dropLng: 0,
          dropAddress: trackingInfo.trackingNumber,
          isMarketplaceOrder: false,
        },
      })
      deliveryOrderId = doRow.id
      console.log(`[b2b-order] Porter delivery stub: B2B ${order.orderNumber} → DeliveryOrder ${doRow.id}`)
    } catch (e: any) {
      console.warn(`[b2b-order] Porter delivery trigger failed for ${order.orderNumber}: ${e?.message}`)
    }
  }
  const updated = await db.b2BOrder.update({
    where: { id: orderId },
    data: { status: "shipped", deliveryOrderId },
  })
  return toDetail(updated)
}

// ─── recordB2BPayment ─────────────────────────────────────────────────────────
export async function recordB2BPayment(
  orderId: string,
  payment: { amountPaise: number; method: string; reference?: string },
): Promise<B2BOrderDetail> {
  const order = await db.b2BOrder.findUnique({ where: { id: orderId } })
  if (!order) throw new Error("Order not found")
  const newPaid = order.paidAmountPaise + payment.amountPaise
  let paymentStatus = "pending"
  if (newPaid >= order.grandTotalPaise) paymentStatus = "paid"
  else if (newPaid > 0) paymentStatus = "partial"
  const updated = await db.b2BOrder.update({
    where: { id: orderId },
    data: {
      paidAmountPaise: newPaid,
      paidAt: paymentStatus === "paid" ? new Date() : order.paidAt,
      paymentStatus,
    },
  })
  // Record a UniversalPayment ledger row against the linked invoice (if any).
  if (order.invoiceId) {
    await db.universalPayment.create({
      data: {
        tenantId: order.tenantId,
        invoiceId: order.invoiceId,
        amount: payment.amountPaise / 100,
        method: payment.method,
        status: "captured",
        referenceNumber: payment.reference ?? null,
        note: `B2B payment for ${order.orderNumber}`,
      },
    })
  }
  return toDetail(updated)
}

// ─── generateB2BInvoice ──────────────────────────────────────────────────────
// Creates a UniversalInvoice for the B2B order with the buyer's GSTIN +
// attempts to fetch an IRN from the NIC IRP (dev stub returns a mock IRN).
// Returns the invoice ID. Idempotent — if the order already has an invoiceId,
// returns it without regenerating.
export async function generateB2BInvoice(orderId: string): Promise<string> {
  const order = await db.b2BOrder.findUnique({ where: { id: orderId } })
  if (!order) throw new Error("B2B order not found")
  if (order.invoiceId) return order.invoiceId
  const seller = await db.tenant.findUnique({
    where: { id: order.tenantId },
    select: { id: true, name: true, legalName: true, state: true, gstin: true },
  })
  const buyer = await db.tenant.findUnique({
    where: { id: order.buyerTenantId },
    select: { id: true, name: true, legalName: true, state: true, city: true },
  })
  if (!seller || !buyer) throw new Error("Seller or buyer tenant missing")

  const items = parseJson<any[]>(order.itemsJson, [])
  const year = new Date().getFullYear()
  const fy = `${year}-${String(year + 1).slice(-2)}`
  const prefix = `INV/${fy}/`
  const count = await db.universalInvoice.count({
    where: { tenantId: order.tenantId, invoiceNumber: { startsWith: prefix } },
  })
  const invoiceNumber = `${prefix}${String(count + 1).padStart(4, "0")}`

  const invoice = await db.universalInvoice.create({
    data: {
      tenantId: order.tenantId,
      kind: "invoice",
      invoiceNumber,
      customerName: buyer.legalName ?? buyer.name,
      customerGstin: order.buyerGstin,
      customerState: order.placeOfSupply || buyer.state || null,
      status: "sent",
      paymentStatus: "unpaid",
      issuedAt: new Date(),
      dueAt: order.dueAt,
      placeOfSupply: order.placeOfSupply || null,
      isIntraState: order.isIntraState,
      subtotalProducts: order.totalAmountPaise / 100,
      totalTaxable: order.totalAmountPaise / 100,
      cgstAmount: order.cgstAmountPaise / 100,
      sgstAmount: order.sgstAmountPaise / 100,
      igstAmount: order.igstAmountPaise / 100,
      grandTotal: order.grandTotalPaise / 100,
      balanceDue: order.grandTotalPaise / 100,
      notes: order.notes ?? null,
    },
  })

  // Item rows
  await db.universalInvoiceItem.createMany({
    data: items.map((it, idx) => ({
      tenantId: order.tenantId,
      invoiceId: invoice.id,
      itemType: "product",
      referenceId: it.listingId ?? null,
      referenceType: "AssetListing",
      name: it.title ?? "Item",
      hsnOrSac: it.hsn ?? null,
      quantity: it.quantity,
      unit: "pcs",
      unitPrice: (it.unitPricePaise ?? 0) / 100,
      gstRate: it.gstRate ?? 0,
      cgstAmount: order.isIntraState ? (it.taxPaise ?? 0) / 2 / 100 : 0,
      sgstAmount: order.isIntraState ? (it.taxPaise ?? 0) / 2 / 100 : 0,
      igstAmount: order.isIntraState ? 0 : (it.taxPaise ?? 0) / 100,
      taxableAmount: (it.lineTotalPaise ?? it.unitPricePaise * it.quantity) / 100,
      totalAmount: (it.lineTotalPaise ?? it.unitPricePaise * it.quantity) / 100,
      sortOrder: idx,
    })),
  })

  // Auto-generate IRN if e-invoice is required (≥ ₹50,000 + buyer has GSTIN).
  if (order.grandTotalPaise >= 5_00_000 && order.buyerGstin) {
    try {
      const { generateIrn } = await import("./e-invoice-service")
      await generateIrn(invoice.id)
      console.log(`[b2b-order] IRN generated for B2B invoice ${invoiceNumber}`)
    } catch (e: any) {
      console.warn(`[b2b-order] IRN generation failed for ${invoiceNumber}: ${e?.message}`)
    }
  }

  await db.b2BOrder.update({
    where: { id: orderId },
    data: { invoiceId: invoice.id },
  })
  return invoice.id
}

// ─── Mapper ───────────────────────────────────────────────────────────────────
function toDetail(row: any): B2BOrderDetail {
  return {
    id: row.id,
    orderNumber: row.orderNumber,
    status: row.status,
    paymentStatus: row.paymentStatus,
    paymentTerms: row.paymentTerms,
    totalAmountPaise: row.totalAmountPaise,
    cgstAmountPaise: row.cgstAmountPaise,
    sgstAmountPaise: row.sgstAmountPaise,
    igstAmountPaise: row.igstAmountPaise,
    grandTotalPaise: row.grandTotalPaise,
    buyerGstin: row.buyerGstin,
    placeOfSupply: row.placeOfSupply,
    isIntraState: row.isIntraState,
    dueAt: row.dueAt,
    paidAmountPaise: row.paidAmountPaise,
    invoiceId: row.invoiceId,
    deliveryOrderId: row.deliveryOrderId,
  }
}
