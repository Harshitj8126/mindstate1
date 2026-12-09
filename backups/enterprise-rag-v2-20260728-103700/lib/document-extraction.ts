// Server-side document text extraction.
// Supports PDF, DOCX, XLSX, CSV, TXT. Images would use Tesseract.js (deferred).

import { getFileType } from "./text-processing"

export interface ExtractionResult {
  text: string
  pageCount: number
}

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
    case "txt":
    case "image":
    default:
      return { text: buffer.toString("utf-8"), pageCount: 1 }
  }
}

async function extractPdf(buffer: Buffer): Promise<ExtractionResult> {
  try {
    // Dynamic import to avoid loading on every request
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs")
    // Use a fake worker environment for server-side
    const { GlobalWorkerOptions } = pdfjs as any
    GlobalWorkerOptions.workerSrc = ""
    // @ts-ignore — legacy build accepts a data array
    const doc = await (pdfjs as any).getDocument({ data: new Uint8Array(buffer), useWorker: false }).promise
    let fullText = ""
    const numPages = doc.numPages
    for (let i = 1; i <= numPages; i++) {
      const page = await doc.getPage(i)
      const content = await page.getTextContent()
      const strings = content.items.map((item: any) => item.str).join(" ")
      fullText += strings + "\n\n"
    }
    return { text: fullText, pageCount: numPages }
  } catch (err) {
    console.error("[extractPdf] failed:", err)
    return { text: "", pageCount: 0 }
  }
}

async function extractDocx(buffer: Buffer): Promise<ExtractionResult> {
  try {
    const mammoth = await import("mammoth")
    const result = await mammoth.extractRawText({ arrayBuffer: buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) })
    return { text: result.value, pageCount: Math.max(1, Math.ceil(result.value.length / 3000)) }
  } catch (err) {
    console.error("[extractDocx] failed:", err)
    return { text: "", pageCount: 0 }
  }
}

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
        const line = (row as any[]).map((c) => String(c ?? "")).filter(Boolean).join(" | ")
        if (line) {
          fullText += line + "\n"
          rowCount++
        }
      }
      fullText += "\n"
    }
    return { text: fullText, pageCount: Math.max(1, Math.ceil(rowCount / 30)) }
  } catch (err) {
    console.error("[extractXlsx] failed:", err)
    return { text: "", pageCount: 0 }
  }
}

function extractCsv(buffer: Buffer): ExtractionResult {
  const text = buffer.toString("utf-8")
  const lines = text.split(/\r?\n/).filter(Boolean)
  // Convert CSV rows into readable lines
  const parsed = lines
    .map((line) => {
      const cols = parseCsvLine(line)
      return cols.filter(Boolean).join(" | ")
    })
    .filter(Boolean)
    .join("\n")
  return { text: parsed, pageCount: Math.max(1, Math.ceil(lines.length / 30)) }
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

  // Find column indices by common header names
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
    const isAvail = idxAvail >= 0 ? ["yes", "true", "1", "available", "in stock"].includes((cols[idxAvail] || "").toLowerCase()) : qty > 0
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
