// emi-service.ts — EMI scheme management + EMI calculator.
//
// Electronics ERP Phase 1.
//
// Indian electronics retail lives on EMI. Almost every purchase above ₹5,000
// is sold on EMI via a partner (Bajaj Finserv, HDFC, IDFC First, ZestMoney,
// Snapmint, TVS Credit, etc.). This service:
//
//   - Lets the owner configure EMI schemes per partner (interest rate,
//     tenures, processing fee, down-payment %).
//   - Lets the salesperson calculate the monthly EMI for a given amount +
//     tenure, with reducing-balance interest (the standard RBI formula).
//   - Compares EMI across partners at the counter (salesperson chooses the
//     cheapest option for the customer).
//   - Links an EMI scheme to a sale.
//
// Reducing-balance formula:
//   EMI = P × r × (1+r)^n / ((1+r)^n − 1)
//
// where P = principal, r = monthly interest rate (annual/12/100), n = tenure
// in months. For no-cost EMI: principal = amount, interest = 0, but a
// processing fee may apply (so the partner recovers the interest via a
// flat fee that we surface separately).

import { db } from "../db"

// ─── Types ────────────────────────────────────────────────────────────────────

export interface EmiSchemeInput {
  partnerName: string
  partnerCode: string // "BAJAJ" | "HDFC" | "IDFC" | "ZEST" | "SNAPMINT" | "TVS"
  schemeName: string
  isNoCostEmi?: boolean
  interestRatePct?: number | null // annual % — null for no-cost EMI (0 effective)
  tenures: number[] // months — [3, 6, 9, 12, 18, 24]
  minAmount?: number
  maxAmount?: number
  processingFeePct?: number | null
  processingFeeFlat?: number | null
  downPaymentPct?: number
  effectiveFrom?: Date
  effectiveUntil?: Date | null
  partnerMerchantId?: string | null
  notes?: string | null
}

export interface EmiListFilter {
  partnerCode?: string
  isActive?: boolean
  page: number
  pageSize: number
}

export interface EmiCalculationResult {
  amount: number
  tenureMonths: number
  partnerCode: string
  isNoCostEmi: boolean
  downPayment: number
  principal: number
  monthlyEmi: number
  totalPayable: number
  totalInterest: number
  processingFee: number
  effectiveInterestRatePct: number
  breakdownJson: {
    schedule: Array<{
      month: number
      emi: number
      interest: number
      principal: number
      balance: number
    }>
  }
}

// ─── createEmiScheme ───────────────────────────────────────────────────────────

export async function createEmiScheme(tenantId: string, input: EmiSchemeInput) {
  return db.elecEmiScheme.create({
    data: {
      tenantId,
      partnerName: input.partnerName,
      partnerCode: input.partnerCode,
      schemeName: input.schemeName,
      isNoCostEmi: input.isNoCostEmi ?? false,
      interestRatePct: input.interestRatePct ?? null,
      tenuresJson: JSON.stringify(input.tenures),
      minAmount: input.minAmount ?? 0,
      maxAmount: input.maxAmount ?? 1_000_000,
      processingFeePct: input.processingFeePct ?? null,
      processingFeeFlat: input.processingFeeFlat ?? null,
      downPaymentPct: input.downPaymentPct ?? 0,
      effectiveFrom: input.effectiveFrom ?? new Date(),
      effectiveUntil: input.effectiveUntil ?? null,
      partnerMerchantId: input.partnerMerchantId ?? null,
      isActive: true,
      notes: input.notes ?? null,
    },
  })
}

// ─── getEmiSchemes ───────────────────────────────────────────────────────────

export async function getEmiSchemes(
  tenantId: string,
  filter: EmiListFilter,
): Promise<{ schemes: any[]; total: number; page: number; pageSize: number }> {
  const where: any = { tenantId }
  if (filter.partnerCode) where.partnerCode = filter.partnerCode
  if (filter.isActive !== undefined) where.isActive = filter.isActive

  const [schemes, total] = await Promise.all([
    db.elecEmiScheme.findMany({
      where,
      orderBy: { partnerName: "asc" },
      skip: (filter.page - 1) * filter.pageSize,
      take: filter.pageSize,
      select: {
        id: true, partnerName: true, partnerCode: true, schemeName: true,
        isNoCostEmi: true, interestRatePct: true, tenuresJson: true,
        minAmount: true, maxAmount: true, processingFeePct: true,
        processingFeeFlat: true, downPaymentPct: true, isActive: true,
        effectiveFrom: true, effectiveUntil: true,
      },
    }),
    db.elecEmiScheme.count({ where }),
  ])

  return { schemes, total, page: filter.page, pageSize: filter.pageSize }
}

// ─── getActiveEmiScheme ──────────────────────────────────────────────────────────

export async function getActiveEmiScheme(
  tenantId: string,
  partnerCode: string,
  amount: number,
) {
  const now = new Date()
  return db.elecEmiScheme.findFirst({
    where: {
      tenantId,
      partnerCode,
      isActive: true,
      minAmount: { lte: amount },
      maxAmount: { gte: amount },
      effectiveFrom: { lte: now },
      OR: [{ effectiveUntil: null }, { effectiveUntil: { gte: now } }],
    },
    orderBy: { effectiveFrom: "desc" },
  })
}

// ─── calculateEmi ──────────────────────────────────────────────────────────────

export async function calculateEmi(
  tenantId: string,
  input: {
    amount: number
    partnerCode: string
    tenureMonths: number
    isNoCostEmi?: boolean
  },
): Promise<EmiCalculationResult> {
  if (input.amount <= 0) throw new Error("amount must be > 0")
  if (input.tenureMonths <= 0) throw new Error("tenureMonths must be > 0")

  const scheme = await getActiveEmiScheme(tenantId, input.partnerCode, input.amount)
  // Use the scheme's no-cost flag if not explicitly overridden.
  const isNoCostEmi = input.isNoCostEmi ?? scheme?.isNoCostEmi ?? false
  // Interest rate from scheme (or 0 if no-cost).
  const annualRate = isNoCostEmi ? 0 : (scheme?.interestRatePct ?? 14) // default 14% if scheme missing
  // Down-payment % from scheme or 0.
  const downPaymentPct = scheme?.downPaymentPct ?? 0
  const downPayment = round2((input.amount * downPaymentPct) / 100)
  const principal = round2(input.amount - downPayment)

  // EMI formula (reducing balance).
  const r = annualRate / 12 / 100
  const n = input.tenureMonths
  let monthlyEmi: number
  if (r === 0) {
    monthlyEmi = round2(principal / n)
  } else {
    const factor = Math.pow(1 + r, n)
    monthlyEmi = round2((principal * r * factor) / (factor - 1))
  }

  const totalPayable = round2(monthlyEmi * n + downPayment)
  const totalInterest = round2(monthlyEmi * n - principal)

  // Processing fee.
  let processingFee = 0
  if (scheme?.processingFeeFlat) processingFee += scheme.processingFeeFlat
  if (scheme?.processingFeePct) processingFee += round2((input.amount * scheme.processingFeePct) / 100)

  // Effective interest rate (annualized): reflects the true cost including
  // processing fee + any no-cost-disguised interest.
  const effectiveInterestRatePct = isNoCostEmi && totalInterest === 0
    ? 0
    : round2(((totalInterest + processingFee) / principal / n) * 12 * 100)

  // Amortization schedule.
  const schedule: EmiCalculationResult["breakdownJson"]["schedule"] = []
  let balance = principal
  for (let i = 1; i <= n; i++) {
    const interest = round2(balance * r)
    const principalPart = round2(monthlyEmi - interest)
    balance = round2(Math.max(0, balance - principalPart))
    schedule.push({ month: i, emi: monthlyEmi, interest, principal: principalPart, balance })
  }

  return {
    amount: input.amount,
    tenureMonths: n,
    partnerCode: input.partnerCode,
    isNoCostEmi,
    downPayment,
    principal,
    monthlyEmi,
    totalPayable,
    totalInterest,
    processingFee,
    effectiveInterestRatePct,
    breakdownJson: { schedule },
  }
}

// ─── compareEmi ─────────────────────────────────────────────────────────────────

export async function compareEmi(
  tenantId: string,
  amount: number,
  partnerCodes: string[],
): Promise<Array<{ partnerCode: string; tenures: Record<number, EmiCalculationResult> }>> {
  const tenures = [12, 24, 36]
  const results: Array<{ partnerCode: string; tenures: Record<number, EmiCalculationResult> }> = []

  for (const partnerCode of partnerCodes) {
    const entry: { partnerCode: string; tenures: Record<number, EmiCalculationResult> } = {
      partnerCode,
      tenures: {},
    }
    for (const tenure of tenures) {
      try {
        entry.tenures[tenure] = await calculateEmi(tenantId, {
          amount,
          partnerCode,
          tenureMonths: tenure,
        })
      } catch {
        // skip partners that don't have a matching scheme for this amount
      }
    }
    if (Object.keys(entry.tenures).length > 0) results.push(entry)
  }

  return results
}

// ─── getEmiSchemesForProduct ───────────────────────────────────────────────────

export async function getEmiSchemesForProduct(tenantId: string, productId: string) {
  const product = await db.elecProduct.findFirst({
    where: { id: productId, tenantId },
    select: { id: true, price: true, mrp: true },
  })
  if (!product) throw new Error(`Product ${productId} not found`)
  const price = product.mrp ?? product.price
  const now = new Date()

  return db.elecEmiScheme.findMany({
    where: {
      tenantId,
      isActive: true,
      minAmount: { lte: price },
      maxAmount: { gte: price },
      effectiveFrom: { lte: now },
      OR: [{ effectiveUntil: null }, { effectiveUntil: { gte: now } }],
    },
    orderBy: { isNoCostEmi: "desc" },
  })
}

// ─── applyEmi ──────────────────────────────────────────────────────────────────

export async function applyEmi(
  tenantId: string,
  saleId: string,
  input: {
    schemeId: string
    tenureMonths: number
    downPayment: number
    emiAmountMonthly: number
    processingFee: number
    partnerReferenceNo?: string | null
  },
) {
  const sale = await db.elecSale.findFirst({
    where: { id: saleId, tenantId },
    select: { id: true, productId: true, salePrice: true },
  })
  if (!sale) throw new Error(`Sale ${saleId} not found`)

  const scheme = await db.elecEmiScheme.findFirst({
    where: { id: input.schemeId, tenantId, isActive: true },
    select: { id: true },
  })
  if (!scheme) throw new Error(`EMI scheme ${input.schemeId} not found or inactive`)

  // Build the EMI payment schedule.
  const schedule = []
  for (let i = 1; i <= input.tenureMonths; i++) {
    schedule.push({
      month: i,
      amount: input.emiAmountMonthly,
      dueDate: new Date(Date.now() + i * 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
      paid: false,
    })
  }

  return db.$transaction(async (tx) => {
    const updated = await tx.elecSale.update({
      where: { id: saleId },
      data: {
        emiSchemeId: input.schemeId,
        emiAmountMonthly: input.emiAmountMonthly,
        emiTenureMonths: input.tenureMonths,
        paymentMode: "emi",
        splitPaymentsJson: JSON.stringify({
          partnerReferenceNo: input.partnerReferenceNo ?? null,
          downPayment: input.downPayment,
          processingFee: input.processingFee,
          schedule,
        }),
      },
    })

    return updated
  })
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}
