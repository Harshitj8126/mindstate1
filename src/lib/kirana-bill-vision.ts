// ─────────────────────────────────────────────────────────────────────────────
// Kirana vertical — Bill Scan Vision (Part 5: bharatshop port)
// ─────────────────────────────────────────────────────────────────────────────
// Sends a supplier-bill image (photo of an invoice from a wholesaler / biller)
// to the Z.AI glm-4v vision model and asks it to return structured JSON of the
// bill contents: supplier, invoice number, line items with per-line GST
// breakdown, totals, and a confidence score.
//
// Supports multilingual input (English / Hindi / Telugu / Tamil and more).
// Handles common Indian unit conversions (carton → cans, dozen → packs).
// Uses the same getZai() singleton + chat.completions.createVision pattern as
// src/lib/ocr-service.ts.

import ZAI from "z-ai-web-dev-sdk"

// ─── Z.AI singleton ──────────────────────────────────────────────────────────
let zaiInstance: Awaited<ReturnType<typeof ZAI.create>> | null = null

async function getZai() {
  if (!zaiInstance) {
    zaiInstance = await ZAI.create()
  }
  return zaiInstance
}

// ─── Public types ────────────────────────────────────────────────────────────
export interface BillItemTaxBreakdown {
  cgst: number
  sgst: number
  igst: number
}

export interface BillItem {
  name: string
  brand?: string
  quantity: number
  unit: string                  // piece | kg | litre | pack | box | dozen | carton | gram | ml
  unit_price: number            // per-unit price (excluding tax unless price-inclusive)
  total_price: number           // line total (including tax)
  mrp?: number                  // MRP if printed on the bill
  gst_rate: number              // 0 | 5 | 12 | 18 | 28
  tax_breakdown: BillItemTaxBreakdown
}

export type BillConfidence = "high" | "medium" | "low"

export interface ExtractedBill {
  supplier?: string
  invoiceNumber?: string
  invoiceDate?: string                  // ISO yyyy-mm-dd if parsable
  detectedLanguage?: string             // en | hi | te | ta | mr | gu | ...
  items: BillItem[]
  subtotal: number                      // pre-tax total
  tax_amount: number                    // total tax (CGST+SGST+IGST)
  grand_total: number                   // payable total
  confidence: BillConfidence
  extraction_notes?: string
  processing_time_ms: number
}

// ─── Prompt ──────────────────────────────────────────────────────────────────
// The model is told explicitly to:
//  - handle multilingual input (English/Hindi/Telugu/Tamil/Marathi/Gujarati)
//  - convert Indian unit conventions (carton → 24 cans, dozen → 12 packs, etc.)
//  - emit a strict GST breakdown per line (CGST+SGST for intra-state, IGST for
//    inter-state)
//  - score its own confidence in the extraction
//  - return ONLY a JSON object — no markdown fences, no commentary
const BILL_VISION_PROMPT = `You are an OCR + structured-data-extraction engine for Indian kirana / grocery store supplier bills.

Analyse the bill image carefully and return a JSON object with EXACTLY this shape:
{
  "supplier": "supplier / distributor / wholesaler name as printed (string, optional)",
  "invoiceNumber": "invoice / bill number (string, optional)",
  "invoiceDate": "YYYY-MM-DD or null",
  "detectedLanguage": "ISO 639-1 code of the bill's primary language (en|hi|te|ta|mr|gu|kn|pa|bn|ur|...)",
  "items": [
    {
      "name": "product name as printed (string)",
      "brand": "brand if visible (string, optional)",
      "quantity": "numeric quantity (number)",
      "unit": "one of: piece|kg|litre|pack|box|dozen|carton|gram|ml|metre|roll|set|bottle|bar|sachet|bag|can|loose",
      "unit_price": "per-unit price (number, excluding tax)",
      "total_price": "line total INCLUDING tax (number)",
      "mrp": "MRP if printed (number, optional)",
      "gst_rate": "0 | 5 | 12 | 18 | 28 (number)",
      "tax_breakdown": {
        "cgst": "CGST amount (number, 0 if inter-state)",
        "sgst": "SGST amount (number, 0 if inter-state)",
        "igst": "IGST amount (number, 0 if intra-state)"
      }
    }
  ],
  "subtotal": "sum of line totals before tax (number)",
  "tax_amount": "total tax = sum(cgst+sgst+igst) across all lines (number)",
  "grand_total": "payable total (number)",
  "confidence": "high|medium|low — your self-assessment of extraction accuracy",
  "extraction_notes": "any ambiguities, missing fields, or assumptions made (string, optional)"
}

IMPORTANT RULES:
1. Detect the bill's primary language — bills may be printed in English, Hindi (Devanagari), Telugu, Tamil, Marathi, Gujarati, or a mix. Normalise product names to Latin script but keep proper nouns as printed.
2. Convert Indian unit conventions if the bill uses them:
   - "carton" of 24 cans → quantity = 24, unit = "can" (or whatever the carton explicitly contains)
   - "dozen" → quantity = 12 if used as a multiplier, else keep unit = "dozen" with quantity = N
   - "strip" of 10 tablets → quantity = 10, unit = "piece" (only if the bill explicitly says so)
   - Otherwise keep the unit string the bill uses.
3. GST breakdown: if the bill shows CGST + SGST (intra-state), populate cgst and sgst, set igst = 0. If it shows IGST only (inter-state), set igst and cgst = sgst = 0. If the bill is unstructured (no tax breakdown shown), compute cgst = sgst = (total_price - unit_price*quantity) / 2 and igst = 0 — but mark confidence = "medium" or "low".
4. Confidence scoring:
   - "high" — all fields clearly legible, tax breakdown explicitly printed, no guessing.
   - "medium" — some fields inferred (e.g. tax breakdown computed from totals) or partially blurred.
   - "low" — many fields missing or illegible, values approximated.
5. Use null (not 0) for fields you genuinely cannot read.
6. Return ONLY the JSON object — no markdown code fences, no commentary, no leading/trailing text.`

// ─── Helpers ─────────────────────────────────────────────────────────────────
function stripCodeFences(raw: string): string {
  return raw
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim()
}

function coerceNumber(v: unknown, fallback = 0): number {
  if (typeof v === "number" && !isNaN(v)) return v
  if (typeof v === "string") {
    const n = parseFloat(v.replace(/[₹,\s]/g, ""))
    if (!isNaN(n)) return n
  }
  return fallback
}

function coerceString(v: unknown): string | undefined {
  if (typeof v === "string" && v.trim().length > 0) return v.trim()
  if (v === null) return undefined
  return undefined
}

function normaliseConfidence(v: unknown): BillConfidence {
  const c = String(v ?? "low").toLowerCase()
  if (c === "high" || c === "medium" || c === "low") return c
  return "low"
}

function normaliseItems(raw: unknown): BillItem[] {
  if (!Array.isArray(raw)) return []
  return raw
    .map((it: any): BillItem => {
      const tb = it?.tax_breakdown ?? {}
      return {
        name: String(it?.name ?? "").trim(),
        brand: coerceString(it?.brand),
        quantity: coerceNumber(it?.quantity, 1),
        unit: String(it?.unit ?? "piece").toLowerCase().trim() || "piece",
        unit_price: coerceNumber(it?.unit_price),
        total_price: coerceNumber(it?.total_price),
        mrp: typeof it?.mrp === "number" || typeof it?.mrp === "string" ? coerceNumber(it?.mrp) : undefined,
        gst_rate: coerceNumber(it?.gst_rate, 0),
        tax_breakdown: {
          cgst: coerceNumber(tb?.cgst),
          sgst: coerceNumber(tb?.sgst),
          igst: coerceNumber(tb?.igst),
        },
      }
    })
    .filter((it) => it.name.length > 0)
}

// ─── Main extractor ──────────────────────────────────────────────────────────
/**
 * Extract structured bill data from an image buffer using the Z.AI glm-4v VLM.
 *
 * @param buffer      Raw image bytes (JPEG/PNG/WebP). Should be pre-processed
 *                    via kirana-image-preprocessor.ts for best results.
 * @param mime        MIME type of the buffer.
 * @param preferredLanguage  Optional hint (e.g. "hi") — if the bill is
 *                    bilingual we bias output to this language.
 */
export async function extractBillItems(
  buffer: Buffer,
  mime: string,
  preferredLanguage?: string
): Promise<ExtractedBill> {
  const start = Date.now()
  const dataUrl = `data:${mime};base64,${buffer.toString("base64")}`

  const langHint = preferredLanguage
    ? `\n7. The store owner prefers ${preferredLanguage} — if the bill is bilingual, normalise product names into Latin script but keep proper nouns as printed.`
    : ""

  const prompt = BILL_VISION_PROMPT + langHint

  let raw = ""
  try {
    const zai = await getZai()
    const completion = await zai.chat.completions.createVision({
      model: "glm-4v",
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: prompt },
            { type: "image_url", image_url: { url: dataUrl } },
          ],
        },
      ],
      thinking: { type: "disabled" },
    })
    raw = (completion.choices?.[0]?.message?.content || "").trim()
  } catch (err: any) {
    console.error("[kirana-bill-vision] VLM call failed:", err?.message ?? err)
    return {
      items: [],
      subtotal: 0,
      tax_amount: 0,
      grand_total: 0,
      confidence: "low",
      extraction_notes: `VLM call failed: ${err?.message ?? "unknown error"}`,
      processing_time_ms: Date.now() - start,
    }
  }

  const cleaned = stripCodeFences(raw)

  let parsed: any
  try {
    parsed = JSON.parse(cleaned)
    // Tolerate the model wrapping output as { data: {...} }
    if (!parsed.supplier && !parsed.items && parsed.data) parsed = parsed.data
  } catch (err) {
    console.error("[kirana-bill-vision] JSON parse failed:", err)
    return {
      items: [],
      subtotal: 0,
      tax_amount: 0,
      grand_total: 0,
      confidence: "low",
      extraction_notes: `Failed to parse VLM JSON output. Raw length: ${raw.length} chars. First 200: ${raw.slice(0, 200)}`,
      processing_time_ms: Date.now() - start,
    }
  }

  const items = normaliseItems(parsed.items)
  const subtotal = coerceNumber(parsed.subtotal, items.reduce((s, i) => s + (i.unit_price * i.quantity), 0))
  const taxAmount = coerceNumber(parsed.tax_amount, items.reduce((s, i) => s + i.tax_breakdown.cgst + i.tax_breakdown.sgst + i.tax_breakdown.igst, 0))
  const grandTotal = coerceNumber(parsed.grand_total, subtotal + taxAmount)

  return {
    supplier: coerceString(parsed.supplier),
    invoiceNumber: coerceString(parsed.invoiceNumber),
    invoiceDate: coerceString(parsed.invoiceDate),
    detectedLanguage: coerceString(parsed.detectedLanguage) || preferredLanguage,
    items,
    subtotal,
    tax_amount: taxAmount,
    grand_total: grandTotal,
    confidence: normaliseConfidence(parsed.confidence),
    extraction_notes: coerceString(parsed.extraction_notes),
    processing_time_ms: Date.now() - start,
  }
}
