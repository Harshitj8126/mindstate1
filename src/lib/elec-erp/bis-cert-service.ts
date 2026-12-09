// bis-cert-service.ts — BIS CRS certificate tracking for electronics products.
//
// Electronics ERP Phase 3.
//
// BIS (Bureau of Indian Standards) CRS (Compulsory Registration Scheme) certs
// are mandatory for 80+ electronics product categories sold in India (mobiles,
// chargers, batteries, power banks, laptops, LED lights, microwave ovens, etc).
//
// This service tracks per-product BIS cert validity + lets the owner:
//   - addCert: register a cert (certNumber is @unique globally).
//   - listCerts: paginated listing with filters (productId, brand, date range).
//   - checkExpiry: certs whose certValidUntil is in the next N days (and not
//     yet expired) — does NOT auto-send alerts (the dashboard can decide).
//   - sendExpiryAlert: MOCK — sends WhatsApp/email to the owner + stamps the
//     expiryAlertSentAt (or the 90/30-day-specific timestamps).
//
// Mock behaviors:
//   - sendExpiryAlert does NOT call whatsapp-service; it just records the
//     alert send + returns a mock send result. The dashboard simulates the
//     WhatsApp/email send for test convenience.
//
// Schema (DO NOT MODIFY):
//   ElecBisCert: id, tenantId, productId?, productBrand?, productModel?,
//     certNumber @unique, certStandard?, certIssuedAt?, certValidUntil?,
//     certDocumentUrl?, certifyingLabName?, expiryAlertSentAt?,
//     expiryAlert90SentAt?, expiryAlert30SentAt?, notes?, createdAt, updatedAt

import { db } from "../db"

// ─── Types ────────────────────────────────────────────────────────────────────

export interface AddCertInput {
  productId?: string
  productBrand?: string
  productModel?: string
  certNumber: string
  certStandard?: string
  certIssuedAt?: Date
  certValidUntil?: Date
  certDocumentUrl?: string
  certifyingLabName?: string
  notes?: string
}

export interface ListCertsFilter {
  productId?: string
  brand?: string
  validUntilRange?: { from?: Date; to?: Date }
  page: number
  pageSize: number
}

export interface ExpiryCheckResult {
  totalExpiring: number
  certs: Array<{
    id: string
    certNumber: string
    productBrand: string | null
    productModel: string | null
    productId: string | null
    certValidUntil: Date | null
    daysUntilExpiry: number
  }>
}

export interface SendExpiryAlertResult {
  sent: boolean
  channel: "whatsapp"
  certId: string
  daysBefore: number
  sentAt: Date
}

// ─── addCert ───────────────────────────────────────────────────────────────────

export async function addCert(tenantId: string, input: AddCertInput) {
  // certNumber is @unique globally; check for duplicates up-front to give a
  // helpful error message instead of a Prisma unique-constraint violation.
  const existing = await db.elecBisCert.findUnique({
    where: { certNumber: input.certNumber },
    select: { id: true, tenantId: true },
  })
  if (existing) {
    if (existing.tenantId === tenantId) {
      throw new Error(
        `BIS cert with number ${input.certNumber} already exists in your tenant`,
      )
    }
    throw new Error(
      `BIS cert number ${input.certNumber} is already registered (globally unique)`,
    )
  }

  return db.elecBisCert.create({
    data: {
      tenantId,
      productId: input.productId ?? null,
      productBrand: input.productBrand ?? null,
      productModel: input.productModel ?? null,
      certNumber: input.certNumber,
      certStandard: input.certStandard ?? null,
      certIssuedAt: input.certIssuedAt ?? null,
      certValidUntil: input.certValidUntil ?? null,
      certDocumentUrl: input.certDocumentUrl ?? null,
      certifyingLabName: input.certifyingLabName ?? null,
      notes: input.notes ?? null,
    },
  })
}

// ─── listCerts ──────────────────────────────────────────────────────────────────

export async function listCerts(tenantId: string, filter: ListCertsFilter) {
  const where: {
    tenantId: string
    productId?: string
    productBrand?: { contains: string }
    certValidUntil?: { gte?: Date; lte?: Date }
  } = { tenantId }
  if (filter.productId) where.productId = filter.productId
  if (filter.brand) where.productBrand = { contains: filter.brand }
  if (filter.validUntilRange?.from || filter.validUntilRange?.to) {
    where.certValidUntil = {}
    if (filter.validUntilRange.from) where.certValidUntil.gte = filter.validUntilRange.from
    if (filter.validUntilRange.to) where.certValidUntil.lte = filter.validUntilRange.to
  }

  const [certs, total] = await Promise.all([
    db.elecBisCert.findMany({
      where,
      orderBy: { certValidUntil: "asc" },
      skip: (filter.page - 1) * filter.pageSize,
      take: filter.pageSize,
    }),
    db.elecBisCert.count({ where }),
  ])

  return { certs, total, page: filter.page, pageSize: filter.pageSize }
}

// ─── getCertById ───────────────────────────────────────────────────────────────

export async function getCertById(tenantId: string, id: string) {
  return db.elecBisCert.findFirst({
    where: { id, tenantId },
    include: { product: { select: { name: true, brand: true, model: true } } },
  })
}

// ─── checkExpiry ───────────────────────────────────────────────────────────────

export async function checkExpiry(
  tenantId: string,
  daysAhead: number = 90,
): Promise<ExpiryCheckResult> {
  if (daysAhead < 1) daysAhead = 90
  const from = new Date()
  const to = new Date(from.getTime() + daysAhead * 24 * 60 * 60 * 1000)

  const certs = await db.elecBisCert.findMany({
    where: {
      tenantId,
      certValidUntil: { gte: from, lte: to },
    },
    select: {
      id: true, certNumber: true, productBrand: true, productModel: true,
      productId: true, certValidUntil: true,
    },
    orderBy: { certValidUntil: "asc" },
  })

  const nowMs = Date.now()
  return {
    totalExpiring: certs.length,
    certs: certs.map((c) => ({
      ...c,
      daysUntilExpiry: c.certValidUntil
        ? Math.ceil((c.certValidUntil.getTime() - nowMs) / (24 * 60 * 60 * 1000))
        : 0,
    })),
  }
}

// ─── sendExpiryAlert ───────────────────────────────────────────────────────────

export async function sendExpiryAlert(
  tenantId: string,
  certId: string,
  daysBefore: number,
): Promise<SendExpiryAlertResult> {
  const cert = await db.elecBisCert.findFirst({
    where: { id: certId, tenantId },
    select: { id: true, expiryAlertSentAt: true, expiryAlert90SentAt: true, expiryAlert30SentAt: true },
  })
  if (!cert) throw new Error(`BIS cert ${certId} not found`)

  const now = new Date()
  const updateData: {
    expiryAlertSentAt: Date
    expiryAlert90SentAt?: Date
    expiryAlert30SentAt?: Date
  } = { expiryAlertSentAt: now }

  if (daysBefore === 90) updateData.expiryAlert90SentAt = now
  else if (daysBefore === 30) updateData.expiryAlert30SentAt = now

  await db.elecBisCert.update({
    where: { id: certId },
    data: updateData,
  })

  return { sent: true, channel: "whatsapp", certId, daysBefore, sentAt: now }
}

// ─── getCertByProduct ──────────────────────────────────────────────────────────

export async function getCertByProduct(tenantId: string, productId: string) {
  return db.elecBisCert.findFirst({
    where: { productId, tenantId },
    include: { product: { select: { name: true, brand: true, model: true } } },
    orderBy: { certValidUntil: "desc" },
  })
}

// ─── getCertByNumber ───────────────────────────────────────────────────────────

export async function getCertByNumber(tenantId: string, certNumber: string) {
  // certNumber is globally @unique; scope by tenantId for safety.
  return db.elecBisCert.findFirst({
    where: { certNumber, tenantId },
    include: { product: { select: { name: true, brand: true, model: true } } },
  })
}
