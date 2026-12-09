// samadhaan-service.ts — MSME Samadhaan auto-filing + alerts.
//
// MSME ERP Phase 1.
//
// MSME Samadhaan is the government portal for delayed payments to Micro/Small
// MSMEs. The MSME can be:
//   - A BUYER of services from Micro/Small suppliers → must file Form MSME-1
//     half-yearly (Apr-Sep + Oct-Mar) listing all delayed supplier payments
//     > 45 days.
//   - A SUPPLIER to a buyer who delayed payment → can file Form 457 with the
//     Samadhaan portal under MSMED Act Section 17/18 to claim the delayed
//     amount + compound interest (3x bank rate).
//
// Section 43B(h) of Income Tax Act (added by Finance Act 2023, effective AY
// 2024-25): buyers who delay > 45 days lose the deduction for that invoice.

import { db } from "../db"

const SAMADHAAN_DELAY_DAYS_THRESHOLD = 45
const SAMADHAAN_BANK_RATE_PCT = 6.5  // current RBI repo rate + 3% — for dev, use 6.5% as baseline
const SAMADHAAN_INTEREST_MULTIPLIER = 3  // 3x bank rate per MSMED Act

// ─── Buyer case: MSME is a buyer with delayed payments to Micro/Small suppliers ─

export interface DelayedPayment {
  billId: string
  supplierName: string
  supplierUdyam?: string
  invoiceAmount: number
  delayDays: number
  billDate: Date
  dueDate: Date
}

export async function checkDelayedPayments(
  tenantId: string,
  asOfDate: Date = new Date(),
): Promise<DelayedPayment[]> {
  // Scan all Bills where paymentStatus != "paid" AND (dueDate + 45 days) < asOfDate.
  const cutoff = new Date(asOfDate)
  cutoff.setDate(cutoff.getDate() - SAMADHAAN_DELAY_DAYS_THRESHOLD)

  const bills = await db.bill.findMany({
    where: {
      tenantId,
      paymentStatus: { not: "paid" },
      dueDate: { lt: cutoff },
    },
    select: {
      id: true, billDate: true, dueDate: true, totalAmount: true,
      supplier: { select: { id: true, businessName: true } },
    },
    orderBy: { dueDate: "asc" },
  })

  return bills.map((b) => {
    const delayDays = Math.floor((asOfDate.getTime() - b.dueDate!.getTime()) / (24 * 60 * 60 * 1000))
    return {
      billId: b.id,
      supplierName: b.supplier?.businessName || "Unknown supplier",
      invoiceAmount: b.totalAmount,
      delayDays,
      billDate: b.billDate,
      dueDate: b.dueDate!,
    }
  })
}

// ─── Supplier case: MSME is a supplier to a buyer who delayed payment ─────────

export interface DelayedReceipt {
  invoiceId: string
  customerName: string
  customerUdyam?: string
  invoiceAmount: number
  delayDays: number
  invoiceDate: Date
  dueDate: Date
  compoundInterest: number
  totalClaim: number
}

export async function checkDelayedReceipts(
  tenantId: string,
  asOfDate: Date = new Date(),
): Promise<DelayedReceipt[]> {
  const cutoff = new Date(asOfDate)
  cutoff.setDate(cutoff.getDate() - SAMADHAAN_DELAY_DAYS_THRESHOLD)

  // Scan all UniversalInvoices where paymentStatus != "paid" AND (dueAt + 45 days) < asOfDate.
  const invoices = await db.universalInvoice.findMany({
    where: {
      tenantId,
      paymentStatus: { not: "paid" },
      kind: "invoice",
      dueAt: { lt: cutoff },
    },
    select: {
      id: true, invoiceNumber: true, issuedAt: true, dueAt: true,
      grandTotal: true, customerName: true,
    },
    orderBy: { dueAt: "asc" },
  })

  return invoices.map((inv) => {
    const delayDays = Math.floor((asOfDate.getTime() - inv.dueAt!.getTime()) / (24 * 60 * 60 * 1000))
    // Compound interest = invoiceAmount × (3 × bank rate) × (delayDays / 365)
    const annualRatePct = SAMADHAAN_BANK_RATE_PCT * SAMADHAAN_INTEREST_MULTIPLIER
    const compoundInterest = inv.grandTotal * (annualRatePct / 100) * (delayDays / 365)
    return {
      invoiceId: inv.id,
      customerName: inv.customerName,
      invoiceAmount: inv.grandTotal,
      delayDays,
      invoiceDate: inv.issuedAt,
      dueDate: inv.dueAt!,
      compoundInterest,
      totalClaim: inv.grandTotal + compoundInterest,
    }
  })
}

// ─── Form MSME-1 (buyer filing, half-yearly) ────────────────────────────────────

export async function createFormMsme1(
  tenantId: string,
  input: { period: "apr-sep" | "oct-mar"; fy: string },
) {
  // Aggregate all delayed supplier payments in the period.
  // FY format is "2025-26" (start year full, end year 2-digit).
  const fyStart = parseInt(input.fy.split("-")[0].length === 4 ? input.fy.split("-")[0] : `20${input.fy.split("-")[0]}`)
  const fyEnd = parseInt(input.fy.split("-")[1].length === 4 ? input.fy.split("-")[1] : `20${input.fy.split("-")[1]}`)
  const startDate = input.period === "apr-sep"
    ? new Date(fyStart, 3, 1)  // Apr 1
    : new Date(fyStart, 9, 1)  // Oct 1
  const endDate = input.period === "apr-sep"
    ? new Date(fyStart, 8, 30, 23, 59, 59)  // Sep 30
    : new Date(fyEnd, 2, 31, 23, 59, 59)    // Mar 31

  // Aggregate all delayed supplier payments AS OF the period end date.
  // A delayed payment is one where dueDate + 45 days < periodEndDate AND
  // paymentStatus != paid. The billDate doesn't need to be within the period
  // — the form lists ALL delayed payments as of the period end date.
  const delayedPayments = await db.bill.findMany({
    where: {
      tenantId,
      paymentStatus: { not: "paid" },
      dueDate: { lt: new Date(endDate.getTime() - SAMADHAAN_DELAY_DAYS_THRESHOLD * 24 * 60 * 60 * 1000) },
    },
    select: {
      id: true, totalAmount: true, dueDate: true, billDate: true,
      supplier: { select: { businessName: true } },
    },
  })

  const totalInvoiceAmount = delayedPayments.reduce((sum, b) => sum + b.totalAmount, 0)

  const filing = await db.msmeSamadhaanFiling.create({
    data: {
      tenantId,
      filingType: "form_msme1",
      delayDays: SAMADHAAN_DELAY_DAYS_THRESHOLD,
      invoiceAmount: totalInvoiceAmount,
      interestAmount: 0,  // Form MSME-1 is a listing, not a claim — no interest
      totalClaim: totalInvoiceAmount,
      status: "draft",
      notes: `Aggregated ${delayedPayments.length} delayed supplier payment(s) in ${input.period} ${input.fy}`,
    },
  })

  // Mock PDF URL (MCA format).
  const pdfUrl = `data:text/pdf;base64,${Buffer.from("form-msme-1-pdf").toString("base64")}`
  return { filing, pdfUrl, delayedPaymentsCount: delayedPayments.length }
}

// ─── Form 457 (supplier filing delayed payment case) ───────────────────────────

export async function createForm457(
  tenantId: string,
  input: { referenceInvoiceId: string },
) {
  const invoice = await db.universalInvoice.findFirst({
    where: { id: input.referenceInvoiceId, tenantId },
    select: {
      id: true, invoiceNumber: true, customerName: true, customerPhone: true,
      grandTotal: true, dueAt: true, issuedAt: true,
    },
  })
  if (!invoice) throw new Error(`Invoice ${input.referenceInvoiceId} not found`)
  if (!invoice.dueAt) throw new Error("Invoice has no dueAt date — cannot compute delay")

  const asOfDate = new Date()
  const delayDays = Math.floor((asOfDate.getTime() - invoice.dueAt.getTime()) / (24 * 60 * 60 * 1000))
  if (delayDays < SAMADHAAN_DELAY_DAYS_THRESHOLD) {
    throw new Error(`Delay is only ${delayDays} days — minimum ${SAMADHAAN_DELAY_DAYS_THRESHOLD} days required to file Form 457`)
  }

  // Compound interest at 3x bank rate.
  const annualRatePct = SAMADHAAN_BANK_RATE_PCT * SAMADHAAN_INTEREST_MULTIPLIER
  const interestAmount = invoice.grandTotal * (annualRatePct / 100) * (delayDays / 365)
  const totalClaim = invoice.grandTotal + interestAmount

  const filing = await db.msmeSamadhaanFiling.create({
    data: {
      tenantId,
      filingType: "form_457",
      referenceInvoiceId: input.referenceInvoiceId,
      delayDays,
      invoiceAmount: invoice.grandTotal,
      interestAmount,
      totalClaim,
      status: "draft",
      notes: `Invoice ${invoice.invoiceNumber} to ${invoice.customerName} — delayed by ${delayDays} days`,
    },
  })

  const pdfUrl = `data:text/pdf;base64,${Buffer.from("form-457-pdf").toString("base64")}`
  return { filing, pdfUrl }
}

// ─── Section 43B(h) alert (buyer case — lose deduction if not paid within FY) ──

export interface Section43BhAlert {
  billId: string
  supplierName: string
  invoiceAmount: number
  delayDays: number
  fyEnd: Date
  message: string
}

export async function checkSection43BhAlert(
  tenantId: string,
): Promise<Section43BhAlert[]> {
  // For buyer MSMEs: scan all Bills where paymentDueDate + 45 days < today AND
  // the buyer hasn't paid. Returns alert list.
  const today = new Date()
  const cutoff = new Date(today)
  cutoff.setDate(cutoff.getDate() - SAMADHAAN_DELAY_DAYS_THRESHOLD)

  // Current FY end (March 31 of next year)
  const currentYear = today.getFullYear()
  const currentMonth = today.getMonth()
  const fyEndYear = currentMonth >= 3 ? currentYear + 1 : currentYear
  const fyEnd = new Date(fyEndYear, 2, 31)  // March 31

  const bills = await db.bill.findMany({
    where: {
      tenantId,
      paymentStatus: { not: "paid" },
      dueDate: { lt: cutoff },
    },
    select: {
      id: true, totalAmount: true, dueDate: true,
      supplier: { select: { businessName: true } },
    },
  })

  return bills.map((b) => {
    const delayDays = Math.floor((today.getTime() - b.dueDate!.getTime()) / (24 * 60 * 60 * 1000))
    return {
      billId: b.id,
      supplierName: b.supplier?.businessName || "Unknown supplier",
      invoiceAmount: b.totalAmount,
      delayDays,
      fyEnd,
      message: `You will lose the deduction u/s 43B(h) for invoice of ₹${b.totalAmount} to ${b.supplier?.businessName || "this supplier"} (delayed ${delayDays} days) if not paid within FY (by ${fyEnd.toISOString().slice(0, 10)})`,
    }
  })
}

// ─── File a Samadhaan filing ───────────────────────────────────────────────────

export async function fileFiling(tenantId: string, filingId: string) {
  const filing = await db.msmeSamadhaanFiling.findFirst({
    where: { id: filingId, tenantId },
    select: { id: true, status: true },
  })
  if (!filing) throw new Error(`Samadhaan filing ${filingId} not found`)
  if (filing.status === "filed") throw new Error(`Filing ${filingId} is already filed`)

  // Mock ack number.
  const ackNumber = `SAM-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`

  return db.msmeSamadhaanFiling.update({
    where: { id: filingId },
    data: {
      status: "filed",
      ackNumber,
      filedAt: new Date(),
    },
  })
}
