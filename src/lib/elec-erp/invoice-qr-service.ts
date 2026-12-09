// invoice-qr-service.ts — Invoice QR code generator + public customer web-app
// lookup service (Phase 3).
//
// Electronics ERP Phase 3.
//
// Each electronics sale gets a unique QR code (rendered as a PNG data URL)
// printed on the physical invoice. The customer scans it with their phone to
// open a public web app showing:
//   - Sale details (invoice number, date, product, customer, price)
//   - Brand + model + specs (from ElecProduct)
//   - Warranty card (latest ElecWarrantyCard for this sale)
//   - Service history (all ElecServiceRequest rows for this sale)
//   - Extended warranty offer (eligible if within 30 days of warranty end)
//   - AMC offer (eligible if product category is AC/Refrigerator/Washing
//     Machine/Water Purifier — i.e. categories that benefit from annual
//     service contracts)
//   - Dealer info (tenant business name)
//
// The QR token is a 32-char hex string (crypto.randomBytes(16).toString('hex'))
// — it's the public-facing identifier. The QR payload is a public URL:
//   https://app.mindstack.ai/electronics/inv/{qrToken}
//
// All routes that take a qrToken are PUBLIC (no auth) — anyone with the QR
// can view the digital invoice. We track each scan (count + last timestamp)
// so the dealer can see engagement.

import { db } from "../db"
import crypto from "crypto"
import QRCode from "qrcode"

// ─── Types ────────────────────────────────────────────────────────────────────

export interface InvoiceQrListFilter {
  dateRange?: { from?: Date; to?: Date }
  page: number
  pageSize: number
}

export interface PublicInvoiceQrResponse {
  qr: {
    qrToken: string
    scanCount: number
    lastScannedAt: Date | null
    generatedAt: Date
  }
  sale: {
    id: string
    invoiceNumber: string
    saleDate: Date
    productName: string
    customerName: string
    salePrice: number
    warrantyStartDate: Date
    warrantyEndDate: Date
    serialNumber: string | null
    extendedWarrantyPurchased: boolean
    extendedWarrantyExpiry: Date | null
    extendedWarrantyProvider: string | null
  }
  product: {
    id: string
    brand: string
    model: string | null
    category: string
    specsJson: string | null
  } | null
  warrantyCard: {
    id: string
    brand: string | null
    model: string | null
    serialNumber: string | null
    warrantyStartDate: Date | null
    warrantyEndDate: Date | null
    warrantyMonths: number | null
    terms: string | null
    exclusions: string | null
    inclusions: string | null
    provider: string | null
    imageUrl: string
  } | null
  serviceHistory: Array<{
    id: string
    issueDescription: string
    serviceType: string
    status: string
    priority: string
    createdAt: Date
    scheduledDate: Date | null
    completedDate: Date | null
    totalCost: number | null
    customerRating: number | null
    customerFeedback: string | null
  }>
  extendedWarrantyOffer: {
    eligible: boolean
    price?: number
    months?: number
    daysLeft?: number
  }
  amcOffer: {
    eligible: boolean
    price?: number
    months?: number
  }
  dealer: {
    name: string
  }
}

// ─── generateQrForSale ────────────────────────────────────────────────────────
// Creates an ElecInvoiceQr row for a sale. The sale must exist + belong to the
// tenant. Throws if a QR already exists for the sale (saleId is @unique in the
// schema).

export async function generateQrForSale(tenantId: string, saleId: string) {
  const sale = await db.elecSale.findFirst({
    where: { id: saleId, tenantId },
    select: { id: true, invoiceNumber: true },
  })
  if (!sale) throw new Error("Sale not found")

  // Enforce uniqueness — saleId is @unique, so a duplicate insert will throw
  // P2002. We pre-check for a cleaner error message.
  const existing = await db.elecInvoiceQr.findUnique({
    where: { saleId },
    select: { id: true },
  })
  if (existing) throw new Error("QR code already exists for this sale")

  const qrToken = crypto.randomBytes(16).toString("hex")
  const qrPayload = `https://app.mindstack.ai/electronics/inv/${qrToken}`

  // Render QR PNG → data URL.
  let qrImageUrl: string | null = null
  try {
    qrImageUrl = await QRCode.toDataURL(qrPayload, { width: 256 })
  } catch (err) {
    console.error("[invoice-qr] QR generation failed:", err)
    qrImageUrl = null
  }

  const qr = await db.elecInvoiceQr.create({
    data: {
      tenantId,
      saleId,
      qrPayload,
      qrImageUrl,
      qrToken,
      scanCount: 0,
    },
  })

  return qr
}

// ─── getByToken ───────────────────────────────────────────────────────────────
// PUBLIC (no auth). Looks up a QR by its 32-char token. If found, assembles
// the full customer-facing payload (sale, product, warranty card, service
// history, offers, dealer). Does NOT increment scanCount — that's a separate
// `trackScan` call (so GET-during-render doesn't double-count).

export async function getByToken(qrToken: string): Promise<PublicInvoiceQrResponse | null> {
  const qr = await db.elecInvoiceQr.findUnique({
    where: { qrToken },
    include: {
      sale: {
        include: {
          product: {
            select: {
              id: true,
              brand: true,
              model: true,
              category: true,
              specsJson: true,
            },
          },
          tenant: { select: { name: true } },
        },
      },
    },
  })
  if (!qr) return null

  // Latest warranty card for this sale.
  const warrantyCard = await db.elecWarrantyCard.findFirst({
    where: { saleId: qr.saleId },
    orderBy: { warrantyEndDate: "desc" },
    select: {
      id: true,
      brand: true,
      model: true,
      serialNumber: true,
      warrantyStartDate: true,
      warrantyEndDate: true,
      warrantyMonths: true,
      terms: true,
      exclusions: true,
      inclusions: true,
      provider: true,
      imageUrl: true,
    },
  })

  // Service history (all requests for this sale).
  const serviceHistory = await db.elecServiceRequest.findMany({
    where: { saleId: qr.saleId },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      issueDescription: true,
      serviceType: true,
      status: true,
      priority: true,
      createdAt: true,
      scheduledDate: true,
      completedDate: true,
      totalCost: true,
      customerRating: true,
      customerFeedback: true,
    },
  })

  // Extended warranty offer: eligible if within 30 days of warranty end.
  // Price: estimated at 5% of sale price (rounded to nearest ₹100). Months: 24.
  const now = new Date()
  const warrantyEnd = qr.sale.warrantyEndDate
  const daysLeft = Math.floor((warrantyEnd.getTime() - now.getTime()) / (1000 * 60 * 60 * 24))
  const extEligible =
    !qr.sale.extendedWarrantyPurchased &&
    daysLeft >= -30 &&
    daysLeft <= 30 // 30 days before, 30 days grace after
  const estimatedExtPrice = Math.round((qr.sale.salePrice * 0.05) / 100) * 100

  // AMC offer: only for appliance categories that benefit from annual service
  // contracts.
  const AMC_ELIGIBLE_CATEGORIES = new Set([
    "AC",
    "Refrigerator",
    "WashingMachine",
    "WaterPurifier",
  ])
  const productCategory = qr.sale.product?.category || ""
  const amcEligible = AMC_ELIGIBLE_CATEGORIES.has(productCategory)

  return {
    qr: {
      qrToken: qr.qrToken,
      scanCount: qr.scanCount,
      lastScannedAt: qr.lastScannedAt,
      generatedAt: qr.generatedAt,
    },
    sale: {
      id: qr.sale.id,
      invoiceNumber: qr.sale.invoiceNumber,
      saleDate: qr.sale.saleDate,
      productName: qr.sale.productName,
      customerName: qr.sale.customerName,
      salePrice: qr.sale.salePrice,
      warrantyStartDate: qr.sale.warrantyStartDate,
      warrantyEndDate: qr.sale.warrantyEndDate,
      serialNumber: qr.sale.serialNumber,
      extendedWarrantyPurchased: qr.sale.extendedWarrantyPurchased,
      extendedWarrantyExpiry: qr.sale.extendedWarrantyExpiry,
      extendedWarrantyProvider: qr.sale.extendedWarrantyProvider,
    },
    product: qr.sale.product
      ? {
          id: qr.sale.product.id,
          brand: qr.sale.product.brand,
          model: qr.sale.product.model,
          category: qr.sale.product.category,
          specsJson: qr.sale.product.specsJson,
        }
      : null,
    warrantyCard,
    serviceHistory,
    extendedWarrantyOffer: extEligible
      ? { eligible: true, price: estimatedExtPrice, months: 24, daysLeft }
      : { eligible: false },
    amcOffer: amcEligible ? { eligible: true, price: 3500, months: 12 } : { eligible: false },
    dealer: {
      name: qr.sale.tenant.name,
    },
  }
}

// ─── trackScan ────────────────────────────────────────────────────────────────
// PUBLIC. Increments scanCount + updates lastScannedAt. Called by the public
// customer web-app page on each load (so the dealer can see engagement).

export async function trackScan(qrToken: string) {
  // Use upsert-style atomic increment — if the token doesn't exist, no-op.
  const qr = await db.elecInvoiceQr.findUnique({
    where: { qrToken },
    select: { id: true },
  })
  if (!qr) return null

  const updated = await db.elecInvoiceQr.update({
    where: { id: qr.id },
    data: {
      scanCount: { increment: 1 },
      lastScannedAt: new Date(),
    },
  })
  return updated
}

// ─── listQrs ──────────────────────────────────────────────────────────────────
// Paginated list of QR codes for a tenant (with the sale join so the dashboard
// can show invoice numbers alongside QR tokens).

export async function listQrs(tenantId: string, filter: InvoiceQrListFilter) {
  const where: Record<string, unknown> = { tenantId }
  if (filter.dateRange) {
    const gte: Record<string, Date> = {}
    const lte: Record<string, Date> = {}
    if (filter.dateRange.from) gte.from = filter.dateRange.from
    if (filter.dateRange.to) lte.to = filter.dateRange.to
    where.generatedAt = {
      ...(gte.from ? { gte: filter.dateRange.from } : {}),
      ...(lte.to ? { lte: filter.dateRange.to } : {}),
    }
  }

  const [items, total] = await Promise.all([
    db.elecInvoiceQr.findMany({
      where,
      include: {
        sale: {
          select: {
            id: true,
            invoiceNumber: true,
            productName: true,
            customerName: true,
            saleDate: true,
          },
        },
      },
      orderBy: { generatedAt: "desc" },
      skip: (filter.page - 1) * filter.pageSize,
      take: filter.pageSize,
    }),
    db.elecInvoiceQr.count({ where }),
  ])

  return {
    items,
    total,
    page: filter.page,
    pageSize: filter.pageSize,
    totalPages: Math.ceil(total / filter.pageSize),
  }
}
