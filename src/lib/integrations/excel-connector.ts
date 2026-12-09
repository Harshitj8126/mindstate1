// ════════════════════════════════════════════════════════════════════════════
// INTEGRATIONS HUB — Excel/CSV Connector (Phase 2)
// ════════════════════════════════════════════════════════════════════════════
//
// File-upload connector for Excel (.xlsx, .xls) and CSV files. Implements
// the IntegrationConnector interface from Phase 1. The upload path:
//   1. Owner uploads a file via POST /api/v1/integrations/spreadsheet/upload
//   2. Server parses with the `xlsx` library, detects the header row
//   3. The mapping wizard shows detected columns + a 5-row sample
//   4. Owner maps columns to canonical fields (Party / LedgerEntry / Invoice / Item)
//   5. The mapping is saved in integration_field_mappings for reuse
//   6. Re-uploading from the same source reuses the saved mapping automatically
//
// Zero payment intermediation: this connector reads financial records only.

import * as XLSX from "xlsx"
import type {
  IntegrationConnector, ConnectorConfig, ConnectorCredentials,
  ConnectResult, TestResult, SerializedConnection, CanonicalRecord,
  FieldMapping,
} from "./connector-interface"
import { NotSupportedError, ConnectorError } from "./connector-interface"

// ─── Types ────────────────────────────────────────────────────────────────
export interface ParsedSpreadsheet {
  headers: string[]
  sampleRows: Record<string, any>[] // first 5 rows (after header)
  allRows: Record<string, any>[]
  totalRows: number
  headerRowIndex: number // 0-based index of the detected header row
  sheetNames: string[]
}

export interface UploadResult {
  parsed: ParsedSpreadsheet
  batchId: string
  errors: { row: number; reason: string }[]
}

// ─── File parsing ────────────────────────────────────────────────────────

const MAX_FILE_SIZE = 10 * 1024 * 1024 // 10 MB
const MAX_ROWS = 50000

/** Parse a spreadsheet file (xlsx, xls, or csv) from a Buffer. Detects
 *  the header row even if it's not row 1 (e.g. two blank rows above it). */
export function parseSpreadsheet(buffer: Buffer, filename: string): ParsedSpreadsheet {
  if (buffer.length > MAX_FILE_SIZE) {
    throw new ConnectorError(`File too large: ${buffer.length} bytes (max ${MAX_FILE_SIZE})`)
  }

  const workbook = XLSX.read(buffer, { type: "buffer", cellDates: true })
  const sheetNames = workbook.SheetNames
  if (sheetNames.length === 0) {
    throw new ConnectorError("No sheets found in the workbook")
  }

  // Parse the first sheet (or all sheets — for Phase 2 we use the first).
  const sheet = workbook.Sheets[sheetNames[0]]

  // Convert to array-of-arrays so we can detect the header row.
  const aoa: any[][] = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: null })
  if (aoa.length === 0) {
    throw new ConnectorError("Sheet is empty")
  }
  if (aoa.length > MAX_ROWS + 10) {
    throw new ConnectorError(`Too many rows: ${aoa.length} (max ${MAX_ROWS})`)
  }

  // Detect the header row: scan the first 10 rows for the one with the most
  // non-empty cells (the header row typically has the most filled columns).
  let headerRowIndex = 0
  let maxFilled = 0
  for (let i = 0; i < Math.min(10, aoa.length); i++) {
    const filled = aoa[i].filter((c: any) => c !== null && c !== undefined && String(c).trim() !== "").length
    if (filled > maxFilled) {
      maxFilled = filled
      headerRowIndex = i
    }
  }

  const headers = (aoa[headerRowIndex] || []).map((h: any, i: number) => String(h ?? `Column ${i + 1}`).trim())
  const dataRows = aoa.slice(headerRowIndex + 1).filter((row: any[]) =>
    row.some((c: any) => c !== null && c !== undefined && String(c).trim() !== "")
  )

  // Convert to array of objects using the headers.
  const allRows = dataRows.map((row: any[]) => {
    const obj: Record<string, any> = {}
    headers.forEach((h: string, i: number) => {
      obj[h] = row[i] ?? null
    })
    return obj
  })

  return {
    headers,
    sampleRows: allRows.slice(0, 5),
    allRows,
    totalRows: allRows.length,
    headerRowIndex,
    sheetNames,
  }
}

// ─── Date parsing with ambiguity detection ──────────────────────────────
// Parses dates in DD-MM-YYYY and MM/DD/YYYY formats. Flags ambiguous dates
// (e.g. "05/06/2024" — could be May 6 or June 5) for manual confirmation.
export function parseDateWithAmbiguity(value: any): { date: Date | null; ambiguous: boolean; reason?: string } {
  if (!value) return { date: null, ambiguous: false }
  if (value instanceof Date) return { date: value, ambiguous: false }

  const str = String(value).trim()
  if (!str) return { date: null, ambiguous: false }

  // Try ISO format first (YYYY-MM-DD) — unambiguous.
  const isoMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (isoMatch) {
    const d = new Date(str)
    if (!isNaN(d.getTime())) return { date: d, ambiguous: false }
  }

  // Try DD-MM-YYYY (Indian format) — slashes or dashes.
  const ddmmMatch = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/)
  if (ddmmMatch) {
    const [, p1, p2, year] = ddmmMatch
    const a = parseInt(p1, 10)
    const b = parseInt(p2, 10)
    // If first part > 12, it must be DD-MM-YYYY (unambiguous).
    if (a > 12 && b <= 12) {
      const d = new Date(parseInt(year, 10), b - 1, a)
      return { date: d, ambiguous: false }
    }
    // If second part > 12, it must be MM/DD/YYYY (unambiguous).
    if (b > 12 && a <= 12) {
      const d = new Date(parseInt(year, 10), a - 1, b)
      return { date: d, ambiguous: false }
    }
    // Both parts ≤ 12 — ambiguous.
    // Default to DD-MM-YYYY (Indian format) but flag as ambiguous.
    const d = new Date(parseInt(year, 10), b - 1, a)
    return { date: d, ambiguous: true, reason: `Date "${str}" is ambiguous (could be ${a}/${b} or ${b}/${a}). Defaulted to DD-MM-YYYY. Please confirm.` }
  }

  // Try MM/DD/YYYY (US format) — if it doesn't match DD-MM above, check.
  const mmddMatch = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/)
  if (mmddMatch) {
    const [, p1, p2, year] = mmddMatch
    const a = parseInt(p1, 10)
    const b = parseInt(p2, 10)
    if (a > 12 && b <= 12) {
      const d = new Date(parseInt(year, 10), b - 1, a)
      return { date: d, ambiguous: false }
    }
  }

  return { date: null, ambiguous: false, reason: `Could not parse date: "${str}"` }
}

// ─── The Excel Connector ─────────────────────────────────────────────────
// Implements the Phase 1 IntegrationConnector interface.
// This connector is read-only (no push-back to a file) — supportsPush=false.
export const excelConnector: IntegrationConnector = {
  provider: "excel",
  displayName: "Excel",
  supportsPush: false,
  supportsDelta: false,

  async connect(config: ConnectorConfig, credentials: ConnectorCredentials): Promise<ConnectResult> {
    // Excel doesn't need credentials — it's a file upload. The "connect" is
    // just confirming the connector is available.
    return { maskedDisplay: "File Upload (Excel/CSV)" }
  },

  async testConnection(connection: SerializedConnection): Promise<TestResult> {
    // For Excel, a "test" is just confirming the connection exists.
    // The actual data comes from file uploads, not a persistent connection.
    return { ok: true, message: "Excel connector ready for file upload" }
  },

  async *fetchDelta(connection: SerializedConnection, since: Date | null): AsyncGenerator<CanonicalRecord> {
    // Excel is a file-upload connector — there's no "delta fetch" from a
    // remote source. Data comes from uploads via the upload endpoint.
    // This generator is empty (yields nothing) — the sync engine counts 0.
    // The actual record processing happens in the upload handler, which
    // calls mapFields() directly.
    return
  },

  async pushRecord(connection: SerializedConnection, record: CanonicalRecord): Promise<never> {
    throw new NotSupportedError("Excel connector does not support push-back (read-only)")
  },

  mapFields(rawRecord: Record<string, any>, mappings: FieldMapping[]): CanonicalRecord {
    // Apply the field mappings to a raw row. Each mapping maps a source
    // field to a canonical field with an optional transform rule.
    const result: Record<string, any> = {}
    for (const m of mappings) {
      let value = rawRecord[m.sourceField]
      if (m.transformRule) {
        value = applyTransform(value, m.transformRule)
      }
      result[m.canonicalField] = value
    }
    // Determine the canonical type from the "type" field (if set in the mapping).
    const type = result.type || "party"
    result.sourceSystem = "excel"
    result.sourceId = result.sourceId || `excel_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    return result as CanonicalRecord
  },

  async disconnect(connection: SerializedConnection): Promise<void> {
    // No-op — file-upload connectors have no persistent session to close.
  },
}

// ─── Transform rules ────────────────────────────────────────────────────
function applyTransform(value: any, rule: string): any {
  if (!value) return value
  switch (rule) {
    case "parse_date_ddmmyyyy":
    case "parse_date_mmddyyyy": {
      const result = parseDateWithAmbiguity(value)
      return result.date ? result.date.toISOString() : value
    }
    case "trim":
      return String(value).trim()
    case "uppercase":
      return String(value).toUpperCase()
    case "lowercase":
      return String(value).toLowerCase()
    case "parse_number":
      return parseFloat(String(value).replace(/[^\d.-]/g, ""))
    default:
      return value
  }
}

// ─── Starter templates ──────────────────────────────────────────────────
// 4 downloadable templates with pre-headed canonical column names. A
// correctly filled template needs zero manual mapping.
export interface TemplateDefinition {
  type: string // "ledger" | "party" | "budget" | "item"
  name: string
  columns: { name: string; description: string; required: boolean }[]
}

export const TEMPLATES: TemplateDefinition[] = [
  {
    type: "ledger",
    name: "Ledger Import Template",
    columns: [
      { name: "date", description: "Transaction date (DD-MM-YYYY or YYYY-MM-DD)", required: true },
      { name: "description", description: "Transaction description", required: true },
      { name: "debit", description: "Debit amount (if applicable)", required: false },
      { name: "credit", description: "Credit amount (if applicable)", required: false },
      { name: "account", description: "Account head (e.g. Cash, Bank, Sales)", required: true },
      { name: "partyName", description: "Party name (customer/vendor)", required: false },
    ],
  },
  {
    type: "party",
    name: "Party Master Import Template",
    columns: [
      { name: "name", description: "Party name", required: true },
      { name: "type", description: "customer | vendor | employee | other", required: true },
      { name: "phone", description: "Phone number", required: false },
      { name: "email", description: "Email address", required: false },
      { name: "gstin", description: "GST identification number", required: false },
      { name: "address", description: "Full address", required: false },
    ],
  },
  {
    type: "budget",
    name: "Project Budget Import Template",
    columns: [
      { name: "projectName", description: "Project name", required: true },
      { name: "totalBudget", description: "Total budget amount", required: true },
      { name: "totalCommitted", description: "Committed amount so far", required: false },
      { name: "totalActual", description: "Actual spent so far", required: false },
      { name: "totalInvoiced", description: "Invoiced amount so far", required: false },
    ],
  },
  {
    type: "item",
    name: "Item / Stock Import Template",
    columns: [
      { name: "sku", description: "Stock keeping unit code", required: true },
      { name: "name", description: "Item name", required: true },
      { name: "unit", description: "Unit of measure (pcs, kg, ltr, etc.)", required: false },
      { name: "rate", description: "Selling rate per unit", required: true },
      { name: "hsnCode", description: "HSN/SAC code for GST", required: false },
      { name: "gstRate", description: "GST rate (e.g. 5, 12, 18, 28)", required: false },
      { name: "stockQuantity", description: "Current stock quantity", required: false },
    ],
  },
]

/** Generate a template file as a Buffer (xlsx format). */
export function generateTemplate(type: string): Buffer {
  const template = TEMPLATES.find((t) => t.type === type)
  if (!template) throw new Error(`Unknown template type: ${type}`)

  // Create a worksheet with the column headers + a description row.
  const wsData: any[][] = [template.columns.map((c) => c.name)]
  // Row 2: descriptions (helps the user understand each column).
  wsData.push(template.columns.map((c) => `${c.description}${c.required ? " *" : ""}`))
  // Row 3: a sample row (so the user sees the format).
  const sampleRow = template.columns.map((c) => {
    switch (c.name) {
      case "date": return "01-04-2024"
      case "type": return "customer"
      case "debit": return "1000"
      case "credit": return "0"
      case "rate": return "99.99"
      case "gstRate": return "18"
      default: return "Sample"
    }
  })
  wsData.push(sampleRow)

  const ws = XLSX.utils.aoa_to_sheet(wsData)
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, "Sheet1")
  const buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" })
  return Buffer.from(buffer)
}
