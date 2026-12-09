// product-compare-service.ts — Z.AI LLM use-case-aware product comparison.
//
// Electronics ERP Phase 2.
//
// Side-by-side comparison of two or more products from the catalog. With a
// use case ("gaming", "bright living room", "office work", "battery life"),
// the LLM recommends the best pick + explains why — useful for both the
// customer-facing chatbot and the dealer's sales-assist dashboard.

import { db } from "../db"
import ZAI from "z-ai-web-dev-sdk"

// ─── Types ────────────────────────────────────────────────────────────────────

export interface ProductCompareResult {
  specsTable: Array<Record<string, any>> // rows = [{ spec: "screen size", productA: 55, productB: 65 }, ...]
  products: Array<{
    id: string
    name: string
    brand: string
    model: string | null
    price: number
    specsJson: Record<string, any> | null
  }>
  recommendation: string | null
  reasoning: string | null
  recommendationProductId: string | null
}

export interface PopularComparePair {
  key: string
  label: string
  productIds: string[]
  cached: boolean
}

export interface ComparisonStatsResult {
  totalComparisons: number
  comparisonsWithUseCase: number
  topComparedProducts: Array<{ productId: string; productName: string; count: number }>
  conversionRate: number // % of comparisons that led to a sale within 7 days
}

// ─── Constants ────────────────────────────────────────────────────────────────

const PROMPT_VERSION = "product-compare-v1"
const DEFAULT_MODEL = "glm-4-flash"
const CONVERSION_WINDOW_DAYS = 7

const SYSTEM_PROMPT = `You are an electronics shopping advisor for an Indian electronics retailer.
Given a side-by-side comparison table of products + the customer's use case, recommend the best product for that use case.

Inputs:
- useCase: short natural-language use case (e.g. "gaming", "bright living room", "office work", "battery life", "budget phone under ₹15000")
- specsTable: array of rows, each row = { "spec": "<spec name>", "<productId>": "<value>", ... }
- products: array of { id, name, brand, model, price }

Return STRICT JSON only — no markdown, no commentary:
{
  "recommendationProductId": string,   // the id of the best product for the use case
  "recommendation": string,            // 1-line pick
  "reasoning": string                  // 2-3 sentence rationale tied to the use case
}`

// ─── compareProducts ───────────────────────────────────────────────────────────

export async function compareProducts(
  tenantId: string,
  productIds: string[],
  useCase?: string | null,
): Promise<ProductCompareResult> {
  if (!productIds || productIds.length < 2) {
    throw new Error("compareProducts needs at least 2 productIds")
  }
  if (productIds.length > 6) {
    throw new Error("compareProducts supports at most 6 productIds at a time")
  }

  // Fetch the products.
  const products = await db.elecProduct.findMany({
    where: { id: { in: productIds }, tenantId },
    select: {
      id: true, name: true, brand: true, model: true, price: true,
      specsJson: true, imageUrls: true, energyRating: true, warrantyMonths: true,
      mrp: true, category: true, subCategory: true,
    },
  })

  // Preserve the caller's order.
  const byId = new Map(products.map((p) => [p.id, p]))
  const ordered = productIds.map((id) => byId.get(id)).filter(Boolean) as typeof products
  if (ordered.length < 2) {
    throw new Error("At least 2 of the requested productIds were not found")
  }

  // Build the side-by-side specs table.
  const specsMapList = ordered.map((p) => ({
    id: p.id,
    specs: p.specsJson ? safeParse(p.specsJson, {}) : {},
  }))

  // Collect the union of all spec keys (insertion-ordered).
  const specKeys: string[] = []
  const seenKeys = new Set<string>()
  const pushKey = (k: string) => {
    if (!k || seenKeys.has(k)) return
    seenKeys.add(k)
    specKeys.push(k)
  }
  // Always include canonical fields first.
  for (const k of ["price", "mrp", "category", "subCategory", "energyRating", "warrantyMonths"]) {
    pushKey(k)
  }
  for (const s of specsMapList) {
    for (const k of Object.keys(s.specs)) pushKey(k)
  }

  const specsTable: Array<Record<string, any>> = specKeys.map((k) => {
    const row: Record<string, any> = { spec: k }
    for (const p of ordered) {
      let v: any
      if (k === "price") v = p.price
      else if (k === "mrp") v = p.mrp ?? null
      else if (k === "category") v = p.category
      else if (k === "subCategory") v = p.subCategory ?? null
      else if (k === "energyRating") v = p.energyRating ?? null
      else if (k === "warrantyMonths") v = p.warrantyMonths
      else {
        const specs = p.specsJson ? safeParse(p.specsJson, {}) : {}
        v = (specs as any)[k] ?? null
      }
      row[p.id] = v
    }
    return row
  })

  let recommendation: string | null = null
  let reasoning: string | null = null
  let recommendationProductId: string | null = null
  let errorMessage: string | null = null

  if (useCase && useCase.trim().length > 0) {
    try {
      const zai = await ZAI.create()
      const userInput = JSON.stringify({
        useCase: useCase.trim(),
        specsTable: specsTable.map((r) => {
          // The LLM does not need a verbose table; keep the structure compact.
          return r
        }),
        products: ordered.map((p) => ({
          id: p.id, name: p.name, brand: p.brand, model: p.model, price: p.price,
        })),
      })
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
      if (parsed) {
        recommendationProductId = parsed.recommendationProductId ? String(parsed.recommendationProductId) : null
        recommendation = parsed.recommendation ? String(parsed.recommendation) : null
        reasoning = parsed.reasoning ? String(parsed.reasoning) : null
      } else {
        errorMessage = "LLM did not return valid JSON"
      }
    } catch (err: any) {
      errorMessage = err?.message || String(err)
    }
  }

  // Persist the comparison log.
  await db.elecAiProductCompare.create({
    data: {
      tenantId,
      productIds: JSON.stringify(ordered.map((p) => p.id)),
      comparisonJson: JSON.stringify({
        useCase: useCase ?? null,
        specsTable,
        recommendation,
        reasoning,
        recommendationProductId,
      }),
      modelUsed: DEFAULT_MODEL,
      promptVersion: PROMPT_VERSION,
      errorMessage,
    },
  })

  return {
    specsTable,
    products: ordered.map((p) => ({
      id: p.id,
      name: p.name,
      brand: p.brand,
      model: p.model,
      price: p.price,
      specsJson: p.specsJson ? safeParse(p.specsJson, {}) : null,
    })),
    recommendation,
    reasoning,
    recommendationProductId,
  }
}

// ─── comparePopularProducts ────────────────────────────────────────────────────

const POPULAR_PAIRS: Array<{ key: string; label: string; matchers: Array<{ brand: string; model?: string }> }> = [
  { key: "samsung_qled_vs_lg_oled", label: "Samsung QLED vs LG OLED", matchers: [{ brand: "Samsung", model: "Q" }, { brand: "LG", model: "OLED" }] },
  { key: "iphone_vs_galaxy_s", label: "iPhone vs Galaxy S", matchers: [{ brand: "Apple", model: "iPhone" }, { brand: "Samsung", model: "Galaxy S" }] },
  { key: "oneplus_vs_xiaomi_flagship", label: "OnePlus vs Xiaomi flagship", matchers: [{ brand: "OnePlus" }, { brand: "Xiaomi" }] },
  { key: "voltas_vs_daikin_ac", label: "Voltas vs Daikin AC", matchers: [{ brand: "Voltas" }, { brand: "Daikin" }] },
  { key: "sony_vs_bose_headphones", label: "Sony vs Bose headphones", matchers: [{ brand: "Sony", model: "WH" }, { brand: "Bose" }] },
]

export async function comparePopularProducts(tenantId: string): Promise<PopularComparePair[]> {
  const all = await db.elecProduct.findMany({
    where: { tenantId, isActive: true },
    select: { id: true, name: true, brand: true, model: true, price: true, specsJson: true },
  })

  const out: PopularComparePair[] = []
  for (const pair of POPULAR_PAIRS) {
    const picks: string[] = []
    for (const m of pair.matchers) {
      const match = all.find((p) =>
        p.brand.toLowerCase() === m.brand.toLowerCase() &&
        (!m.model || (p.model || "").toLowerCase().includes(m.model.toLowerCase())),
      )
      if (match) picks.push(match.id)
    }
    if (picks.length >= 2) {
      out.push({ key: pair.key, label: pair.label, productIds: picks, cached: false })
    }
  }
  return out
}

// ─── getComparisonStats ────────────────────────────────────────────────────────

export async function getComparisonStats(
  tenantId: string,
  dateRange: { from: Date; to: Date },
): Promise<ComparisonStatsResult> {
  const logs = await db.elecAiProductCompare.findMany({
    where: {
      tenantId,
      processedAt: { gte: dateRange.from, lte: dateRange.to },
    },
    select: {
      id: true,
      productIds: true,
      comparisonJson: true,
      processedAt: true,
    },
  })

  const total = logs.length
  if (total === 0) {
    return {
      totalComparisons: 0,
      comparisonsWithUseCase: 0,
      topComparedProducts: [],
      conversionRate: 0,
    }
  }

  const productCount = new Map<string, number>()
  let withUseCase = 0

  for (const log of logs) {
    const ids: string[] = log.productIds ? safeParse(log.productIds, []) : []
    for (const id of ids) {
      productCount.set(id, (productCount.get(id) ?? 0) + 1)
    }
    const cmp: any = log.comparisonJson ? safeParse(log.comparisonJson, {}) : {}
    if (cmp?.useCase) withUseCase++
  }

  // Top compared products — fetch their names + sort by count.
  const topIds = Array.from(productCount.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([id]) => id)

  const topProducts = topIds.length
    ? await db.elecProduct.findMany({
        where: { id: { in: topIds }, tenantId },
        select: { id: true, name: true },
      })
    : []
  const nameById = new Map(topProducts.map((p) => [p.id, p.name]))

  const topComparedProducts = topIds
    .map((id) => ({
      productId: id,
      productName: nameById.get(id) ?? "(unknown)",
      count: productCount.get(id) ?? 0,
    }))
    .sort((a, b) => b.count - a.count)

  // Conversion = % of comparisons that led to an ElecSale within
  // CONVERSION_WINDOW_DAYS of the comparison. We approximate by checking
  // whether ANY of the compared products had a sale in the next 7 days
  // (any customer). For Phase 2 this is an upper-bound signal — exact
  // attribution requires linking the comparison to a customer phone.
  const windowEnd = new Date(dateRange.to.getTime() + CONVERSION_WINDOW_DAYS * 24 * 60 * 60 * 1000)
  const salesCount = await db.elecSale.count({
    where: {
      tenantId,
      saleDate: { gte: dateRange.from, lte: windowEnd },
      productId: { in: topIds.length ? topIds : { in: [] } },
    },
  })

  // Cap the conversion rate at 100% — we're reporting "comparison vs sale signal",
  // not a true per-customer conversion.
  const conversionRate = total
    ? Math.min(100, Math.round((salesCount / total) * 1000) / 10)
    : 0

  return {
    totalComparisons: total,
    comparisonsWithUseCase: withUseCase,
    topComparedProducts,
    conversionRate,
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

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
