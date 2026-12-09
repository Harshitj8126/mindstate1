// src/lib/coaching-erp/royalty-service.ts
//
// Phase 2 — Coaching ERP Operations Core
// Royalty service: generate (for franchise branches only), list, pay (creates
// UniversalPayment + UniversalInvoice), stats.
//
// See: backups/COACHING-ERP-20261008/PRD-v1.md §4.5 (Phase 2 lib files)
//      backups/COACHING-ERP-20261008/MASTER-PROMPT.md Step 2.2 (royalty-service)

import { db } from "../db"
import { logEvent } from "../api-helpers"

// ─── Types ──────────────────────────────────────────────────────────────────

export interface ListRoyaltyFilter {
  branchId?: string
  payPeriod?: string
  status?: string
  limit?: number
  offset?: number
}

// ─── generateRoyalty ──────────────────────────────────────────────────────────
// For each franchise branch: query CoachingFeeRecord where status="paid" AND
// student.branchId = branch.id AND paymentDate in payPeriod → sum = grossFeeCollection.
// Compute royaltyAmount = grossFeeCollection * (royaltyPercent / 100).
// Upsert CoachRoyalty on [tenantId, branchId, payPeriod] unique.
// If isFranchise === false → skip (no royalty for owned branches).
export async function generateRoyalty(tenantId: string, payPeriod: string) {
  if (!/^\d{4}-\d{2}$/.test(payPeriod)) throw new Error("payPeriod must be YYYY-MM")

  const [year, mon] = payPeriod.split("-").map(Number)
  const fromDate = new Date(Date.UTC(year, mon - 1, 1))
  const toDate = new Date(Date.UTC(year, mon, 0, 23, 59, 59))

  const franchiseBranches = await db.coachBranch.findMany({
    where: { tenantId, isFranchise: true, status: "active" },
    select: { id: true, name: true, royaltyPercent: true },
  })

  if (franchiseBranches.length === 0) return { generated: 0, royalties: [] }

  const results: any[] = []
  for (const b of franchiseBranches) {
    // Sum paid fee records for students in this branch in this period
    const fees = await db.coachingFeeRecord.findMany({
      where: {
        tenantId,
        status: "paid",
        paymentDate: { gte: fromDate, lte: toDate },
        student: { branchId: b.id },
      },
      select: { amount: true },
    })
    const grossFeeCollection = fees.reduce((s, f) => s + (f.amount || 0), 0)
    const royaltyPercent = b.royaltyPercent || 0
    const royaltyAmount = Math.round(grossFeeCollection * (royaltyPercent / 100) * 100) / 100

    const royalty = await db.coachRoyalty.upsert({
      where: {
        tenantId_branchId_payPeriod: {
          tenantId,
          branchId: b.id,
          payPeriod,
        },
      },
      update: {
        grossFeeCollection,
        royaltyPercent,
        royaltyAmount,
      },
      create: {
        tenantId,
        branchId: b.id,
        payPeriod,
        grossFeeCollection,
        royaltyPercent,
        royaltyAmount,
        status: "draft",
      },
    })
    results.push(royalty)
  }

  await logEvent({
    tenantId,
    eventType: "coaching_royalty_generated",
    properties: { payPeriod, generated: results.length },
  })
  return { generated: results.length, royalties: results }
}

// ─── listRoyalties ──────────────────────────────────────────────────────────
export async function listRoyalties(tenantId: string, filter: ListRoyaltyFilter = {}) {
  const where: any = { tenantId }
  if (filter.branchId) where.branchId = filter.branchId
  if (filter.payPeriod) where.payPeriod = filter.payPeriod
  if (filter.status) where.status = filter.status
  const limit = Math.min(filter.limit ?? 100, 500)
  const offset = filter.offset ?? 0
  const [rows, total] = await Promise.all([
    db.coachRoyalty.findMany({
      where,
      include: { branch: { select: { id: true, name: true, isFranchise: true } } },
      orderBy: { payPeriod: "desc" },
      take: limit,
      skip: offset,
    }),
    db.coachRoyalty.count({ where }),
  ])
  return { rows, total, limit, offset }
}

// ─── getRoyalty ────────────────────────────────────────────────────────────
export async function getRoyalty(tenantId: string, id: string) {
  return db.coachRoyalty.findFirst({
    where: { id, tenantId },
    include: { branch: { select: { id: true, name: true, isFranchise: true, franchiseOwnerName: true, franchiseOwnerPhone: true } } },
  })
}

// ─── payRoyalty ────────────────────────────────────────────────────────────
// Create UniversalPayment with method="bank_transfer" + amount=royaltyAmount.
// Create UniversalInvoice with kind="invoice" + status="paid" linked back.
// Update royalty status → paid + invoiceId link.
export async function payRoyalty(tenantId: string, royaltyId: string) {
  const royalty = await db.coachRoyalty.findFirst({
    where: { id: royaltyId, tenantId },
    include: { branch: { select: { id: true, name: true, franchiseOwnerName: true, franchiseOwnerPhone: true } } },
  })
  if (!royalty) throw new Error("Royalty not found")
  if (royalty.status === "paid") throw new Error("Royalty is already paid")

  // Generate a unique invoice number per tenant
  const invoiceNumber = `ROY/${royalty.payPeriod}/${royaltyId.slice(-6)}`
  const referenceNumber = `roypay_${Date.now()}`

  const result = await db.$transaction(async (tx) => {
    // Create UniversalInvoice
    const invoice = await tx.universalInvoice.create({
      data: {
        tenantId,
        kind: "invoice",
        invoiceNumber,
        customerName: royalty.branch?.franchiseOwnerName || royalty.branch?.name || "Franchise Owner",
        customerPhone: royalty.branch?.franchiseOwnerPhone || null,
        grandTotal: royalty.royaltyAmount,
        paidAmount: royalty.royaltyAmount,
        balanceDue: 0,
        totalTaxable: royalty.royaltyAmount,
        status: "paid",
        paymentStatus: "paid",
        paymentMethod: "bank_transfer",
        paidAt: new Date(),
        notes: `Franchise royalty payout for ${royalty.payPeriod}`,
      },
    })

    // Create UniversalPayment
    const payment = await tx.universalPayment.create({
      data: {
        tenantId,
        invoiceId: invoice.id,
        amount: royalty.royaltyAmount,
        method: "bank_transfer",
        status: "captured",
        gatewayStatus: "captured",
        referenceNumber,
        note: `Franchise royalty for ${royalty.branch?.name} — period ${royalty.payPeriod}`,
        paymentDate: new Date(),
      },
    })

    // Update royalty
    const updated = await tx.coachRoyalty.update({
      where: { id: royaltyId },
      data: {
        status: "paid",
        invoiceId: invoice.id,
      },
    })

    return { invoice, payment, royalty: updated }
  })

  await logEvent({
    tenantId,
    eventType: "coaching_royalty_paid",
    properties: {
      royaltyId,
      invoiceId: result.invoice.id,
      paymentId: result.payment.id,
      amount: royalty.royaltyAmount,
    },
  })

  return result
}

// ─── getRoyaltyStats ──────────────────────────────────────────────────────────
export async function getRoyaltyStats(tenantId: string, payPeriod: string) {
  const royalties = await db.coachRoyalty.findMany({
    where: { tenantId, payPeriod },
    select: { status: true, royaltyAmount: true, grossFeeCollection: true },
  })
  const total = royalties.length
  const draft = royalties.filter((r) => r.status === "draft").length
  const invoiced = royalties.filter((r) => r.status === "invoiced").length
  const paid = royalties.filter((r) => r.status === "paid").length
  const totalRoyaltyAmount = royalties.reduce((s, r) => s + (r.royaltyAmount || 0), 0)
  const totalGross = royalties.reduce((s, r) => s + (r.grossFeeCollection || 0), 0)
  const totalPaid = royalties.filter((r) => r.status === "paid").reduce((s, r) => s + (r.royaltyAmount || 0), 0)
  return {
    payPeriod,
    total,
    draft,
    invoiced,
    paid,
    totalRoyaltyAmount,
    totalGrossCollection: totalGross,
    totalPaid,
  }
}
