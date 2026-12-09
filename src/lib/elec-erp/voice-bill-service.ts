// voice-bill-service.ts — Voice bill command parser using Z.AI LLM.
//
// Electronics ERP Phase 1.
//
// Used by the dashboard "Voice Bill" button. The counter staff speaks or
// types a natural-language sale command; the LLM parses it into a
// structured intent that the salesperson can confirm with one click:
//
//   "Sell one Samsung Galaxy S24 256GB graphite to Rahul Sharma phone 9876543210"
//   "iPhone 15 128GB pink, Anjali Kumar, 9811111111"
//   "ek LG 55 inch 4K TV bech do Priya ko, phone 9000012345"
//
// Phase 1 implements the parser (text in → structured intent out). Phase 2
// wires ASR (voice → text → intent). The LLM is asked to output a strict
// JSON shape with { productId?, quantity, customerName, customerPhone,
// salespersonId? } — we look up the productId from the product catalog
// using the brand + model strings the LLM extracted.

import { db } from "../db"
import ZAI from "z-ai-web-dev-sdk"

// ─── Types ────────────────────────────────────────────────────────────────────

export interface ParsedBillCommand {
  productId?: string | null
  productBrand?: string | null
  productModel?: string | null
  productVariant?: string | null // color / storage / size
  quantity: number
  customerName: string
  customerPhone: string
  salespersonId?: string | null
  warnings: string[]
  rawText: string
  matchedProduct: {
    id: string
    name: string
    brand: string
    model: string | null
    price: number
    stockQuantity: number
  } | null
}

// ─── parseVoiceBillCommand ──────────────────────────────────────────────────────

const SYSTEM_PROMPT = `You are an electronics retail billing assistant for an Indian electronics shop.
Parse the user's natural-language sale command into a strict JSON object.

Output schema (return ONLY this JSON, no markdown, no commentary):
{
  "productBrand": string | null,        // e.g. "Samsung", "Apple", "LG", "Sony", "OnePlus"
  "productModel": string | null,        // e.g. "Galaxy S24", "iPhone 15", "WH-1000XM5"
  "productVariant": string | null,     // color/storage/size, e.g. "256GB graphite", "55 inch 4K"
  "quantity": number,                   // default 1
  "customerName": string,               // e.g. "Rahul Sharma", "Anjali Kumar"
  "customerPhone": string,              // 10-digit Indian mobile, no +91 prefix, no spaces
  "salespersonId": string | null        // usually null unless mentioned
}

Rules:
- Extract customerPhone as a 10-digit string. Strip "+91", spaces, hyphens.
- If quantity is missing, default to 1.
- If customer name is missing, output empty string "".
- If product brand or model is ambiguous, do your best guess; leave null if unknown.
- Return ONLY the JSON object — no markdown fences, no preamble.`

export async function parseVoiceBillCommand(
  tenantId: string,
  text: string,
): Promise<ParsedBillCommand> {
  const rawText = (text || "").trim()
  if (!rawText) throw new Error("Empty voice bill command")

  let parsed: any = null
  try {
    const zai = await ZAI.create()
    const completion = await zai.chat.completions.create({
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: rawText },
      ],
      temperature: 0.1,
    })
    const content = completion.choices?.[0]?.message?.content || ""
    parsed = extractJson(content)
  } catch (err: any) {
    throw new Error(`Voice bill parse failed (LLM error): ${err?.message || err}`)
  }

  if (!parsed) {
    throw new Error("Voice bill parse failed: LLM did not return valid JSON")
  }

  const warnings: string[] = []

  const quantity = typeof parsed.quantity === "number" && parsed.quantity > 0
    ? parsed.quantity
    : 1
  const customerName = typeof parsed.customerName === "string" ? parsed.customerName.trim() : ""
  const customerPhone = sanitizePhone(parsed.customerPhone)
  const productBrand = parsed.productBrand || null
  const productModel = parsed.productModel || null
  const productVariant = parsed.productVariant || null
  const salespersonId = parsed.salespersonId || null

  if (!customerName) warnings.push("Customer name missing — please confirm.")
  if (!customerPhone) warnings.push("Customer phone missing — please confirm.")

  // Look up the product in the tenant catalog.
  const matched = await lookupProduct(tenantId, productBrand, productModel, productVariant)

  if (!matched) {
    warnings.push(`No product matched brand="${productBrand}" model="${productModel}".`)
  } else if (matched.stockQuantity < quantity) {
    warnings.push(
      `Insufficient stock: ${matched.stockQuantity} in stock (requested ${quantity}).`,
    )
  }

  return {
    productId: matched?.id ?? null,
    productBrand,
    productModel,
    productVariant,
    quantity,
    customerName,
    customerPhone,
    salespersonId,
    warnings,
    rawText,
    matchedProduct: matched,
  }
}

// ─── Product lookup ────────────────────────────────────────────────────────────

async function lookupProduct(
  tenantId: string,
  brand: string | null,
  model: string | null,
  variant: string | null,
): Promise<ParsedBillCommand["matchedProduct"] | null> {
  if (!brand && !model) return null

  // Build a Prisma OR query across brand + model + name.
  const conditions: any[] = []
  if (brand) conditions.push({ brand: { contains: brand } })
  if (model) conditions.push({ model: { contains: model } })
  if (model) conditions.push({ name: { contains: model } })
  if (variant) conditions.push({ name: { contains: variant } })

  const product = await db.elecProduct.findFirst({
    where: {
      tenantId,
      isActive: true,
      OR: conditions,
    },
    select: {
      id: true, name: true, brand: true, model: true,
      price: true, stockQuantity: true,
    },
  })

  if (!product) return null
  return {
    id: product.id,
    name: product.name,
    brand: product.brand,
    model: product.model,
    price: product.price,
    stockQuantity: product.stockQuantity,
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function extractJson(text: string): any {
  // Strip markdown fences if present.
  const cleaned = text.replace(/```json\s*/g, "").replace(/```\s*/g, "").trim()
  // Find the first { ... } block.
  const start = cleaned.indexOf("{")
  const end = cleaned.lastIndexOf("}")
  if (start === -1 || end === -1 || end <= start) return null
  try {
    return JSON.parse(cleaned.slice(start, end + 1))
  } catch {
    return null
  }
}

function sanitizePhone(phone: any): string {
  if (!phone) return ""
  const digits = String(phone).replace(/\D/g, "")
  // Strip leading 91 if 12 digits (India country code).
  if (digits.length === 12 && digits.startsWith("91")) return digits.slice(2)
  if (digits.length === 10) return digits
  // Last resort: keep whatever digits we have.
  return digits
}

// ═════════════════════════════════════════════════════════════════════════════
// Phase 2 — Voice-assisted billing pipeline (ASR → LLM parse → draft sale)
// ═════════════════════════════════════════════════════════════════════════════
//
// Phase 2 wires the full pipeline:
//
//   audioUrl  →  transcribeAudio (Z.AI ASR)         → ElecAiVoiceBill.transcript
//            →  parseTranscript  (Z.AI LLM)         → ElecAiVoiceBill.parsedJson
//            →  createDraftSale (ElecSale status=draft) → owner review
//            →  confirmDraftSale / rejectDraftSale
//
// processVoiceBillPipeline runs the first three end-to-end so the dealer gets
// a draft sale to review on the dashboard within seconds of speaking.

import { createSaleInvoice } from "./gst-billing-service"

// ─── Types ────────────────────────────────────────────────────────────────────

export interface TranscribeResult {
  voiceBillId: string
  transcript: string
  confidence: number
}

export interface ParseTranscriptResult {
  voiceBillId: string
  parsed: ParsedBillCommand
}

export interface CreateDraftSaleResult {
  voiceBillId: string
  saleId: string
  invoiceNumber: string
}

export interface ConfirmDraftSaleResult {
  saleId: string
  status: string
  invoiceId: string | null
  invoiceNumber: string | null
}

export interface RejectDraftSaleResult {
  saleId: string
  status: string
  reason: string
}

export interface VoiceBillPipelineResult {
  voiceBillId: string
  transcript: string
  parsed: ParsedBillCommand
  saleId: string
  invoiceNumber: string
  warnings: string[]
}

// ─── transcribeAudio ───────────────────────────────────────────────────────────

export async function transcribeAudio(
  tenantId: string,
  audioUrl: string,
): Promise<TranscribeResult> {
  if (!audioUrl) throw new Error("transcribeAudio requires an audioUrl")

  // Create the ElecAiVoiceBill row up-front so we have a stable voiceBillId
  // to attach transcript + parse results to (even if ASR fails).
  const voiceBill = await db.elecAiVoiceBill.create({
    data: {
      tenantId,
      audioUrl,
      status: "transcribing",
    },
  })

  const started = Date.now()
  let transcript = ""
  let confidence = 0
  let asrModelUsed: string | null = null
  let errorMessage: string | null = null

  try {
    // Fetch the audio bytes.
    const { buffer, mime } = await fetchAudio(audioUrl)
    const zai = await ZAI.create()
    const dataUrl = `data:${mime};base64,${buffer.toString("base64")}`

    const result = await zai.audio.asr.create({
      file: dataUrl,
      model: undefined, // SDK default
    } as any)

    transcript = (result as any)?.text || (result as any)?.transcription || ""
    if (!transcript) errorMessage = "ASR returned empty text"
    confidence = typeof (result as any)?.confidence === "number"
      ? (result as any).confidence
      : (transcript ? 0.85 : 0)
    asrModelUsed = (result as any)?.model ?? "zai-asr-default"
  } catch (err: any) {
    errorMessage = err?.message || String(err)
  }

  const processingMs = Date.now() - started
  const status = errorMessage ? "transcribe_failed" : "transcribed"

  await db.elecAiVoiceBill.update({
    where: { id: voiceBill.id },
    data: {
      transcript,
      transcriptConfidence: confidence,
      asrModelUsed,
      asrProcessingMs: processingMs,
      status,
      errorMessage,
      processedAt: new Date(),
    },
  })

  if (errorMessage) {
    throw new Error(`transcribeAudio failed: ${errorMessage}`)
  }
  return { voiceBillId: voiceBill.id, transcript, confidence }
}

// ─── parseTranscript ───────────────────────────────────────────────────────────

export async function parseTranscript(
  tenantId: string,
  voiceBillId: string,
): Promise<ParseTranscriptResult> {
  const voiceBill = await db.elecAiVoiceBill.findFirst({
    where: { id: voiceBillId, tenantId },
    select: { id: true, transcript: true },
  })
  if (!voiceBill) throw new Error(`Voice bill ${voiceBillId} not found`)
  if (!voiceBill.transcript) {
    throw new Error(`Voice bill ${voiceBillId} has no transcript to parse`)
  }

  const started = Date.now()
  let errorMessage: string | null = null
  let parseModelUsed: string | null = "glm-4-flash"

  let parsed: ParsedBillCommand | null = null
  try {
    parsed = await parseVoiceBillCommand(tenantId, voiceBill.transcript)
  } catch (err: any) {
    errorMessage = err?.message || String(err)
  }

  const processingMs = Date.now() - started

  await db.elecAiVoiceBill.update({
    where: { id: voiceBillId },
    data: {
      parsedJson: parsed ? JSON.stringify(parsed) : null,
      parseModelUsed,
      parseProcessingMs: processingMs,
      status: parsed ? "parsed" : "parse_failed",
      errorMessage: errorMessage ?? null,
    },
  })

  if (!parsed) throw new Error(`parseTranscript failed: ${errorMessage}`)
  return { voiceBillId, parsed }
}

// ─── createDraftSale ──────────────────────────────────────────────────────────

export async function createDraftSale(
  tenantId: string,
  voiceBillId: string,
): Promise<CreateDraftSaleResult> {
  const voiceBill = await db.elecAiVoiceBill.findFirst({
    where: { id: voiceBillId, tenantId },
    select: { id: true, parsedJson: true, draftSaleId: true },
  })
  if (!voiceBill) throw new Error(`Voice bill ${voiceBillId} not found`)
  if (voiceBill.draftSaleId) {
    throw new Error(`Voice bill ${voiceBillId} already has draft sale ${voiceBill.draftSaleId}`)
  }

  const parsedJson: ParsedBillCommand | null = voiceBill.parsedJson
    ? safeParseParsed(voiceBill.parsedJson)
    : null
  if (!parsedJson || !parsedJson.matchedProduct) {
    throw new Error(`Voice bill ${voiceBillId} has no parsed product to create a draft from`)
  }

  const product = parsedJson.matchedProduct
  const quantity = parsedJson.quantity > 0 ? parsedJson.quantity : 1
  const salePrice = product.price * quantity
  const warrantyMonths = await getProductWarrantyMonths(tenantId, product.id)
  const warrantyStart = new Date()
  const warrantyEnd = new Date(warrantyStart)
  warrantyEnd.setMonth(warrantyEnd.getMonth() + warrantyMonths)

  const invoiceNumber = await generateDraftInvoiceNumber(tenantId)
  const customerName = parsedJson.customerName || "Walk-in customer"
  const customerPhone = parsedJson.customerPhone || ""

  const sale = await db.elecSale.create({
    data: {
      tenantId,
      productId: product.id,
      productName: `${product.brand} ${product.name}`.trim(),
      customerName,
      customerPhone,
      invoiceNumber,
      salePrice,
      saleDate: new Date(),
      warrantyStartDate: warrantyStart,
      warrantyEndDate: warrantyEnd,
      status: "draft",
      notes: `Draft from voice bill ${voiceBillId}`,
      createdBy: "voice-bill-service",
    },
  })

  await db.elecAiVoiceBill.update({
    where: { id: voiceBillId },
    data: {
      draftSaleId: sale.id,
      status: "draft_created",
    },
  })

  return { voiceBillId, saleId: sale.id, invoiceNumber }
}

// ─── confirmDraftSale ─────────────────────────────────────────────────────────

export async function confirmDraftSale(
  tenantId: string,
  saleId: string,
): Promise<ConfirmDraftSaleResult> {
  const sale = await db.elecSale.findFirst({
    where: { id: saleId, tenantId },
    select: {
      id: true, status: true, customerName: true, customerPhone: true,
      productId: true, productName: true, salePrice: true,
    },
  })
  if (!sale) throw new Error(`Sale ${saleId} not found`)
  if (sale.status !== "draft") {
    throw new Error(`Sale ${saleId} is not a draft (status=${sale.status})`)
  }

  // Move to sold.
  await db.elecSale.update({
    where: { id: saleId },
    data: { status: "sold", saleDate: new Date() },
  })

  // Generate the GST invoice via the Phase 1 gst-billing-service.
  let invoiceId: string | null = null
  let invoiceNumber: string | null = null
  try {
    const invoice = await createSaleInvoice(tenantId, saleId, {
      customerName: sale.customerName,
      customerPhone: sale.customerPhone || undefined,
      paymentMethod: "cash", // Phase 2 default — owner edits later if split.
      invoiceDate: new Date(),
    })
    invoiceId = invoice.id
    invoiceNumber = invoice.invoiceNumber
  } catch (err: any) {
    // Even if invoicing fails, the sale is confirmed. We log + return.
    console.error(`[voice-bill] confirmDraftSale: invoice creation failed for ${saleId}:`, err?.message)
  }

  return {
    saleId,
    status: "sold",
    invoiceId,
    invoiceNumber,
  }
}

// ─── rejectDraftSale ──────────────────────────────────────────────────────────

export async function rejectDraftSale(
  tenantId: string,
  saleId: string,
  reason: string,
): Promise<RejectDraftSaleResult> {
  const sale = await db.elecSale.findFirst({
    where: { id: saleId, tenantId },
    select: { id: true, status: true, notes: true },
  })
  if (!sale) throw new Error(`Sale ${saleId} not found`)
  if (sale.status !== "draft") {
    throw new Error(`Sale ${saleId} is not a draft (status=${sale.status})`)
  }

  const newNotes = [sale.notes ?? "", `[rejected: ${reason}]`].filter(Boolean).join(" | ")
  await db.elecSale.update({
    where: { id: saleId },
    data: { status: "rejected", notes: newNotes },
  })

  return { saleId, status: "rejected", reason }
}

// ─── processVoiceBillPipeline ─────────────────────────────────────────────────

export async function processVoiceBillPipeline(
  tenantId: string,
  audioUrl: string,
): Promise<VoiceBillPipelineResult> {
  // 1. Transcribe → 2. Parse → 3. Create draft sale.
  const trans = await transcribeAudio(tenantId, audioUrl)
  const parsed = await parseTranscript(tenantId, trans.voiceBillId)
  const draft = await createDraftSale(tenantId, trans.voiceBillId)

  return {
    voiceBillId: trans.voiceBillId,
    transcript: trans.transcript,
    parsed: parsed.parsed,
    saleId: draft.saleId,
    invoiceNumber: draft.invoiceNumber,
    warnings: parsed.parsed.warnings,
  }
}

// ─── Phase 2 helpers ──────────────────────────────────────────────────────────

async function fetchAudio(url: string): Promise<{ buffer: Buffer; mime: string }> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`audio fetch failed: HTTP ${res.status}`)
  const contentType = res.headers.get("content-type") || "audio/webm"
  const arrayBuffer = await res.arrayBuffer()
  return { buffer: Buffer.from(arrayBuffer), mime: contentType }
}

async function getProductWarrantyMonths(tenantId: string, productId: string): Promise<number> {
  const p = await db.elecProduct.findFirst({
    where: { id: productId, tenantId },
    select: { warrantyMonths: true },
  })
  return p?.warrantyMonths ?? 12
}

async function generateDraftInvoiceNumber(tenantId: string): Promise<string> {
  // Draft invoices get a "DRAFT/{fy}/{seq:04d}" number — distinct from the
  // final INV/ numbers generated by gst-billing-service.createSaleInvoice.
  const now = new Date()
  const fy = fiscalYear(now)
  const prefix = `DRAFT/${fy}/`
  const count = await db.elecSale.count({
    where: { tenantId, invoiceNumber: { startsWith: prefix } },
  })
  return `${prefix}${String(count + 1).padStart(4, "0")}`
}

function fiscalYear(date: Date): string {
  const year = date.getFullYear()
  const month = date.getMonth()
  if (month >= 3) return `${year}-${String(year + 1).slice(-2)}`
  return `${year - 1}-${String(year).slice(-2)}`
}

function safeParseParsed(raw: string): ParsedBillCommand | null {
  try {
    return JSON.parse(raw) as ParsedBillCommand
  } catch {
    return null
  }
}
