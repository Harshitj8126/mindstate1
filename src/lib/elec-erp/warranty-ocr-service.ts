// warranty-ocr-service.ts — Z.AI VLM warranty card OCR.
//
// Electronics ERP Phase 2.
//
// Phase 1 stored warranty card images with ocrProcessedAt=null. Phase 2 wires
// Z.AI's VLM (vision-language model) to extract structured fields from the
// image: brand, model, serial number, warranty start/end, warranty months,
// terms, exclusions, inclusions, provider, customer name + phone.
//
// The "killer" workflow: the customer uploads a photo of the dealer-stamped
// warranty card via WhatsApp → runWarrantyOcr is called → if the model
// confidence is high enough the card is auto-populated; the dealer reviews +
// correctWarrantyOcr records the diff (so we can compute per-field AI
// accuracy over time).

import { db } from "../db"
import ZAI from "z-ai-web-dev-sdk"

// ─── Types ────────────────────────────────────────────────────────────────────

export interface WarrantyOcrResult {
  extractedJson: Record<string, any>
  confidence: number
  fieldConfidence: Record<string, number>
  rawText: string
  updatedCard: boolean
}

export interface WarrantyOcrFilter {
  saleId?: string
  customerPhone?: string
  limit?: number // default 50
}

export interface FieldCorrections {
  brand?: string
  model?: string
  serialNumber?: string
  warrantyStartDate?: string // ISO
  warrantyEndDate?: string // ISO
  warrantyMonths?: number
  terms?: string
  exclusions?: string
  inclusions?: string
  provider?: string
  customerName?: string
  customerPhone?: string
}

export interface OcrAccuracyResult {
  totalOcr: number
  manualCorrections: number
  fieldAccuracy: Record<string, number> // field → % AI was correct (no manual correction)
}

// ─── Constants ────────────────────────────────────────────────────────────────

const PROMPT_VERSION = "warranty-ocr-v1"
const DEFAULT_MODEL = "glm-4v"
const CONFIDENCE_THRESHOLD = 0.7
const BATCH_LIMIT = 50

const SYSTEM_PROMPT = `You are an OCR engine specialized for Indian electronics warranty cards.
Extract the following fields from the warranty card image:
- brand: brand name (e.g. Samsung, LG, Sony, Apple, Voltas, Daikin, Whirlpool)
- model: model number (e.g. UA55Q80T, WH-1000XM5, Galaxy S24 Ultra 256GB)
- serialNumber: serial number printed on the card (alphanumeric)
- warrantyStartDate: ISO YYYY-MM-DD if visible
- warrantyEndDate: ISO YYYY-MM-DD if visible
- warrantyMonths: integer warranty duration in months (e.g. 12, 24, 36)
- terms: warranty terms text (concise summary, max 200 chars)
- exclusions: what is NOT covered (concise list, max 200 chars)
- inclusions: what IS covered (concise list, max 200 chars)
- provider: warranty provider (brand or third-party)
- customerName: customer name printed on the card
- customerPhone: customer phone printed on the card (10-digit Indian, no +91)

Return STRICT JSON only — no markdown, no commentary:
{
  "brand": string | null,
  "model": string | null,
  "serialNumber": string | null,
  "warrantyStartDate": string | null,
  "warrantyEndDate": string | null,
  "warrantyMonths": number | null,
  "terms": string | null,
  "exclusions": string | null,
  "inclusions": string | null,
  "provider": string | null,
  "customerName": string | null,
  "customerPhone": string | null,
  "confidence": number,        // overall confidence 0-1
  "fieldConfidence": {        // per-field confidence 0-1
    "brand": number, "model": number, "serialNumber": number,
    "warrantyStartDate": number, "warrantyEndDate": number, "warrantyMonths": number,
    "terms": number, "exclusions": number, "inclusions": number,
    "provider": number, "customerName": number, "customerPhone": number
  }
}`

// ─── runWarrantyOcr ────────────────────────────────────────────────────────────

export async function runWarrantyOcr(
  tenantId: string,
  warrantyCardId: string,
): Promise<WarrantyOcrResult> {
  const card = await db.elecWarrantyCard.findFirst({
    where: { id: warrantyCardId, tenantId },
    select: { id: true, imageUrl: true },
  })
  if (!card) throw new Error(`Warranty card ${warrantyCardId} not found`)
  if (!card.imageUrl) throw new Error(`Warranty card ${warrantyCardId} has no image`)

  const started = Date.now()
  let extractedJson: Record<string, any> = {}
  let confidence = 0
  let fieldConfidence: Record<string, number> = {}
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
            { type: "text", text: SYSTEM_PROMPT },
            { type: "image_url", image_url: { url: card.imageUrl } },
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
      fieldConfidence = parsed.fieldConfidence && typeof parsed.fieldConfidence === "object"
        ? parsed.fieldConfidence
        : {}
    } else {
      errorMessage = "VLM did not return valid JSON"
    }
  } catch (err: any) {
    errorMessage = err?.message || String(err)
  }

  const processingMs = Date.now() - started

  // Persist the OCR log row.
  await db.elecAiWarrantyCardOcr.create({
    data: {
      tenantId,
      warrantyCardId,
      imageUrl: card.imageUrl,
      rawText,
      extractedJson: Object.keys(extractedJson).length ? JSON.stringify(extractedJson) : null,
      confidence,
      fieldConfidence: Object.keys(fieldConfidence).length ? JSON.stringify(fieldConfidence) : null,
      modelUsed: DEFAULT_MODEL,
      promptVersion: PROMPT_VERSION,
      processingMs,
      errorMessage,
    },
  })

  // Auto-populate the warranty card if confidence is high enough.
  let updatedCard = false
  if (confidence >= CONFIDENCE_THRESHOLD && !errorMessage) {
    const patch: any = {}
    if (extractedJson.brand) patch.brand = String(extractedJson.brand)
    if (extractedJson.model) patch.model = String(extractedJson.model)
    if (extractedJson.serialNumber) patch.serialNumber = String(extractedJson.serialNumber)
    if (extractedJson.warrantyStartDate) {
      const d = parseIsoDate(extractedJson.warrantyStartDate)
      if (d) patch.warrantyStartDate = d
    }
    if (extractedJson.warrantyEndDate) {
      const d = parseIsoDate(extractedJson.warrantyEndDate)
      if (d) patch.warrantyEndDate = d
    }
    if (extractedJson.warrantyMonths != null) {
      const m = parseInt(extractedJson.warrantyMonths, 10)
      if (!Number.isNaN(m)) patch.warrantyMonths = m
    }
    if (extractedJson.terms) patch.terms = String(extractedJson.terms)
    if (extractedJson.exclusions) patch.exclusions = String(extractedJson.exclusions)
    if (extractedJson.inclusions) patch.inclusions = String(extractedJson.inclusions)
    if (extractedJson.provider) patch.provider = String(extractedJson.provider)
    if (extractedJson.customerName) patch.customerName = String(extractedJson.customerName)
    if (extractedJson.customerPhone) patch.customerPhone = sanitizePhone(extractedJson.customerPhone)
    patch.ocrRawText = rawText
    patch.ocrConfidence = confidence
    patch.ocrProcessedAt = new Date()

    if (Object.keys(patch).length > 0) {
      await db.elecWarrantyCard.update({ where: { id: warrantyCardId }, data: patch })
      updatedCard = true
    }
  } else {
    // Even on low confidence, record ocrProcessedAt + rawText + confidence so
    // the bulk job doesn't reprocess the same card.
    await db.elecWarrantyCard.update({
      where: { id: warrantyCardId },
      data: {
        ocrRawText: rawText,
        ocrConfidence: confidence,
        ocrProcessedAt: new Date(),
      },
    })
  }

  return { extractedJson, confidence, fieldConfidence, rawText, updatedCard }
}

// ─── bulkRunWarrantyOcr ────────────────────────────────────────────────────────

export async function bulkRunWarrantyOcr(
  tenantId: string,
  filter: WarrantyOcrFilter = {},
): Promise<{ processed: number; succeeded: number; failed: number; avgConfidence: number; autoUpdated: number }> {
  const limit = Math.min(Math.max(filter.limit ?? BATCH_LIMIT, 1), 200)
  const where: any = { tenantId, ocrProcessedAt: null }
  if (filter.saleId) where.saleId = filter.saleId
  if (filter.customerPhone) where.customerPhone = filter.customerPhone

  const cards = await db.elecWarrantyCard.findMany({
    where,
    select: { id: true },
    take: limit,
    orderBy: { createdAt: "asc" },
  })

  let succeeded = 0
  let failed = 0
  let confidenceSum = 0
  let autoUpdated = 0

  for (const card of cards) {
    try {
      const result = await runWarrantyOcr(tenantId, card.id)
      succeeded++
      confidenceSum += result.confidence
      if (result.updatedCard) autoUpdated++
    } catch (err: any) {
      failed++
      console.error(`[warranty-ocr] card ${card.id} failed:`, err?.message)
    }
  }

  return {
    processed: cards.length,
    succeeded,
    failed,
    avgConfidence: succeeded ? Math.round((confidenceSum / succeeded) * 100) / 100 : 0,
    autoUpdated,
  }
}

// ─── correctWarrantyOcr ────────────────────────────────────────────────────────

export async function correctWarrantyOcr(
  tenantId: string,
  warrantyCardId: string,
  fieldCorrections: FieldCorrections,
) {
  const card = await db.elecWarrantyCard.findFirst({
    where: { id: warrantyCardId, tenantId },
    select: { id: true, brand: true, model: true, serialNumber: true, warrantyStartDate: true, warrantyEndDate: true, warrantyMonths: true, terms: true, exclusions: true, inclusions: true, provider: true, customerName: true, customerPhone: true },
  })
  if (!card) throw new Error(`Warranty card ${warrantyCardId} not found`)

  // Compute the diff (original vs corrected) for audit.
  const diff: Record<string, { before: any; after: any }> = {}
  const patch: any = {}

  const apply = (field: keyof FieldCorrections, col: string, parser?: (v: any) => any) => {
    const value = fieldCorrections[field]
    if (value === undefined) return
    const parsed = parser ? parser(value) : value
    const before = (card as any)[col]
    if (parsed !== before) {
      diff[field] = { before, after: parsed }
      patch[col] = parsed
    }
  }

  apply("brand", "brand")
  apply("model", "model")
  apply("serialNumber", "serialNumber")
  apply("warrantyStartDate", "warrantyStartDate", parseIsoDate)
  apply("warrantyEndDate", "warrantyEndDate", parseIsoDate)
  apply("warrantyMonths", "warrantyMonths", (v) => parseInt(v, 10))
  apply("terms", "terms")
  apply("exclusions", "exclusions")
  apply("inclusions", "inclusions")
  apply("provider", "provider")
  apply("customerName", "customerName")
  apply("customerPhone", "customerPhone", sanitizePhone)

  if (Object.keys(patch).length === 0) {
    return { card, diff: {}, updated: false }
  }

  const updated = await db.$transaction(async (tx) => {
    // Update the warranty card.
    const next = await tx.elecWarrantyCard.update({
      where: { id: warrantyCardId },
      data: patch,
    })

    // Append the diff to the most recent OCR log row for this card.
    const latestLog = await tx.elecAiWarrantyCardOcr.findFirst({
      where: { tenantId, warrantyCardId },
      orderBy: { processedAt: "desc" },
      select: { id: true },
    })
    if (latestLog) {
      await tx.elecAiWarrantyCardOcr.update({
        where: { id: latestLog.id },
        data: {
          manualCorrected: true,
          correctedFields: JSON.stringify(diff),
        },
      })
    }
    return next
  })

  return { card: updated, diff, updated: true }
}

// ─── getOcrAccuracy ───────────────────────────────────────────────────────────

export async function getOcrAccuracy(
  tenantId: string,
  dateRange: { from: Date; to: Date },
): Promise<OcrAccuracyResult> {
  const logs = await db.elecAiWarrantyCardOcr.findMany({
    where: {
      tenantId,
      processedAt: { gte: dateRange.from, lte: dateRange.to },
      errorMessage: null,
    },
    select: {
      correctedFields: true,
      fieldConfidence: true,
      manualCorrected: true,
    },
  })

  const totalOcr = logs.length
  if (totalOcr === 0) {
    return { totalOcr: 0, manualCorrections: 0, fieldAccuracy: {} }
  }

  const FIELD_KEYS: Array<keyof FieldCorrections> = [
    "brand", "model", "serialNumber", "warrantyStartDate", "warrantyEndDate",
    "warrantyMonths", "terms", "exclusions", "inclusions", "provider",
    "customerName", "customerPhone",
  ]

  const fieldCorrectCount: Record<string, number> = {}
  const fieldTotalCount: Record<string, number> = {}
  for (const k of FIELD_KEYS) {
    fieldCorrectCount[k] = 0
    fieldTotalCount[k] = 0
  }

  let manualCorrections = 0

  for (const log of logs) {
    if (log.manualCorrected) manualCorrections++
    const diff: Record<string, { before: any; after: any }> | null = log.correctedFields
      ? safeParse(log.correctedFields, null)
      : null

    for (const k of FIELD_KEYS) {
      // Skip fields where AI didn't return anything (no signal either way).
      const wasCorrected = diff ? !!diff[k] : false
      if (!wasCorrected) {
        // Only count as "AI correct" if the log actually extracted the field.
        // We can cheaply check fieldConfidence > 0.
        const fc = log.fieldConfidence ? safeParse(log.fieldConfidence, {}) : ({} as any)
        if ((fc as any)[k] && (fc as any)[k] > 0) {
          fieldCorrectCount[k]++
          fieldTotalCount[k]++
        }
      } else {
        fieldTotalCount[k]++
      }
    }
  }

  const fieldAccuracy: Record<string, number> = {}
  for (const k of FIELD_KEYS) {
    fieldAccuracy[k] = fieldTotalCount[k] > 0
      ? Math.round((fieldCorrectCount[k] / fieldTotalCount[k]) * 1000) / 10
      : 0
  }

  return { totalOcr, manualCorrections, fieldAccuracy }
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

function parseIsoDate(value: any): Date | null {
  if (!value) return null
  if (value instanceof Date) return value
  const d = new Date(String(value))
  if (Number.isNaN(d.getTime())) return null
  return d
}

function sanitizePhone(phone: any): string {
  if (!phone) return ""
  const digits = String(phone).replace(/\D/g, "")
  if (digits.length === 12 && digits.startsWith("91")) return digits.slice(2)
  if (digits.length === 10) return digits
  return digits
}

function safeParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}
