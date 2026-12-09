// warranty-card-service.ts — Warranty card upload + structured storage.
//
// Electronics ERP Phase 1.
//
// Customer uploads a photo of the manufacturer's warranty card (or the dealer-
// stamped warranty card) for an electronics purchase. Phase 1 stores the
// image + ocrProcessedAt=null. Phase 2 will wire Z.AI VLM to extract brand,
// model, serial number, warranty start/end, provider, terms, exclusions.
//
// The "killer" lookup is the chatbot/dashboard asking "is my TV still under
// warranty?" by customer phone — which this service answers via
// `getWarrantyStatusByPhone`.

import { db } from "../db"

// ─── Types ────────────────────────────────────────────────────────────────────

export interface WarrantyCardUploadInput {
  saleId?: string | null
  serialId?: string | null
  productId?: string | null
  customerPhone?: string | null
  customerName?: string | null
  imageUrl: string
  uploadedBy?: string | null
}

export interface WarrantyCardFilter {
  saleId?: string
  serialNumber?: string
  customerPhone?: string
  provider?: string
  dateRange?: { from?: Date; to?: Date }
  page: number
  pageSize: number
}

export interface WarrantyStatus {
  isUnderWarranty: boolean
  daysLeft: number
  expiresOn: Date | null
  warrantyProvider: string | null
  extendedWarranty?: {
    isActive: boolean
    expiresOn: Date | null
    provider: string | null
  }
  amcContract?: {
    id: string
    contractNo: string
    expiresOn: Date
    isActive: boolean
  } | null
}

// ─── uploadWarrantyCard ───────────────────────────────────────────────────────

export async function uploadWarrantyCard(
  tenantId: string,
  input: WarrantyCardUploadInput,
) {
  // If saleId provided, pull customer phone + name from the sale.
  let customerPhone = input.customerPhone ?? null
  let customerName = input.customerName ?? null
  let productId = input.productId ?? null

  if (input.saleId) {
    const sale = await db.elecSale.findFirst({
      where: { id: input.saleId, tenantId },
      select: { customerPhone: true, customerName: true, productId: true },
    })
    if (!sale) throw new Error(`Sale ${input.saleId} not found`)
    customerPhone = customerPhone ?? sale.customerPhone
    customerName = customerName ?? sale.customerName
    productId = productId ?? sale.productId
  }

  // serialId has @@unique constraint — guard against double-linking the same serial.
  if (input.serialId) {
    const linked = await db.elecWarrantyCard.findUnique({
      where: { serialId: input.serialId },
      select: { id: true },
    })
    if (linked) {
      throw new Error(`Serial ${input.serialId} already linked to warranty card ${linked.id}`)
    }
  }

  return db.elecWarrantyCard.create({
    data: {
      tenantId,
      saleId: input.saleId ?? null,
      serialId: input.serialId ?? null,
      productId,
      customerPhone,
      customerName,
      imageUrl: input.imageUrl,
      ocrProcessedAt: null, // Phase 1: not yet OCR'd; Phase 2 wires VLM.
      uploadedBy: input.uploadedBy ?? null,
    },
  })
}

// ─── Read accessors ────────────────────────────────────────────────────────────

export async function getWarrantyCardBySale(tenantId: string, saleId: string) {
  return db.elecWarrantyCard.findFirst({
    where: { tenantId, saleId },
    include: {
      sale: { select: { id: true, invoiceNumber: true, saleDate: true } },
      serial: { select: { id: true, serialNumber: true, imei1: true } },
      product: { select: { id: true, name: true, brand: true, model: true } },
    },
  })
}

export async function getWarrantyCardBySerial(tenantId: string, serialNumber: string) {
  const serial = await db.elecSerial.findFirst({
    where: { tenantId, serialNumber },
    select: { id: true },
  })
  if (!serial) return null
  return db.elecWarrantyCard.findFirst({
    where: { tenantId, serialId: serial.id },
    include: {
      sale: { select: { id: true, invoiceNumber: true, saleDate: true } },
      serial: { select: { id: true, serialNumber: true, imei1: true } },
    },
  })
}

export async function getWarrantyCards(
  tenantId: string,
  filter: WarrantyCardFilter,
): Promise<{ cards: any[]; total: number; page: number; pageSize: number }> {
  const where: any = { tenantId }
  if (filter.saleId) where.saleId = filter.saleId
  if (filter.customerPhone) where.customerPhone = filter.customerPhone
  if (filter.provider) where.provider = { contains: filter.provider }
  if (filter.serialNumber) where.serialNumber = { contains: filter.serialNumber }
  if (filter.dateRange) {
    where.createdAt = {}
    if (filter.dateRange.from) where.createdAt.gte = filter.dateRange.from
    if (filter.dateRange.to) where.createdAt.lte = filter.dateRange.to
  }

  const [cards, total] = await Promise.all([
    db.elecWarrantyCard.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (filter.page - 1) * filter.pageSize,
      take: filter.pageSize,
      include: {
        sale: { select: { id: true, invoiceNumber: true, saleDate: true } },
        serial: { select: { id: true, serialNumber: true, imei1: true } },
        product: { select: { id: true, name: true, brand: true, model: true } },
      },
    }),
    db.elecWarrantyCard.count({ where }),
  ])

  return { cards, total, page: filter.page, pageSize: filter.pageSize }
}

// ─── updateWarrantyCardFields ─────────────────────────────────────────────────

export async function updateWarrantyCardFields(
  tenantId: string,
  cardId: string,
  patch: Partial<{
    brand: string
    model: string
    serialNumber: string
    warrantyStartDate: Date
    warrantyEndDate: Date
    warrantyMonths: number
    terms: string
    exclusions: string
    inclusions: string
    provider: string
    ocrRawText: string
    ocrConfidence: number
    ocrProcessedAt: Date
    saleId: string
    productId: string
    serialId: string
  }>,
) {
  const card = await db.elecWarrantyCard.findFirst({
    where: { id: cardId, tenantId },
    select: { id: true },
  })
  if (!card) throw new Error(`Warranty card ${cardId} not found`)

  return db.elecWarrantyCard.update({
    where: { id: cardId },
    data: patch,
  })
}

// ─── linkWarrantyCardToSale ───────────────────────────────────────────────────

export async function linkWarrantyCardToSale(
  tenantId: string,
  cardId: string,
  saleId: string,
) {
  const card = await db.elecWarrantyCard.findFirst({
    where: { id: cardId, tenantId },
    select: { id: true, saleId: true },
  })
  if (!card) throw new Error(`Warranty card ${cardId} not found`)
  if (card.saleId) {
    throw new Error(`Card already linked to sale ${card.saleId}`)
  }

  const sale = await db.elecSale.findFirst({
    where: { id: saleId, tenantId },
    select: { id: true, customerPhone: true, customerName: true, productId: true },
  })
  if (!sale) throw new Error(`Sale ${saleId} not found`)

  return db.elecWarrantyCard.update({
    where: { id: cardId },
    data: {
      saleId,
      customerPhone: card.customerPhone ?? sale.customerPhone,
      customerName: card.customerName ?? sale.customerName,
      productId: card.productId ?? sale.productId,
    },
  })
}

// ─── getWarrantyCard (single by id) ──────────────────────────────────────────

export async function getWarrantyCard(tenantId: string, cardId: string) {
  return db.elecWarrantyCard.findFirst({
    where: { id: cardId, tenantId },
    include: {
      sale: { select: { id: true, invoiceNumber: true, saleDate: true } },
      serial: { select: { id: true, serialNumber: true, imei1: true } },
      product: { select: { id: true, name: true, brand: true, model: true } },
    },
  })
}

// ─── Warranty status computation ─────────────────────────────────────────────

/**
 * Compute today's warranty status for a sale. Pulls the manufacturer warranty
 * (sale.warrantyEndDate), extended warranty (sale.extendedWarrantyExpiry), and
 * AMC contract (sale.amcContractId + ElecAmcContract.contractEndDate).
 *
 * isUnderWarranty is true if ANY of those three is active today.
 */
export async function getWarrantyStatus(
  tenantId: string,
  saleId: string,
): Promise<WarrantyStatus | null> {
  const sale = await db.elecSale.findFirst({
    where: { id: saleId, tenantId },
    select: {
      id: true,
      warrantyEndDate: true,
      extendedWarrantyPurchased: true,
      extendedWarrantyProvider: true,
      extendedWarrantyExpiry: true,
      amcContractId: true,
      product: { select: { id: true, brand: true, name: true } },
    },
  })
  if (!sale) return null

  const now = new Date()
  const manufacturerActive = sale.warrantyEndDate && sale.warrantyEndDate > now
  const manufacturerDaysLeft = sale.warrantyEndDate
    ? Math.ceil((sale.warrantyEndDate.getTime() - now.getTime()) / (24 * 60 * 60 * 1000))
    : 0

  const extendedActive =
    sale.extendedWarrantyPurchased &&
    !!sale.extendedWarrantyExpiry &&
    sale.extendedWarrantyExpiry > now

  let amcContract: WarrantyStatus["amcContract"] = null
  if (sale.amcContractId) {
    const amc = await db.elecAmcContract.findUnique({
      where: { id: sale.amcContractId },
      select: { id: true, contractNo: true, contractEndDate: true, status: true },
    })
    if (amc) {
      amcContract = {
        id: amc.id,
        contractNo: amc.contractNo,
        expiresOn: amc.contractEndDate,
        isActive: amc.status === "active" && amc.contractEndDate > now,
      }
    }
  }

  // Find the latest active expiry across the three layers.
  const expiryCandidates: Date[] = []
  if (manufacturerActive && sale.warrantyEndDate) expiryCandidates.push(sale.warrantyEndDate)
  if (extendedActive && sale.extendedWarrantyExpiry) expiryCandidates.push(sale.extendedWarrantyExpiry)
  if (amcContract?.isActive) expiryCandidates.push(amcContract.expiresOn)
  const latestExpiry = expiryCandidates.length
    ? new Date(Math.max(...expiryCandidates.map((d) => d.getTime())))
    : null

  const daysLeft = latestExpiry
    ? Math.ceil((latestExpiry.getTime() - now.getTime()) / (24 * 60 * 60 * 1000))
    : 0

  return {
    isUnderWarranty: !!manufacturerActive || !!extendedActive || !!amcContract?.isActive,
    daysLeft,
    expiresOn: latestExpiry ?? sale.warrantyEndDate,
    warrantyProvider: sale.product?.brand ?? null,
    extendedWarranty: {
      isActive: !!extendedActive,
      expiresOn: sale.extendedWarrantyExpiry,
      provider: sale.extendedWarrantyProvider ?? null,
    },
    amcContract,
  }
}

export async function getWarrantyStatusByPhone(
  tenantId: string,
  customerPhone: string,
): Promise<WarrantyStatus[]> {
  const sales = await db.elecSale.findMany({
    where: { tenantId, customerPhone },
    select: { id: true },
  })
  const statuses: WarrantyStatus[] = []
  for (const sale of sales) {
    const status = await getWarrantyStatus(tenantId, sale.id)
    if (status) statuses.push(status)
  }
  return statuses
}

export async function getWarrantyStatusBySerial(
  tenantId: string,
  serialNumber: string,
): Promise<WarrantyStatus | null> {
  const serial = await db.elecSerial.findFirst({
    where: { tenantId, serialNumber },
    select: { saleId: true },
  })
  if (!serial || !serial.saleId) return null
  return getWarrantyStatus(tenantId, serial.saleId)
}

export async function getWarrantyStatusByInvoice(
  tenantId: string,
  invoiceNumber: string,
): Promise<WarrantyStatus | null> {
  const sale = await db.elecSale.findFirst({
    where: { tenantId, invoiceNumber },
    select: { id: true },
  })
  if (!sale) return null
  return getWarrantyStatus(tenantId, sale.id)
}
