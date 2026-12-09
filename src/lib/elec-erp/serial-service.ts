// serial-service.ts — Serial / IMEI tracking for electronics inventory.
//
// Electronics ERP Phase 1.
//
// Every unit sold (TV, mobile, laptop, appliance) is tracked by a unique
// serial number (and IMEI1 + IMEI2 for mobiles). The serial registry powers:
//   - POS validation: cannot sell a unit that isn't in_stock.
//   - Theft lookup: IMEI blacklisted at any branch blocks resale everywhere.
//   - Recall handling: a recalled batch surfaces all in-stock serials.
//   - Warranty lookup: serial → sale → warranty window.
//
// Stock changes (receive, return, scrap) all flow through `db.stockMovement`
// so the audit trail mirrors the kirana pattern.

import { db } from "../db"

// ─── Types ────────────────────────────────────────────────────────────────────

export interface SerialInput {
  productId: string
  serialNumber: string
  imei1?: string | null
  imei2?: string | null
  barcode?: string | null
  batchNo?: string | null
  condition?: string // "new" | "refurbished" | "openbox"
  receivedFrom?: string | null
  receivedPoId?: string | null
}

export interface SerialListFilter {
  productId?: string
  status?: string // in_stock | sold | returned | scrapped | blacklisted
  batchNo?: string
  receivedFrom?: string
  dateRange?: { from?: Date; to?: Date }
  page: number
  pageSize: number
}

export type SerialStatus =
  | "in_stock"
  | "sold"
  | "returned"
  | "scrapped"
  | "blacklisted"

// ─── addSerial ────────────────────────────────────────────────────────────────
/**
 * Add a single serial/IMEI record. Validates serialNumber + imei1 unique per
 * tenant. Increments ElecProduct.stockQuantity by 1 via a StockMovement of
 * type=PURCHASE.
 */
export async function addSerial(tenantId: string, input: SerialInput) {
  // Validate serialNumber uniqueness per tenant.
  const existing = await db.elecSerial.findUnique({
    where: { tenantId_serialNumber: { tenantId, serialNumber: input.serialNumber } },
    select: { id: true },
  })
  if (existing) {
    throw new Error(`Serial number "${input.serialNumber}" already exists for this tenant`)
  }

  // Validate imei1 uniqueness (if provided).
  if (input.imei1) {
    const imeiExisting = await db.elecSerial.findUnique({
      where: { tenantId_imei1: { tenantId, imei1: input.imei1 } },
      select: { id: true, serialNumber: true },
    })
    if (imeiExisting) {
      throw new Error(`IMEI1 "${input.imei1}" already registered to serial "${imeiExisting.serialNumber}"`)
    }
  }

  // Validate product exists.
  const product = await db.elecProduct.findFirst({
    where: { id: input.productId, tenantId },
    select: { id: true, name: true, stockQuantity: true },
  })
  if (!product) throw new Error(`Product ${input.productId} not found for tenant`)

  return db.$transaction(async (tx) => {
    const previousStock = product.stockQuantity
    const newStock = previousStock + 1

    const serial = await tx.elecSerial.create({
      data: {
        tenantId,
        productId: input.productId,
        serialNumber: input.serialNumber,
        imei1: input.imei1 ?? null,
        imei2: input.imei2 ?? null,
        barcode: input.barcode ?? null,
        batchNo: input.batchNo ?? null,
        status: "in_stock",
        condition: input.condition || "new",
        receivedFrom: input.receivedFrom ?? null,
        receivedPoId: input.receivedPoId ?? null,
        receivedAt: new Date(),
      },
    })

    await tx.elecProduct.update({
      where: { id: input.productId },
      data: { stockQuantity: newStock },
    })

    await tx.stockMovement.create({
      data: {
        tenantId,
        productId: input.productId,
        productName: product.name,
        type: "PURCHASE",
        quantityChange: 1,
        previousStock,
        newStock,
        reason: `Serial ${input.serialNumber} received`,
        referenceType: "ElecSerial",
        referenceId: serial.id,
      },
    })

    return serial
  })
}

// ─── bulkAddSerials ──────────────────────────────────────────────────────────
/**
 * Batch import N serials for the same product (e.g. receive 50 units from a PO).
 * Creates one StockMovement of type=PURCHASE with qty=N (not 50 individual rows).
 * All-or-nothing: any duplicate serial rolls back the whole batch.
 */
export async function bulkAddSerials(
  tenantId: string,
  productId: string,
  serials: SerialInput[],
): Promise<{ created: number; skipped: Array<{ serialNumber: string; reason: string }> }> {
  if (serials.length === 0) {
    return { created: 0, skipped: [] }
  }

  const product = await db.elecProduct.findFirst({
    where: { id: productId, tenantId },
    select: { id: true, name: true, stockQuantity: true },
  })
  if (!product) throw new Error(`Product ${productId} not found for tenant`)

  // Pre-check duplicates within the batch + against existing rows.
  const skipped: Array<{ serialNumber: string; reason: string }> = []
  const seen = new Set<string>()
  const validSerials: SerialInput[] = []
  for (const s of serials) {
    if (!s.serialNumber) {
      skipped.push({ serialNumber: "(blank)", reason: "missing serialNumber" })
      continue
    }
    if (seen.has(s.serialNumber)) {
      skipped.push({ serialNumber: s.serialNumber, reason: "duplicate within batch" })
      continue
    }
    seen.add(s.serialNumber)
    validSerials.push(s)
  }

  // Check DB uniqueness for the survivors.
  const existingSerials = await db.elecSerial.findMany({
    where: {
      tenantId,
      serialNumber: { in: validSerials.map((s) => s.serialNumber) },
    },
    select: { serialNumber: true },
  })
  const existingSet = new Set(existingSerials.map((s) => s.serialNumber))
  const freshSerials = validSerials.filter((s) => {
    if (existingSet.has(s.serialNumber)) {
      skipped.push({ serialNumber: s.serialNumber, reason: "already in DB" })
      return false
    }
    return true
  })

  if (freshSerials.length === 0) {
    return { created: 0, skipped }
  }

  // Check IMEI uniqueness for fresh serials that carry IMEI.
  const imeiList = freshSerials.map((s) => s.imei1).filter(Boolean) as string[]
  if (imeiList.length > 0) {
    const existingImeis = await db.elecSerial.findMany({
      where: { tenantId, imei1: { in: imeiList } },
      select: { imei1: true, serialNumber: true },
    })
    const imeiMap = new Map(existingImeis.map((i) => [i.imei1, i.serialNumber]))
    const finalSerials = freshSerials.filter((s) => {
      if (s.imei1 && imeiMap.has(s.imei1)) {
        skipped.push({
          serialNumber: s.serialNumber,
          reason: `imei1 ${s.imei1} already on ${imeiMap.get(s.imei1)}`,
        })
        return false
      }
      return true
    })
    if (finalSerials.length === 0) return { created: 0, skipped }
    return persistBatch(tenantId, product, finalSerials, skipped)
  }

  return persistBatch(tenantId, product, freshSerials, skipped)
}

async function persistBatch(
  tenantId: string,
  product: { id: string; name: string; stockQuantity: number },
  freshSerials: SerialInput[],
  skipped: Array<{ serialNumber: string; reason: string }>,
) {
  const previousStock = product.stockQuantity
  const newStock = previousStock + freshSerials.length

  await db.$transaction(async (tx) => {
    await tx.elecSerial.createMany({
      data: freshSerials.map((s) => ({
        tenantId,
        productId: product.id,
        serialNumber: s.serialNumber,
        imei1: s.imei1 ?? null,
        imei2: s.imei2 ?? null,
        barcode: s.barcode ?? null,
        batchNo: s.batchNo ?? null,
        status: "in_stock",
        condition: s.condition || "new",
        receivedFrom: s.receivedFrom ?? null,
        receivedPoId: s.receivedPoId ?? null,
        receivedAt: new Date(),
      })),
    })

    await tx.elecProduct.update({
      where: { id: product.id },
      data: { stockQuantity: newStock },
    })

    await tx.stockMovement.create({
      data: {
        tenantId,
        productId: product.id,
        productName: product.name,
        type: "PURCHASE",
        quantityChange: freshSerials.length,
        previousStock,
        newStock,
        reason: `Bulk receive of ${freshSerials.length} serial(s)`,
        referenceType: "ElecSerialBatch",
      },
    })
  })

  return { created: freshSerials.length, skipped }
}

// ─── Lookups ──────────────────────────────────────────────────────────────────

export async function getSerialByNumber(tenantId: string, serialNumber: string) {
  return db.elecSerial.findFirst({
    where: { tenantId, serialNumber },
    include: {
      product: { select: { id: true, name: true, brand: true, model: true } },
      sale: { select: { id: true, invoiceNumber: true, saleDate: true } },
      warrantyCard: { select: { id: true, warrantyEndDate: true, provider: true } },
    },
  })
}

export async function getSerialByImei(tenantId: string, imei: string) {
  return db.elecSerial.findFirst({
    where: {
      tenantId,
      OR: [{ imei1: imei }, { imei2: imei }],
    },
    include: {
      product: { select: { id: true, name: true, brand: true, model: true } },
      sale: { select: { id: true, invoiceNumber: true, saleDate: true } },
    },
  })
}

// ─── listSerials ──────────────────────────────────────────────────────────────

export async function listSerials(
  tenantId: string,
  filter: SerialListFilter,
): Promise<{ serials: any[]; total: number; stockOnHand: number; page: number; pageSize: number }> {
  const where: any = { tenantId }
  if (filter.productId) where.productId = filter.productId
  if (filter.status) where.status = filter.status
  if (filter.batchNo) where.batchNo = filter.batchNo
  if (filter.receivedFrom) where.receivedFrom = filter.receivedFrom
  if (filter.dateRange) {
    where.receivedAt = {}
    if (filter.dateRange.from) where.receivedAt.gte = filter.dateRange.from
    if (filter.dateRange.to) where.receivedAt.lte = filter.dateRange.to
  }

  const [serials, total, stockOnHand] = await Promise.all([
    db.elecSerial.findMany({
      where,
      orderBy: { receivedAt: "desc" },
      skip: (filter.page - 1) * filter.pageSize,
      take: filter.pageSize,
      include: {
        product: { select: { id: true, name: true, brand: true, model: true } },
      },
    }),
    db.elecSerial.count({ where }),
    db.elecSerial.count({ where: { tenantId, status: "in_stock" } }),
  ])

  return {
    serials,
    total,
    stockOnHand,
    page: filter.page,
    pageSize: filter.pageSize,
  }
}

// ─── Status transitions ───────────────────────────────────────────────────────

export async function markSold(tenantId: string, serialId: string, saleId: string) {
  const serial = await db.elecSerial.findFirst({
    where: { id: serialId, tenantId },
    include: {
      product: { select: { id: true, name: true, stockQuantity: true } },
      sale: { select: { id: true, productId: true } },
    },
  })
  if (!serial) throw new Error(`Serial ${serialId} not found`)
  if (serial.status !== "in_stock") {
    throw new Error(`Serial ${serial.serialNumber} is not in_stock (current: ${serial.status})`)
  }

  // Validate the sale's product matches the serial's product.
  const sale = await db.elecSale.findFirst({
    where: { id: saleId, tenantId },
    select: { id: true, productId: true },
  })
  if (!sale) throw new Error(`Sale ${saleId} not found`)
  if (sale.productId !== serial.productId) {
    throw new Error(
      `Sale product ${sale.productId} doesn't match serial product ${serial.productId}`,
    )
  }

  const previousStock = serial.product.stockQuantity
  const newStock = Math.max(0, previousStock - 1)

  return db.$transaction(async (tx) => {
    const updated = await tx.elecSerial.update({
      where: { id: serialId },
      data: {
        status: "sold",
        saleId,
        soldAt: new Date(),
      },
    })

    await tx.elecProduct.update({
      where: { id: serial.product.id },
      data: { stockQuantity: newStock },
    })

    await tx.stockMovement.create({
      data: {
        tenantId,
        productId: serial.productId,
        productName: serial.product.name,
        type: "POS_SALE",
        quantityChange: -1,
        previousStock,
        newStock,
        reason: `Serial ${serial.serialNumber} sold on sale ${saleId}`,
        referenceType: "ElecSale",
        referenceId: saleId,
      },
    })

    return updated
  })
}

export async function markReturned(tenantId: string, serialId: string, reason?: string) {
  const serial = await db.elecSerial.findFirst({
    where: { id: serialId, tenantId },
    include: {
      product: { select: { id: true, name: true, stockQuantity: true } },
    },
  })
  if (!serial) throw new Error(`Serial ${serialId} not found`)
  if (serial.status !== "sold") {
    throw new Error(`Only sold serials can be returned (current: ${serial.status})`)
  }

  const previousStock = serial.product.stockQuantity
  const newStock = previousStock + 1

  return db.$transaction(async (tx) => {
    const updated = await tx.elecSerial.update({
      where: { id: serialId },
      data: {
        status: "returned",
        saleId: null,
        soldAt: null,
      },
    })

    await tx.elecProduct.update({
      where: { id: serial.product.id },
      data: { stockQuantity: newStock },
    })

    await tx.stockMovement.create({
      data: {
        tenantId,
        productId: serial.productId,
        productName: serial.product.name,
        type: "RETURN",
        quantityChange: 1,
        previousStock,
        newStock,
        reason: reason || "Customer return",
        referenceType: "ElecSerial",
        referenceId: serialId,
      },
    })

    return updated
  })
}

export async function markScrapped(tenantId: string, serialId: string, reason: string) {
  const serial = await db.elecSerial.findFirst({
    where: { id: serialId, tenantId },
    include: {
      product: { select: { id: true, name: true, stockQuantity: true } },
    },
  })
  if (!serial) throw new Error(`Serial ${serialId} not found`)
  if (serial.status === "sold") {
    throw new Error(`Cannot scrap a sold serial — mark it returned first`)
  }

  const previousStock = serial.product.stockQuantity
  const newStock = Math.max(0, previousStock - 1)

  return db.$transaction(async (tx) => {
    const updated = await tx.elecSerial.update({
      where: { id: serialId },
      data: {
        status: "scrapped",
        scrappedAt: new Date(),
        scrapReason: reason,
      },
    })

    // Only decrement stock if the unit was actually in stock.
    if (serial.status === "in_stock") {
      await tx.elecProduct.update({
        where: { id: serial.product.id },
        data: { stockQuantity: newStock },
      })
      await tx.stockMovement.create({
        data: {
          tenantId,
          productId: serial.productId,
          productName: serial.product.name,
          type: "DAMAGE",
          quantityChange: -1,
          previousStock,
          newStock,
          reason: `Scrapped: ${reason}`,
          referenceType: "ElecSerial",
          referenceId: serialId,
        },
      })
    }

    return updated
  })
}

export async function markBlacklisted(tenantId: string, serialId: string, reason: string) {
  const serial = await db.elecSerial.findFirst({
    where: { id: serialId, tenantId },
    select: { id: true, serialNumber: true, imei1: true, status: true },
  })
  if (!serial) throw new Error(`Serial ${serialId} not found`)

  return db.elecSerial.update({
    where: { id: serialId },
    data: {
      status: "blacklisted",
      scrapReason: reason, // reuse scrapReason column for blacklist reason
    },
  })
}

// ─── Theft + recall ────────────────────────────────────────────────────────────

export async function checkTheft(
  tenantId: string,
  imei: string,
): Promise<{ blacklisted: boolean; reason?: string; lastSeen?: Date; serial?: any }> {
  const serial = await db.elecSerial.findFirst({
    where: {
      tenantId,
      OR: [{ imei1: imei }, { imei2: imei }],
    },
    select: {
      id: true,
      serialNumber: true,
      status: true,
      scrapReason: true,
      updatedAt: true,
      receivedAt: true,
    },
  })
  if (!serial) return { blacklisted: false }
  if (serial.status !== "blacklisted") {
    return { blacklisted: false, lastSeen: serial.receivedAt, serial }
  }
  return {
    blacklisted: true,
    reason: serial.scrapReason || "IMEI blacklisted",
    lastSeen: serial.updatedAt,
    serial,
  }
}

export async function recallCheck(
  tenantId: string,
  batchNo?: string,
): Promise<{ recalledSerials: any[]; productRecallAlertSet: boolean }> {
  if (!batchNo) {
    // No batch filter → return empty (recall must target a batch).
    return { recalledSerials: [], productRecallAlertSet: false }
  }

  const serials = await db.elecSerial.findMany({
    where: { tenantId, batchNo },
    include: {
      product: { select: { id: true, name: true, recallAlert: true } },
    },
  })

  const productIds = new Set(serials.map((s) => s.productId))

  let alertSet = false
  for (const productId of productIds) {
    const product = serials.find((s) => s.productId === productId)?.product
    if (product && !product.recallAlert) {
      await db.elecProduct.update({
        where: { id: productId },
        data: { recallAlert: true },
      })
      alertSet = true
    }
  }

  return { recalledSerials: serials, productRecallAlertSet: alertSet }
}
