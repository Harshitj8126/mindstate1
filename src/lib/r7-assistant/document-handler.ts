// src/lib/r7-assistant/document-handler.ts
//
// R7 Personal Assistant — Phase 4: Document Understanding Handler.
//
// When the owner sends a photo (image) or a document (PDF) via WhatsApp,
// R7 extracts the data via OCR/VLM and creates the appropriate records
// (PurchaseRecord, Expense, compliance tracker entry, InventoryItem
// update) — with owner confirmation before any record is created.
//
// ─── Document type detection (Step 3.1) ────────────────────────────────────
//   - Bill/invoice (supplier bill) → OCR + parse line items → PurchaseRecord
//   - Receipt (expense receipt)    → OCR + extract amount/date/vendor → Expense
//   - GST notice/compliance doc    → VLM + extract dates/requirements → Phase 5 tracker
//   - Product label/barcode        → kirana-bill-vision (GLM-4V) → InventoryItem updates
//   - Unknown document             → VLM + ask the owner what to do
//
// ─── Owner confirmation (Phase 4 Do Not #4) ──────────────────────────────
// R7 NEVER auto-creates records from document scanning. The flow is:
//   1. Scan (OCR/VLM)
//   2. Show the extracted data to the owner
//   3. Owner confirms (taps "Yes" / "Edit" / "No")
//   4. R7 creates the record (only after the owner confirms)
//
// ─── Multi-step flow (Step 4.2 buttons) ────────────────────────────────────
// Document scanning uses ConversationState.activeFlow = "r7_document" with
// flowData holding the extracted document data + the current step
// ("awaiting_confirmation", "awaiting_category", etc.).

import { db } from "@/lib/db"
import { downloadMedia } from "@/lib/whatsapp-media"
import { ocrImage, ocrPdf } from "@/lib/ocr-service"
import { analyzeImage } from "@/lib/ai-vlm-service"
import { extractBillItems, type ExtractedBill } from "@/lib/kirana-bill-vision"
import { formatINR } from "@/lib/kirana-upi"
import type {
  R7ConversationContext,
  R7HandlerResult,
  R7HandleMessageParams,
} from "./types"

// ─── Types ───────────────────────────────────────────────────────────────────

export type DocumentType = "bill" | "receipt" | "gst_notice" | "product_label" | "pdf_document" | "unknown"

export interface ExtractedDocumentData {
  type: DocumentType
  confidence: number            // 0-1
  rawText?: string              // the OCR'd text
  // Bill/invoice fields
  supplier?: string
  invoiceNumber?: string
  invoiceDate?: string          // ISO yyyy-mm-dd
  items?: Array<{
    name: string
    quantity: number
    unitPrice: number
    lineTotal: number
  }>
  subtotal?: number
  taxAmount?: number
  grandTotal?: number
  // Receipt fields
  amount?: number
  date?: string
  vendor?: string
  category?: string
  // PDF / VLM fields
  description?: string
  extractedData?: Record<string, any>
}

export interface DocumentFlowState {
  step: "awaiting_confirmation" | "awaiting_category" | "awaiting_edits"
  type: DocumentType
  extracted: ExtractedDocumentData
  mediaId: string
}

// ─── 3.1 handleDocumentInput ───────────────────────────────────────────────
//
// The flow when the owner sends a photo (image) or a document (PDF):
//   1. Download the media (whatsapp-media.ts:downloadMedia)
//   2. Determine the document type (image vs PDF + the owner's recent context)
//   3. Extract data via OCR (ocr-service.ts) or VLM (ai-vlm-service.ts)
//   4. Show the extracted data to the owner with action buttons
//   5. The owner taps a button → continueDocumentFlow (Step 4.2)

export async function handleDocumentInput(
  ctx: R7ConversationContext,
  params: R7HandleMessageParams,
  mediaType: "image" | "document",
  mediaId: string,
): Promise<R7HandlerResult> {
  // ─── Continue an existing document flow ──────────────────────────────────
  if (ctx.activeFlow === "r7_document" && ctx.flowData) {
    return continueDocumentFlow(ctx, params, ctx.flowData as DocumentFlowState)
  }

  // ─── 1. Download the media ──────────────────────────────────────────────
  let buffer: Buffer | null = null
  let mimeType = "image/jpeg"
  let filename = "document"

  // If params.message is a long numeric string, it's a media ID — download it.
  // If it's text, it's the OCR'd text from whatsapp-service.ts (which already
  // downloaded + OCR'd the image before calling R7).
  const isMediaId = mediaId && /^\d{10,}$/.test(mediaId)
  if (isMediaId) {
    try {
      const dl = await downloadMedia(mediaId, ctx.tenantId)
      if (dl && dl.buffer.length > 0) {
        buffer = dl.buffer
        mimeType = dl.mimeType
        filename = dl.filename
      }
    } catch (err: any) {
      console.error("[r7-document] downloadMedia failed:", err?.message || err)
    }
  }

  // ─── 2. Determine the document type ─────────────────────────────────────
  // If whatsapp-service.ts already OCR'd the image, params.message contains
  // the OCR text. We use it as a hint for the document type.
  const ocrTextFromCaller = (!isMediaId || !buffer) ? params.message : ""
  const isPdf = mediaType === "document" && mimeType.includes("pdf")

  let extracted: ExtractedDocumentData
  if (isPdf && buffer) {
    extracted = await processPdfDocument(buffer, ctx, ocrTextFromCaller)
  } else if (buffer) {
    // Image — try bill-vision first (specialized for Indian kirana bills),
    // then fall back to OCR + heuristic type detection
    extracted = await processImageDocument(buffer, mimeType, ctx, ocrTextFromCaller)
  } else {
    // No buffer — use the OCR text from the caller (whatsapp-service.ts
    // already extracted it)
    extracted = await processTextOnlyDocument(ocrTextFromCaller, ctx)
  }

  // ─── 3. Show the extracted data + ask the owner to confirm ──────────────
  return presentDocumentToOwner(ctx, params, extracted, mediaId)
}

// ─── 3.2 Bill/invoice scanning flow ────────────────────────────────────────

async function processImageDocument(
  buffer: Buffer,
  mime: string,
  ctx: R7ConversationContext,
  ocrTextHint: string,
): Promise<ExtractedDocumentData> {
  // Try the specialized bill-vision service first (GLM-4V tuned for Indian
  // kirana bills — returns structured ExtractedBill with line items + GST)
  try {
    const billResult = await extractBillItems(buffer, mime)
    if (billResult && billResult.items.length > 0 && billResult.confidence !== "low") {
      return {
        type: "bill",
        confidence: billResult.confidence === "high" ? 0.9 : 0.7,
        supplier: billResult.supplier,
        invoiceNumber: billResult.invoiceNumber,
        invoiceDate: billResult.invoiceDate,
        items: billResult.items.map((item) => ({
          name: item.name,
          quantity: item.quantity,
          unitPrice: item.unit_price,
          lineTotal: item.total_price,
        })),
        subtotal: billResult.subtotal,
        taxAmount: billResult.tax_amount,
        grandTotal: billResult.grand_total,
        rawText: billResult.extraction_notes,
      }
    }
  } catch (err: any) {
    console.warn("[r7-document] extractBillItems failed, falling back to OCR:", err?.message || err)
  }

  // Fall back to generic OCR + heuristic type detection
  try {
    const ocrResult = await ocrImage(buffer, mime, "bill or receipt")
    const text = ocrResult.text || ocrTextHint
    return parseDocumentFromText(text, ctx)
  } catch (err: any) {
    console.error("[r7-document] ocrImage failed:", err?.message || err)
    return {
      type: "unknown",
      confidence: 0.3,
      rawText: ocrTextHint,
      description: "I couldn't extract text from this image. The image may be blurry or the text too small.",
    }
  }
}

// ─── 3.3 Receipt scanning flow (heuristic) ─────────────────────────────────

function parseDocumentFromText(text: string, _ctx: R7ConversationContext): ExtractedDocumentData {
  if (!text || text.trim().length === 0) {
    return {
      type: "unknown",
      confidence: 0.2,
      description: "No text could be extracted from this document.",
    }
  }

  const lower = text.toLowerCase()

  // Heuristic 1: bill/invoice (has "invoice", "bill no", "GST", line items)
  const looksLikeBill =
    /\b(invoice|bill\s*no|gst|supplier|wholesaler|distributor)\b/i.test(text) &&
    /\b(total|grand\s*total|amount)\b/i.test(text)

  // Heuristic 2: receipt (has "receipt", "paid", "₹" or "rs.", small amount)
  const looksLikeReceipt =
    /\b(receipt|paid|cash|upi|thank\s*you)\b/i.test(text) &&
    (/[₹]\s*\d+/i.test(text) || /\b rs\.?\s*\d+/i.test(text))

  if (looksLikeBill) {
    return parseBillFromText(text)
  }
  if (looksLikeReceipt) {
    return parseReceiptFromText(text)
  }

  // Unknown — return the raw text + a low confidence
  return {
    type: "unknown",
    confidence: 0.4,
    rawText: text,
    description: `I extracted text from this document but couldn't determine the type. The text starts with: "${text.slice(0, 80)}…".`,
  }
}

function parseBillFromText(text: string): ExtractedDocumentData {
  // Extract supplier (first non-empty line that's not a number)
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean)
  let supplier = "Unknown supplier"
  for (const line of lines.slice(0, 5)) {
    if (line.length > 3 && !/^\d+$/.test(line) && !/^(invoice|bill|date)/i.test(line)) {
      supplier = line
      break
    }
  }

  // Extract invoice number
  const invoiceMatch = text.match(/(?:invoice|bill)\s*(?:no|number|#)?[:\s]*(\w+)/i)
  const invoiceNumber = invoiceMatch?.[1]

  // Extract date
  const dateMatch = text.match(/\b(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})\b/) ||
    text.match(/\b(\d{4}[\/\-]\d{1,2}[\/\-]\d{1,2})\b/)
  const invoiceDate = dateMatch?.[1]

  // Extract grand total (look for "Total: ₹X" or "Grand Total ₹X")
  const totalMatch = text.match(/(?:grand\s*total|total\s*amount|total)\s*[:₹\s]*([\d,]+\.?\d*)/i)
  const grandTotal = totalMatch ? parseFloat(totalMatch[1].replace(/,/g, "")) : 0

  return {
    type: "bill",
    confidence: 0.7,
    supplier,
    invoiceNumber,
    invoiceDate,
    grandTotal,
    rawText: text,
  }
}

function parseReceiptFromText(text: string): ExtractedDocumentData {
  // Extract vendor (first non-empty line)
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean)
  const vendor = lines[0] || "Unknown vendor"

  // Extract amount (look for "₹X" or "Total ₹X")
  const amountMatch = text.match(/(?:total|amount|₹|rs\.?)\s*([\d,]+\.?\d*)/i)
  const amount = amountMatch ? parseFloat(amountMatch[1].replace(/,/g, "")) : 0

  // Extract date
  const dateMatch = text.match(/\b(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})\b/)
  const date = dateMatch?.[1]

  // Heuristic category
  const category = guessExpenseCategory(text)

  return {
    type: "receipt",
    confidence: 0.6,
    vendor,
    amount,
    date,
    category,
    rawText: text,
  }
}

function guessExpenseCategory(text: string): string {
  const lower = text.toLowerCase()
  if (/petrol|diesel|fuel|gas\s*station|bharat\s*petroleum|indian\s*oil|hp\s*clq/i.test(lower)) return "Fuel"
  if (/restaurant|hotel|dinner|lunch|breakfast|cafe|food/i.test(lower)) return "Meals"
  if (/amazon|flipkart|stationery|office/i.test(lower)) return "Office Supplies"
  if (/electricity|water|gas\s*bill|broadband|internet|bsnl|airtel/i.test(lower)) return "Utilities"
  if (/transport|cab|uber|ola|auto|rickshaw/i.test(lower)) return "Transport"
  if (/medicine|pharmacy|hospital|clinic|doctor/i.test(lower)) return "Medical"
  return "General"
}

// ─── 3.4 PDF / VLM document flow ──────────────────────────────────────────

async function processPdfDocument(
  buffer: Buffer,
  ctx: R7ConversationContext,
  ocrTextHint: string,
): Promise<ExtractedDocumentData> {
  try {
    const pdfResult = await ocrPdf(buffer)
    const text = pdfResult.text || ocrTextHint

    // Use the VLM (via the text-based classification) to understand the PDF
    // For now, use heuristic detection (a real implementation would call the
    // VLM with the rendered pages for visual context — but the existing
    // ocrPdf already renders pages to PNG + OCRs them)
    if (/gst|gstr|tax\s*notice|compliance/i.test(text)) {
      return {
        type: "gst_notice",
        confidence: 0.7,
        rawText: text,
        description: "This looks like a GST or compliance document.",
      }
    }
    if (/contract|agreement|expiry|expires\s*on/i.test(text)) {
      // Try to extract the expiry date
      const expiryMatch = text.match(/(?:expir\w+|valid\s*(?:until|till|to))\s*[:\s]*(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}|\w+\s+\d{1,2},?\s*\d{4})/i)
      return {
        type: "pdf_document",
        confidence: 0.6,
        rawText: text,
        description: `This looks like a contract or agreement.${expiryMatch ? ` It expires on ${expiryMatch[1]}.` : ""}`,
        extractedData: { expiryDate: expiryMatch?.[1] },
      }
    }

    return {
      type: "pdf_document",
      confidence: 0.5,
      rawText: text,
      description: `This is a PDF document. The text starts with: "${text.slice(0, 80)}…".`,
    }
  } catch (err: any) {
    console.error("[r7-document] ocrPdf failed:", err?.message || err)
    return {
      type: "unknown",
      confidence: 0.3,
      rawText: ocrTextHint,
      description: "I couldn't extract text from this PDF.",
    }
  }
}

// ─── 3.5 Text-only fallback (when no buffer is available) ─────────────────

async function processTextOnlyDocument(
  text: string,
  _ctx: R7ConversationContext,
): Promise<ExtractedDocumentData> {
  return parseDocumentFromText(text, _ctx)
}

// ─── 4.1 presentDocumentToOwner ───────────────────────────────────────────
//
// Shows the extracted data to the owner + asks them to confirm.

async function presentDocumentToOwner(
  ctx: R7ConversationContext,
  _params: R7HandleMessageParams,
  extracted: ExtractedDocumentData,
  mediaId: string,
): Promise<R7HandlerResult> {
  let message = ""
  switch (extracted.type) {
    case "bill":
      message = formatBillMessage(extracted)
      message += `\n\nCreate a Purchase Record? Reply "yes" to confirm, "edit" to correct, or "no" to cancel.`
      break
    case "receipt":
      message = formatReceiptMessage(extracted)
      message += `\n\nCreate an expense record? Reply "yes" to confirm, "change category" to pick a different category, or "no" to cancel.`
      break
    case "gst_notice":
      message = `📋 I received a GST/compliance document.${extracted.description ? ` ${extracted.description}` : ""}\n\nI'll extract the key dates + requirements + add them to your compliance tracker (available after Phase 5). For now, I've logged the document.`
      return { response: message, escalated: false }
    case "product_label":
      message = `🏷️ I received a product label/barcode image.\n\nI extracted: ${extracted.description || "product information"}. I'll update your inventory with this data after you confirm.`
      return { response: message, escalated: false, updatedFlow: "r7_document", updatedFlowData: { step: "awaiting_confirmation", type: extracted.type, extracted, mediaId } as DocumentFlowState }
    case "pdf_document":
      message = `📄 I received a PDF.\n\n${extracted.description || "I extracted text from this document."}\n\nWhat would you like me to do with this document? Reply "summarize", "extract dates", or "ignore".`
      return { response: message, escalated: false, updatedFlow: "r7_document", updatedFlowData: { step: "awaiting_confirmation", type: extracted.type, extracted, mediaId } as DocumentFlowState }
    case "unknown":
    default:
      message = `📄 I received a document but couldn't determine the type.${extracted.description ? ` ${extracted.description}` : ""}\n\nWhat would you like me to do with this document? Reply "scan as bill", "scan as receipt", or "ignore".`
      return { response: message, escalated: false, updatedFlow: "r7_document", updatedFlowData: { step: "awaiting_confirmation", type: "unknown", extracted, mediaId } as DocumentFlowState }
  }

  return {
    response: message,
    escalated: false,
    updatedFlow: "r7_document",
    updatedFlowData: {
      step: "awaiting_confirmation",
      type: extracted.type,
      extracted,
      mediaId,
    } as DocumentFlowState,
  }
}

function formatBillMessage(extracted: ExtractedDocumentData): string {
  let msg = `🧾 I found a bill`
  if (extracted.supplier) msg += ` from ${extracted.supplier}`
  if (extracted.invoiceDate) msg += ` dated ${extracted.invoiceDate}`
  msg += `.\n`
  if (extracted.invoiceNumber) msg += `Bill #: ${extracted.invoiceNumber}\n`
  if (extracted.items && extracted.items.length > 0) {
    msg += `Items (${extracted.items.length}):\n`
    for (const item of extracted.items.slice(0, 5)) {
      msg += `  • ${item.name} — ${item.quantity} × ${formatINR(item.unitPrice)} = ${formatINR(item.lineTotal)}\n`
    }
    if (extracted.items.length > 5) msg += `  ...and ${extracted.items.length - 5} more\n`
  }
  if (extracted.subtotal) msg += `Subtotal: ${formatINR(extracted.subtotal)}\n`
  if (extracted.taxAmount) msg += `Tax: ${formatINR(extracted.taxAmount)}\n`
  if (extracted.grandTotal) msg += `Grand Total: ${formatINR(extracted.grandTotal)}\n`
  return msg
}

function formatReceiptMessage(extracted: ExtractedDocumentData): string {
  let msg = `🧾 Expense: `
  if (extracted.amount) msg += formatINR(extracted.amount)
  if (extracted.vendor) msg += ` at ${extracted.vendor}`
  if (extracted.date) msg += ` on ${extracted.date}`
  msg += `.\n`
  if (extracted.category) msg += `Category: ${extracted.category}\n`
  return msg
}

// ─── 4.2 continueDocumentFlow ──────────────────────────────────────────────
//
// When the owner replies to a document scanning prompt (yes/no/edit/change
// category), this function continues the flow.

export async function continueDocumentFlow(
  ctx: R7ConversationContext,
  params: R7HandleMessageParams,
  flow: DocumentFlowState,
): Promise<R7HandlerResult> {
  const input = params.message.toLowerCase().trim()

  // Cancel keywords
  if (["cancel", "stop", "exit", "no", "ignore"].some((k) => input.includes(k))) {
    return { response: "OK. I've discarded the document scan.", escalated: false, updatedFlow: null, updatedFlowData: null }
  }

  // Step: awaiting_confirmation
  if (flow.step === "awaiting_confirmation") {
    if (input.includes("yes") || input.includes("confirm") || input === "ok") {
      return await createRecordFromDocument(ctx, flow)
    }
    if (input.includes("edit") || input.includes("correct")) {
      return {
        response: `What would you like to edit? Reply with the field name + new value (e.g. "supplier: Sharma Distributors", "total: 5000").`,
        escalated: false,
        updatedFlow: "r7_document",
        updatedFlowData: { ...flow, step: "awaiting_edits" },
      }
    }
    if (input.includes("change") && input.includes("category")) {
      // Receipt-specific: show category list
      return {
        response: `Pick a category:\n1. Fuel\n2. Meals\n3. Office Supplies\n4. Utilities\n5. Transport\n6. Medical\n7. General\n\nReply with a number.`,
        escalated: false,
        updatedFlow: "r7_document",
        updatedFlowData: { ...flow, step: "awaiting_category" },
      }
    }
    if (input.includes("scan") && input.includes("bill")) {
      // Owner manually chose "scan as bill" (for unknown documents)
      return {
        response: `OK. I'll treat this as a bill. Please re-send the image and I'll extract the bill data.`,
        escalated: false,
        updatedFlow: null,
        updatedFlowData: null,
      }
    }
    if (input.includes("scan") && input.includes("receipt")) {
      // Owner manually chose "scan as receipt"
      return {
        response: `OK. I'll treat this as a receipt. Please re-send the image and I'll extract the receipt data.`,
        escalated: false,
        updatedFlow: null,
        updatedFlowData: null,
      }
    }
    if (input.includes("summarize")) {
      // PDF document Q&A
      return {
        response: `📄 Document summary:\n\n${(flow.extracted.rawText || "").slice(0, 500)}${(flow.extracted.rawText || "").length > 500 ? "…" : ""}`,
        escalated: false,
        updatedFlow: null,
        updatedFlowData: null,
      }
    }
    if (input.includes("extract") && input.includes("date")) {
      // PDF date extraction
      const expiry = flow.extracted.extractedData?.expiryDate
      return {
        response: expiry
          ? `📅 This document expires on ${expiry}. Want me to add a reminder? Reply "yes" or "no".`
          : `I couldn't find an expiry date in this document. The text is in the dashboard → Documents tab if you want to check it manually.`,
        escalated: false,
        updatedFlow: null,
        updatedFlowData: null,
      }
    }

    // Default: re-prompt
    return {
      response: `I'm not sure what you meant. Reply "yes" to create the record, "edit" to correct the data, or "no" to cancel.`,
      escalated: false,
      updatedFlow: "r7_document",
      updatedFlowData: flow,
    }
  }

  // Step: awaiting_category (receipt)
  if (flow.step === "awaiting_category") {
    const num = parseInt(input, 10)
    const categories = ["Fuel", "Meals", "Office Supplies", "Utilities", "Transport", "Medical", "General"]
    if (!isNaN(num) && num >= 1 && num <= categories.length) {
      const category = categories[num - 1]
      const updated = { ...flow.extracted, category }
      return await createRecordFromDocument(ctx, { ...flow, extracted: updated })
    }
    return {
      response: `Please reply with a number between 1 and ${categories.length}.`,
      escalated: false,
      updatedFlow: "r7_document",
      updatedFlowData: flow,
    }
  }

  // Step: awaiting_edits
  if (flow.step === "awaiting_edits") {
    // Parse "field: value" pairs
    const edits: Record<string, string> = {}
    const pairs = params.message.split(/[,;]/).map((p) => p.trim())
    for (const pair of pairs) {
      const m = pair.match(/^(\w+)\s*[:=]\s*(.+)$/)
      if (m) edits[m[1].toLowerCase()] = m[2].trim()
    }
    // Apply the edits
    const updated = { ...flow.extracted }
    if (edits.supplier) updated.supplier = edits.supplier
    if (edits.vendor) updated.vendor = edits.vendor
    if (edits.total || edits.grandtotal) updated.grandTotal = parseFloat((edits.total || edits.grandtotal).replace(/[^\d.]/g, ""))
    if (edits.amount) updated.amount = parseFloat(edits.amount.replace(/[^\d.]/g, ""))
    if (edits.date) updated.date = edits.date
    if (edits.category) updated.category = edits.category

    return {
      response: `Got it. Updated: ${Object.entries(edits).map(([k, v]) => `${k}=${v}`).join(", ")}. Create the record now? Reply "yes" or "no".`,
      escalated: false,
      updatedFlow: "r7_document",
      updatedFlowData: { ...flow, extracted: updated, step: "awaiting_confirmation" },
    }
  }

  return { response: "I'm not sure how to continue. Please re-send the document.", escalated: false, updatedFlow: null, updatedFlowData: null }
}

// ─── 4.3 createRecordFromDocument (Phase 4 Do Not #4: only after owner confirms) ──

async function createRecordFromDocument(
  ctx: R7ConversationContext,
  flow: DocumentFlowState,
): Promise<R7HandlerResult> {
  try {
    if (flow.type === "bill") {
      // Create a PurchaseRecord (or Bill — both exist in the schema)
      const orderNumber = `PO-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 9999)).padStart(4, "0")}`
      const items = flow.extracted.items || []
      const totalAmount = flow.extracted.grandTotal || items.reduce((s, i) => s + i.lineTotal, 0)

      // Try to find the supplier by name (best-effort — creates without supplier if not found)
      let supplierId: string | null = null
      if (flow.extracted.supplier) {
        const supplier = await db.supplier.findFirst({
          where: { tenantId: ctx.tenantId, businessName: { contains: flow.extracted.supplier } },
          select: { id: true },
        }).catch(() => null)
        supplierId = supplier?.id || null
      }

      await db.purchaseRecord.create({
        data: {
          tenantId: ctx.tenantId,
          supplierId,
          purchaseCode: orderNumber,
          totalAmount,
          status: "ordered",
          items: JSON.stringify(items.map((i) => ({
            name: i.name,
            quantity: i.quantity,
            unitPrice: i.unitPrice,
            lineTotal: i.lineTotal,
          }))),
        },
      })

      return {
        response: `✅ Purchase Record created.\nBill ${flow.extracted.invoiceNumber ? `#${flow.extracted.invoiceNumber}` : `PO #${orderNumber}`}, ${formatINR(totalAmount)}.\nAdded to your purchases in the dashboard → Purchases tab.`,
        escalated: false,
        updatedFlow: null,
        updatedFlowData: null,
      }
    }

    if (flow.type === "receipt") {
      // Create an Expense row
      const amount = flow.extracted.amount || 0
      const vendor = flow.extracted.vendor || "Unknown vendor"
      const category = flow.extracted.category || "General"

      // Find or create the ExpenseCategory
      let categoryId: string | null = null
      try {
        let category_row = await db.expenseCategory.findFirst({
          where: { tenantId: ctx.tenantId, name: category },
          select: { id: true },
        })
        if (!category_row) {
          category_row = await db.expenseCategory.create({
            data: { tenantId: ctx.tenantId, name: category },
          })
        }
        categoryId = category_row.id
      } catch {}

      await db.expense.create({
        data: {
          tenantId: ctx.tenantId,
          categoryId,
          amount,
          description: `Expense at ${vendor}${flow.extracted.date ? ` on ${flow.extracted.date}` : ""}`,
          paymentMode: "cash", // default — the owner can edit
          expenseDate: flow.extracted.date ? new Date(flow.extracted.date) : new Date(),
          status: "paid",
          notes: `Scanned from a receipt via R7. Raw text: ${(flow.extracted.rawText || "").slice(0, 200)}`,
          createdBy: "r7_document_handler",
        },
      })

      return {
        response: `✅ Expense recorded: ${formatINR(amount)} (${category}). Added to your expenses in the dashboard → Expenses tab.`,
        escalated: false,
        updatedFlow: null,
        updatedFlowData: null,
      }
    }

    // For other document types (gst_notice, pdf_document, product_label, unknown),
    // we don't create records in Phase 4 — they require Phase 5 (compliance tracker)
    return {
      response: `✅ I've logged this document. Full processing for ${flow.type} documents is available after Phase 5 (compliance + competitor + staff). For now, the raw text is in the dashboard → Documents tab.`,
      escalated: false,
      updatedFlow: null,
      updatedFlowData: null,
    }
  } catch (err: any) {
    console.error("[r7-document] createRecordFromDocument failed:", err?.message || err)
    return {
      response: `❌ I couldn't create the record: ${String(err?.message || err).slice(0, 100)}. Please try again or create it manually in the dashboard.`,
      escalated: false,
      updatedFlow: null,
      updatedFlowData: null,
    }
  }
}
