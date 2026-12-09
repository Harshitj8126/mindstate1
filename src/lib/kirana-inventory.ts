// ─────────────────────────────────────────────────────────────────────────────
// Kirana vertical — Inventory + POS Sale engine (Part 5 + Part 6 combined)
// ─────────────────────────────────────────────────────────────────────────────
// CRITICAL module. Two main responsibilities:
//
// 1. addScannedProductsToInventory(tenantId, billScanId, items)
//    Take structured items from a BillScan (after VLM extraction) and upsert
//    them into InventoryItem rows. If an item name matches an existing product
//    (case-insensitive), increment its stock and refresh costPrice; otherwise
//    create a new InventoryItem with source="bill_scan" and a 20% margin
//    default sell price (unitPrice = costPrice * 1.2).
//
// 2. recordKiranaSale(tenantId, items, paymentMode, ...)
//    The atomic POS sale. Uses db.$transaction with explicit stock
//    revalidation: fetch each product → check quantityInStock >= qty → atomic
//    decrement → re-check for negative stock (race guard) → throw to roll back.
//    On success: create OrderEvent with all Part 6 POS fields (invoiceNumber,
//    subtotal, taxAmount, paidAmount, creditApplied, paymentStatus, orderState),
//    upsert Customer (visitCount, totalSpent, lastVisitAt), log StockMovements
//    (type=POS_SALE) and CustomerLedgerEntries (khaata/credit adjustments).

import { db } from "@/lib/db"
import { logStockMovement, type StockMovementType } from "./kirana-stock-ledger"
import { logCustomerLedgerEntry } from "./kirana-customer-ledger"
import { applyPromotions, type AppliedPromotion } from "./kirana-promotions"

// ─── Types ───────────────────────────────────────────────────────────────────
export interface ScannedItemInput {
  name: string
  brand?: string
  quantity: number
  unit: string
  unit_price: number            // cost price from the bill
  total_price: number
  mrp?: number
  gst_rate?: number
  hsnCode?: string
  packSize?: string
}

export interface InventoryUpsertResult {
  created: string[]             // product ids created
  updated: string[]             // product ids updated
  skipped: { name: string; reason: string }[]
}

// ─── 1. addScannedProductsToInventory ────────────────────────────────────────
/**
 * Take structured items extracted from a BillScan and upsert them into the
 * tenant's InventoryItem table. Matching is by case-insensitive name (exact
 * match on the trimmed name). Brand is also matched if both sides have one.
 *
 * For matched items:
 *   - quantityInStock += quantity
 *   - costPrice = unit_price (refresh to latest wholesale price)
 *   - mrp, hsnCode, gstRate, brand, packSize, supplierId updated if provided
 *   - linkedBillScanId = billScanId
 *
 * For new items:
 *   - source = "bill_scan"
 *   - unitPrice = costPrice * 1.2 (20% margin)
 *   - mrp = max(provided mrp, unitPrice)
 *   - skuId = auto-generated from name slug + cuid suffix
 *   - All other fields set from the bill data
 */
export async function addScannedProductsToInventory(
  tenantId: string,
  billScanId: string,
  items: ScannedItemInput[]
): Promise<InventoryUpsertResult> {
  const created: string[] = []
  const updated: string[] = []
  const skipped: { name: string; reason: string }[] = []

  for (const item of items) {
    if (!item.name || item.name.trim().length === 0) {
      skipped.push({ name: "(blank)", reason: "missing product name" })
      continue
    }
    if (item.quantity <= 0) {
      skipped.push({ name: item.name, reason: "non-positive quantity" })
      continue
    }

    const normalizedName = item.name.trim().toLowerCase()
    const brandFilter = item.brand ? { brand: item.brand.trim() } : {}

    const existing = await db.inventoryItem.findFirst({
      where: {
        tenantId,
        ...brandFilter,
        OR: [
          { name: { equals: item.name.trim() } },
          { name: { equals: normalizedName } },
        ],
      },
    })

    if (existing) {
      const refreshed = await db.inventoryItem.update({
        where: { id: existing.id },
        data: {
          quantityInStock: { increment: item.quantity },
          costPrice: item.unit_price,
          mrp: item.mrp ?? existing.mrp,
          hsnCode: item.hsnCode ?? existing.hsnCode,
          gstRate: item.gst_rate ?? existing.gstRate,
          brand: item.brand ?? existing.brand,
          packSize: item.packSize ?? existing.packSize,
          linkedBillScanId: billScanId,
          source: "bill_scan",
          isAvailable: true,
        },
        select: { id: true },
      })
      updated.push(refreshed.id)
    } else {
      const costPrice = item.unit_price
      const sellPrice = round2(costPrice * 1.2)
      const mrp = item.mrp ? Math.max(item.mrp, sellPrice) : sellPrice
      const skuId = await generateSkuId(item.name)

      const created_item = await db.inventoryItem.create({
        data: {
          tenantId,
          skuId,
          name: item.name.trim(),
          brand: item.brand?.trim() || undefined,
          category: "General",
          unitPrice: sellPrice,
          mrp,
          costPrice,
          quantityInStock: item.quantity,
          unitOfMeasure: normaliseUnit(item.unit),
          packSize: item.packSize,
          hsnCode: item.hsnCode,
          gstRate: item.gst_rate ?? 0,
          source: "bill_scan",
          linkedBillScanId: billScanId,
          isAvailable: true,
          isActive: true,
        },
        select: { id: true },
      })
      created.push(created_item.id)
    }
  }

  return { created, updated, skipped }
}

// ─── 2. recordKiranaSale — atomic POS sale ───────────────────────────────────
export interface KiranaSaleItem {
  productId: string
  quantity: number
  unitPrice?: number             // override sell price (defaults to product.unitPrice)
  discount?: number              // per-line discount (₹)
}

export interface KiranaSaleOptions {
  customerPhone?: string
  customerName?: string
  customerEmail?: string
  upiReference?: string
  discountAmount?: number        // bill-level discount
  channel?: string               // pos|whatsapp|widget|manual
  conversationId?: string
  splitPaymentDetails?: Array<{ method: string; amount: number }>
  createdBy?: string
  creditApplied?: number         // for khaata / split sales
  paidAmount?: number            // cash/card/upi amount tendered
  changeReturned?: number
  previousDueAmount?: number
  // ─── Gap fixes (SuperPOS #5 idempotency) ───────────────────────────────────
  /**
   * Optional idempotency key. If provided, BEFORE doing anything else we look
   * up an existing OrderEvent with the same (tenantId, externalId). If found,
   * we return it immediately without creating a duplicate. This protects
   * against double-charging when a client retries a sale (network blip,
   * offline-queue replay, user double-click). Generate once per sale and reuse
   * on retry — e.g. `crypto.randomUUID()` on the client.
   */
  externalId?: string
  // ─── Gap fixes (SuperPOS #7 promotion engine) ──────────────────────────────
  /**
   * If true (default), call applyPromotions() BEFORE computing totals and
   * subtract promotion savings from totalAmount. Set to false to skip the
   * promotion engine (e.g. for back-dated or wholesale sales).
   */
  applyPromotionRules?: boolean
}

export interface KiranaSaleResult {
  orderEventId: string
  invoiceNumber: string
  customer: {
    id: string | null
    name: string | null
    phone: string | null
  }
  subtotal: number
  taxAmount: number
  discountAmount: number
  totalAmount: number
  paidAmount: number
  creditApplied: number
  changeReturned: number
  paymentStatus: "paid" | "unpaid" | "partial"
  /** Present when this sale was a duplicate (idempotent replay) — the original
   *  orderEventId that was returned without re-creating. */
  idempotentReplay?: boolean
  /** Promotions applied to this sale (empty if none / engine skipped). */
  promotionsApplied?: AppliedPromotion[]
  /** Total ₹ saved by promotions (already subtracted from totalAmount). */
  promotionSavings?: number
}

/**
 * Record an atomic kirana POS sale. Stock is revalidated inside the
 * transaction; on insufficient stock the whole transaction rolls back.
 *
 * Payment status is computed from paidAmount + creditApplied vs totalAmount:
 *   - "paid"     if paidAmount + creditApplied >= totalAmount - 0.001
 *   - "partial"  if (paidAmount + creditApplied) > 0 but < totalAmount
 *   - "unpaid"   if paidAmount + creditApplied == 0
 */
export async function recordKiranaSale(
  tenantId: string,
  items: KiranaSaleItem[],
  paymentMode: "cash" | "upi" | "card" | "khaata" | "split" | "bank_transfer",
  options: KiranaSaleOptions = {}
): Promise<KiranaSaleResult> {
  if (items.length === 0) {
    throw new Error("Cannot record sale with 0 items")
  }

  // ─── 0. IDEMPOTENCY CHECK (SuperPOS gap #5) ─────────────────────────────────
  // If externalId is provided, look up any existing OrderEvent with the same
  // (tenantId, externalId). If found, return it immediately — do NOT generate
  // a new invoice number, do NOT decrement stock, do NOT charge the customer
  // again. This makes recordKiranaSale safe to retry on network failure /
  // offline-queue replay / user double-click.
  if (options.externalId) {
    const existing = await db.orderEvent.findFirst({
      where: { tenantId, externalId: options.externalId },
      select: {
        id: true,
        invoiceNumber: true,
        customerId: true,
        customerName: true,
        customerPhone: true,
        subtotal: true,
        taxAmount: true,
        discountAmount: true,
        totalAmount: true,
        paidAmount: true,
        creditApplied: true,
        changeReturned: true,
        paymentStatus: true,
        promotionApplied: true,
      },
    })
    if (existing) {
      const promotionsApplied: AppliedPromotion[] = existing.promotionApplied
        ? safeParsePromotionApplied(existing.promotionApplied)
        : []
      const promotionSavings = promotionsApplied.reduce(
        (s, p) => s + p.amountSaved, 0
      )
      return {
        orderEventId: existing.id,
        invoiceNumber: existing.invoiceNumber ?? "",
        customer: {
          id: existing.customerId,
          name: existing.customerName ?? null,
          phone: existing.customerPhone ?? null,
        },
        subtotal: existing.subtotal,
        taxAmount: existing.taxAmount,
        discountAmount: existing.discountAmount,
        totalAmount: existing.totalAmount,
        paidAmount: existing.paidAmount,
        creditApplied: existing.creditApplied,
        changeReturned: existing.changeReturned,
        paymentStatus: existing.paymentStatus as "paid" | "unpaid" | "partial",
        idempotentReplay: true,
        promotionsApplied,
        promotionSavings: round2(promotionSavings),
      }
    }
  }

  // ─── 0b. PROMOTION ENGINE (SuperPOS gap #7) ────────────────────────────────
  // Apply active promotions BEFORE computing totals. The returned adjustedItems
  // have effectiveUnitPrice + lineDiscount + freeQty baked in. We feed those
  // into the line-item snapshot so totals reflect promotion savings.
  const applyPromoRules = options.applyPromotionRules !== false // default true
  let promoResult: Awaited<ReturnType<typeof applyPromotions>> | null = null
  if (applyPromoRules) {
    // Pre-fetch product barcodes + categories (needed for promotion matching).
    const productIds = items.map((i) => i.productId)
    const products = await db.inventoryItem.findMany({
      where: { id: { in: productIds } },
      select: { id: true, barcode: true, category: true, name: true, unitPrice: true },
    })
    const productMap = new Map(products.map((p) => [p.id, p]))

    const cartForPromo = items.map((it) => {
      const p = productMap.get(it.productId)
      return {
        productId: it.productId,
        name: p?.name ?? "Unknown",
        barcode: p?.barcode ?? null,
        category: p?.category ?? null,
        quantity: it.quantity,
        unitPrice: it.unitPrice ?? p?.unitPrice ?? 0,
      }
    })
    promoResult = await applyPromotions(tenantId, cartForPromo)
  }

  // Build a lookup from adjusted items so we can apply promo savings per line
  // inside the transaction.
  const promoAdjustedByProductId = new Map<string, {
    effectiveUnitPrice: number
    lineDiscount: number
    freeQty: number
  }>()
  if (promoResult) {
    for (const ai of promoResult.adjustedItems) {
      promoAdjustedByProductId.set(ai.productId, {
        effectiveUnitPrice: ai.effectiveUnitPrice,
        lineDiscount: ai.lineDiscount,
        freeQty: ai.freeQty,
      })
    }
  }
  const promotionsApplied = promoResult?.promotionsApplied ?? []
  const promotionSavings = round2(promoResult?.totalSavings ?? 0)

  // ─── 1. Generate invoice number atomically via Counter ────────────────────
  const counter = await db.counter.upsert({
    where: { tenantId_name: { tenantId, name: "invoice" } },
    create: { tenantId, name: "invoice", seq: 1 },
    update: { seq: { increment: 1 } },
    select: { seq: true },
  })
  const invoiceNumber = `INV-${String(counter.seq).padStart(5, "0")}`

  // ─── 2. Resolve customer (upsert inside the transaction) ───────────────────
  const { customerPhone, customerName, customerEmail } = options

  // Pre-resolve the customer OUTSIDE the transaction so we can use its id
  // inside. If the customer doesn't exist yet, we'll create it inside.
  let existingCustomer: { id: string; khaataBalance: number; creditLimit: number; name: string | null; phone: string | null } | null = null
  if (customerPhone) {
    existingCustomer = await db.customer.findFirst({
      where: { tenantId, phone: customerPhone },
      select: { id: true, khaataBalance: true, creditLimit: true, name: true, phone: true },
    })
  }

  const discountAmount = round2(options.discountAmount ?? 0)
  const creditApplied = round2(options.creditApplied ?? 0)
  const changeReturned = round2(options.changeReturned ?? 0)
  const previousDueAmount = round2(options.previousDueAmount ?? 0)
  // paidAmount: if not provided, default to totalAmount for non-khaata sales
  // (assume full payment). For khaata (credit) sales, default to 0.
  // This is computed AFTER totalAmount is known (moved below).

  // ─── 3. Run the sale inside a transaction ──────────────────────────────────
  const txResult = await db.$transaction(async (tx) => {
    // 3a. REVALIDATE STOCK: fetch each product, check qty, capture snapshot
    const lineItems: Array<{
      product: { id: string; name: string; unitPrice: number; gstRate: number | null; quantityInStock: number; mrp: number | null; category: string; hsnCode: string | null; unitOfMeasure: string }
      quantity: number
      sellPrice: number
      lineTotal: number
      lineTax: number
      stockBefore: number
      stockAfter: number
      /** Per-line promotion savings (already baked into sellPrice). */
      promoDiscount: number
    }> = []

    for (const item of items) {
      const product = await tx.inventoryItem.findUnique({
        where: { id: item.productId },
        select: {
          id: true, name: true, unitPrice: true, gstRate: true, quantityInStock: true,
          mrp: true, category: true, hsnCode: true, unitOfMeasure: true, isActive: true,
        },
      })

      if (!product) {
        throw new Error(`Product ${item.productId} not found`)
      }
      if (!product.isActive) {
        throw new Error(`Product "${product.name}" is inactive`)
      }
      if (product.quantityInStock < item.quantity) {
        throw new Error(
          `Insufficient stock for "${product.name}": have ${product.quantityInStock}, need ${item.quantity}`
        )
      }

      // Apply promotion adjustment if the engine produced one for this product.
      // The effectiveUnitPrice already has the promo discount baked in (lower
      // than the original unitPrice by the per-unit promo savings).
      const promoAdj = promoAdjustedByProductId.get(item.productId)
      const baseSellPrice = round2(item.unitPrice ?? product.unitPrice)
      const sellPrice = promoAdj ? promoAdj.effectiveUnitPrice : baseSellPrice
      const lineSubtotal = round2(sellPrice * item.quantity)
      const lineDiscount = round2(item.discount ?? 0)
      const lineNet = round2(Math.max(0, lineSubtotal - lineDiscount))
      const gstRate = product.gstRate ?? 0
      const lineTax = round2((lineNet * gstRate) / 100)
      const promoDiscount = promoAdj ? promoAdj.lineDiscount : 0

      lineItems.push({
        product: {
          id: product.id,
          name: product.name,
          unitPrice: product.unitPrice,
          gstRate: product.gstRate,
          quantityInStock: product.quantityInStock,
          mrp: product.mrp,
          category: product.category,
          hsnCode: product.hsnCode,
          unitOfMeasure: product.unitOfMeasure,
        },
        quantity: item.quantity,
        sellPrice,
        lineTotal: round2(lineNet + lineTax),
        lineTax,
        stockBefore: product.quantityInStock,
        stockAfter: round2(product.quantityInStock - item.quantity),
        promoDiscount,
      })
    }

    // 3b. Compute subtotal / tax / total
    const subtotal = round2(lineItems.reduce((s, li) => s + li.sellPrice * li.quantity, 0))
    const lineDiscountTotal = round2(items.reduce((s, i) => s + (i.discount ?? 0), 0))
    // totalDiscount includes bill-level discount + per-line manual discounts.
    // Promotion savings are already baked into sellPrice (so they don't appear
    // here as a separate discount), but we still surface them on the OrderEvent
    // for receipt printing / audit.
    const totalDiscount = round2(discountAmount + lineDiscountTotal)
    const subtotalAfterDiscount = round2(Math.max(0, subtotal - totalDiscount))
    const taxAmount = round2(lineItems.reduce((s, li) => s + li.lineTax, 0))
    const totalAmount = round2(subtotalAfterDiscount + taxAmount)

    // 3c. Compute paidAmount (now that totalAmount is known)
    // If paidAmount was explicitly provided, use it. Otherwise:
    //   - For khaata (credit) sales: paidAmount = 0 (customer pays later)
    //   - For all other modes (cash/upi/card/bank): paidAmount = totalAmount (full payment)
    const paidAmount = round2(
      options.paidAmount != null
        ? options.paidAmount
        : (paymentMode === "khaata" ? 0 : totalAmount)
    )

    // 3d. Payment status
    const amountTendered = round2(paidAmount + creditApplied)
    let paymentStatus: "paid" | "unpaid" | "partial"
    if (amountTendered >= totalAmount - 0.001) {
      paymentStatus = "paid"
    } else if (amountTendered > 0) {
      paymentStatus = "partial"
    } else {
      paymentStatus = "unpaid"
    }

    // 3d. Khaata credit limit check (only if creditApplied > 0 or paymentMode == khaata)
    if ((paymentMode === "khaata" || creditApplied > 0) && existingCustomer) {
      const newKhaataBalance = round2(
        existingCustomer.khaataBalance + (totalAmount - amountTendered) + creditApplied
      )
      if (existingCustomer.creditLimit > 0 && newKhaataBalance > existingCustomer.creditLimit) {
        throw new Error(
          `Credit limit exceeded: customer ${existingCustomer.name ?? existingCustomer.phone ?? ""} would owe ₹${newKhaataBalance.toFixed(2)} (limit ₹${existingCustomer.creditLimit.toFixed(2)})`
        )
      }
    }

    // 3e. Decrement stock atomically with race guard
    for (const li of lineItems) {
      const updated = await tx.inventoryItem.update({
        where: { id: li.product.id },
        data: { quantityInStock: { decrement: li.quantity } },
        select: { quantityInStock: true, name: true },
      })
      // Re-check for negative stock (race guard) → throw to roll back
      if (updated.quantityInStock < 0) {
        throw new Error(
          `Race condition: stock for "${updated.name}" went negative after decrement (got ${updated.quantityInStock})`
        )
      }
    }

    // 3f. Upsert customer (by phone)
    let customerId: string | null = existingCustomer?.id ?? null
    if (customerPhone) {
      if (existingCustomer) {
        const updated = await tx.customer.update({
          where: { id: existingCustomer.id },
          data: {
            name: customerName ?? undefined,
            email: customerEmail ?? undefined,
            visitCount: { increment: 1 },
            totalOrders: { increment: 1 },
            totalSpent: { increment: totalAmount },
            lifetimeValue: { increment: totalAmount },
            lastVisitAt: new Date(),
            lastOrderAt: new Date(),
          },
        })
        customerId = updated.id
        const newAvg = updated.totalSpent / Math.max(1, updated.totalOrders)
        await tx.customer.update({
          where: { id: updated.id },
          data: { averageOrderValue: round2(newAvg) },
        })
      } else {
        const created = await tx.customer.create({
          data: {
            tenantId,
            phone: customerPhone,
            name: customerName,
            email: customerEmail,
            visitCount: 1,
            totalOrders: 1,
            totalSpent: totalAmount,
            lifetimeValue: totalAmount,
            averageOrderValue: totalAmount,
            firstVisitAt: new Date(),
            lastVisitAt: new Date(),
            lastOrderAt: new Date(),
            segment: "new",
          },
        })
        customerId = created.id
      }
    }

    // 3g. Create OrderEvent
    const itemsJson = lineItems.map((li) => ({
      productId: li.product.id,
      name: li.product.name,
      qty: li.quantity,
      price: li.sellPrice,
      mrp: li.product.mrp,
      gstRate: li.product.gstRate ?? 0,
      category: li.product.category,
      hsnCode: li.product.hsnCode,
      unitOfMeasure: li.product.unitOfMeasure,
      lineTotal: li.lineTotal,
      lineTax: li.lineTax,
      promoDiscount: li.promoDiscount,
      stockBefore: li.stockBefore,
      stockAfter: li.stockAfter,
    }))

    const orderEvent = await tx.orderEvent.create({
      data: {
        tenantId,
        customerId,
        customerPhone,
        customerName,
        items: JSON.stringify(itemsJson),
        totalAmount,
        channel: options.channel ?? "pos",
        status: "completed",
        conversationId: options.conversationId,
        invoiceNumber,
        paymentMode,
        upiReference: options.upiReference,
        discountAmount: totalDiscount,
        subtotal,
        taxAmount,
        paidAmount,
        creditApplied,
        previousDueAmount,
        changeReturned,
        paymentStatus,
        splitPaymentDetails: options.splitPaymentDetails ? JSON.stringify(options.splitPaymentDetails) : null,
        hasReturns: false,
        returnedAmount: 0,
        orderState: "completed",
        createdBy: options.createdBy,
        // ─── Gap fix fields (SuperPOS #5 idempotency + #7 promotions) ────────
        externalId: options.externalId ?? null,
        promotionApplied: promotionsApplied.length > 0
          ? JSON.stringify(promotionsApplied)
          : null,
      },
      select: { id: true, invoiceNumber: true },
    })

    // 3h. Khaata / credit ledger entries
    if ((paymentMode === "khaata" || creditApplied > 0) && customerId) {
      // Unpaid portion goes onto the khaata balance as a "due"
      const unpaidPortion = round2(Math.max(0, totalAmount - paidAmount - creditApplied))
      if (unpaidPortion > 0) {
        await tx.customerLedgerEntry.create({
          data: {
            tenantId,
            customerId,
            customerPhone,
            customerName,
            type: "due",
            amount: unpaidPortion,
            balanceBefore: existingCustomer?.khaataBalance ?? 0,
            balanceAfter: round2((existingCustomer?.khaataBalance ?? 0) + unpaidPortion),
            paymentMethod: paymentMode,
            referenceType: "OrderEvent",
            referenceId: orderEvent.id,
            description: `Khaata due for invoice ${invoiceNumber}`,
            createdBy: options.createdBy,
          },
        })
        await tx.customer.update({
          where: { id: customerId },
          data: { khaataBalance: { increment: unpaidPortion } },
        })
      }
      // Explicit creditApplied (prepaid balance consumed) — log as "credit"
      if (creditApplied > 0) {
        await tx.customerLedgerEntry.create({
          data: {
            tenantId,
            customerId,
            customerPhone,
            customerName,
            type: "credit",
            amount: -creditApplied, // negative = customer owes less
            balanceBefore: existingCustomer?.khaataBalance ?? 0,
            balanceAfter: round2((existingCustomer?.khaataBalance ?? 0) - creditApplied),
            paymentMethod: paymentMode,
            referenceType: "OrderEvent",
            referenceId: orderEvent.id,
            description: `Credit applied for invoice ${invoiceNumber}`,
            createdBy: options.createdBy,
          },
        })
        await tx.customer.update({
          where: { id: customerId },
          data: { khaataBalance: { decrement: creditApplied } },
        })
      }
    }

    // 3i. Settle previous due (if customer paid extra to clear past dues)
    if (previousDueAmount > 0 && customerId && paymentMode !== "khaata") {
      await tx.customerLedgerEntry.create({
        data: {
          tenantId,
          customerId,
          customerPhone,
          customerName,
          type: "payment",
          amount: -previousDueAmount,
          balanceBefore: existingCustomer?.khaataBalance ?? 0,
          balanceAfter: round2((existingCustomer?.khaataBalance ?? 0) - previousDueAmount),
          paymentMethod: paymentMode,
          referenceType: "OrderEvent",
          referenceId: orderEvent.id,
          description: `Previous due settled via ${paymentMode} for invoice ${invoiceNumber}`,
          createdBy: options.createdBy,
        },
      })
      await tx.customer.update({
        where: { id: customerId },
        data: { khaataBalance: { decrement: previousDueAmount } },
      })
    }

    return {
      orderEventId: orderEvent.id,
      invoiceNumber: orderEvent.invoiceNumber!,
      customerId,
      customerName,
      customerPhone,
      lineItems,
      subtotal,
      taxAmount,
      totalDiscount,
      totalAmount,
      paidAmount,
      creditApplied,
      changeReturned,
      paymentStatus,
      promotionsApplied,
      promotionSavings,
    }
  })

  // ─── 4. Post-transaction: log StockMovements (outside the tx so they don't ─
  // block the sale if logging fails — they're audit records, not authoritative)
  try {
    await Promise.all(
      txResult.lineItems.map((li) =>
        logStockMovement({
          tenantId,
          productId: li.product.id,
          productName: li.product.name,
          type: "POS_SALE",
          quantityChange: -li.quantity,
          previousStock: li.stockBefore,
          newStock: li.stockAfter,
          reason: `Sale ${txResult.invoiceNumber}`,
          referenceType: "OrderEvent",
          referenceId: txResult.orderEventId,
          createdBy: options.createdBy,
        })
      )
    )
  } catch (err) {
    console.error("[kirana-inventory] StockMovement logging failed (sale still recorded):", err)
  }

  return {
    orderEventId: txResult.orderEventId,
    invoiceNumber: txResult.invoiceNumber,
    customer: {
      id: txResult.customerId,
      name: txResult.customerName ?? null,
      phone: txResult.customerPhone ?? null,
    },
    subtotal: txResult.subtotal,
    taxAmount: txResult.taxAmount,
    discountAmount: txResult.totalDiscount,
    totalAmount: txResult.totalAmount,
    paidAmount: txResult.paidAmount,
    creditApplied: txResult.creditApplied,
    changeReturned: txResult.changeReturned,
    paymentStatus: txResult.paymentStatus,
    promotionsApplied: txResult.promotionsApplied,
    promotionSavings: txResult.promotionSavings,
  }
}

// ─── 3. getKiranaDashboard ───────────────────────────────────────────────────
export interface KiranaDashboard {
  todayRevenue: number
  todayOrders: number
  lowStockCount: number
  totalInventoryValue: number
  totalProducts: number
  totalCustomers: number
  recentSales: Array<{
    id: string
    invoiceNumber: string | null
    customerName: string | null
    customerPhone: string | null
    totalAmount: number
    paymentMode: string
    paymentStatus: string
    createdAt: Date
  }>
  lowStockItems: Array<{
    id: string
    name: string
    quantityInStock: number
    lowStockThreshold: number
    reorderLevel: number
    unitOfMeasure: string
  }>
}

export async function getKiranaDashboard(tenantId: string): Promise<KiranaDashboard> {
  const istToday = startOfTodayIST()
  const istTomorrow = new Date(istToday)
  istTomorrow.setDate(istTomorrow.getDate() + 1)

  const [
    todayOrdersAgg,
    lowStockCount,
    inventoryAgg,
    totalProducts,
    totalCustomers,
    recentSales,
    lowStockItems,
  ] = await Promise.all([
    db.orderEvent.aggregate({
      where: {
        tenantId,
        createdAt: { gte: istToday, lt: istTomorrow },
        status: { not: "cancelled" },
      },
      _sum: { totalAmount: true },
      _count: true,
    }),
    db.inventoryItem.count({
      where: {
        tenantId,
        isActive: true,
        quantityInStock: { lte: 0 },
      },
    }),
    db.inventoryItem.aggregate({
      where: { tenantId, isActive: true },
      _sum: { costPrice: true, quantityInStock: true },
    }),
    db.inventoryItem.count({ where: { tenantId, isActive: true } }),
    db.customer.count({ where: { tenantId } }),
    db.orderEvent.findMany({
      where: { tenantId, status: { not: "cancelled" } },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: {
        id: true,
        invoiceNumber: true,
        customerName: true,
        customerPhone: true,
        totalAmount: true,
        paymentMode: true,
        paymentStatus: true,
        createdAt: true,
      },
    }),
    db.inventoryItem.findMany({
      where: {
        tenantId,
        isActive: true,
        quantityInStock: { lte: db.inventoryItem.fields.reorderLevel },
      },
      select: {
        id: true,
        name: true,
        quantityInStock: true,
        lowStockThreshold: true,
        reorderLevel: true,
        unitOfMeasure: true,
      },
      orderBy: { quantityInStock: "asc" },
      take: 20,
    }),
  ])

  // Inventory value: sum(costPrice * quantityInStock). Prisma can't do row-level
  // multiply in aggregate, so we compute it via a second pass query.
  const itemsWithValue = await db.inventoryItem.findMany({
    where: { tenantId, isActive: true },
    select: { costPrice: true, quantityInStock: true },
  })
  const totalInventoryValue = itemsWithValue.reduce(
    (s, i) => s + (i.costPrice ?? 0) * i.quantityInStock,
    0
  )

  return {
    todayRevenue: todayOrdersAgg._sum.totalAmount ?? 0,
    todayOrders: todayOrdersAgg._count,
    lowStockCount,
    totalInventoryValue: round2(totalInventoryValue),
    totalProducts,
    totalCustomers,
    recentSales,
    lowStockItems,
  }
}

// ─── 4. adjustStock — atomic stock correction with audit (SuperPOS gap #18) ──
/**
 * Atomically adjust a product's stock by `delta` (positive = stock in,
 * negative = stock out) AND write a StockMovement audit row capturing the
 * before / after snapshot. The two operations are wrapped in db.$transaction
 * so the audit trail is always consistent with the inventory mutation.
 *
 * Use this INSTEAD of `PUT /api/v1/kirana/products/[id]` for any stock change
 * that should leave an audit trail (which is all of them). The product PUT
 * endpoint silently overwrites `quantityInStock` and breaks reconcileInventory().
 *
 * @param tenantId    Tenant scope.
 * @param productId   Target product.
 * @param delta       Stock change (negative for outward, positive for inward).
 * @param type        Movement type: ADJUSTMENT|DAMAGE|WASTAGE|INITIAL|TRANSFER.
 * @param reason      Optional human-readable reason ("5 units broken in transit").
 * @param createdBy   Optional user id.
 *
 * @returns The updated product (with new quantityInStock) + the StockMovement
 *          row id (for cross-referencing).
 */
export async function adjustStock(
  tenantId: string,
  productId: string,
  delta: number,
  type: StockMovementType,
  reason?: string,
  createdBy?: string
): Promise<{
  product: {
    id: string
    name: string
    quantityInStock: number
    unitOfMeasure: string
  }
  stockMovementId: string
  previousStock: number
  newStock: number
}> {
  if (delta === 0) {
    throw new Error("adjustStock: delta must be non-zero")
  }
  // Restrict to the audit-trail movement types. POS_SALE / RETURN / PURCHASE
  // are reserved for the sale / return / purchase pipelines — callers should
  // use those dedicated endpoints instead.
  const allowed: StockMovementType[] = ["ADJUSTMENT", "DAMAGE", "WASTAGE", "INITIAL", "TRANSFER"]
  if (!allowed.includes(type)) {
    throw new Error(
      `adjustStock: type "${type}" not allowed. Use one of: ${allowed.join(", ")}`
    )
  }

  const result = await db.$transaction(async (tx) => {
    // 1. Fetch the product inside the transaction (consistent snapshot).
    const product = await tx.inventoryItem.findUnique({
      where: { id: productId },
      select: { id: true, name: true, quantityInStock: true, unitOfMeasure: true, tenantId: true, isActive: true },
    })
    if (!product) {
      throw new Error(`Product ${productId} not found`)
    }
    if (product.tenantId !== tenantId) {
      throw new Error(`Product ${productId} does not belong to tenant ${tenantId}`)
    }
    if (!product.isActive && type !== "INITIAL") {
      throw new Error(`Product "${product.name}" is inactive — cannot adjust stock`)
    }

    // 2. Capture previousStock BEFORE the mutation.
    const previousStock = product.quantityInStock
    const projectedNewStock = round2(previousStock + delta)

    // 3. Race guard for outward movements — don't allow negative stock
    //    (except INITIAL which is allowed to set any positive value).
    if (projectedNewStock < 0 && type !== "INITIAL") {
      throw new Error(
        `adjustStock: cannot reduce "${product.name}" below 0 (have ${previousStock}, trying to apply delta ${delta})`
      )
    }

    // 4. Atomic increment/decrement via Prisma's atomic update operator.
    const updated = await tx.inventoryItem.update({
      where: { id: productId },
      data: { quantityInStock: { increment: delta } },
      select: { id: true, name: true, quantityInStock: true, unitOfMeasure: true },
    })

    // 5. Re-check for negative stock (race guard against concurrent decrements).
    if (updated.quantityInStock < 0 && type !== "INITIAL") {
      throw new Error(
        `Race condition: stock for "${updated.name}" went negative after adjustment (got ${updated.quantityInStock})`
      )
    }

    // 6. Write the StockMovement audit row inside the same transaction.
    const movement = await tx.stockMovement.create({
      data: {
        tenantId,
        productId,
        productName: product.name,
        type,
        quantityChange: delta,
        previousStock,
        newStock: updated.quantityInStock,
        reason: reason ?? `${type} adjustment`,
        referenceType: "Manual",
        createdBy,
      },
      select: { id: true },
    })

    return {
      product: {
        id: updated.id,
        name: updated.name,
        quantityInStock: updated.quantityInStock,
        unitOfMeasure: updated.unitOfMeasure,
      },
      stockMovementId: movement.id,
      previousStock,
      newStock: updated.quantityInStock,
    }
  })

  return result
}

// ─── Helpers ─────────────────────────────────────────────────────────────────
function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

function normaliseUnit(u: string): string {
  const unit = (u ?? "piece").toLowerCase().trim()
  const allowed = ["piece", "kg", "litre", "dozen", "carton", "box", "pack", "gram", "ml", "metre", "roll", "set", "bottle", "bar", "sachet", "bag", "can", "loose", "unit"]
  return allowed.includes(unit) ? unit : "piece"
}

async function generateSkuId(name: string): Promise<string> {
  const slug = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 20)
  const suffix = Math.random().toString(36).slice(2, 6).toUpperCase()
  return `${slug || "item"}-${suffix}`
}

function startOfTodayIST(date: Date = new Date()): Date {
  const offsetMs = 5.5 * 60 * 60 * 1000
  const istNow = new Date(date.getTime() + offsetMs)
  return new Date(Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate()))
}

/**
 * Safely parse the promotionApplied JSON column from an OrderEvent row.
 * Returns an empty array on parse failure (defensive — older rows may have
 * malformed JSON from before the gap fix was merged).
 */
function safeParsePromotionApplied(raw: string): AppliedPromotion[] {
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (p): p is AppliedPromotion =>
        !!p &&
        typeof p === "object" &&
        typeof (p as AppliedPromotion).promotionId === "string" &&
        typeof (p as AppliedPromotion).name === "string" &&
        typeof (p as AppliedPromotion).type === "string" &&
        typeof (p as AppliedPromotion).amountSaved === "number"
    )
  } catch {
    return []
  }
}
