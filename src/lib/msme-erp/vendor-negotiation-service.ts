// vendor-negotiation-service.ts — AI vendor price comparison + negotiation hints.
//
// MSME ERP Phase 2.
//
// For each product the MSME buys from multiple suppliers, compute the price
// history per supplier and suggest the cheapest source. Z.AI LLM generates a
// Hindi/English negotiation hint.

import { db } from "../db"
import ZAI from "z-ai-web-dev-sdk"

export interface SupplierPriceInfo {
  supplierId: string
  supplierName: string
  lastPurchaseDate: Date
  lastPrice: number
  averagePrice: number
  minPrice: number
  maxPrice: number
  totalVolume: number
  isBestSource: boolean
}

export async function compareSupplierPrices(tenantId: string, productId: string, topN = 5) {
  // Fetch all Bill rows that contain this product in their items JSON.
  // The Bill.items field is a JSON string: [{itemId, name, qty, purchaseRate, ...}]
  const bills = await db.bill.findMany({
    where: { tenantId },
    select: {
      id: true, billDate: true, items: true,
      supplier: { select: { id: true, businessName: true } },
    },
  })

  // Parse each bill's items to find purchases of this product.
  const bySupplier = new Map<string, { prices: number[]; dates: Date[]; qty: number; supplierName: string }>()

  for (const bill of bills) {
    try {
      const items = JSON.parse(bill.items) as Array<{ itemId: string; purchaseRate: number; qty?: number }>
      for (const item of items) {
        if (item.itemId === productId) {
          const supplierId = bill.supplier?.id || "unknown"
          const supplierName = bill.supplier?.businessName || "Unknown"
          let e = bySupplier.get(supplierId)
          if (!e) {
            e = { prices: [], dates: [], qty: 0, supplierName }
            bySupplier.set(supplierId, e)
          }
          e.prices.push(item.purchaseRate)
          e.dates.push(bill.billDate)
          e.qty += item.qty || 1
        }
      }
    } catch {}
  }

  if (bySupplier.size === 0) return []

  const results: SupplierPriceInfo[] = Array.from(bySupplier.entries()).map(([supplierId, data]) => {
    const lastIdx = data.dates.reduce((max, d, i) => d > data.dates[max] ? i : max, 0)
    return {
      supplierId,
      supplierName: data.supplierName,
      lastPurchaseDate: data.dates[lastIdx],
      lastPrice: data.prices[lastIdx],
      averagePrice: data.prices.reduce((s, p) => s + p, 0) / data.prices.length,
      minPrice: Math.min(...data.prices),
      maxPrice: Math.max(...data.prices),
      totalVolume: data.qty,
      isBestSource: false,
    }
  })

  results.sort((a, b) => a.averagePrice - b.averagePrice)
  if (results.length > 0) results[0].isBestSource = true

  return results.slice(0, topN)
}

export async function suggestCheapestSource(tenantId: string, productId: string) {
  const suppliers = await compareSupplierPrices(tenantId, productId, 1)
  if (suppliers.length === 0) return null

  const best = suppliers[0]
  const allSuppliers = await compareSupplierPrices(tenantId, productId, 100)
  const avgOfAll = allSuppliers.reduce((s, x) => s + x.averagePrice, 0) / allSuppliers.length
  const savingsVsAvg = avgOfAll - best.averagePrice
  const savingsPct = avgOfAll > 0 ? Math.round((savingsVsAvg / avgOfAll) * 100) : 0

  return {
    supplierId: best.supplierId,
    supplierName: best.supplierName,
    lastPrice: best.lastPrice,
    averagePrice: best.averagePrice,
    savingsVsAvg,
    savingsPct,
  }
}

export async function negotiateHint(tenantId: string, productId: string): Promise<string> {
  const suppliers = await compareSupplierPrices(tenantId, productId, 5)
  if (suppliers.length === 0) return "No purchase history for this product."

  const cheapest = suppliers[0]
  const avgPrice = suppliers.reduce((s, x) => s + x.averagePrice, 0) / suppliers.length
  const savingsPct = avgPrice > 0 ? Math.round(((avgPrice - cheapest.averagePrice) / avgPrice) * 100) : 0

  // Z.AI LLM to generate a Hindi/English hint.
  try {
    const zai = await ZAI.create()
    const prompt = `You are a procurement assistant for an Indian MSME. Based on the supplier price data below, write a brief (1-2 sentence) negotiation hint in Hinglish (Hindi mixed with English) suggesting the cheapest supplier:

Product: ${productId}
Cheapest supplier: ${cheapest.supplierName} (avg ₹${cheapest.averagePrice.toFixed(2)})
Other suppliers' average: ₹${avgPrice.toFixed(2)}
Savings: ${savingsPct}%

Write a helpful, actionable hint. E.g. "Supplier A आपको बाकी suppliers से 12% कम दाम दे रहा है। आप फिर से उनसे best rate पूछ सकते हैं।"`

    const completion = await zai.chat.completions.create({
      messages: [{ role: "user", content: prompt }],
      temperature: 0.4,
    })
    return completion.choices[0]?.message?.content || `Supplier ${cheapest.supplierName} offers the lowest average price (${savingsPct}% below average).`
  } catch (err: any) {
    return `Supplier ${cheapest.supplierName} offers the lowest average price (${savingsPct}% below average). Consider negotiating for bulk rates.`
  }
}

export async function getBulkSuggestCheapestSources(tenantId: string) {
  // Get all products purchased in last 90 days.
  const since = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000)
  const bills = await db.bill.findMany({
    where: { tenantId, billDate: { gte: since } },
    select: { items: true },
  })

  const productIds = new Set<string>()
  for (const b of bills) {
    try {
      const items = JSON.parse(b.items) as Array<{ itemId: string }>
      for (const i of items) productIds.add(i.itemId)
    } catch {}
  }

  const suggestions = []
  for (const pid of productIds) {
    const s = await suggestCheapestSource(tenantId, pid)
    if (s) suggestions.push({ productId: pid, ...s })
  }
  return suggestions
}
