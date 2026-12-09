// schedule-register-service.ts — Schedule H/H1/X compliance for Indian pharmacies.
//
// P3 Pharmacy ERP Phase 1: auto-creates register entries on every Schedule
// H/H1/X sale, validates compliance (prescription required, pharmacist
// registration, prescription validity), and exports the bound-register PDF
// format (especially for Schedule X: one drug per page).

import { db } from "../db"

export interface ScheduleEntryInput {
  scheduleType: "H" | "H1" | "X"
  drugName: string
  drugId?: string
  batchNumber?: string
  quantitySupplied: number
  patientName: string
  patientAddress?: string
  patientPhone?: string
  prescriberName: string
  prescriberRegNumber?: string
  prescriptionId?: string
  pharmacistRegNumber: string
  saleId?: string
}

/**
 * Create a Schedule H/H1/X register entry. Called automatically by the
 * billing service when a Schedule H/H1/X drug is sold.
 */
export async function createScheduleEntry(
  tenantId: string,
  input: ScheduleEntryInput,
): Promise<string> {
  const entry = await db.medScheduleRegister.create({
    data: {
      tenantId,
      scheduleType: input.scheduleType,
      saleId: input.saleId,
      drugName: input.drugName,
      drugId: input.drugId,
      batchNumber: input.batchNumber,
      quantitySupplied: input.quantitySupplied,
      patientName: input.patientName,
      patientAddress: input.patientAddress,
      patientPhone: input.patientPhone,
      prescriberName: input.prescriberName,
      prescriberRegNumber: input.prescriberRegNumber,
      prescriptionId: input.prescriptionId,
      pharmacistRegNumber: input.pharmacistRegNumber,
    },
  })
  return entry.id
}

/**
 * Validate Schedule compliance for a drug sale.
 *
 * - OTC: always allowed, no register entry.
 * - Schedule H: prescriptionId required + not expired. Pharmacist reg required.
 * - Schedule H1: same as H + separate register entry mandatory.
 * - Schedule X: same as H + bound register format + stored separately.
 */
export async function validateScheduleCompliance(
  tenantId: string,
  drugId: string,
  prescriptionId?: string,
  pharmacistRegNumber?: string,
): Promise<{ allowed: boolean; reason: string }> {
  const drug = await db.medDrug.findUnique({
    where: { id: drugId },
    select: { name: true, schedule: true, requiresPrescription: true },
  })
  if (!drug) return { allowed: false, reason: `Drug ${drugId} not found` }

  // OTC — always allowed.
  if (drug.schedule === "OTC" || !drug.requiresPrescription) {
    return { allowed: true, reason: "OK — OTC drug" }
  }

  // Schedule H / H1 / X — require prescription + pharmacist.
  if (!pharmacistRegNumber) {
    return { allowed: false, reason: `Pharmacist registration number required for Schedule ${drug.schedule} drug: ${drug.name}` }
  }

  if (!prescriptionId) {
    return { allowed: false, reason: `Prescription required for Schedule ${drug.schedule} drug: ${drug.name}` }
  }

  // Check prescription validity.
  const prescription = await db.medPrescription.findUnique({
    where: { id: prescriptionId },
    select: { validUntil: true, status: true },
  })
  if (!prescription) {
    return { allowed: false, reason: `Prescription ${prescriptionId} not found` }
  }
  if (prescription.status === "rejected") {
    return { allowed: false, reason: `Prescription was rejected` }
  }
  if (prescription.validUntil && prescription.validUntil < new Date()) {
    return { allowed: false, reason: `Prescription expired (valid until ${prescription.validUntil.toISOString().slice(0, 10)})` }
  }

  return { allowed: true, reason: "OK" }
}

/**
 * Get all Schedule register entries for a given type + date range.
 */
export async function getScheduleRegister(
  tenantId: string,
  scheduleType: "H" | "H1" | "X",
  startDate?: Date,
  endDate?: Date,
) {
  const where: any = { tenantId, scheduleType }
  if (startDate || endDate) {
    where.saleDate = {}
    if (startDate) where.saleDate.gte = startDate
    if (endDate) where.saleDate.lte = endDate
  }
  return db.medScheduleRegister.findMany({
    where,
    orderBy: { saleDate: "desc" },
    select: {
      id: true,
      drugName: true,
      batchNumber: true,
      quantitySupplied: true,
      patientName: true,
      patientAddress: true,
      patientPhone: true,
      prescriberName: true,
      prescriberRegNumber: true,
      pharmacistRegNumber: true,
      saleDate: true,
      prescriptionId: true,
    },
  })
}

/**
 * Export the Schedule register as a PDF in the bound-register format.
 * For Schedule X: one drug per page, consecutively numbered.
 *
 * Returns a base64-encoded PDF string. The actual PDF generation uses
 * the pdf skill (ReportLab). For v1, we return a JSON structure that
 * the frontend can render as a printable table — the PDF generation
 * is a Phase 2 enhancement.
 */
export async function exportScheduleRegisterPDF(
  tenantId: string,
  scheduleType: "H" | "H1" | "X",
  startDate?: Date,
  endDate?: Date,
): Promise<{ scheduleType: string; entries: any[]; format: string }> {
  const entries = await getScheduleRegister(tenantId, scheduleType, startDate, endDate)

  if (scheduleType === "X") {
    // Group by drug name — one page per drug.
    const byDrug = new Map<string, any[]>()
    for (const entry of entries) {
      const list = byDrug.get(entry.drugName) || []
      list.push(entry)
      byDrug.set(entry.drugName, list)
    }
    return {
      scheduleType: "X",
      format: "one_drug_per_page",
      entries: Array.from(byDrug.entries()).map(([drugName, items]) => ({
        drugName,
        pageNumber: 0, // assigned at render time
        items,
      })),
    }
  }

  return {
    scheduleType,
    format: "sequential_register",
    entries,
  }
}
