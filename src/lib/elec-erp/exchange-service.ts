// exchange-service.ts — Buyback / exchange workflow.
//
// Electronics ERP Phase 1.
//
// A customer trades in an old TV/AC/phone for a discount on a new purchase.
// Lifecycle:
//
//   requested → valued → accepted | rejected → exchanged
//                      ↘ expired
//
// The owner appraises the old unit (valuationAmount), sends the customer a
// WhatsApp valuation message, and on acceptance the tradeInDiscount becomes
// the credit applied to the new product purchase.

import { db } from "../db"

// ─── Types ────────────────────────────────────────────────────────────────────

export interface ExchangeInput {
  customerPhone: string
  customerName?: string | null
  oldProductBrand: string
  oldProductModel: string
  oldProductCategory: string
  oldProductAgeYears?: number | null
  oldProductCondition: string // "good" | "fair" | "poor" | "broken"
  oldProductImageUrls?: string[] | null
  oldProductSpecsJson?: string | null
  newProductId?: string | null
}

export interface ExchangeListFilter {
  status?: string
  customerPhone?: string
  dateRange?: { from?: Date; to?: Date }
  page: number
  pageSize: number
}

// ─── createExchange ──────────────────────────────────────────────────────────

export async function createExchange(tenantId: string, input: ExchangeInput) {
  return db.elecExchange.create({
    data: {
      tenantId,
      customerPhone: input.customerPhone,
      customerName: input.customerName ?? null,
      oldProductBrand: input.oldProductBrand,
      oldProductModel: input.oldProductModel,
      oldProductCategory: input.oldProductCategory,
      oldProductAgeYears: input.oldProductAgeYears ?? null,
      oldProductCondition: input.oldProductCondition,
      oldProductImageUrls: input.oldProductImageUrls
        ? JSON.stringify(input.oldProductImageUrls)
        : null,
      oldProductSpecsJson: input.oldProductSpecsJson ?? null,
      newProductId: input.newProductId ?? null,
      status: "requested",
    },
  })
}

// ─── Reads ────────────────────────────────────────────────────────────────────

export async function getExchanges(
  tenantId: string,
  filter: ExchangeListFilter,
): Promise<{ exchanges: any[]; total: number; page: number; pageSize: number }> {
  const where: any = { tenantId }
  if (filter.status) where.status = filter.status
  if (filter.customerPhone) where.customerPhone = filter.customerPhone
  if (filter.dateRange) {
    where.createdAt = {}
    if (filter.dateRange.from) where.createdAt.gte = filter.dateRange.from
    if (filter.dateRange.to) where.createdAt.lte = filter.dateRange.to
  }

  const [exchanges, total] = await Promise.all([
    db.elecExchange.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (filter.page - 1) * filter.pageSize,
      take: filter.pageSize,
      include: {
        newProduct: { select: { id: true, name: true, brand: true, model: true, price: true } },
        sale: { select: { id: true, invoiceNumber: true, saleDate: true } },
      },
    }),
    db.elecExchange.count({ where }),
  ])

  return { exchanges, total, page: filter.page, pageSize: filter.pageSize }
}

export async function getExchange(tenantId: string, exchangeId: string) {
  return db.elecExchange.findFirst({
    where: { id: exchangeId, tenantId },
    include: {
      newProduct: { select: { id: true, name: true, brand: true, model: true, price: true } },
      sale: { select: { id: true, invoiceNumber: true, saleDate: true, customerName: true } },
    },
  })
}

// ─── Lifecycle ────────────────────────────────────────────────────────────────

export async function valueExchange(
  tenantId: string,
  exchangeId: string,
  input: { valuationAmount: number; valuationBy: string; notes?: string },
) {
  const exchange = await db.elecExchange.findFirst({
    where: { id: exchangeId, tenantId },
    select: { id: true, status: true },
  })
  if (!exchange) throw new Error(`Exchange ${exchangeId} not found`)
  if (exchange.status !== "requested") {
    throw new Error(`Cannot value an exchange in ${exchange.status} state`)
  }
  if (input.valuationAmount < 0) {
    throw new Error(`Valuation amount must be ≥ 0`)
  }

  return db.elecExchange.update({
    where: { id: exchangeId },
    data: {
      valuationAmount: input.valuationAmount,
      valuationBy: input.valuationBy,
      valuationAt: new Date(),
      status: "valued",
      notes: input.notes ?? null,
    },
  })
}

export async function acceptExchange(
  tenantId: string,
  exchangeId: string,
  newProductId?: string,
) {
  const exchange = await db.elecExchange.findFirst({
    where: { id: exchangeId, tenantId },
    select: { id: true, status: true, valuationAmount: true, newProductId: true },
  })
  if (!exchange) throw new Error(`Exchange ${exchangeId} not found`)
  if (exchange.status !== "valued") {
    throw new Error(`Cannot accept an exchange in ${exchange.status} state`)
  }
  if (exchange.valuationAmount == null) {
    throw new Error(`Cannot accept an exchange without a valuation`)
  }

  return db.elecExchange.update({
    where: { id: exchangeId },
    data: {
      status: "accepted",
      newProductId: newProductId ?? exchange.newProductId,
      tradeInDiscount: exchange.valuationAmount,
    },
  })
}

export async function rejectExchange(
  tenantId: string,
  exchangeId: string,
  reason: string,
) {
  const exchange = await db.elecExchange.findFirst({
    where: { id: exchangeId, tenantId },
    select: { id: true, status: true },
  })
  if (!exchange) throw new Error(`Exchange ${exchangeId} not found`)
  if (!["requested", "valued"].includes(exchange.status)) {
    throw new Error(`Cannot reject an exchange in ${exchange.status} state`)
  }

  return db.elecExchange.update({
    where: { id: exchangeId },
    data: {
      status: "rejected",
      notes: reason,
    },
  })
}

export async function completeExchange(
  tenantId: string,
  exchangeId: string,
  saleId: string,
) {
  const exchange = await db.elecExchange.findFirst({
    where: { id: exchangeId, tenantId },
    select: { id: true, status: true, tradeInDiscount: true },
  })
  if (!exchange) throw new Error(`Exchange ${exchangeId} not found`)
  if (exchange.status !== "accepted") {
    throw new Error(`Cannot complete an exchange in ${exchange.status} state`)
  }

  const sale = await db.elecSale.findFirst({
    where: { id: saleId, tenantId },
    select: { id: true },
  })
  if (!sale) throw new Error(`Sale ${saleId} not found`)

  return db.$transaction(async (tx) => {
    const updated = await tx.elecExchange.update({
      where: { id: exchangeId },
      data: {
        status: "exchanged",
        newSaleId: saleId,
      },
    })

    await tx.elecSale.update({
      where: { id: saleId },
      data: {
        exchangeCreditApplied: exchange.tradeInDiscount ?? 0,
        exchangeId,
      },
    })

    return updated
  })
}

// ─── expireOldExchanges ──────────────────────────────────────────────────────

export async function expireOldExchanges(
  tenantId: string,
  olderThanDays: number = 7,
): Promise<{ expired: number }> {
  const cutoff = new Date(Date.now() - olderThanDays * 24 * 60 * 60 * 1000)
  const result = await db.elecExchange.updateMany({
    where: {
      tenantId,
      status: { in: ["requested", "valued"] },
      createdAt: { lt: cutoff },
    },
    data: { status: "expired" },
  })
  return { expired: result.count }
}

// ─── getExchangeStats ────────────────────────────────────────────────────────

export async function getExchangeStats(
  tenantId: string,
  dateRange?: { from?: Date; to?: Date },
) {
  const where: any = { tenantId }
  if (dateRange) {
    where.createdAt = {}
    if (dateRange.from) where.createdAt.gte = dateRange.from
    if (dateRange.to) where.createdAt.lte = dateRange.to
  }

  const [requested, valued, accepted, rejected, exchanged, expired, completed] = await Promise.all([
    db.elecExchange.count({ where: { ...where, status: "requested" } }),
    db.elecExchange.count({ where: { ...where, status: "valued" } }),
    db.elecExchange.count({ where: { ...where, status: "accepted" } }),
    db.elecExchange.count({ where: { ...where, status: "rejected" } }),
    db.elecExchange.count({ where: { ...where, status: "exchanged" } }),
    db.elecExchange.count({ where: { ...where, status: "expired" } }),
    db.elecExchange.aggregate({
      where: { ...where, status: "exchanged" },
      _avg: { valuationAmount: true, tradeInDiscount: true },
      _sum: { valuationAmount: true, tradeInDiscount: true },
    }),
  ])

  const totalCreated = requested + valued + accepted + rejected + exchanged + expired
  const conversionRate = totalCreated > 0
    ? Math.round((exchanged / totalCreated) * 1000) / 10
    : 0

  return {
    totalCreated,
    byStatus: { requested, valued, accepted, rejected, exchanged, expired },
    conversionRatePct: conversionRate,
    avgValuation: completed._avg.valuationAmount ?? 0,
    totalValuation: completed._sum.valuationAmount ?? 0,
    avgTradeInDiscount: completed._avg.tradeInDiscount ?? 0,
    totalTradeInDiscount: completed._sum.tradeInDiscount ?? 0,
  }
}
