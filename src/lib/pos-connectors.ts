// ─── POS connectors (Tally, Petpooja, Vyapar, Marg) ───────────────────────────
// Simulated syncs that read inventory items from a Tally export (CSV), Petpooja
// menu export (JSON), Vyapar CSV, or Marg ERP CSV. In production these would
// call the real Tally XML API, Petpooja REST API, Vyapar OAuth REST, and Marg
// API respectively — the parsing logic below is identical to the production
// shape so swapping in a live fetcher only changes the input source.

import { getPosFixture } from "./pos-fixtures"

// ─── Standardized inventory item shape ───────────────────────────────────────
export interface StandardizedInventoryItem {
  skuId: string
  name: string
  category: string
  description?: string
  unitPrice: number
  quantityInStock: number
  unitOfMeasure: string
  isAvailable: boolean
  lowStockThreshold?: number
  // Restaurant-specific (Petpooja only — ignored when upserting to InventoryItem)
  isVeg?: boolean
  isJain?: boolean
  isSpicy?: boolean
  prepTime?: number // minutes
}

export interface SyncResult {
  posType: string
  items: StandardizedInventoryItem[]
  rawCount: number
  errors: string[]
  source: "fixture" | "config-data" | "live-api" | "unknown"
  message: string
}

export interface PosConnectionConfig {
  /** Simulated mode (default true) — uses canned fixtures. */
  simulated?: boolean
  /** Inline CSV or JSON data (overrides the fixture). */
  data?: string
  /** Format hint for inline data. Default auto-detected from POS type. */
  format?: "csv" | "json"
  // Production-only placeholders (kept so config shape doesn't change later)
  apiUrl?: string
  apiKey?: string
  companyName?: string // Tally
  outletId?: string // Petpooja outlet id
  token?: string // Vyapar OAuth bearer / Marg API key
}

// ─── CSV parser (handles quoted fields + escaped quotes) ─────────────────────
function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let i = 0
  let field = ""
  let row: string[] = []
  let inQuotes = false
  while (i < text.length) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i += 2
          continue
        }
        inQuotes = false
        i++
        continue
      }
      field += ch
      i++
      continue
    }
    if (ch === '"') {
      inQuotes = true
      i++
      continue
    }
    if (ch === ",") {
      row.push(field)
      field = ""
      i++
      continue
    }
    if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++
      row.push(field)
      field = ""
      if (row.length > 1 || (row.length === 1 && row[0] !== "")) rows.push(row)
      row = []
      i++
      continue
    }
    field += ch
    i++
  }
  // flush last field
  if (field !== "" || row.length > 0) {
    row.push(field)
    if (row.length > 1 || (row.length === 1 && row[0] !== "")) rows.push(row)
  }
  return rows
}

function parseCsvWithHeaders<T extends Record<string, string>>(
  text: string
): T[] {
  const rows = parseCsv(text.trim())
  if (rows.length < 2) return []
  const headers = rows[0].map((h) => h.trim())
  return rows.slice(1).map((r) => {
    const obj: Record<string, string> = {}
    headers.forEach((h, i) => {
      obj[h] = (r[i] || "").trim()
    })
    return obj as T
  })
}

function num(v: string | undefined, fallback = 0): number {
  if (!v) return fallback
  const n = parseFloat(v.replace(/[^0-9.\-]/g, ""))
  return Number.isFinite(n) ? n : fallback
}

// ─── Resolve input data: inline config → fixture ────────────────────────────
function resolveInput(
  posType: string,
  config: PosConnectionConfig = {}
): { data: string; format: "csv" | "json"; source: SyncResult["source"] } {
  if (config.data && config.data.trim()) {
    const fmt = config.format || (posType === "petpooja" ? "json" : "csv")
    return { data: config.data, format: fmt, source: "config-data" }
  }
  // In production: when config.apiUrl + config.apiKey/token are set AND
  // simulated !== true, the live API would be fetched here. For now we fall
  // back to the fixture, which represents the live payload shape exactly.
  const fx = getPosFixture(posType)
  if (fx) return { data: fx.data, format: fx.format, source: "fixture" }
  return { data: "", format: "csv", source: "unknown" }
}

// ─── Tally (TallyPrime ODBC / XML API → CSV export) ─────────────────────────
export function syncTally(config: PosConnectionConfig = {}): SyncResult {
  const errors: string[] = []
  const { data, source } = resolveInput("tally", config)
  if (!data) {
    return {
      posType: "tally",
      items: [],
      rawCount: 0,
      errors: ["No Tally data supplied and no fixture available."],
      source,
      message: "Tally sync failed — no data source.",
    }
  }

  const rows = parseCsvWithHeaders(data)
  const items: StandardizedInventoryItem[] = []
  for (const r of rows) {
    try {
      const stock = num(r.InStock || r.Opening)
      const rate = num(r.Rate || r.SalesPrice)
      const name = r.Name || r.SKU || ""
      if (!name) continue
      items.push({
        skuId: r.SKU || `TALLY-${items.length + 1}`,
        name,
        category: r.Category || "General",
        description: r.Parent ? `Parent: ${r.Parent}` : undefined,
        unitPrice: rate,
        quantityInStock: stock,
        unitOfMeasure: r.Unit || "unit",
        isAvailable: stock > 0,
        lowStockThreshold: 5,
      })
    } catch (e: any) {
      errors.push(`Row parse error: ${e?.message || String(e)}`)
    }
  }

  return {
    posType: "tally",
    items,
    rawCount: rows.length,
    errors,
    source,
    message: `Tally sync OK — ${items.length}/${rows.length} items standardized.`,
  }
}

// ─── Petpooja (restaurant POS REST API → JSON menu) ────────────────────────
export function syncPetpooja(config: PosConnectionConfig = {}): SyncResult {
  const errors: string[] = []
  const { data, source } = resolveInput("petpooja", config)
  if (!data) {
    return {
      posType: "petpooja",
      items: [],
      rawCount: 0,
      errors: ["No Petpooja data supplied and no fixture available."],
      source,
      message: "Petpooja sync failed — no data source.",
    }
  }

  let parsed: any[] = []
  try {
    parsed = JSON.parse(data)
    if (!Array.isArray(parsed)) {
      throw new Error("Petpooja payload must be a JSON array of menu items.")
    }
  } catch (e: any) {
    return {
      posType: "petpooja",
      items: [],
      rawCount: 0,
      errors: [`Petpooja JSON parse error: ${e?.message || String(e)}`],
      source,
      message: "Petpooja sync failed — invalid JSON.",
    }
  }

  const items: StandardizedInventoryItem[] = []
  for (const r of parsed) {
    try {
      const name = String(r.name || "").trim()
      if (!name) continue
      const soldOut = r.sold_out === true || r.is_sold_out === true || r.isAvailable === false
      items.push({
        skuId: String(r.item_id || r.id || `PP-${items.length + 1}`),
        name,
        category: String(r.category || "Main Course"),
        description: r.description ? String(r.description) : undefined,
        unitPrice: num(String(r.price ?? r.mrp ?? 0)),
        quantityInStock: soldOut ? 0 : 999, // menu items: high placeholder stock
        unitOfMeasure: "serving",
        isAvailable: !soldOut,
        lowStockThreshold: 0,
        // Restaurant-specific flags
        isVeg: r.is_veg !== false,
        isJain: r.is_jain === true,
        isSpicy: r.is_spicy === true,
        prepTime: num(String(r.prep_time ?? 15)),
      })
    } catch (e: any) {
      errors.push(`Item parse error: ${e?.message || String(e)}`)
    }
  }

  return {
    posType: "petpooja",
    items,
    rawCount: parsed.length,
    errors,
    source,
    message: `Petpooja sync OK — ${items.length}/${parsed.length} menu items standardized.`,
  }
}

// ─── Vyapar (OAuth REST → CSV export) ────────────────────────────────────────
export function syncVyapar(config: PosConnectionConfig = {}): SyncResult {
  const errors: string[] = []
  const { data, source } = resolveInput("vyapar", config)
  if (!data) {
    return {
      posType: "vyapar",
      items: [],
      rawCount: 0,
      errors: ["No Vyapar data supplied and no fixture available."],
      source,
      message: "Vyapar sync failed — no data source.",
    }
  }

  const rows = parseCsvWithHeaders(data)
  const items: StandardizedInventoryItem[] = []
  for (const r of rows) {
    try {
      const name = r.ItemName || r.ItemCode || ""
      if (!name) continue
      const stock = num(r.AvailableStock || r.OpeningStock)
      items.push({
        skuId: r.ItemCode || `VYP-${items.length + 1}`,
        name,
        category: r.Category || "General",
        description: r.HSNCode ? `HSN: ${r.HSNCode}` : undefined,
        unitPrice: num(r.SalesPrice),
        quantityInStock: stock,
        unitOfMeasure: r.Unit || "unit",
        isAvailable: stock > 0,
        lowStockThreshold: 5,
      })
    } catch (e: any) {
      errors.push(`Row parse error: ${e?.message || String(e)}`)
    }
  }

  return {
    posType: "vyapar",
    items,
    rawCount: rows.length,
    errors,
    source,
    message: `Vyapar sync OK — ${items.length}/${rows.length} items standardized.`,
  }
}

// ─── Marg ERP (pharmacy / FMCG API + CSV export) ────────────────────────────
export function syncMarg(config: PosConnectionConfig = {}): SyncResult {
  const errors: string[] = []
  const { data, source } = resolveInput("marg", config)
  if (!data) {
    return {
      posType: "marg",
      items: [],
      rawCount: 0,
      errors: ["No Marg data supplied and no fixture available."],
      source,
      message: "Marg sync failed — no data source.",
    }
  }

  const rows = parseCsvWithHeaders(data)
  const items: StandardizedInventoryItem[] = []
  for (const r of rows) {
    try {
      const name = r.ProductName || r.ProductCode || ""
      if (!name) continue
      const stock = num(r.Stock)
      const descParts: string[] = []
      if (r.GenericName) descParts.push(`Generic: ${r.GenericName}`)
      if (r.Manufacturer) descParts.push(`Mfr: ${r.Manufacturer}`)
      if (r.Batch) descParts.push(`Batch: ${r.Batch}`)
      if (r.ExpiryDate) descParts.push(`Expiry: ${r.ExpiryDate}`)
      if (r.Schedule && r.Schedule !== "OTC") descParts.push(`Schedule: ${r.Schedule}`)
      items.push({
        skuId: r.ProductCode || `MARG-${items.length + 1}`,
        name,
        category: r.Category || "General",
        description: descParts.length > 0 ? descParts.join(" | ") : undefined,
        unitPrice: num(r.MRP),
        quantityInStock: stock,
        unitOfMeasure: r.Unit || "unit",
        isAvailable: r.IsAvailable !== undefined ? String(r.IsAvailable) === "1" || String(r.IsAvailable).toLowerCase() === "true" : stock > 0,
        lowStockThreshold: num(r.ReorderLevel, 10),
      })
    } catch (e: any) {
      errors.push(`Row parse error: ${e?.message || String(e)}`)
    }
  }

  return {
    posType: "marg",
    items,
    rawCount: rows.length,
    errors,
    source,
    message: `Marg sync OK — ${items.length}/${rows.length} items standardized.`,
  }
}

// ─── Dispatcher (per POS type) ────────────────────────────────────────────────
export function syncPos(
  posType: string,
  config: PosConnectionConfig = {}
): SyncResult {
  switch (posType) {
    case "tally":
      return syncTally(config)
    case "petpooja":
      return syncPetpooja(config)
    case "vyapar":
      return syncVyapar(config)
    case "marg":
      return syncMarg(config)
    default:
      return {
        posType,
        items: [],
        rawCount: 0,
        errors: [`Unsupported POS type: ${posType}`],
        source: "unknown",
        message: `Sync failed — unsupported POS type '${posType}'.`,
      }
  }
}
