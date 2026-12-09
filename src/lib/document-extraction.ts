// Server-side document text extraction.
// Supports PDF (with OCR fallback for scanned PDFs), DOCX, XLSX, CSV, TXT, images.
// Enterprise-grade — adapted from NVIDIA RAG Blueprint ingestion techniques.
//
// OCR pipeline:
//   1. Try the native text layer (pdfjs / mammoth / xlsx / csv / txt).
//   2. If a PDF has NO text layer (scanned) → call VLM OCR via z-ai-web-dev-sdk.
//   3. If the upload is an image (warranty card photo, prescription photo,
//      handwritten price list) → call VLM OCR.
//   4. For warranty-card uploads, additionally call `extractWarrantyCard`
//      to get structured fields (customer name, product, serial, expiry).

import { getFileType } from "./text-processing"
import * as path from "path"
import { ocrImage, ocrPdf, extractWarrantyCard as vlmExtractWarrantyCard, type WarrantyCardData } from "./ocr-service"

export interface ExtractionResult {
  text: string
  pageCount: number
  method: string        // "pdf-text" | "pdf-ocr" | "docx" | "xlsx" | "csv" | "txt" | "image-ocr"
  warnings: string[]
}

// Re-export the structured warranty card type so callers can import it from here
export type { WarrantyCardData }

export async function extractText(
  buffer: Buffer,
  filename: string
): Promise<ExtractionResult> {
  const type = getFileType(filename)
  switch (type) {
    case "pdf":
      return extractPdf(buffer)
    case "docx":
      return extractDocx(buffer)
    case "xlsx":
      return extractXlsx(buffer)
    case "csv":
      return extractCsv(buffer)
    case "image":
      return extractImage(buffer, filename)
    case "txt":
    default:
      return { text: buffer.toString("utf-8"), pageCount: 1, method: "txt", warnings: [] }
  }
}

// ─── PDF extraction (text layer + raw fallback for scanned PDFs) ─────────────
let pdfWorkerInitialized = false

async function ensurePdfWorker(pdfjs: any) {
  if (pdfWorkerInitialized) return
  try {
    // In Node.js/Next.js server context, find the worker file by walking up
    // from this module's location to find node_modules/pdfjs-dist
    const fs = await import("fs")
    const path = await import("path")
    const possiblePaths = [
      // Standard location relative to project root
      path.join(process.cwd(), "node_modules", "pdfjs-dist", "legacy", "build", "pdf.worker.mjs"),
      // Monorepo/hooked locations
      path.join(process.cwd(), "..", "node_modules", "pdfjs-dist", "legacy", "build", "pdf.worker.mjs"),
    ]
    let workerPath = ""
    for (const p of possiblePaths) {
      try {
        if (fs.existsSync(p)) {
          workerPath = p
          break
        }
      } catch {}
    }
    pdfjs.GlobalWorkerOptions.workerSrc = workerPath
  } catch {
    pdfjs.GlobalWorkerOptions.workerSrc = ""
  }
  pdfWorkerInitialized = true
}

async function extractPdf(buffer: Buffer): Promise<ExtractionResult> {
  const warnings: string[] = []

  try {
    const pdfjs: any = await import("pdfjs-dist/legacy/build/pdf.mjs")
    await ensurePdfWorker(pdfjs)

    const loadingTask = pdfjs.getDocument({
      data: new Uint8Array(buffer),
      useWorkerFetch: false,
      isEvalSupported: false,
      useSystemFonts: true,
      stopAtErrors: false,
    })

    const doc = await loadingTask.promise
    const numPages = doc.numPages
    let fullText = ""
    let pagesWithText = 0
    let pagesWithoutText = 0

    for (let i = 1; i <= numPages; i++) {
      try {
        const page = await doc.getPage(i)
        const content = await page.getTextContent()
        const strings: string[] = []
        let lastY: number | null = null
        for (const item of content.items) {
          if (lastY !== null && Math.abs((item as any).transform[5] - lastY) > 5) {
            strings.push("\n")
          }
          strings.push((item as any).str || "")
          lastY = (item as any).transform[5]
        }
        const pageText = strings.join(" ").replace(/[ \t]+/g, " ").trim()
        if (pageText.length > 10) {
          fullText += pageText + "\n\n"
          pagesWithText++
        } else {
          pagesWithoutText++
        }
      } catch (pageErr: any) {
        warnings.push(`Page ${i} extraction error: ${pageErr.message}`)
        pagesWithoutText++
      }
    }

    if (pagesWithText === 0 && numPages > 0) {
      warnings.push("No text layer found — PDF appears to be scanned/image-based.")
      const rawText = extractRawPdfText(buffer)
      if (rawText.length > 20) {
        return { text: rawText, pageCount: numPages, method: "pdf-raw", warnings }
      }
      // ─── VLM OCR fallback (z-ai-web-dev-sdk) ─────────────────────────────
      // Send the raw scanned PDF to the VLM and let it transcribe every page.
      try {
        const ocrRes = await ocrPdf(buffer)
        if (ocrRes.text && ocrRes.text.length > 20) {
          return {
            text: ocrRes.text,
            pageCount: numPages,
            method: ocrRes.method === "vlm-pdf-pages" ? "pdf-ocr-pages" : "pdf-ocr",
            warnings: [...warnings, ...ocrRes.warnings],
          }
        }
      } catch (err: any) {
        console.error("[extractPdf] VLM OCR failed:", err.message)
        warnings.push(`VLM OCR unavailable: ${err.message}`)
      }
      return {
        text: "",
        pageCount: numPages,
        method: "pdf-ocr-failed",
        warnings: ["This PDF contains scanned images (no text layer). Please upload a text-based PDF, or convert your scanned document to text first."],
      }
    }

    if (pagesWithoutText > 0) {
      warnings.push(`${pagesWithoutText} of ${numPages} pages had no extractable text (may be images)`)
    }

    return { text: fullText, pageCount: numPages, method: "pdf-text", warnings }
  } catch (err: any) {
    console.error("[extractPdf] pdfjs failed:", err.message)
    // Fallback: raw text extraction from PDF streams
    const rawText = extractRawPdfText(buffer)
    if (rawText.length > 20) {
      const pageCount = (buffer.toString("latin1").match(/\/Type\s*\/Page[^s]/g) || []).length || 1
      return { text: rawText, pageCount, method: "pdf-raw", warnings: [`PDF.js text extraction unavailable (${err.message}), used raw stream extraction`] }
    }
    return { text: "", pageCount: 0, method: "pdf-failed", warnings: [`PDF extraction failed: ${err.message}`] }
  }
}

// ─── Raw PDF text extraction (fallback — parses text between BT/ET markers) ──
function extractRawPdfText(buffer: Buffer): string {
  try {
    const text = buffer.toString("latin1")
    const parts: string[] = []
    // Extract text from PDF content streams: look for Tj and TJ operators
    // Pattern: (text) Tj  or  [(text1) (text2)] TJ
    const tjRegex = /\(([^()\\]{2,})\)\s*Tj/g
    let match
    while ((match = tjRegex.exec(text)) !== null) {
      parts.push(match[1])
    }
    // Also try hex-encoded strings <48656C6C6F> Tj
    const hexRegex = /<([0-9A-Fa-f]{4,})>\s*Tj/g
    while ((match = hexRegex.exec(text)) !== null) {
      try {
        const decoded = Buffer.from(match[1], "hex").toString("utf-8")
        if (decoded.length > 1) parts.push(decoded)
      } catch {}
    }
    return parts.join(" ").replace(/[ \t]+/g, " ").trim()
  } catch {
    return ""
  }
}

// ─── DOCX extraction ──────────────────────────────────────────────────────────
async function extractDocx(buffer: Buffer): Promise<ExtractionResult> {
  try {
    const mammoth = await import("mammoth")
    const result = await mammoth.extractRawText({
      arrayBuffer: buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as unknown as ArrayBuffer,
    })
    return {
      text: result.value,
      pageCount: Math.max(1, Math.ceil(result.value.length / 3000)),
      method: "docx",
      warnings: result.messages?.map((m) => m.message) || [],
    }
  } catch (err: any) {
    console.error("[extractDocx] failed:", err)
    return { text: "", pageCount: 0, method: "docx-failed", warnings: [`DOCX extraction failed: ${err.message}`] }
  }
}

// ─── XLSX extraction ──────────────────────────────────────────────────────────
async function extractXlsx(buffer: Buffer): Promise<ExtractionResult> {
  try {
    const XLSX = await import("xlsx")
    const wb = XLSX.read(buffer, { type: "buffer" })
    let fullText = ""
    let rowCount = 0
    for (const sheetName of wb.SheetNames) {
      const sheet = wb.Sheets[sheetName]
      const rows: string[][] = XLSX.utils.sheet_to_json(sheet, { header: 1 })
      for (const row of rows) {
        const line = (row as any[])
          .map((c) => {
            if (c === null || c === undefined) return ""
            if (c instanceof Date) return c.toISOString()
            return String(c)
          })
          .filter(Boolean)
          .join(" | ")
        if (line) {
          fullText += line + "\n"
          rowCount++
        }
      }
      fullText += `\n[Sheet: ${sheetName}]\n\n`
    }
    return {
      text: fullText,
      pageCount: Math.max(1, Math.ceil(rowCount / 30)),
      method: "xlsx",
      warnings: [],
    }
  } catch (err: any) {
    console.error("[extractXlsx] failed:", err)
    return { text: "", pageCount: 0, method: "xlsx-failed", warnings: [`XLSX extraction failed: ${err.message}`] }
  }
}

// ─── CSV extraction ───────────────────────────────────────────────────────────
function extractCsv(buffer: Buffer): ExtractionResult {
  const text = buffer.toString("utf-8")
  const lines = text.split(/\r?\n/).filter(Boolean)
  const parsed = lines
    .map((line) => {
      const cols = parseCsvLine(line)
      return cols.filter(Boolean).join(" | ")
    })
    .filter(Boolean)
    .join("\n")
  return {
    text: parsed,
    pageCount: Math.max(1, Math.ceil(lines.length / 30)),
    method: "csv",
    warnings: [],
  }
}

function parseCsvLine(line: string): string[] {
  const result: string[] = []
  let cur = ""
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"'
        i++
      } else {
        inQuotes = !inQuotes
      }
    } else if (ch === "," && !inQuotes) {
      result.push(cur)
      cur = ""
    } else {
      cur += ch
    }
  }
  result.push(cur)
  return result
}

// ─── Image extraction — VLM OCR (warranty cards, prescriptions, price lists) ─
async function extractImage(buffer: Buffer, filename: string): Promise<ExtractionResult> {
  const mime = guessImageMime(filename)
  try {
    const ocrRes = await ocrImage(buffer, mime, filename || "document")
    if (ocrRes.text && ocrRes.text.length > 5) {
      return {
        text: ocrRes.text,
        pageCount: 1,
        method: "image-ocr",
        warnings: ocrRes.warnings,
      }
    }
    return {
      text: "",
      pageCount: 1,
      method: "image-ocr-empty",
      warnings: ["VLM OCR returned no text. Please upload a clearer image or a text-based PDF."],
    }
  } catch (err: any) {
    console.error("[extractImage] VLM OCR failed:", err.message)
    return {
      text: "",
      pageCount: 1,
      method: "image-ocr-failed",
      warnings: [
        `VLM OCR unavailable: ${err.message}. Please upload a text-based PDF or document instead.`,
      ],
    }
  }
}

function guessImageMime(filename: string): string {
  const ext = filename.split(".").pop()?.toLowerCase() || ""
  const map: Record<string, string> = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
    bmp: "image/bmp",
  }
  return map[ext] || "image/jpeg"
}

// ─── Structured warranty-card extraction (VLM) ───────────────────────────────
// When the user uploads a warranty card (image or scanned PDF), this returns
// structured fields — customer name, product, serial number, expiry date —
// in addition to the raw OCR text. Callers (e.g. /api/v1/documents/upload with
// ?structured=warranty) use these fields to wire up the electronics warranty
// lookup tables and to build a RAG-friendly text chunk for the chatbot.
export async function extractWarrantyCard(
  buffer: Buffer,
  filename: string
): Promise<WarrantyCardData> {
  const mime = getFileType(filename) === "pdf" ? "application/pdf" : guessImageMime(filename)
  return vlmExtractWarrantyCard(buffer, mime)
}

// ─── Parse CSV inventory file → items ─────────────────────────────────────────
export interface ParsedInventoryItem {
  skuId: string
  name: string
  category: string
  description?: string
  unitPrice: number
  quantityInStock: number
  unitOfMeasure: string
  isAvailable: boolean
  lowStockThreshold: number
}

export function parseInventoryCsv(buffer: Buffer): ParsedInventoryItem[] {
  const text = buffer.toString("utf-8")
  const lines = text.split(/\r?\n/).filter((l) => l.trim())
  if (lines.length === 0) return []
  const header = parseCsvLine(lines[0]).map((h) => h.toLowerCase().trim())
  const items: ParsedInventoryItem[] = []

  const findCol = (...names: string[]) => header.findIndex((h) => names.includes(h))

  const idxSku = findCol("sku", "sku_id", "sku id", "code", "item code", "id")
  const idxName = findCol("name", "product", "product name", "item", "item name", "medicine", "dish")
  const idxCategory = findCol("category", "cat", "type", "group")
  const idxDesc = findCol("description", "desc", "details")
  const idxPrice = findCol("price", "unit_price", "mrp", "rate", "cost", "amount")
  const idxQty = findCol("quantity", "qty", "stock", "quantity_in_stock", "available", "count")
  const idxUnit = findCol("unit", "uom", "unit_of_measure", "measure")
  const idxAvail = findCol("is_available", "available", "in_stock", "status")

  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i])
    const name = (idxName >= 0 ? cols[idxName] : cols[1] || cols[0] || "").trim()
    if (!name) continue
    const qty = parseFloat(idxQty >= 0 ? cols[idxQty] : "0") || 0
    const isAvail = idxAvail >= 0
      ? ["yes", "true", "1", "available", "in stock"].includes((cols[idxAvail] || "").toLowerCase())
      : qty > 0
    items.push({
      skuId: (idxSku >= 0 ? cols[idxSku] : `SKU-${i}`).trim() || `SKU-${i}`,
      name,
      category: (idxCategory >= 0 ? cols[idxCategory] : "General").trim() || "General",
      description: idxDesc >= 0 ? (cols[idxDesc] || "").trim() : undefined,
      unitPrice: parseFloat(idxPrice >= 0 ? cols[idxPrice] : "0") || 0,
      quantityInStock: qty,
      unitOfMeasure: (idxUnit >= 0 ? cols[idxUnit] : "unit").trim() || "unit",
      isAvailable: isAvail,
      lowStockThreshold: 5,
    })
  }
  return items
}

// ─── Phase 2: Re-index existing documents with real embeddings ────────────────
// Generates 384-dim all-MiniLM-L6-v2 embeddings for chunks that don't have
// one yet (legacy chunks uploaded before Phase 2). Should be called:
//   - On server startup, for all tenants (lazy: only generate when the model
//     has finished loading — see embeddingsAvailable()).
//   - After a tenant uploads a doc while the model wasn't ready yet (so the
//     upload proceeds without embeddings, then this backfills them).
//   - Manually via a future admin API endpoint (POST /api/v1/documents/reindex).
//
// The function is IDEMPOTENT: it skips chunks that already have an embedding.
// Re-running it costs no extra compute.
//
// Returns a summary for diagnostics + the SearchLog analytics.

import { db as _db } from "./db"
import { embedBatch, serializeEmbedding, embeddingsAvailable as _embeddingsAvailable } from "./embeddings"
import { vectorStore as _vectorStore } from "./vector-store"

export interface ReindexResult {
  tenantId: string
  totalChunks: number
  alreadyEmbedded: number
  newlyEmbedded: number
  failed: number
  durationMs: number
}

export async function reindexAllDocuments(tenantId: string): Promise<ReindexResult> {
  const start = Date.now()
  const result: ReindexResult = {
    tenantId,
    totalChunks: 0,
    alreadyEmbedded: 0,
    newlyEmbedded: 0,
    failed: 0,
    durationMs: 0,
  }

  if (!_embeddingsAvailable()) {
    console.warn(`[reindex] embedding model not yet loaded for tenant ${tenantId} — skipping reindex. Will retry on next call.`)
    result.durationMs = Date.now() - start
    return result
  }

  // Fetch all chunks for the tenant that DON'T have an embedding yet.
  // We batch by document to avoid loading all chunks at once (memory).
  const docs = await _db.knowledgeDocument.findMany({
    where: { tenantId },
    select: { id: true, originalName: true, chatbotId: true, folder: { select: { name: true, description: true } } },
  })

  for (const doc of docs) {
    const chunksNeedingEmbedding = await _db.documentChunk.findMany({
      where: { documentId: doc.id, embedding: null },
      select: { id: true, text: true, chunkIndex: true },
    })
    if (chunksNeedingEmbedding.length === 0) {
      result.alreadyEmbedded += await _db.documentChunk.count({ where: { documentId: doc.id } })
      continue
    }

    result.totalChunks += await _db.documentChunk.count({ where: { documentId: doc.id } })
    result.alreadyEmbedded += result.totalChunks - chunksNeedingEmbedding.length

    // Generate embeddings for the missing chunks (batched).
    const texts = chunksNeedingEmbedding.map((c) => c.text)
    let embeddings: (Float32Array | null)[] = []
    try {
      embeddings = await embedBatch(texts)
    } catch (err) {
      console.error(`[reindex] embedBatch failed for doc ${doc.id}:`, err instanceof Error ? err.message : err)
      result.failed += chunksNeedingEmbedding.length
      continue
    }

    if (embeddings.length !== chunksNeedingEmbedding.length) {
      console.error(`[reindex] embedding count mismatch for doc ${doc.id}: expected ${chunksNeedingEmbedding.length}, got ${embeddings.length}`)
      result.failed += chunksNeedingEmbedding.length
      continue
    }

    // Persist embeddings to the DB.
    try {
      await _db.$transaction(
        chunksNeedingEmbedding.map((c, idx) =>
          _db.documentChunk.update({
            where: { id: c.id },
            data: { embedding: embeddings[idx] ? serializeEmbedding(embeddings[idx]!) : null },
          })
        )
      )
      result.newlyEmbedded += chunksNeedingEmbedding.length

      // Populate the in-memory vector store with the new embeddings.
      // The add() now writes to BOTH the in-memory cache (synchronous) AND
      // the VectorIndex SQLite table (best-effort). Fire-and-forget the DB
      // write — non-fatal if it fails, the chatbot still works via BM25.
      for (let i = 0; i < chunksNeedingEmbedding.length; i++) {
        const emb = embeddings[i]
        if (!emb || emb.every((v) => v === 0)) continue
        void _vectorStore.add(chunksNeedingEmbedding[i].id, emb, {
          documentId: doc.id,
          documentName: doc.originalName,
          chunkIndex: chunksNeedingEmbedding[i].chunkIndex,
          text: chunksNeedingEmbedding[i].text,
          tenantId,
          chatbotId: doc.chatbotId,
          folderName: doc.folder?.name || null,
          folderDescription: doc.folder?.description || null,
        })
      }
    } catch (err) {
      console.error(`[reindex] DB update failed for doc ${doc.id}:`, err instanceof Error ? err.message : err)
      result.failed += chunksNeedingEmbedding.length
    }
  }

  result.durationMs = Date.now() - start
  console.log(`[reindex] tenant ${tenantId}: embedded ${result.newlyEmbedded} new chunks (${result.alreadyEmbedded} already had embeddings, ${result.failed} failed) in ${result.durationMs}ms`)
  return result
}

/**
 * Trigger a background re-index of all tenants whose chunks lack embeddings.
 * Safe to call on server startup — it runs in the background and doesn't
 * block the request handler. The re-indexing respects the model's readiness:
 * if `embeddingsAvailable()` returns false at call time, the function exits
 * early with a warning (the next request that touches ragQuery will trigger
 * the model load via getEmbeddingModel()).
 */
export async function reindexAllTenantsInBackground(): Promise<void> {
  // Don't await — fire and forget. The caller (e.g. the server startup hook)
  // shouldn't block on re-indexing completing.
  ;(async () => {
    try {
      if (!_embeddingsAvailable()) {
        console.log(`[reindex] model not loaded yet — skipping background reindex. It will trigger on first query.`)
        return
      }
      const tenants = await _db.tenant.findMany({ select: { id: true } })
      for (const t of tenants) {
        try {
          await reindexAllDocuments(t.id)
        } catch (err) {
          console.error(`[reindex] failed for tenant ${t.id}:`, err instanceof Error ? err.message : err)
        }
      }
    } catch (err) {
      console.error(`[reindex] background reindex failed:`, err instanceof Error ? err.message : err)
    }
  })()
}
