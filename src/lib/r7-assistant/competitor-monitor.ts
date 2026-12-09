// src/lib/r7-assistant/competitor-monitor.ts
//
// R7 Personal Assistant — Phase 5: Competitor Price Monitor.
//
// Periodically scans competitor prices for the tenant's top products + alerts
// the owner when their price is >10% above or below the market average.
//
// Phase 5 Do Not #4: "Do NOT share competitor price data with the competitor.
// The competitor price data is for the owner's eyes only. R7 does NOT send
// competitor prices to customers or staff."
//
// ─── Scan strategy ──────────────────────────────────────────────────────────
// 1. Load the tenant's top 20 products (by sales volume from OrderEvent or
//    by InventoryItem stock value).
// 2. For each product, search for competitor prices:
//    - For kirana/retail: web search for the product on online grocery
//      platforms (BigBasket, Grofers, Amazon Pantry).
//    - For electronics: Amazon, Flipkart, Croma.
//    - For pharmacy: 1mg, Apollo Pharmacy, Netmeds.
// 3. Compare the owner's price with the competitor's price.
// 4. Create R7CompetitorPrice rows (one per product per scan).
// 5. Alert the owner if:
//    - Owner's price >10% above the competitor → "Your {product} is priced
//      ₹{X} above the market average. Consider lowering to ₹{Y}."
//    - Owner's price >10% below the competitor → "Your {product} is priced
//      ₹{X} below the market. You could raise to ₹{Y} and still be
//      competitive."
//
// ─── Web search integration ──────────────────────────────────────────────────
// Uses the existing z-ai-web-dev-sdk web_search function (via the web-search
// service). The search returns snippets with prices — we parse the prices
// from the snippets using regex.

import { db } from "@/lib/db"
import { sendMessage } from "@/lib/whatsapp-service"
import { formatINR } from "@/lib/kirana-upi"

// ─── Types ───────────────────────────────────────────────────────────────────

export interface CompetitorScanResult {
  productsChecked: number
  priceChanges: number
  alerts: CompetitorPriceAlert[]
  errors: string[]
}

export interface CompetitorPriceAlert {
  productName: string
  ownerPrice: number
  competitorPrice: number
  priceDiff: number
  direction: "above_market" | "below_market"
  message: string
}

// ─── Constants ───────────────────────────────────────────────────────────────

const ALERT_THRESHOLD_PCT = 0.10  // 10% above/below market
const TOP_PRODUCTS_LIMIT = 20

// ─── 5.1 scanCompetitorPrices ────────────────────────────────────────────────
//
// Runs weekly (via a cron or triggered by the owner "check competitor prices").

export async function scanCompetitorPrices(
  tenantId: string,
): Promise<CompetitorScanResult> {
  const result: CompetitorScanResult = {
    productsChecked: 0,
    priceChanges: 0,
    alerts: [],
    errors: [],
  }

  try {
    // Load the tenant's top products
    const tenant = await db.tenant.findUnique({
      where: { id: tenantId },
      select: { businessType: true, ownerPhone: true, name: true, city: true },
    })
    if (!tenant) {
      result.errors.push("Tenant not found")
      return result
    }

    const products = await loadTopProducts(tenantId, tenant.businessType)
    result.productsChecked = products.length

    // For each product, search for competitor prices
    for (const product of products) {
      try {
        const competitorPrice = await searchCompetitorPrice(product.name, tenant.businessType, tenant.city)
        if (competitorPrice === null) continue

        const priceDiff = competitorPrice - product.ownerPrice
        const priceDiffPct = product.ownerPrice > 0 ? priceDiff / product.ownerPrice : 0

        // Store the competitor price snapshot
        await db.r7CompetitorPrice.create({
          data: {
            tenantId,
            productName: product.name,
            competitorPrice,
            ownerPrice: product.ownerPrice,
            priceDiff,
            source: "web_search",
            city: tenant.city,
          },
        })

        // Check if an alert is warranted (>10% difference)
        if (Math.abs(priceDiffPct) >= ALERT_THRESHOLD_PCT) {
          const alert: CompetitorPriceAlert = {
            productName: product.name,
            ownerPrice: product.ownerPrice,
            competitorPrice,
            priceDiff,
            direction: priceDiff > 0 ? "above_market" : "below_market",
            message: formatCompetitorAlert(product.name, product.ownerPrice, competitorPrice, priceDiff),
          }
          result.alerts.push(alert)
          result.priceChanges++
        }
      } catch (err: any) {
        result.errors.push(`${product.name}: ${String(err?.message || err).slice(0, 80)}`)
      }
    }

    // Send alerts to the owner (if any)
    if (result.alerts.length > 0 && tenant.ownerPhone) {
      const alertMsg = formatCompetitorAlertsSummary(result.alerts)
      try {
        await sendMessage(tenant.ownerPhone, alertMsg)
      } catch (err: any) {
        result.errors.push(`WhatsApp send failed: ${String(err?.message || err).slice(0, 80)}`)
      }
    }
  } catch (err: any) {
    result.errors.push(`Scan failed: ${String(err?.message || err).slice(0, 100)}`)
  }

  return result
}

// ─── 5.2 formatCompetitorAlertsSummary ────────────────────────────────────────
//
// Returns a market trend summary for the briefing.

export async function formatMarketTrendsForBriefing(tenantId: string): Promise<string> {
  // Load the most recent competitor price snapshots (last 7 days)
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
  const snapshots = await db.r7CompetitorPrice.findMany({
    where: { tenantId, createdAt: { gte: sevenDaysAgo } },
    orderBy: { createdAt: "desc" },
    take: 20,
  }).catch(() => [])

  if (snapshots.length === 0) return ""

  let msg = `📈 Market Trends (weekly):\n`
  for (const snap of snapshots.slice(0, 5)) {
    const diffPct = snap.ownerPrice > 0 ? (snap.priceDiff / snap.ownerPrice) * 100 : 0
    if (Math.abs(diffPct) >= ALERT_THRESHOLD_PCT * 100) {
      if (diffPct > 0) {
        msg += `- Your ${snap.productName} is ${formatINR(Math.abs(snap.priceDiff))} above the market average\n`
      } else {
        msg += `- Your ${snap.productName} is ${formatINR(Math.abs(snap.priceDiff))} below the market average\n`
      }
    }
  }
  return msg
}

// ─── 5.3 loadTopProducts ──────────────────────────────────────────────────────
//
// Loads the tenant's top products by sales volume (or by inventory value as
// a fallback).

async function loadTopProducts(
  tenantId: string,
  businessType: string,
): Promise<Array<{ name: string; ownerPrice: number }>> {
  // Try aggregating from OrderEvent items (last 30 days)
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
  const orders = await db.orderEvent.findMany({
    where: { tenantId, createdAt: { gte: thirtyDaysAgo }, status: { not: "cancelled" } },
    select: { items: true },
    take: 200,
  }).catch(() => [])

  const productMap = new Map<string, { qty: number; revenue: number }>()
  for (const o of orders) {
    try {
      const items = JSON.parse(o.items || "[]")
      for (const item of items) {
        const name = item.name || item.productName
        if (!name) continue
        const qty = item.quantity || 1
        const lineTotal = item.lineTotal || item.total || 0
        const existing = productMap.get(name) || { qty: 0, revenue: 0 }
        existing.qty += qty
        existing.revenue += lineTotal
        productMap.set(name, existing)
      }
    } catch {}
  }

  // Sort by revenue + take the top 20
  const topByRevenue = Array.from(productMap.entries())
    .map(([name, data]) => ({ name, qty: data.qty, revenue: data.revenue }))
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, TOP_PRODUCTS_LIMIT)

  // Look up the owner's current price for each product (from InventoryItem)
  const products: Array<{ name: string; ownerPrice: number }> = []
  for (const p of topByRevenue) {
    const item = await db.inventoryItem.findFirst({
      where: { tenantId, name: { contains: p.name.slice(0, 20) }, isAvailable: true },
      select: { unitPrice: true },
    }).catch(() => null)
    if (item && item.unitPrice > 0) {
      products.push({ name: p.name, ownerPrice: item.unitPrice })
    }
  }

  // If we have < 5 products from sales, fill the rest from InventoryItem (by stock value)
  if (products.length < 5) {
    const inventoryItems = await db.inventoryItem.findMany({
      where: { tenantId, isAvailable: true, unitPrice: { gt: 0 } },
      select: { name: true, unitPrice: true, quantityInStock: true },
      orderBy: { unitPrice: "desc" },
      take: TOP_PRODUCTS_LIMIT,
    }).catch(() => [])
    for (const item of inventoryItems) {
      if (products.find((p) => p.name === item.name)) continue
      products.push({ name: item.name, ownerPrice: item.unitPrice })
      if (products.length >= TOP_PRODUCTS_LIMIT) break
    }
  }

  return products
}

// ─── 5.4 searchCompetitorPrice ───────────────────────────────────────────────
//
// Uses the z-ai-web-dev-sdk web_search function to find the product on online
// platforms + parses the price from the search results.
//
// For test/dev environments, the web search may fail (no API key). In that
// case, returns null + the caller skips that product.

async function searchCompetitorPrice(
  productName: string,
  businessType: string,
  city?: string | null,
): Promise<number | null> {
  try {
    // Build the search query based on the vertical
    const platformHint = getPlatformHint(businessType)
    const locationHint = city ? ` in ${city}` : ""
    const query = `${productName} price${locationHint} ${platformHint}`

    // Use the existing web-search service
    const { webSearchAndAnswer } = await import("@/lib/web-search")
    const result = await webSearchAndAnswer(query, { language: "en" })

    // Parse the price from the answer + sources
    const price = parsePriceFromText(result.answer)
    if (price !== null) return price

    // Try parsing from the sources snippets
    for (const source of result.sources) {
      const sourcePrice = parsePriceFromText(source.snippet)
      if (sourcePrice !== null) return sourcePrice
    }

    return null
  } catch (err: any) {
    console.warn(`[r7-competitor] search for ${productName} failed:`, err?.message || err)
    return null
  }
}

function getPlatformHint(businessType: string): string {
  if (businessType === "electronics") return "Amazon Flipkart Croma"
  if (businessType === "medical_store") return "1mg Apollo Pharmacy Netmeds"
  if (businessType === "retail" || businessType === "kirana") return "BigBasket Grofers Amazon Pantry"
  return "online price"
}

function parsePriceFromText(text: string): number | null {
  // Look for patterns like "₹500", "Rs. 500", "INR 500", "price: 500"
  const matches = text.match(/(?:₹|rs\.?|inr|price:?)\s*(\d[\d,]*)/i)
  if (!matches) return null
  const price = parseFloat(matches[1].replace(/,/g, ""))
  return isNaN(price) ? null : price
}

function formatCompetitorAlert(
  productName: string,
  ownerPrice: number,
  competitorPrice: number,
  priceDiff: number,
): string {
  const diffPct = ownerPrice > 0 ? Math.abs(priceDiff / ownerPrice) * 100 : 0
  if (priceDiff > 0) {
    // Owner is more expensive
    return `⚠️ Your ${productName} is priced ${formatINR(Math.abs(priceDiff))} above the market average (${formatINR(competitorPrice)}). Consider lowering to ${formatINR(competitorPrice)}.`
  } else {
    // Owner is cheaper
    return `📈 Your ${productName} is priced ${formatINR(Math.abs(priceDiff))} below the market average (${formatINR(competitorPrice)}). You could raise to ${formatINR(competitorPrice)} and still be competitive.`
  }
}

function formatCompetitorAlertsSummary(alerts: CompetitorPriceAlert[]): string {
  let msg = `📈 Competitor Price Scan (${alerts.length} alerts):\n\n`
  for (const alert of alerts.slice(0, 5)) {
    msg += `${alert.message}\n`
  }
  if (alerts.length > 5) {
    msg += `\n...and ${alerts.length - 5} more. Check the dashboard → Competitor tab for the full list.`
  }
  return msg
}
