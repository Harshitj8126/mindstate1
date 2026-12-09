// exchange-valuation-service.ts — Z.AI VLM old product valuation.
//
// Electronics ERP Phase 2.
//
// When a customer wants to exchange an old TV/AC/phone for a new purchase,
// the dealer uploads a photo of the old unit. Phase 2 wires Z.AI VLM to
// detect brand + model from the photo, estimate age + condition + visible
// defects, and propose a market valuation range (low / mid / high) in INR
// for trade-in. The dealer reviews the AI suggestion + either accepts the
// mid value via confirmValuation or overrides with their own finalValuation.

import { db } from "../db"
import ZAI from "z-ai-web-dev-sdk"

// ─── Types ────────────────────────────────────────────────────────────────────

export interface ExchangeValuationResult {
  extractedJson: Record<string, any>
  confidence: number
  valuation_low: number
  valuation_mid: number
  valuation_high: number
  rawText: string
}

export interface ValuationAccuracyResult {
  totalValuations: number
  aiConfidenceAvg: number
  aiMidAvg: number
  finalAvg: number
  avgDelta: number // |final - aiMid| average
  avgDeltaPct: number
  acceptanceRate: number // % of cases where dealer accepted AI mid
}

// ─── Constants ────────────────────────────────────────────────────────────────

const PROMPT_VERSION = "exchange-valuation-v1"
const DEFAULT_MODEL = "glm-4v"

const SYSTEM_PROMPT = `You are an electronics trade-in valuation expert for the Indian second-hand market.
Analyze the old product image and detect:
- brand: brand name from any visible logo / text
- model: model number from any visible label
- category: TV | AC | refrigerator | washing machine | microwave | mobile | laptop | tablet | speaker | headphones | camera | other
- estimatedAgeYears: integer estimate of the product's age in years
- condition: excellent | good | fair | poor | not_working
- visibleDefects: list of visible issues (cracks / dents / rust / scratches / broken parts / missing parts)
- valuation_low: low-end trade-in value in INR (integer)
- valuation_mid: mid trade-in value in INR (integer)
- valuation_high: high-end trade-in value in INR (integer)
- reasoning: brief 1-line rationale

Return STRICT JSON only — no markdown, no commentary:
{
  "brand": string | null,
  "model": string | null,
  "category": string | null,
  "estimatedAgeYears": number | null,
  "condition": string,
  "visibleDefects": string[],
  "valuation_low": number,
  "valuation_mid": number,
  "valuation_high": number,
  "reasoning": string,
  "confidence": number
}`

// ─── runExchangeValuation ──────────────────────────────────────────────────────

export async function runExchangeValuation(
  tenantId: string,
  exchangeId: string,
  imageUrl?: string,
): Promise<ExchangeValuationResult> {
  const exchange = await db.elecExchange.findFirst({
    where: { id: exchangeId, tenantId },
    select: {
      id: true,
      oldProductImageUrls: true,
      oldProductBrand: true,
      oldProductModel: true,
      oldProductCategory: true,
      oldProductAgeYears: true,
      oldProductCondition: true,
    },
  })
  if (!exchange) throw new Error(`Exchange ${exchangeId} not found`)

  // Pick the first image: explicit param > first stored URL.
  let image = imageUrl ?? null
  if (!image && exchange.oldProductImageUrls) {
    try {
      const urls = JSON.parse(exchange.oldProductImageUrls) as string[]
      image = urls?.[0] ?? null
    } catch {
      image = null
    }
  }
  if (!image) {
    throw new Error(`Exchange ${exchangeId} has no old-product image to value`)
  }

  const started = Date.now()
  let extractedJson: Record<string, any> = {}
  let confidence = 0
  let rawText = ""
  let errorMessage: string | null = null

  try {
    const zai = await ZAI.create()
    const completion = await zai.chat.completions.create({
      model: DEFAULT_MODEL,
      messages: [
        {
          role: "user",
          content: [
            {
              type: "text",
              text: `${SYSTEM_PROMPT}

Known context from the dealer (use these as hints; trust the photo over the hints if they disagree):
- Declared brand: ${exchange.oldProductBrand || "unknown"}
- Declared model: ${exchange.oldProductModel || "unknown"}
- Declared category: ${exchange.oldProductCategory || "unknown"}
- Declared age (years): ${exchange.oldProductAgeYears ?? "unknown"}
- Declared condition: ${exchange.oldProductCondition || "unknown"}`,
            },
            { type: "image_url", image_url: { url: image } },
          ],
        },
      ],
      temperature: 0.1,
    } as any)

    rawText = completion.choices?.[0]?.message?.content || ""
    const parsed = extractJson(rawText)
    if (parsed) {
      extractedJson = parsed
      confidence = typeof parsed.confidence === "number" ? parsed.confidence : 0
    } else {
      errorMessage = "VLM did not return valid JSON"
    }
  } catch (err: any) {
    errorMessage = err?.message || String(err)
  }

  const processingMs = Date.now() - started

  const valuation_low = toInt(extractedJson.valuation_low)
  const valuation_mid = toInt(extractedJson.valuation_mid)
  const valuation_high = toInt(extractedJson.valuation_high)

  // Persist the AI valuation log row.
  await db.elecAiExchangeValuation.create({
    data: {
      tenantId,
      exchangeId,
      imageUrl: image,
      rawText,
      extractedJson: Object.keys(extractedJson).length ? JSON.stringify(extractedJson) : null,
      confidence,
      valuationSource: "ai-vlm",
      modelUsed: DEFAULT_MODEL,
      promptVersion: PROMPT_VERSION,
      processingMs,
      errorMessage,
    },
  })

  return { extractedJson, confidence, valuation_low, valuation_mid, valuation_high, rawText }
}

// ─── confirmValuation ──────────────────────────────────────────────────────────

export async function confirmValuation(
  tenantId: string,
  exchangeId: string,
  finalValuation: number,
) {
  if (finalValuation < 0) throw new Error(`finalValuation must be >= 0 (got ${finalValuation})`)

  const exchange = await db.elecExchange.findFirst({
    where: { id: exchangeId, tenantId },
    select: { id: true, status: true },
  })
  if (!exchange) throw new Error(`Exchange ${exchangeId} not found`)

  const updated = await db.elecExchange.update({
    where: { id: exchangeId },
    data: {
      valuationAmount: finalValuation,
      valuationBy: "dealer",
      valuationAt: new Date(),
      // Move the exchange into "valued" state if it was just "requested".
      status: exchange.status === "requested" ? "valued" : exchange.status,
    },
  })

  // Stamp the most-recent AI valuation log with the dealer's final value so
  // the accuracy report can compute AI-vs-dealer delta later.
  const latestAi = await db.elecAiExchangeValuation.findFirst({
    where: { tenantId, exchangeId },
    orderBy: { processedAt: "desc" },
    select: { id: true },
  })
  if (latestAi) {
    await db.elecAiExchangeValuation.update({
      where: { id: latestAi.id },
      data: { finalValuation },
    })
  }

  return updated
}

// ─── getValuationAccuracy ──────────────────────────────────────────────────────

export async function getValuationAccuracy(
  tenantId: string,
  dateRange: { from: Date; to: Date },
): Promise<ValuationAccuracyResult> {
  const logs = await db.elecAiExchangeValuation.findMany({
    where: {
      tenantId,
      processedAt: { gte: dateRange.from, lte: dateRange.to },
      errorMessage: null,
    },
    select: {
      confidence: true,
      extractedJson: true,
      finalValuation: true,
    },
  })

  const total = logs.length
  if (total === 0) {
    return {
      totalValuations: 0, aiConfidenceAvg: 0, aiMidAvg: 0, finalAvg: 0,
      avgDelta: 0, avgDeltaPct: 0, acceptanceRate: 0,
    }
  }

  let confidenceSum = 0
  let aiMidSum = 0
  let finalSum = 0
  let deltaSum = 0
  let acceptedCount = 0
  let dealerConfirmedCount = 0

  for (const log of logs) {
    confidenceSum += log.confidence ?? 0
    const ex = log.extractedJson ? safeParse(log.extractedJson, {}) : {}
    const aiMid = toInt(ex.valuation_mid)
    aiMidSum += aiMid
    if (log.finalValuation != null) {
      dealerConfirmedCount++
      finalSum += log.finalValuation
      const delta = Math.abs(log.finalValuation - aiMid)
      deltaSum += delta
      if (delta <= Math.max(aiMid * 0.05, 100)) acceptedCount++
    }
  }

  const avgDelta = dealerConfirmedCount ? deltaSum / dealerConfirmedCount : 0
  const aiMidAvg = aiMidSum / total
  const finalAvg = dealerConfirmedCount ? finalSum / dealerConfirmedCount : 0

  return {
    totalValuations: total,
    aiConfidenceAvg: Math.round((confidenceSum / total) * 100) / 100,
    aiMidAvg: Math.round(aiMidAvg),
    finalAvg: Math.round(finalAvg),
    avgDelta: Math.round(avgDelta),
    avgDeltaPct: aiMidAvg > 0 ? Math.round((avgDelta / aiMidAvg) * 1000) / 10 : 0,
    acceptanceRate: dealerConfirmedCount
      ? Math.round((acceptedCount / dealerConfirmedCount) * 1000) / 10
      : 0,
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

function toInt(v: any): number {
  const n = typeof v === "number" ? v : parseInt(String(v ?? ""), 10)
  return Number.isNaN(n) ? 0 : n
}

function safeParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}
