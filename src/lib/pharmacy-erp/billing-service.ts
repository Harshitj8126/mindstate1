// billing-service.ts — pharmacy-specific billing with GST, Schedule validation,
// DPCO ceiling price enforcement, FEFO batch deduction, and strip-wise billing.
//
// P3 Pharmacy ERP Phase 1: the sale creation layer.

import { db } from "../db"
import { suggestFEFOPick, deductBatchStock } from "./inventory-service"
import { createScheduleEntry, validateScheduleCompliance } from "./schedule-register-service"

export interface PharmacySaleItem {
  drugId: string
  quantity: number  // in strips (or packs if not a blister pack)
  unitPrice: number  // selling price per strip/pack (must be ≤ MRP)
  batchId?: string  // optional — if not provided, FEFO auto-picks
}

export interface PharmacySaleInput {
  items: PharmacySaleItem[]
  customerId?: string
  prescriptionId?: string
  pharmacistRegNumber: string
  paymentMethod: "cash" | "upi" | "card" | "insurance" | "credit"
  patientName?: string  // for Schedule H/H1/X register
  patientAddress?: string
  patientPhone?: string
  prescriberName?: string  // doctor name
  prescriberRegNumber?: string
  discountPercent?: number
}

export interface PharmacySaleResult {
  invoiceId: string
  invoiceNumber: string
  totalAmount: number
  totalGST: number
  grandTotal: number
  scheduleEntries: Array<{ drugName: string; scheduleType: string }>
  batchPicks: Array<{ drugName: string; batchNumber: string; quantity: number }>
  warnings: string[]
}

/**
 * Create a pharmacy sale. This is the core billing function:
 *
 * 1. Validate each item (stock availability, Schedule compliance, DPCO ceiling).
 * 2. Auto-create Schedule H/H1/X register entries.
 * 3. FEFO batch deduction per item.
 * 4. Create a UniversalInvoice with GST split per item.
 * 5. Strip-wise quantity handling.
 *
 * @throws on validation failure (Schedule missing prescription, DPCO ceiling exceeded, insufficient stock)
 */
export async function createPharmacySale(
  tenantId: string,
  input: PharmacySaleInput,
): Promise<PharmacySaleResult> {
  const warnings: string[] = []
  const scheduleEntries: Array<{ drugName: string; scheduleType: string }> = []
  const batchPicks: Array<{ drugName: string; batchNumber: string; quantity: number }> = []

  // 1. Load all drugs + validate.
  const drugIds = input.items.map((item) => item.drugId)
  const drugs = await db.medDrug.findMany({
    where: { id: { in: drugIds }, tenantId },
    select: {
      id: true, name: true, schedule: true, requiresPrescription: true,
      hsnCode: true, gstRate: true, mrp: true, dpcoScheduled: true,
      ceilingPrice: true, price: true, packSize: true, stripsPerBox: true,
      stockQuantity: true,
    },
  })
  const drugMap = new Map(drugs.map((d) => [d.id, d]))

  // Validate each item.
  for (const item of input.items) {
    const drug = drugMap.get(item.drugId)
    if (!drug) throw new Error(`Drug ${item.drugId} not found`)

    // DPCO ceiling price check.
    if (drug.dpcoScheduled && drug.ceilingPrice && item.unitPrice > drug.ceilingPrice) {
      throw new Error(`Cannot sell ${drug.name} above NPPA ceiling price of ₹${drug.ceilingPrice}. Selling price: ₹${item.unitPrice}`)
    }

    // MRP check (selling price should never exceed MRP).
    if (drug.mrp && item.unitPrice > drug.mrp) {
      warnings.push(`${drug.name}: selling price (₹${item.unitPrice}) exceeds MRP (₹${drug.mrp})`)
    }

    // Schedule validation.
    const scheduleCheck = await validateScheduleCompliance(
      tenantId,
      item.drugId,
      input.prescriptionId,
      input.pharmacistRegNumber,
    )
    if (!scheduleCheck.allowed) {
      throw new Error(scheduleCheck.reason)
    }
  }

  // 2. Determine the invoice number (sequential).
  const fy = getFinancialYear()
  const existingInvoices = await db.universalInvoice.count({
    where: { tenantId, invoiceNumber: { contains: `MED/${fy}/` } },
  })
  const invoiceNumber = `MED/${fy}/${String(existingInvoices + 1).padStart(4, "0")}`

  // 3. Process each item: FEFO pick + GST calculation.
  let totalAmount = 0
  let totalGST = 0
  const invoiceItems: Array<any> = []
  const invoiceTaxes: Array<any> = []

  for (const item of input.items) {
    const drug = drugMap.get(item.drugId)!
    const lineTotal = item.unitPrice * item.quantity
    const gstRate = drug.gstRate || 12
    const gstAmount = (lineTotal * gstRate) / 100
    totalAmount += lineTotal
    totalGST += gstAmount

    // FEFO batch picking.
    let picks
    if (item.batchId) {
      // Specific batch requested — verify stock.
      const batch = await db.medBatch.findUnique({
        where: { id: item.batchId },
        select: { id: true, batchNumber: true, currentStock: true, expiryDate: true },
      })
      if (!batch) throw new Error(`Batch ${item.batchId} not found`)
      if (batch.currentStock < item.quantity) {
        throw new Error(`Batch ${batch.batchNumber} has only ${batch.currentStock} in stock, need ${item.quantity}`)
      }
      picks = [{ batchId: batch.id, batchNumber: batch.batchNumber, expiryDate: batch.expiryDate, pickQuantity: item.quantity, remaining: batch.currentStock - item.quantity }]
    } else {
      picks = await suggestFEFOPick(tenantId, item.drugId, item.quantity)
    }

    // Deduct stock from each batch.
    for (const pick of picks) {
      await deductBatchStock(pick.batchId, pick.pickQuantity)
      batchPicks.push({ drugName: drug.name, batchNumber: pick.batchNumber, quantity: pick.pickQuantity })
    }

    // Create invoice item.
    invoiceItems.push({
      drugId: item.drugId,
      description: `${drug.name}${drug.strength ? ` ${drug.strength}` : ""} — ${item.quantity} ${drug.packSize || "units"}`,
      hsnCode: drug.hsnCode || "3004",
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      totalAmount: lineTotal,
      gstRate,
      gstAmount,
    })

    // Create Schedule register entry if applicable.
    if (drug.schedule === "H" || drug.schedule === "H1" || drug.schedule === "X") {
      await createScheduleEntry(tenantId, {
        scheduleType: drug.schedule,
        drugName: drug.name,
        drugId: drug.id,
        batchNumber: picks[0]?.batchNumber,
        quantitySupplied: item.quantity,
        patientName: input.patientName || "Walk-in customer",
        patientAddress: input.patientAddress,
        patientPhone: input.patientPhone,
        prescriberName: input.prescriberName || "N/A",
        prescriberRegNumber: input.prescriberRegNumber,
        prescriptionId: input.prescriptionId,
        pharmacistRegNumber: input.pharmacistRegNumber,
      })
      scheduleEntries.push({ drugName: drug.name, scheduleType: drug.schedule })
    }
  }

  // 4. Apply discount if any.
  const discountAmount = input.discountPercent ? (totalAmount * input.discountPercent) / 100 : 0
  const grandTotal = totalAmount + totalGST - discountAmount

  // 5. Create the UniversalInvoice.
  const invoice = await db.universalInvoice.create({
    data: {
      tenantId,
      invoiceNumber,
      kind: "invoice",
      customerName: input.patientName || "Walk-in customer",
      customerPhone: input.patientPhone,
      subtotalProducts: totalAmount,
      subtotalDiscount: discountAmount,
      totalTaxable: totalAmount,
      cgstAmount: totalGST / 2,  // assume intra-state (50/50 CGST/SGST split)
      sgstAmount: totalGST / 2,
      grandTotal,
      paidAmount: input.paymentMethod === "credit" ? 0 : grandTotal,
      balanceDue: input.paymentMethod === "credit" ? grandTotal : 0,
      paymentStatus: input.paymentMethod === "credit" ? "unpaid" : "paid",
      paymentMethod: input.paymentMethod,
      status: "paid",
      footer: "pharmacy_sale",
      items: {
        create: invoiceItems.map((item: any) => ({
          tenantId,
          itemType: "product",
          referenceId: item.drugId || null,
          referenceType: "MedDrug",
          name: item.description,
          description: item.description,
          hsnOrSac: item.hsnCode,
          quantity: item.quantity,
          unit: "pcs",
          unitPrice: item.unitPrice,
          gstRate: item.gstRate,
          cgstAmount: item.gstAmount / 2,
          sgstAmount: item.gstAmount / 2,
          taxableAmount: item.totalAmount,
          totalAmount: item.totalAmount + item.gstAmount,
        })),
      },
    },
  })

  return {
    invoiceId: invoice.id,
    invoiceNumber,
    totalAmount,
    totalGST,
    grandTotal,
    scheduleEntries,
    batchPicks,
    warnings,
  }
}

/**
 * Validate a sale before finalizing. Returns warnings + errors without
 * actually creating the invoice.
 */
export async function validateSale(
  tenantId: string,
  input: PharmacySaleInput,
): Promise<{ valid: boolean; warnings: string[]; errors: string[] }> {
  const warnings: string[] = []
  const errors: string[] = []

  const drugIds = input.items.map((item) => item.drugId)
  const drugs = await db.medDrug.findMany({
    where: { id: { in: drugIds }, tenantId },
    select: {
      id: true, name: true, schedule: true, requiresPrescription: true,
      mrp: true, dpcoScheduled: true, ceilingPrice: true, stockQuantity: true,
    },
  })
  const drugMap = new Map(drugs.map((d) => [d.id, d]))

  for (const item of input.items) {
    const drug = drugMap.get(item.drugId)
    if (!drug) {
      errors.push(`Drug ${item.drugId} not found`)
      continue
    }

    // DPCO ceiling.
    if (drug.dpcoScheduled && drug.ceilingPrice && item.unitPrice > drug.ceilingPrice) {
      errors.push(`Cannot sell ${drug.name} above NPPA ceiling price of ₹${drug.ceilingPrice}`)
    }

    // MRP.
    if (drug.mrp && item.unitPrice > drug.mrp) {
      warnings.push(`${drug.name}: selling price exceeds MRP`)
    }

    // Stock.
    if (drug.stockQuantity < item.quantity) {
      errors.push(`${drug.name}: insufficient stock (have ${drug.stockQuantity}, need ${item.quantity})`)
    }

    // Schedule compliance.
    const scheduleCheck = await validateScheduleCompliance(
      tenantId, item.drugId, input.prescriptionId, input.pharmacistRegNumber,
    )
    if (!scheduleCheck.allowed) {
      errors.push(scheduleCheck.reason)
    }
  }

  return { valid: errors.length === 0, warnings, errors }
}

/**
 * Get the ceiling price warning for a drug.
 */
export async function getCeilingPriceWarning(
  drugId: string,
  sellingPrice: number,
): Promise<string | null> {
  const drug = await db.medDrug.findUnique({
    where: { id: drugId },
    select: { name: true, dpcoScheduled: true, ceilingPrice: true, mrp: true },
  })
  if (!drug) return null
  if (drug.dpcoScheduled && drug.ceilingPrice && sellingPrice > drug.ceilingPrice) {
    return `${drug.name}: NPPA ceiling price is ₹${drug.ceilingPrice}. You are selling at ₹${sellingPrice}.`
  }
  if (drug.mrp && sellingPrice > drug.mrp) {
    return `${drug.name}: MRP is ₹${drug.mrp}. You are selling at ₹${sellingPrice}.`
  }
  return null
}

// ─── Helper: financial year ─────────────────────────────────────────────────
function getFinancialYear(): string {
  const now = new Date()
  const year = now.getFullYear()
  const month = now.getMonth() // 0-indexed; April = 3
  if (month >= 3) return `${year}-${String(year + 1).slice(-2)}`
  return `${year - 1}-${String(year).slice(-2)}`
}
