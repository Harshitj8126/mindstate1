// src/lib/r4-inventory/electronics-extensions.ts
//
// R4 Inventory Manager — Phase 3: Electronics Extensions.
//
// Serial tracking (ElecSerial), recall alert quarantine, BIS cert expiry
// → compliance alert (delegate to R7), + electronics reorder refinement.

import { db } from "@/lib/db"
import type { StockFact } from "./vertical-dispatchers"
import type { R4Opportunity } from "./opportunity-detector"

// ─── 5.1 Serial Tracking (ElecSerial) ────────────────────────────────────────

export async function getStockLevelsWithSerials(tenantId: string): Promise<StockFact[]> {
  try {
    const products = await (db as any).elecProduct?.findMany({
      where: { tenantId, isAvailable: true, isActive: true },
      select: {
        id: true, name: true, brand: true, stockQuantity: true, reservedStock: true,
        reorderLevel: true, costPrice: true, price: true, mrp: true,
        supplierId: true, recallAlert: true, bisCertExpiry: true, category: true,
        serials: { select: { id: true, soldAt: true, status: true } },
      },
      take: 500,
    }).catch(() => [])

    // Load supplier names
    const supplierIds = Array.from(new Set((products as any[]).map((p) => p.supplierId).filter(Boolean)))
    const suppliers = supplierIds.length > 0
      ? await db.supplier.findMany({ where: { id: { in: supplierIds } }, select: { id: true, businessName: true } }).catch(() => [])
      : []
    const supplierMap = new Map(suppliers.map((s) => [s.id, s.businessName]))

    const facts: StockFact[] = []
    for (const item of (products as any[]) || []) {
      // Count unsold serials (ElecSerial uses status="in_stock" + soldAt=null for unsold)
      let effectiveQty = (item.stockQuantity || 0) - (item.reservedStock || 0)
      if (item.serials && Array.isArray(item.serials) && item.serials.length > 0) {
        const unsoldSerials = item.serials.filter((s: any) => !s.soldAt && s.status !== "sold")
        effectiveQty = Math.min(effectiveQty, unsoldSerials.length)
      }

      facts.push({
        productId: item.id,
        productType: "elec_product",
        productName: item.name,
        quantity: effectiveQty,
        reorderLevel: item.reorderLevel || 5,
        lowStockThreshold: item.reorderLevel || 5,
        expiryDate: null,
        lastSoldAt: null,
        batchNumber: null,
        unitCost: item.costPrice,
        unitPrice: item.price || item.mrp || 0,
        supplierId: item.supplierId,
        supplierName: item.supplierId ? supplierMap.get(item.supplierId) || null : null,
        branchId: null,
        category: item.category,
        isLow: effectiveQty <= (item.reorderLevel || 5),
        isCritical: effectiveQty <= (item.reorderLevel || 5) * 0.5,
        daysToOut: null,
      })
    }
    return facts
  } catch (err: any) {
    console.error("[r4-electronics] getStockLevelsWithSerials failed:", err?.message || err)
    return []
  }
}

// ─── 5.2 Recall Alert Quarantine ─────────────────────────────────────────────

export async function quarantineRecallAlert(tenantId: string, productId: string): Promise<string | null> {
  try {
    const product = await (db as any).elecProduct?.findUnique({
      where: { id: productId },
      select: { id: true, name: true, brand: true, stockQuantity: true, recallAlert: true, supplierId: true },
    }).catch(() => null)

    if (!product || !product.recallAlert) return null

    // 1. Auto-quarantine — set isAvailable = false
    await (db as any).elecProduct?.update({
      where: { id: productId },
      data: { isAvailable: false },
    }).catch(() => {})

    // 2. Create a return_to_supplier AiActionProposal
    const proposal = await db.aiActionProposal.create({
      data: {
        tenantId,
        roleId: "R4",
        proposalType: "return_to_supplier",
        title: `⚠️ Recall Alert: ${product.name} (${product.brand || "Unknown brand"}) — quarantine + return to supplier`,
        description: `Product "${product.name}" has a manufacturer recall alert. ${product.stockQuantity} units quarantined (isAvailable set to false). On approval, create a PurchaseReturn to ship the recalled stock back to the supplier. Reason: ${product.recallReason || "Manufacturer recall alert"}.`,
        actionData: JSON.stringify({
          source: "r4_inventory",
          opportunityType: "recall_alert",
          productId: product.id,
          productType: "elec_product",
          productName: product.name,
          currentStock: product.stockQuantity,
          supplierId: product.supplierId,
          recallReason: product.recallReason || "Manufacturer recall alert",
        }),
        status: "pending",
        autonomyTier: 2, // approval_gated — Do Not #2
        priority: "high",
      },
    })

    // 3. Publish review.draft_ready (R7 includes in the briefing)
    try {
      const { publishReviewDraftReady } = await import("./event-publishing")
      await publishReviewDraftReady(tenantId, proposal.id, "return_to_supplier", `Recall Alert: ${product.name}`)
    } catch {}

    // 4. Log the quarantine
    await db.aiActionLog.create({
      data: {
        tenantId,
        roleId: "R4",
        actionType: "recall_quarantine",
        behaviorMode: "predictive",
        authorityTier: "approval_gated",
        reasoningTrace: JSON.stringify({
          productId: product.id,
          productName: product.name,
          recallReason: product.recallReason || "Manufacturer recall alert",
          quarantinedQty: product.stockQuantity,
          timestamp: new Date().toISOString(),
        }),
        result: `Product "${product.name}" quarantined due to recall alert`,
        duration: 0,
      },
    }).catch(() => {})

    return proposal.id
  } catch (err: any) {
    console.error("[r4-electronics] quarantineRecallAlert failed:", err?.message || err)
    return null
  }
}

// ─── 5.3 BIS Certification Expiry → Compliance Alert ──────────────────────────

export async function generateBisExpiryAlert(tenantId: string, productId: string): Promise<string | null> {
  try {
    const product = await (db as any).elecProduct?.findUnique({
      where: { id: productId },
      select: { id: true, name: true, brand: true, bisCertExpiry: true, category: true },
    }).catch(() => null)

    if (!product || !product.bisCertExpiry) return null

    const bisCertExpiry = new Date(product.bisCertExpiry)
    const daysToExpiry = Math.ceil((bisCertExpiry.getTime() - Date.now()) / (24 * 60 * 60 * 1000))
    if (daysToExpiry > 30 || daysToExpiry < 0) return null // only 0-30 days

    const proposal = await db.aiActionProposal.create({
      data: {
        tenantId,
        roleId: "R4",
        proposalType: "compliance_alert",
        title: `BIS Cert Expiry: ${product.name} — expires in ${daysToExpiry} days`,
        description: `BIS certification for "${product.name}" (${product.brand || "Unknown brand"}) expires on ${bisCertExpiry.toDateString()} (${daysToExpiry} days). Renew before this date to avoid sales restrictions. On approval, R7 will include this in the compliance tracker.`,
        actionData: JSON.stringify({
          source: "r4_inventory",
          opportunityType: "bis_expiry",
          productId: product.id,
          productType: "elec_product",
          productName: product.name,
          bisCertExpiry: bisCertExpiry.toISOString(),
          daysToExpiry,
        }),
        status: "pending",
        autonomyTier: 2,
        priority: "high",
      },
    })

    // Publish review.draft_ready (R7's compliance tracker will pick it up)
    try {
      const { publishReviewDraftReady } = await import("./event-publishing")
      await publishReviewDraftReady(tenantId, proposal.id, "compliance_alert", `BIS Cert Expiry: ${product.name} (${daysToExpiry}d)`)
    } catch {}

    return proposal.id
  } catch (err: any) {
    console.error("[r4-electronics] generateBisExpiryAlert failed:", err?.message || err)
    return null
  }
}

// ─── 5.4 Electronics Reorder Refinement ──────────────────────────────────────
//
// Electronics reorder is conservative (low-volume high-value):
// suggestedQty = max(reorderLevel × 2 - current_stock, 0) — no extra safety stock.
// The PO's notes include warranty terms + BIS certification status.

export async function refineElectronicsReorderQty(
  tenantId: string,
  productId: string,
  suggestedQty: number,
  currentStock: number,
  reorderLevel: number,
): Promise<{ adjustedQty: number; notes: string }> {
  try {
    const product = await (db as any).elecProduct?.findUnique({
      where: { id: productId },
      select: { warrantyMonths: true, bisCertExpiry: true, name: true },
    }).catch(() => null)

    // Conservative: max(reorderLevel × 2 - current_stock, 0) — no × 1.2 buffer
    const adjustedQty = Math.max(reorderLevel * 2 - currentStock, 0)

    // Build notes with warranty + BIS info
    const notesParts: string[] = []
    if (product?.warrantyMonths) {
      notesParts.push(`Warranty: ${product.warrantyMonths} months`)
    }
    if (product?.bisCertExpiry) {
      const daysToExpiry = Math.ceil((new Date(product.bisCertExpiry).getTime() - Date.now()) / (24 * 60 * 60 * 1000))
      if (daysToExpiry > 0 && daysToExpiry <= 90) {
        notesParts.push(`⚠️ BIS cert expires in ${daysToExpiry} days`)
      }
    }

    return {
      adjustedQty,
      notes: notesParts.length > 0 ? notesParts.join(". ") : "",
    }
  } catch {
    return { adjustedQty: suggestedQty, notes: "" }
  }
}
