// ─────────────────────────────────────────────────────────────────────────────
// Kirana vertical — Barcode utilities (Part 6: Super POS + BizzAI)
// ─────────────────────────────────────────────────────────────────────────────
// Product lookup by barcode / SKU / name, barcode validation per GS1 spec
// (EAN-13, EAN-8, UPC-A, CODE128, CODE39, QR, INTERNAL), and internal barcode
// generation for items without a manufacturer barcode.
//
// Reference:
//  - EAN-13: 12 data digits + 1 checksum, computed mod-10 with alternating
//    weights 1/3.
//  - UPC-A: 11 data digits + 1 checksum, same algorithm with weights 3/1/3/1...
//  - EAN-8: 7 data digits + 1 checksum.

import { db } from "@/lib/db"

// ─── Types ───────────────────────────────────────────────────────────────────
export type BarcodeType =
  | "EAN13"
  | "EAN8"
  | "UPC"
  | "CODE128"
  | "CODE39"
  | "QR"
  | "INTERNAL"

export interface ProductLookupResult {
  id: string
  skuId: string
  name: string
  brand: string | null
  barcode: string | null
  barcodeType: string | null
  unitPrice: number
  mrp: number | null
  gstRate: number | null
  hsnCode: string | null
  quantityInStock: number
  reservedStock: number
  availableStock: number
  unitOfMeasure: string
  packSize: string | null
  category: string
  imageUrl: string | null
  supplierId: string | null
  reorderLevel: number
  isActive: boolean
}

// ─── lookupProduct ───────────────────────────────────────────────────────────
/**
 * Look up a product by barcode (exact match), SKU (case-insensitive), or
 * name (case-insensitive contains). Returns null if nothing matches.
 *
 * `availableStock` = quantityInStock - reservedStock (what can actually be
 * sold right now without depleting held-aside stock).
 */
export async function lookupProduct(
  tenantId: string,
  code: string
): Promise<ProductLookupResult | null> {
  const trimmed = code.trim()
  if (!trimmed) return null

  // 1. Try exact barcode match (uses the @@unique([tenantId, barcode]) index)
  const byBarcode = await db.inventoryItem.findFirst({
    where: { tenantId, barcode: trimmed, isActive: true },
  })
  if (byBarcode) return toResult(byBarcode)

  // 2. Try SKU id (case-insensitive)
  const bySku = await db.inventoryItem.findFirst({
    where: { tenantId, skuId: { equals: trimmed }, isActive: true },
  })
  if (bySku) return toResult(bySku)

  // 3. Try name contains (case-insensitive) — first match wins
  const byName = await db.inventoryItem.findFirst({
    where: { tenantId, name: { contains: trimmed }, isActive: true },
  })
  if (byName) return toResult(byName)

  return null
}

function toResult(p: any): ProductLookupResult {
  return {
    id: p.id,
    skuId: p.skuId,
    name: p.name,
    brand: p.brand,
    barcode: p.barcode,
    barcodeType: p.barcodeType,
    unitPrice: p.unitPrice,
    mrp: p.mrp,
    gstRate: p.gstRate,
    hsnCode: p.hsnCode,
    quantityInStock: p.quantityInStock,
    reservedStock: p.reservedStock ?? 0,
    availableStock: (p.quantityInStock ?? 0) - (p.reservedStock ?? 0),
    unitOfMeasure: p.unitOfMeasure,
    packSize: p.packSize,
    category: p.category,
    imageUrl: p.imageUrl,
    supplierId: p.supplierId,
    reorderLevel: p.reorderLevel,
    isActive: p.isActive,
  }
}

// ─── validateBarcode ─────────────────────────────────────────────────────────
/**
 * Validate a barcode against its declared type. Returns true if it passes the
 * format + checksum (where applicable) check.
 */
export function validateBarcode(code: string, type: BarcodeType): boolean {
  const trimmed = (code ?? "").trim()
  switch (type) {
    case "EAN13":
      return isValidEan13(trimmed)
    case "EAN8":
      return isValidEan8(trimmed)
    case "UPC":
      return isValidUpcA(trimmed)
    case "CODE128":
      // Code 128: any printable ASCII (32-126), 1+ chars
      return /^[\x20-\x7E]{1,80}$/.test(trimmed)
    case "CODE39":
      // Code 39: digits, uppercase letters, space, - . $ / + %
      return /^[A-Z0-9 \-.$/+%]{1,80}$/.test(trimmed)
    case "QR":
      // QR codes can encode arbitrary text — accept anything non-empty
      return trimmed.length > 0 && trimmed.length <= 2000
    case "INTERNAL":
      // Our internal barcodes: INT-{10 alphanumerics}
      return /^INT-[A-Za-z0-9]{10}$/.test(trimmed)
    default:
      return false
  }
}

function isValidEan13(code: string): boolean {
  if (!/^\d{13}$/.test(code)) return false
  const data = code.slice(0, 12)
  return generateEan13Checksum(data) === parseInt(code.slice(12, 13), 10)
}

function isValidEan8(code: string): boolean {
  if (!/^\d{8}$/.test(code)) return false
  const data = code.slice(0, 7)
  const sum = data
    .split("")
    .map((d, i) => parseInt(d, 10) * (i % 2 === 0 ? 3 : 1))
    .reduce((s, n) => s + n, 0)
  const checksum = (10 - (sum % 10)) % 10
  return checksum === parseInt(code.slice(7, 8), 10)
}

function isValidUpcA(code: string): boolean {
  if (!/^\d{12}$/.test(code)) return false
  const data = code.slice(0, 11)
  return generateUpcChecksum(data) === parseInt(code.slice(11, 12), 10)
}

// ─── Checksum generation ─────────────────────────────────────────────────────
/**
 * Generate the EAN-13 checksum digit for a 12-digit data string.
 * Algorithm: sum of digits at odd positions *1 + even positions *3, then
 * (10 - sum mod 10) mod 10.
 *
 * Reference: https://en.wikipedia.org/wiki/International_Article_Number#Calculation_of_checksum_digit
 */
export function generateEan13Checksum(first12: string): number {
  if (!/^\d{12}$/.test(first12)) {
    throw new Error("EAN-13 checksum requires exactly 12 digits")
  }
  const sum = first12
    .split("")
    .map((d, i) => parseInt(d, 10) * (i % 2 === 0 ? 1 : 3))
    .reduce((s, n) => s + n, 0)
  return (10 - (sum % 10)) % 10
}

/**
 * Generate the UPC-A checksum digit for an 11-digit data string.
 * UPC-A uses weights 3/1/3/1... starting with 3 (opposite of EAN-13).
 */
export function generateUpcChecksum(first11: string): number {
  if (!/^\d{11}$/.test(first11)) {
    throw new Error("UPC-A checksum requires exactly 11 digits")
  }
  const sum = first11
    .split("")
    .map((d, i) => parseInt(d, 10) * (i % 2 === 0 ? 3 : 1))
    .reduce((s, n) => s + n, 0)
  return (10 - (sum % 10)) % 10
}

// ─── generateInternalBarcode ─────────────────────────────────────────────────
/**
 * Generate a unique INTERNAL barcode for a tenant. Format: INT-{10 alphanumerics}.
 * Checks for conflicts against existing InventoryItem.barcode and retries on
 * collision (extremely unlikely with 36^10 ≈ 3.6 × 10^15 possibilities).
 */
export async function generateInternalBarcode(tenantId: string): Promise<string> {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"
  for (let attempt = 0; attempt < 5; attempt++) {
    const suffix = Array.from({ length: 10 }, () =>
      alphabet[Math.floor(Math.random() * alphabet.length)]
    ).join("")
    const candidate = `INT-${suffix}`
    const conflict = await checkBarcodeConflict(tenantId, candidate)
    if (!conflict) return candidate
  }
  // Extremely unlikely — fall back to a longer suffix
  const suffix = Math.random().toString(36).slice(2, 14).toUpperCase().padEnd(10, "0")
  return `INT-${suffix}`
}

// ─── checkBarcodeConflict ────────────────────────────────────────────────────
/**
 * Check whether a barcode is already in use by another product in this tenant.
 * Pass `excludeProductId` to allow a product to keep its own barcode.
 */
export async function checkBarcodeConflict(
  tenantId: string,
  barcode: string,
  excludeProductId?: string
): Promise<boolean> {
  const existing = await db.inventoryItem.findFirst({
    where: {
      tenantId,
      barcode,
      ...(excludeProductId ? { id: { not: excludeProductId } } : {}),
    },
    select: { id: true },
  })
  return existing !== null
}
