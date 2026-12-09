// crm-msme-service.ts — MSME CRM: debtor aging + dunning + customer LTV.
//
// MSME ERP Phase 2.

import { db } from "../db"

// ─── Debtor aging ───────────────────────────────────────────────────────────────

export async function getDebtorAging(tenantId: string, asOfDate: Date = new Date()) {
  const invoices = await db.universalInvoice.findMany({
    where: {
      tenantId, kind: "invoice",
      paymentStatus: { not: "paid" },
      dueAt: { not: null },
    },
    select: { id: true, customerName: true, grandTotal: true, dueAt: true, balanceDue: true },
  })

  const buckets: Record<string, number> = { "0-30": 0, "31-60": 0, "61-90": 0, "90+": 0 }
  const byCustomer = new Map<string, { name: string; buckets: Record<string, number>; total: number }>()

  for (const inv of invoices) {
    if (!inv.dueAt) continue
    const daysPast = Math.floor((asOfDate.getTime() - inv.dueAt.getTime()) / (24 * 60 * 60 * 1000))
    if (daysPast < 0) continue
    const bucket = daysPast <= 30 ? "0-30" : daysPast <= 60 ? "31-60" : daysPast <= 90 ? "61-90" : "90+"
    const amount = inv.balanceDue || inv.grandTotal
    buckets[bucket] += amount

    let c = byCustomer.get(inv.customerName)
    if (!c) {
      c = { name: inv.customerName, buckets: { "0-30": 0, "31-60": 0, "61-90": 0, "90+": 0 }, total: 0 }
      byCustomer.set(inv.customerName, c)
    }
    c.buckets[bucket] += amount
    c.total += amount
  }

  return { buckets, byCustomer: Array.from(byCustomer.values()).sort((a, b) => b.total - a.total) }
}

// ─── Creditor aging ───────────────────────────────────────────────────────────────

export async function getCreditorAging(tenantId: string, asOfDate: Date = new Date()) {
  const bills = await db.bill.findMany({
    where: {
      tenantId,
      paymentStatus: { not: "paid" },
      dueDate: { not: null },
    },
    select: { id: true, totalAmount: true, outstandingAmount: true, dueDate: true, supplier: { select: { businessName: true } } },
  })

  const buckets: Record<string, number> = { "0-30": 0, "31-60": 0, "61-90": 0, "90+": 0 }
  for (const b of bills) {
    if (!b.dueDate) continue
    const daysPast = Math.floor((asOfDate.getTime() - b.dueDate.getTime()) / (24 * 60 * 60 * 1000))
    if (daysPast < 0) continue
    const bucket = daysPast <= 30 ? "0-30" : daysPast <= 60 ? "31-60" : daysPast <= 90 ? "61-90" : "90+"
    buckets[bucket] += b.outstandingAmount || b.totalAmount
  }
  return { buckets }
}

// ─── Dunning letter ───────────────────────────────────────────────────────────────

export async function generateDunningLetter(
  tenantId: string,
  customerContactId: string,
  level: 1 | 2 | 3 | 4 | 5,
) {
  const levelNames = ["", "gentle", "firm", "final_notice", "samadhaan_ref", "legal_notice"]
  const levelName = levelNames[level]

  const letter = await db.msmeDunningLetter.create({
    data: {
      tenantId,
      customerContactId,
      level,
      levelName,
      channel: "whatsapp",
      status: "sent",
      pdfUrl: `data:text/pdf;base64,${Buffer.from(`dunning-level-${level}`).toString("base64")}`,
    },
  })
  return letter
}

// ─── Top debtors / creditors ──────────────────────────────────────────────────────

export async function getTopDebtors(tenantId: string, limit = 10) {
  const aging = await getDebtorAging(tenantId)
  return aging.byCustomer.slice(0, limit)
}

export async function getTopCreditors(tenantId: string, limit = 10) {
  const bills = await db.bill.findMany({
    where: { tenantId, paymentStatus: { not: "paid" } },
    select: { outstandingAmount: true, supplier: { select: { businessName: true } } },
  })
  const bySupplier = new Map<string, number>()
  for (const b of bills) {
    const name = b.supplier?.businessName || "Unknown"
    bySupplier.set(name, (bySupplier.get(name) || 0) + (b.outstandingAmount || b.totalAmount))
  }
  return Array.from(bySupplier.entries())
    .map(([name, amount]) => ({ name, amount }))
    .sort((a, b) => b.amount - a.amount)
    .slice(0, limit)
}

export async function getCustomerOutstandingSummary(tenantId: string, customerContactId: string) {
  const invoices = await db.universalInvoice.findMany({
    where: { tenantId, customerId: customerContactId, paymentStatus: { not: "paid" } },
    select: { id: true, grandTotal: true, dueAt: true, issuedAt: true },
  })
  if (invoices.length === 0) return null

  const totalOutstanding = invoices.reduce((s, i) => s + i.grandTotal, 0)
  const oldest = invoices.reduce((o, i) => (i.issuedAt < o ? i.issuedAt : o), invoices[0].issuedAt)

  return {
    totalInvoices: invoices.length,
    totalOutstanding,
    oldestInvoiceDate: oldest,
    averageDaysToPay: 30, // simplified — Phase 3 will compute from paid invoices
  }
}

// ─── Customer LTV ───────────────────────────────────────────────────────────────

export async function computeCustomerLtv(tenantId: string, contactId: string) {
  // Fetch all paid invoices for this customer.
  const invoices = await db.universalInvoice.findMany({
    where: { tenantId, customerId: contactId, paymentStatus: "paid" },
    select: { grandTotal: true, issuedAt: true },
    orderBy: { issuedAt: "asc" },
  })

  if (invoices.length === 0) {
    return db.msmeCustomerLtv.upsert({
      where: { contactId },
      create: {
        tenantId, contactId,
        totalRevenue: 0, totalOrders: 0, avgOrderValue: 0,
        recencyDays: null, frequencyPerMonth: 0,
        monetaryTotal: 0, rfmScore: 0, ltvTier: "at_risk",
        lastComputedAt: new Date(),
      },
      update: {
        totalRevenue: 0, totalOrders: 0, avgOrderValue: 0,
        recencyDays: null, frequencyPerMonth: 0,
        monetaryTotal: 0, rfmScore: 0, ltvTier: "at_risk",
        lastComputedAt: new Date(),
      },
    })
  }

  const totalRevenue = invoices.reduce((s, i) => s + i.grandTotal, 0)
  const totalOrders = invoices.length
  const avgOrderValue = totalRevenue / totalOrders
  const firstOrderDate = invoices[0].issuedAt
  const lastOrderDate = invoices[invoices.length - 1].issuedAt
  const recencyDays = Math.floor((Date.now() - lastOrderDate.getTime()) / (24 * 60 * 60 * 1000))

  // Frequency per month — total orders / months between first and last order.
  const monthsSpan = Math.max(1, Math.ceil((lastOrderDate.getTime() - firstOrderDate.getTime()) / (30 * 24 * 60 * 60 * 1000)))
  const frequencyPerMonth = totalOrders / monthsSpan

  // RFM score — simplified: R + F + M, each 0-33, total 0-100.
  // R: 0-33 based on recency (lower = better → higher score)
  const rScore = Math.max(0, 33 - Math.floor(recencyDays / 10))
  const fScore = Math.min(33, Math.floor(frequencyPerMonth * 11))
  const mScore = Math.min(34, Math.floor(totalRevenue / 10000))
  const rfmScore = rScore + fScore + mScore

  // LTV tier — top 10% = vip, 60% = regular, 90% = occasional, else at_risk.
  let ltvTier = "regular"
  if (rfmScore >= 80) ltvTier = "vip"
  else if (rfmScore >= 40) ltvTier = "regular"
  else if (rfmScore >= 20) ltvTier = "occasional"
  else ltvTier = "at_risk"

  return db.msmeCustomerLtv.upsert({
    where: { contactId },
    create: {
      tenantId, contactId,
      totalRevenue, totalOrders, avgOrderValue,
      firstOrderDate, lastOrderDate, recencyDays, frequencyPerMonth,
      monetaryTotal: totalRevenue, rfmScore, ltvTier,
      lastComputedAt: new Date(),
    },
    update: {
      totalRevenue, totalOrders, avgOrderValue,
      firstOrderDate, lastOrderDate, recencyDays, frequencyPerMonth,
      monetaryTotal: totalRevenue, rfmScore, ltvTier,
      lastComputedAt: new Date(),
    },
  })
}

export async function getCustomerLtv(tenantId: string, contactId: string) {
  return db.msmeCustomerLtv.findFirst({ where: { tenantId, contactId } })
}

export async function getAllLtv(tenantId: string, tier?: string) {
  const where: any = { tenantId }
  if (tier) where.ltvTier = tier
  return db.msmeCustomerLtv.findMany({
    where,
    orderBy: { rfmScore: "desc" },
    select: {
      id: true, contactId: true, totalRevenue: true, totalOrders: true,
      avgOrderValue: true, recencyDays: true, frequencyPerMonth: true,
      rfmScore: true, ltvTier: true, lastOrderDate: true,
    },
  })
}

export async function getVipCustomers(tenantId: string, limit = 10) {
  return db.msmeCustomerLtv.findMany({
    where: { tenantId, ltvTier: "vip" },
    orderBy: { rfmScore: "desc" },
    take: limit,
  })
}

export async function getAtRiskCustomers(tenantId: string, daysSinceLastOrder = 180) {
  return db.msmeCustomerLtv.findMany({
    where: {
      tenantId,
      OR: [
        { ltvTier: "at_risk" },
        { recencyDays: { gte: daysSinceLastOrder } },
      ],
    },
    orderBy: { recencyDays: "desc" },
  })
}
