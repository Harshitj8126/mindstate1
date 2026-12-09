// substitute-recommend-service.ts — Z.AI LLM out-of-stock substitute.
//
// Electronics ERP Phase 2.
//
// When a customer asks for a product that's out of stock, the dealer (or the
// chatbot) calls recommendSubstitute. Phase 2 pulls candidate products in the
// same category with similar price (±20%) + similar key specs, then asks
// Z.AI LLM to score + rank the top 3 by similarity × availability, with
// per-product reasons ("similar screen size, only ₹2K more, in stock").

import { db } from "../db"
import ZAI from "z-ai-web-dev-sdk"

// ─── Types ────────────────────────────────────────────────────────────────────

export interface SubstituteRecommendation {
  productId: string
  productName: string
  brand: string
  model: string | null
  price: number
  stockQty: number
  similarityScore: number // 0-100
  reasons: string[]
}

export interface SubstituteResult {
  original: {
    id: string
    name: string
    brand: string
    model: string | null
    price: number
    stockQty: number
  }
  recommendations: SubstituteRecommendation[]
}

export interface SubstituteStatsResult {
  totalRecommendations: number
  substituteSold: number
  originalBackInStockResold: number
  conversionRate: number // substituteSold / totalRecommendations
  revenueFromSubstitutes: number
}

// ─── Constants ────────────────────────────────────────────────────────────────

const PROMPT_VERSION = "substitute-recommend-v1"
const DEFAULT_MODEL = "glm-4-flash"
const PRICE_TOLERANCE = 0.2 // ±20%
const MIN_CANDIDATES = 3
const MAX_CANDIDATES = 12
const TOP_K = 3

const SYSTEM_PROMPT = `You are a product-substitution advisor for an Indian electronics retailer.
A customer asked for product X but it is out of stock. Recommend the top K substitutes from the candidate list.

Scoring criteria:
- similarityScore: 0-100, based on category match, key specs match (screen size / capacity / RAM / storage), brand tier match, price proximity
- prefer products with positive stockQty (in-stock substitutes are far more useful)
- if a candidate has stockQty=0, dock its score heavily

Return STRICT JSON only — no markdown, no commentary:
{
  "recommendations": [
    {
      "productId": string,
      "similarityScore": number,
      "reasons": string[]     // 2-4 short reasons
    }
  ]
}`

// ─── recommendSubstitute ───────────────────────────────────────────────────────

export async function recommendSubstitute(
  tenantId: string,
  originalProductId: string,
  customerPhone?: string | null,
): Promise<SubstituteResult> {
  const original = await db.elecProduct.findFirst({
    where: { id: originalProductId, tenantId },
    select: {
      id: true, name: true, brand: true, model: true, price: true,
      stockQuantity: true, category: true, subCategory: true,
      specsJson: true, imageUrls: true,
    },
  })
  if (!original) throw new Error(`Product ${originalProductId} not found`)

  // Pull candidate substitutes: same category, price within ±20%, exclude the
  // original, isActive=true.
  const low = original.price * (1 - PRICE_TOLERANCE)
  const high = original.price * (1 + PRICE_TOLERANCE)

  const candidatesRaw = await db.elecProduct.findMany({
    where: {
      tenantId,
      isActive: true,
      category: original.category,
      id: { not: original.id },
      price: { gte: low, lte: high },
    },
    select: {
      id: true, name: true, brand: true, model: true, price: true,
      stockQuantity: true, specsJson: true,
    },
    take: 50,
    orderBy: { price: "asc" },
  })

  // If too few same-category candidates, broaden to ±30% + any active product
  // (still same category) — fallback if the catalog is small.
  let candidates = candidatesRaw
  if (candidates.length < MIN_CANDIDATES) {
    const broaden = await db.elecProduct.findMany({
      where: {
        tenantId,
        isActive: true,
        category: original.category,
        id: { not: original.id, notIn: candidatesRaw.map((c) => c.id) },
      },
      select: {
        id: true, name: true, brand: true, model: true, price: true,
        stockQuantity: true, specsJson: true,
      },
      take: 50 - candidatesRaw.length,
      orderBy: { price: "asc" },
    })
    candidates = [...candidatesRaw, ...broaden]
  }

  // Still nothing usable? Broaden to any active product across categories.
  if (candidates.length === 0) {
    const anyActive = await db.elecProduct.findMany({
      where: { tenantId, isActive: true, id: { not: original.id } },
      select: {
        id: true, name: true, brand: true, model: true, price: true,
        stockQuantity: true, specsJson: true,
      },
      take: 12,
      orderBy: { price: "asc" },
    })
    candidates = anyActive
  }

  if (candidates.length === 0) {
    return {
      original: toOriginal(original),
      recommendations: [],
    }
  }

  // Score each candidate by a quick heuristic similarity first so we can
  // send only the most promising MAX_CANDIDATES to the LLM.
  const originalSpecs = original.specsJson ? safeParse(original.specsJson, {}) : {}
  const scored = candidates
    .map((c) => {
      const cSpecs = c.specsJson ? safeParse(c.specsJson, {}) : {}
      let s = 50 // baseline
      // Price proximity (closer is better).
      const priceDelta = Math.abs(c.price - original.price) / Math.max(original.price, 1)
      s += (1 - Math.min(1, priceDelta / PRICE_TOLERANCE)) * 20
      // Same brand bonus.
      if (c.brand.toLowerCase() === original.brand.toLowerCase()) s += 10
      // Spec key overlap.
      const origKeys = new Set(Object.keys(originalSpecs))
      const candKeys = Object.keys(cSpecs)
      const overlap = candKeys.filter((k) => origKeys.has(k)).length
      s += Math.min(20, overlap * 4)
      // Stock availability bonus.
      if (c.stockQuantity > 0) s += 10
      return { ...c, _heuristic: s }
    })
    .sort((a, b) => b._heuristic - a._heuristic)
    .slice(0, MAX_CANDIDATES)

  const userInput = JSON.stringify({
    original: {
      id: original.id, name: original.name, brand: original.brand,
      model: original.model, price: original.price, stockQty: original.stockQuantity,
      specs: originalSpecs,
    },
    candidates: scored.map((c) => ({
      productId: c.id, brand: c.brand, model: c.model, name: c.name,
      price: c.price, stockQty: c.stockQuantity,
      specs: c.specsJson ? safeParse(c.specsJson, {}) : {},
    })),
    topK: TOP_K,
  })

  let recommendations: SubstituteRecommendation[] = []
  let errorMessage: string | null = null

  try {
    const zai = await ZAI.create()
    const completion = await zai.chat.completions.create({
      model: DEFAULT_MODEL,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: userInput },
      ],
      temperature: 0.2,
    })
    const rawText = completion.choices?.[0]?.message?.content || ""
    const parsed = extractJson(rawText)
    const recs = Array.isArray(parsed?.recommendations) ? parsed.recommendations : []
    recommendations = recs
      .filter((r: any) => r && r.productId)
      .slice(0, TOP_K)
      .map((r: any) => {
        const c = scored.find((s) => s.id === String(r.productId))
        return {
          productId: String(r.productId),
          productName: c?.name ?? "",
          brand: c?.brand ?? "",
          model: c?.model ?? null,
          price: c?.price ?? 0,
          stockQty: c?.stockQuantity ?? 0,
          similarityScore: typeof r.similarityScore === "number" ? r.similarityScore : 0,
          reasons: Array.isArray(r.reasons) ? r.reasons.map(String) : [],
        }
      })
  } catch (err: any) {
    errorMessage = err?.message || String(err)
  }

  // Fallback: if LLM failed or returned nothing, use the heuristic top 3.
  if (recommendations.length === 0) {
    recommendations = scored.slice(0, TOP_K).map((c) => ({
      productId: c.id,
      productName: c.name,
      brand: c.brand,
      model: c.model,
      price: c.price,
      stockQty: c.stockQuantity,
      similarityScore: Math.round(c._heuristic),
      reasons: [
        c.stockQuantity > 0 ? "in stock" : "currently out of stock",
        `price ₹${c.price} (vs original ₹${original.price})`,
        c.brand.toLowerCase() === original.brand.toLowerCase() ? "same brand" : `alternative brand: ${c.brand}`,
      ],
    }))
  }

  // Persist the recommendation log.
  await db.elecAiSubstituteRecommend.create({
    data: {
      tenantId,
      originalProductId,
      recommendedProductIds: JSON.stringify(recommendations.map((r) => r.productId)),
      customerPhone: customerPhone ?? null,
      similarityJson: JSON.stringify({ recommendations, errorMessage }),
      modelUsed: DEFAULT_MODEL,
      promptVersion: PROMPT_VERSION,
      errorMessage,
    },
  })

  return {
    original: toOriginal(original),
    recommendations,
  }
}

// ─── getSubstituteStats ───────────────────────────────────────────────────────

export async function getSubstituteStats(
  tenantId: string,
  dateRange: { from: Date; to: Date },
): Promise<SubstituteStatsResult> {
  const logs = await db.elecAiSubstituteRecommend.findMany({
    where: {
      tenantId,
      processedAt: { gte: dateRange.from, lte: dateRange.to },
    },
    select: {
      id: true,
      originalProductId: true,
      recommendedProductIds: true,
      processedAt: true,
    },
  })

  const total = logs.length
  if (total === 0) {
    return {
      totalRecommendations: 0,
      substituteSold: 0,
      originalBackInStockResold: 0,
      conversionRate: 0,
      revenueFromSubstitutes: 0,
    }
  }

  // For each log, check if a sale happened in the next 14 days for any of the
  // recommended products (substituteSold) or the original (originalBackInStockResold).
  const windowMs = 14 * 24 * 60 * 60 * 1000
  let substituteSold = 0
  let originalResold = 0
  let revenue = 0

  for (const log of logs) {
    const recIds: string[] = log.recommendedProductIds
      ? safeParse(log.recommendedProductIds, [])
      : []
    const winFrom = log.processedAt
    const winTo = new Date(log.processedAt.getTime() + windowMs)

    const sales = await db.elecSale.findMany({
      where: {
        tenantId,
        saleDate: { gte: winFrom, lte: winTo },
        productId: { in: [log.originalProductId, ...recIds] },
      },
      select: { productId: true, salePrice: true },
    })
    const soldProductIds = new Set(sales.map((s) => s.productId))
    if (recIds.some((id) => soldProductIds.has(id))) {
      substituteSold++
      revenue += sales
        .filter((s) => recIds.includes(s.productId))
        .reduce((sum, s) => sum + (s.salePrice ?? 0), 0)
    }
    if (soldProductIds.has(log.originalProductId)) {
      originalResold++
    }
  }

  return {
    totalRecommendations: total,
    substituteSold,
    originalBackInStockResold: originalResold,
    conversionRate: total ? Math.round((substituteSold / total) * 1000) / 10 : 0,
    revenueFromSubstitutes: Math.round(revenue),
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function toOriginal(p: {
  id: string; name: string; brand: string; model: string | null; price: number; stockQuantity: number
}) {
  return {
    id: p.id, name: p.name, brand: p.brand,
    model: p.model, price: p.price, stockQty: p.stockQuantity,
  }
}

function extractJson(text: string): any {
  const cleaned = (text || "").replace(/```json\s*/g, "").replace(/```\s*/g, "").trim()
  const start = cleaned.indexOf("{")
  const end = cleaned.lastIndexOf("}")
  if (start === -1 || end === -1 || end <= start) return null
  try {
    return JSON.parse(cleaned.slice(start, end + 1))
  } catch {
    return null
  }
}

function safeParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}
