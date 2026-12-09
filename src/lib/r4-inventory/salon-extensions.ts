// src/lib/r4-inventory/salon-extensions.ts
//
// R4 Inventory Manager — Phase 3: Salon Extensions.
//
// Professional vs retail stock split, slow-moving retail detection,
// + professional stock reorder with longer lead time.

import { db } from "@/lib/db"
import type { R4Opportunity } from "./opportunity-detector"
import type { StockFact } from "./vertical-dispatchers"

// ─── 3.1 Professional vs Retail Stock Split ──────────────────────────────────

export async function getSalonStockByType(
  tenantId: string,
): Promise<{ professional: any[]; retail: any[] }> {
  try {
    const products = await db.salonProduct.findMany({
      where: { tenantId, isActive: true },
      select: {
        id: true, name: true, quantity: true, lowStockThreshold: true,
        costPrice: true, sellPrice: true, inventoryType: true,
        category: true, lastSoldAt: true, supplier: true,
      },
      take: 500,
    }).catch(() => [])

    const professional = products.filter((p) => p.inventoryType === "professional")
    const retail = products.filter((p) => p.inventoryType === "retail")

    return { professional, retail }
  } catch (err: any) {
    console.error("[r4-salon] getSalonStockByType failed:", err?.message || err)
    return { professional: [], retail: [] }
  }
}

// ─── 3.2 Slow-Moving Retail Detection ────────────────────────────────────────

export async function detectSlowMovingRetail(
  tenantId: string,
  days: number = 60,
): Promise<R4Opportunity[]> {
  try {
    const { retail } = await getSalonStockByType(tenantId)
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000)

    const opportunities: R4Opportunity[] = []
    for (const item of retail) {
      // Slow-moving: lastSoldAt > cutoff OR lastSoldAt is null
      if (item.lastSoldAt && new Date(item.lastSoldAt) > cutoff) continue

      // Discount based on days since last sale
      const daysSince = item.lastSoldAt
        ? Math.floor((Date.now() - new Date(item.lastSoldAt).getTime()) / (24 * 60 * 60 * 1000))
        : 999
      let discount = 15
      if (daysSince > 180) discount = 40
      else if (daysSince > 90) discount = 25

      opportunities.push({
        type: "slow_moving",
        severity: "low",
        title: `Slow-Moving Retail: ${item.name} — last sold ${daysSince > 365 ? "never" : `${daysSince}d ago`}`,
        description: `Retail salon product "${item.name}" hasn't sold in ${daysSince > 365 ? "ever" : `${daysSince} days`}. ${item.quantity} units in stock. Propose a ${discount}% clearance discount (Phase 4 delegates to R5 for the broadcast).`,
        actionType: "slow_stock_discount",
        actionData: {
          productId: item.id,
          productType: "salon_product",
          productName: item.name,
          currentStock: item.quantity,
          unitCost: item.costPrice,
          unitPrice: item.sellPrice || 0,
          lastSoldAt: item.lastSoldAt?.toISOString() || null,
          category: item.category,
        },
        estimatedReach: 1,
        estimatedRevenue: item.quantity * (item.costPrice || 0) * 0.7,
        estimatedCost: 0,
      })
    }

    return opportunities
  } catch (err: any) {
    console.error("[r4-salon] detectSlowMovingRetail failed:", err?.message || err)
    return []
  }
}

// ─── 3.3 Professional Stock Reorder (different lead time) ────────────────────

export async function generateSalonProfessionalReorder(
  tenantId: string,
  productId: string,
  suggestedQty: number,
): Promise<string | null> {
  try {
    const product = await db.salonProduct.findUnique({
      where: { id: productId },
      select: { id: true, name: true, quantity: true, lowStockThreshold: true, costPrice: true, supplier: true },
    })
    if (!product) return null

    // Professional salon products have longer lead times (14-21 days)
    const leadTimeDays = 21

    const proposal = await db.aiActionProposal.create({
      data: {
        tenantId,
        roleId: "R4",
        proposalType: "reorder",
        title: `Professional Reorder: ${product.name} — ${suggestedQty} units`,
        description: `Professional salon product "${product.name}" is at ${product.quantity} (below threshold ${product.lowStockThreshold}). Professional product — please allow ${leadTimeDays} days for delivery from the distributor. Suggested qty: ${suggestedQty}.${product.supplier ? ` Supplier: ${product.supplier} (manual reorder).` : ""}`,
        actionData: JSON.stringify({
          source: "r4_inventory",
          opportunityType: "low_stock",
          productId: product.id,
          productType: "salon_product",
          productName: product.name,
          currentStock: product.quantity,
          suggestedQty,
          supplierId: null,
          supplierName: product.supplier || null,
          leadTimeDays,
          unitCost: product.costPrice,
          professional: true,
        }),
        status: "pending",
        autonomyTier: 2,
        priority: "medium",
      },
    })

    // Publish review.draft_ready
    try {
      const { publishReviewDraftReady } = await import("./event-publishing")
      await publishReviewDraftReady(tenantId, proposal.id, "reorder", `Professional Reorder: ${product.name}`)
    } catch {}

    return proposal.id
  } catch (err: any) {
    console.error("[r4-salon] generateSalonProfessionalReorder failed:", err?.message || err)
    return null
  }
}
