// tds-service.ts — TDS deduction + challan + return + Form 16A.
//
// MSME ERP Phase 1.
//
// TDS sections covered (per Income Tax Act):
//   192  : Salary                       — slab rate (computed by payroll-service in Phase 2)
//   194A : Interest                     — 10%
//   194C : Contract                     — 1% (individual/HUF) / 2% (others)
//   194H : Commission                   — 5%
//   194I : Rent                          — 10% (building) / 2% (plant+machinery)
//   194J : Professional fees            — 10%
//   194K : Mutual fund                 — 10%
//   194Q : Purchase of goods > ₹50L from single seller — 0.1%
//   194R : Benefit / perquisite       — 10%
//
// Returns:
//   24Q  : Salary TDS (quarterly)
//   26Q  : Non-salary TDS (quarterly)
//   27Q  : NRI TDS (quarterly)
//   27EQ : TCS (quarterly)

import { db } from "../db"

// ─── Section rates (externalized for FY updates) ────────────────────────────────

export const TDS_SECTION_RATES: Record<string, {
  ratePct: number
  sectionName: string
  returnType: "24Q" | "26Q" | "27Q" | "27EQ"
  thresholdInr?: number  // single-deductee annual threshold for the section to apply
}> = {
  "192": { ratePct: 0, sectionName: "Salary (computed per slab)", returnType: "24Q" },
  "194A": { ratePct: 10, sectionName: "Interest", returnType: "26Q", thresholdInr: 5000 },
  "194C": { ratePct: 1, sectionName: "Contract (individual/HUF)", returnType: "26Q", thresholdInr: 100000 },
  "194H": { ratePct: 5, sectionName: "Commission", returnType: "26Q", thresholdInr: 15000 },
  "194I": { ratePct: 10, sectionName: "Rent (building)", returnType: "26Q", thresholdInr: 240000 },
  "194J": { ratePct: 10, sectionName: "Professional fees", returnType: "26Q", thresholdInr: 50000 },
  "194K": { ratePct: 10, sectionName: "Mutual fund", returnType: "26Q" },
  "194Q": { ratePct: 0.1, sectionName: "Purchase of goods > ₹50L", returnType: "26Q", thresholdInr: 5000000 },
  "194R": { ratePct: 10, sectionName: "Benefit / perquisite", returnType: "26Q" },
}

export function getTdsSectionRates() {
  return TDS_SECTION_RATES
}

// ─── TDS deduction ──────────────────────────────────────────────────────────────

export interface DeductTdsInput {
  billId?: string
  sectionCode: string
  deducteeContactId?: string
  deducteeName: string
  deducteePan?: string
  amountPaid: number
  tdsRatePct?: number  // override the section rate (rare — usually null)
}

export async function deductTds(
  tenantId: string,
  input: DeductTdsInput,
) {
  const section = TDS_SECTION_RATES[input.sectionCode]
  if (!section) {
    throw new Error(`Invalid TDS section code "${input.sectionCode}". Valid codes: ${Object.keys(TDS_SECTION_RATES).join(", ")}`)
  }

  const ratePct = input.tdsRatePct ?? section.ratePct
  const tdsAmount = (input.amountPaid * ratePct) / 100

  // Generate a challan number (BSR + challan date + serial — mocked here).
  const challanNumber = `TDS-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`

  const challan = await db.msmeTdsChallan.create({
    data: {
      tenantId,
      challanNumber,
      challanDate: new Date(),
      sectionCode: input.sectionCode,
      sectionName: section.sectionName,
      deducteeCount: 1,
      totalAmount: input.amountPaid,
      tdsAmount,
      status: "draft",
    },
  })

  return challan
}

// ─── Challan list ──────────────────────────────────────────────────────────────

export async function getTdsChallans(
  tenantId: string,
  filter: { sectionCode?: string; startDate?: Date; endDate?: Date; status?: string },
) {
  const where: any = { tenantId }
  if (filter.sectionCode) where.sectionCode = filter.sectionCode
  if (filter.status) where.status = filter.status
  if (filter.startDate || filter.endDate) {
    where.challanDate = {}
    if (filter.startDate) where.challanDate.gte = filter.startDate
    if (filter.endDate) where.challanDate.lte = filter.endDate
  }

  return db.msmeTdsChallan.findMany({
    where,
    orderBy: { challanDate: "desc" },
    select: {
      id: true, challanNumber: true, challanDate: true, sectionCode: true,
      sectionName: true, deducteeCount: true, totalAmount: true, tdsAmount: true,
      status: true, bankRefNumber: true, filedAt: true,
    },
  })
}

// ─── TDS return preparation + filing ────────────────────────────────────────────

export interface TdsReturnInput {
  returnType: "24Q" | "26Q" | "27Q" | "27EQ"
  quarter: number  // 1-4
  fy: string  // "2025-26"
  deductorTan?: string
}

export async function prepareTdsReturn(
  tenantId: string,
  input: TdsReturnInput,
) {
  // Compute the quarter date range. FY format is "2025-26" (start year full, end year 2-digit).
  // Indian FY starts April 1, so FY 2025-26 = April 1 2025 to March 31 2026.
  const fyStartYear = parseInt(input.fy.split("-")[0].length === 4
    ? input.fy.split("-")[0]
    : `20${input.fy.split("-")[0]}`)
  const fyEndYear = parseInt(input.fy.split("-")[1].length === 4
    ? input.fy.split("-")[1]
    : `20${input.fy.split("-")[1]}`)
  // Q1: Apr-Jun (FY start year), Q2: Jul-Sep (FY start year),
  // Q3: Oct-Dec (FY start year), Q4: Jan-Mar (FY END year)
  const quarterStartMonth = (input.quarter - 1) * 3 + 3 // Apr=3, Jul=6, Oct=9, Jan=0 (next year)
  const yearForStart = input.quarter === 4 ? fyEndYear : fyStartYear
  const startDate = new Date(yearForStart, quarterStartMonth % 12, 1)
  // End of quarter = last day of the 3rd month after start month.
  // E.g. Q1 (Apr-Jun): end = June 30 = new Date(2025, 6, 0, 23, 59, 59, 999) — but day=0 means last day of prev month, so that's May 31. Hmm — let me use the cleaner formula: end of month = first day of next month - 1ms.
  const endMonth = (quarterStartMonth % 12) + 3  // Q1: 6 (June → index 6 = July → first day of July - 1ms = June 30 23:59:59)
  const endYear = yearForStart + Math.floor(endMonth / 12)
  const endDate = new Date(endYear, endMonth % 12, 1, 0, 0, 0, 0)
  endDate.setMilliseconds(-1)  // last ms of the previous month

  // Aggregate all challans in the quarter for this returnType.
  const sectionCodesForReturnType = Object.entries(TDS_SECTION_RATES)
    .filter(([_, rate]) => rate.returnType === input.returnType)
    .map(([code]) => code)

  const challans = await db.msmeTdsChallan.findMany({
    where: {
      tenantId,
      sectionCode: { in: sectionCodesForReturnType },
      challanDate: { gte: startDate, lte: endDate },
    },
    select: {
      id: true, challanNumber: true, sectionCode: true, sectionName: true,
      totalAmount: true, tdsAmount: true, status: true,
    },
  })

  const totalDeductees = challans.length
  const totalTds = challans.reduce((sum, c) => sum + c.tdsAmount, 0)

  // Build the entries JSON for the return.
  const entries = challans.map((c) => ({
    challanId: c.id,
    challanNumber: c.challanNumber,
    sectionCode: c.sectionCode,
    sectionName: c.sectionName,
    amountPaid: c.totalAmount,
    tdsDeducted: c.tdsAmount,
  }))

  return db.msmeTdsReturn.create({
    data: {
      tenantId,
      returnType: input.returnType,
      quarter: input.quarter,
      fy: input.fy,
      deductorTan: input.deductorTan || null,
      totalDeductees,
      totalTds,
      status: "draft",
      entriesJson: JSON.stringify(entries),
    },
  })
}

export async function fileTdsReturn(tenantId: string, returnId: string) {
  const ret = await db.msmeTdsReturn.findFirst({
    where: { id: returnId, tenantId },
    select: { id: true, status: true },
  })
  if (!ret) throw new Error(`TDS return ${returnId} not found`)
  if (ret.status === "filed") throw new Error(`TDS return ${returnId} is already filed`)

  // Mock: generate ack number.
  const ackNumber = `ACK-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`

  return db.msmeTdsReturn.update({
    where: { id: returnId },
    data: {
      status: "filed",
      ackNumber,
      filedAt: new Date(),
    },
  })
}

// ─── Form 16A generation (per-deductee quarterly TDS certificate) ─────────────

export async function generateForm16A(
  tenantId: string,
  deducteeContactId: string,
  quarter: number,
  fy: string,
): Promise<{ pdfUrl: string; totalTds: number }> {
  // Compute the quarter date range (same as prepareTdsReturn).
  const fyStartYear = parseInt(fy.split("-")[0].length === 4 ? fy.split("-")[0] : `20${fy.split("-")[0]}`)
  const fyEndYear = parseInt(fy.split("-")[1].length === 4 ? fy.split("-")[1] : `20${fy.split("-")[1]}`)
  const quarterStartMonth = (quarter - 1) * 3 + 3
  const yearForStart = quarter === 4 ? fyEndYear : fyStartYear
  const startDate = new Date(yearForStart, quarterStartMonth % 12, 1)
  const endMonth = (quarterStartMonth % 12) + 3
  const endYear = yearForStart + Math.floor(endMonth / 12)
  const endDate = new Date(endYear, endMonth % 12, 1, 0, 0, 0, 0)
  endDate.setMilliseconds(-1)

  // In dev mode, we don't have a deducteeContactId field on MsmeTdsChallan (yet).
  // For Phase 1, we aggregate all challans in the quarter.
  // Phase 2 will add a deducteeContactId field to MsmeTdsChallan for proper Form 16A.
  const challans = await db.msmeTdsChallan.findMany({
    where: {
      tenantId,
      challanDate: { gte: startDate, lte: endDate },
    },
    select: { totalAmount: true, tdsAmount: true, sectionCode: true, sectionName: true, challanNumber: true, challanDate: true },
  })

  const totalTds = challans.reduce((sum, c) => sum + c.tdsAmount, 0)

  // Mock PDF URL — real implementation would call pdfkit / reportlab.
  const pdfUrl = `data:text/pdf;base64,Zm9ybS0xNmEtcGRm`  // "form-16a-pdf" base64

  return { pdfUrl, totalTds }
}
