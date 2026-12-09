// amc-service.ts — Annual Maintenance Contract lifecycle.
//
// Electronics ERP Phase 1.
//
// An AMC is a paid service contract that covers an electronics product AFTER
// the manufacturer warranty expires. Common in India for ACs, washing
// machines, refrigerators, water purifiers, TVs. Each AMC includes N free
// service visits per year + parts/labour (or only labour) + optional gas
// charging (for ACs).
//
// Contract number is sequential per financial year:
//   AMC/2026-27/0001
//   AMC/2026-27/0002
//
// Lifecycle:
//   active → expired (auto at contractEndDate)
//   active → renewed (when renewedAmc creates a successor)

import { db } from "../db"

// ─── Types ────────────────────────────────────────────────────────────────────

export interface AmcInput {
  saleId?: string | null
  customerName: string
  customerPhone: string
  customerAddress?: string | null
  customerZone?: string | null
  productId?: string | null
  serialId?: string | null
  serialNumber?: string | null
  contractType?: string // "standard" | "comprehensive" | "labour_only" | "parts_only"
  contractPrice: number
  contractStartDate: Date
  contractMonths?: number
  serviceVisitsIncluded?: number
  partsCovered?: string[]
  labourCovered?: boolean
  gasChargingCovered?: boolean
  notes?: string | null
}

export interface AmcListFilter {
  status?: string
  customerPhone?: string
  expiryRange?: { from?: Date; to?: Date }
  page: number
  pageSize: number
}

export interface AmcRenewalInput {
  newPrice?: number
  newMonths?: number
  newStartDate?: Date
}

export interface AmcStatsResult {
  totalActive: number
  totalRevenue: number
  totalExpiring30Days: number
  totalExpiring7Days: number
  totalLapsed: number
}

// ─── createAmcContract ──────────────────────────────────────────────────────────

export async function createAmcContract(tenantId: string, input: AmcInput) {
  const contractMonths = input.contractMonths ?? 12
  const contractStartDate = input.contractStartDate
  const contractEndDate = new Date(contractStartDate)
  contractEndDate.setMonth(contractEndDate.getMonth() + contractMonths)

  const contractNo = await generateContractNo(tenantId, contractStartDate)

  // Validate saleId uniqueness (one AMC per sale).
  if (input.saleId) {
    const existing = await db.elecAmcContract.findUnique({
      where: { saleId: input.saleId },
      select: { id: true, contractNo: true },
    })
    if (existing) {
      throw new Error(`Sale ${input.saleId} already has an AMC contract (${existing.contractNo})`)
    }
  }

  const contract = await db.elecAmcContract.create({
    data: {
      tenantId,
      saleId: input.saleId ?? null,
      customerName: input.customerName,
      customerPhone: input.customerPhone,
      customerAddress: input.customerAddress ?? null,
      customerZone: input.customerZone ?? null,
      productId: input.productId ?? null,
      serialId: input.serialId ?? null,
      serialNumber: input.serialNumber ?? null,
      contractNo,
      contractType: input.contractType || "standard",
      contractPrice: input.contractPrice,
      contractStartDate,
      contractEndDate,
      contractMonths,
      serviceVisitsIncluded: input.serviceVisitsIncluded ?? 2,
      serviceVisitsUsed: 0,
      partsCovered: input.partsCovered ? JSON.stringify(input.partsCovered) : null,
      labourCovered: input.labourCovered ?? true,
      gasChargingCovered: input.gasChargingCovered ?? false,
      status: "active",
      notes: input.notes ?? null,
    },
  })

  // Link AMC to sale (so warranty status lookup joins through).
  if (input.saleId) {
    await db.elecSale.update({
      where: { id: input.saleId },
      data: { amcContractId: contract.id, amcExpiryDate: contractEndDate },
    })
  }

  return contract
}

// ─── Reads ────────────────────────────────────────────────────────────────────

export async function getAmcContracts(
  tenantId: string,
  filter: AmcListFilter,
): Promise<{ contracts: any[]; total: number; page: number; pageSize: number }> {
  const where: any = { tenantId }
  if (filter.status) where.status = filter.status
  if (filter.customerPhone) where.customerPhone = filter.customerPhone
  if (filter.expiryRange) {
    where.contractEndDate = {}
    if (filter.expiryRange.from) where.contractEndDate.gte = filter.expiryRange.from
    if (filter.expiryRange.to) where.contractEndDate.lte = filter.expiryRange.to
  }

  const [contracts, total] = await Promise.all([
    db.elecAmcContract.findMany({
      where,
      orderBy: { contractEndDate: "asc" },
      skip: (filter.page - 1) * filter.pageSize,
      take: filter.pageSize,
      include: {
        sale: { select: { id: true, invoiceNumber: true, saleDate: true } },
        product: { select: { id: true, name: true, brand: true, model: true } },
      },
    }),
    db.elecAmcContract.count({ where }),
  ])

  return { contracts, total, page: filter.page, pageSize: filter.pageSize }
}

export async function getAmcContract(tenantId: string, contractId: string) {
  return db.elecAmcContract.findFirst({
    where: { id: contractId, tenantId },
    include: {
      sale: { select: { id: true, invoiceNumber: true, saleDate: true, customerName: true, customerPhone: true } },
      product: { select: { id: true, name: true, brand: true, model: true } },
    },
  })
}

export async function getAmcBySale(tenantId: string, saleId: string) {
  return db.elecAmcContract.findUnique({
    where: { saleId },
    include: {
      product: { select: { id: true, name: true, brand: true, model: true } },
    },
  })
}

export async function getAmcByCustomerPhone(tenantId: string, customerPhone: string) {
  return db.elecAmcContract.findMany({
    where: { tenantId, customerPhone },
    orderBy: { contractEndDate: "desc" },
    include: {
      product: { select: { id: true, name: true, brand: true, model: true } },
    },
  })
}

export async function getAmcBySerial(tenantId: string, serialNumber: string) {
  const serial = await db.elecSerial.findFirst({
    where: { tenantId, serialNumber },
    select: { saleId: true, id: true },
  })
  if (!serial) return null
  // Look up by saleId (preferred) OR serialId.
  if (serial.saleId) {
    const bySale = await db.elecAmcContract.findUnique({
      where: { saleId: serial.saleId },
    })
    if (bySale) return bySale
  }
  return db.elecAmcContract.findFirst({
    where: { tenantId, serialId: serial.id, status: "active" },
  })
}

// ─── renewAmc ──────────────────────────────────────────────────────────────────

export async function renewAmc(
  tenantId: string,
  contractId: string,
  input: AmcRenewalInput,
) {
  const oldContract = await db.elecAmcContract.findFirst({
    where: { id: contractId, tenantId },
    select: {
      id: true, tenantId: true, saleId: true, customerName: true, customerPhone: true,
      customerAddress: true, customerZone: true, productId: true, serialId: true,
      serialNumber: true, contractType: true, contractMonths: true,
      serviceVisitsIncluded: true, partsCovered: true, labourCovered: true,
      gasChargingCovered: true, notes: true, contractEndDate: true,
    },
  })
  if (!oldContract) throw new Error(`AMC contract ${contractId} not found`)

  const newStartDate = input.newStartDate ?? new Date(oldContract.contractEndDate)
  const newMonths = input.newMonths ?? oldContract.contractMonths
  const newEndDate = new Date(newStartDate)
  newEndDate.setMonth(newEndDate.getMonth() + newMonths)
  const newContractNo = await generateContractNo(tenantId, newStartDate)

  return db.$transaction(async (tx) => {
    // Mark old contract as renewed (expires it).
    await tx.elecAmcContract.update({
      where: { id: contractId },
      data: { status: "renewed" },
    })

    // Create the successor contract.
    const newContract = await tx.elecAmcContract.create({
      data: {
        tenantId: oldContract.tenantId,
        saleId: oldContract.saleId,
        customerName: oldContract.customerName,
        customerPhone: oldContract.customerPhone,
        customerAddress: oldContract.customerAddress,
        customerZone: oldContract.customerZone,
        productId: oldContract.productId,
        serialId: oldContract.serialId,
        serialNumber: oldContract.serialNumber,
        contractNo: newContractNo,
        contractType: oldContract.contractType,
        contractPrice: input.newPrice ?? 0,
        contractStartDate: newStartDate,
        contractEndDate: newEndDate,
        contractMonths: newMonths,
        serviceVisitsIncluded: oldContract.serviceVisitsIncluded,
        serviceVisitsUsed: 0,
        partsCovered: oldContract.partsCovered,
        labourCovered: oldContract.labourCovered,
        gasChargingCovered: oldContract.gasChargingCovered,
        status: "active",
        renewedFromId: contractId,
        notes: oldContract.notes,
      },
    })

    // If old contract was linked to a sale, repoint sale.amcContractId + expiry.
    if (oldContract.saleId) {
      await tx.elecSale.update({
        where: { id: oldContract.saleId },
        data: {
          amcContractId: newContract.id,
          amcExpiryDate: newEndDate,
        },
      })
    }

    return newContract
  })
}

// ─── recordServiceVisit ──────────────────────────────────────────────────────────

export async function recordServiceVisit(
  tenantId: string,
  contractId: string,
  input: { visitDate: Date; technicianId?: string; notes?: string },
): Promise<{ contract: any; warning?: string }> {
  const contract = await db.elecAmcContract.findFirst({
    where: { id: contractId, tenantId },
    select: { id: true, serviceVisitsIncluded: true, serviceVisitsUsed: true, status: true },
  })
  if (!contract) throw new Error(`AMC contract ${contractId} not found`)
  if (contract.status !== "active") {
    throw new Error(`AMC ${contractId} is ${contract.status} — visits cannot be recorded`)
  }

  const newUsed = contract.serviceVisitsUsed + 1
  await db.elecAmcContract.update({
    where: { id: contractId },
    data: { serviceVisitsUsed: newUsed },
  })

  let warning: string | undefined
  if (newUsed >= contract.serviceVisitsIncluded) {
    warning =
      newUsed === contract.serviceVisitsIncluded
        ? `AMC service visit limit reached — additional visits chargeable.`
        : `AMC service visits over limit: ${newUsed}/${contract.serviceVisitsIncluded} used. Additional visits chargeable.`
  }

  return { contract: await db.elecAmcContract.findUnique({ where: { id: contractId } }), warning }
}

// ─── Expiry + renewal nudges ──────────────────────────────────────────────────

export async function expireOldAmcs(tenantId: string): Promise<{ expired: number }> {
  const now = new Date()
  const result = await db.elecAmcContract.updateMany({
    where: {
      tenantId,
      status: "active",
      contractEndDate: { lt: now },
    },
    data: { status: "expired" },
  })
  return { expired: result.count }
}

export async function getAmcRenewalsDue(
  tenantId: string,
  daysBeforeExpiry: number = 30,
): Promise<any[]> {
  const now = new Date()
  const cutoff = new Date(now.getTime() + daysBeforeExpiry * 24 * 60 * 60 * 1000)

  return db.elecAmcContract.findMany({
    where: {
      tenantId,
      status: "active",
      contractEndDate: { gte: now, lte: cutoff },
      renewalNudgeSentAt: null,
    },
    orderBy: { contractEndDate: "asc" },
    include: {
      product: { select: { id: true, name: true, brand: true, model: true } },
    },
  })
}

// ─── Stats ──────────────────────────────────────────────────────────────────────

export async function getAmcStats(
  tenantId: string,
  _dateRange?: { from?: Date; to?: Date },
): Promise<AmcStatsResult> {
  const now = new Date()
  const in30Days = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000)
  const in7Days = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000)

  const [active, revenueAgg, expiring30, expiring7, lapsed] = await Promise.all([
    db.elecAmcContract.count({ where: { tenantId, status: "active" } }),
    db.elecAmcContract.aggregate({
      where: { tenantId, status: "active" },
      _sum: { contractPrice: true },
    }),
    db.elecAmcContract.count({
      where: {
        tenantId,
        status: "active",
        contractEndDate: { gte: now, lte: in30Days },
      },
    }),
    db.elecAmcContract.count({
      where: {
        tenantId,
        status: "active",
        contractEndDate: { gte: now, lte: in7Days },
      },
    }),
    db.elecAmcContract.count({
      where: {
        tenantId,
        status: "expired",
        contractEndDate: { lt: now },
      },
    }),
  ])

  return {
    totalActive: active,
    totalRevenue: revenueAgg._sum.contractPrice ?? 0,
    totalExpiring30Days: expiring30,
    totalExpiring7Days: expiring7,
    totalLapsed: lapsed,
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Generate a contract number per financial year, sequential per tenant.
 * Format: AMC/{fy}/{seq:04d}
 *   e.g. AMC/2026-27/0001
 *
 * Indian financial year runs April 1 → March 31. So a date in May 2026 →
 * FY "2026-27", while a date in Feb 2026 → FY "2025-26".
 */
async function generateContractNo(tenantId: string, date: Date): Promise<string> {
  const fy = fiscalYear(date) // "2026-27"
  const prefix = `AMC/${fy}/`

  // Count existing contracts with this prefix for the tenant.
  const count = await db.elecAmcContract.count({
    where: {
      tenantId,
      contractNo: { startsWith: prefix },
    },
  })
  const seq = String(count + 1).padStart(4, "0")
  return `${prefix}${seq}`
}

function fiscalYear(date: Date): string {
  const year = date.getFullYear()
  const month = date.getMonth() // 0-indexed
  // April (3) → March is FY "year-(year+1)".
  if (month >= 3) return `${year}-${String(year + 1).slice(-2)}`
  return `${year - 1}-${String(year).slice(-2)}`
}
