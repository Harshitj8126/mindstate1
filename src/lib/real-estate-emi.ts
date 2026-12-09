// ─────────────────────────────────────────────────────────────────────────────
// real-estate-emi.ts — India-aware Real Estate EMI / cost calculator.
// ─────────────────────────────────────────────────────────────────────────────
// Industry-first differentiator: a single EMI calculator that handles:
//   - GST 1% affordable / 5% non-affordable residential / 12% commercial / 0% RTM
//   - TDS 194-IA 1% on property > ₹50L (max(agreement, stampDutyValue) per Budget 2024)
//   - State-wise stamp duty + registration charges (28 states + 8 UTs)
//   - PMAY 2.0 CLSS subsidy (MIG-I 4% / MIG-II 3%)
//   - Payment plans: CLP, DP, Flexi, TimeLinked, Subvention
//   - State RERA portal deep-links
//   - Full amortization schedule + warnings array for compliance flags
// ─────────────────────────────────────────────────────────────────────────────

// ─── Constants ──────────────────────────────────────────────────────────────

// 28 states + 8 UTs. Rates as decimal fractions (e.g., 0.06 = 6%).
export const STAMP_DUTY_RATES: Record<string, {
  male: number; female: number; joint: number; regPct: number; regCap?: number
}> = {
  Maharashtra:    { male: 0.06,  female: 0.05, joint: 0.06, regPct: 0.01, regCap: 30000 },
  Delhi:          { male: 0.06,  female: 0.04, joint: 0.06, regPct: 0.01 },
  Karnataka:      { male: 0.05,  female: 0.05, joint: 0.05, regPct: 0.01 },
  Telangana:      { male: 0.04,  female: 0.04, joint: 0.04, regPct: 0.005 },
  "Tamil Nadu":   { male: 0.07,  female: 0.07, joint: 0.07, regPct: 0.04 },
  "Uttar Pradesh":{ male: 0.07,  female: 0.04, joint: 0.07, regPct: 0.01 },
  Gujarat:        { male: 0.049, female: 0.049,joint: 0.049,regPct: 0.01 },
  Rajasthan:      { male: 0.05,  female: 0.04, joint: 0.05, regPct: 0.01 },
  "West Bengal":  { male: 0.07,  female: 0.07, joint: 0.07, regPct: 0.01 },
  Haryana:        { male: 0.07,  female: 0.05, joint: 0.07, regPct: 0.01 },
  Punjab:         { male: 0.07,  female: 0.07, joint: 0.07, regPct: 0.01 },
  Kerala:         { male: 0.08,  female: 0.08, joint: 0.08, regPct: 0.02 },
  "Andhra Pradesh":{ male: 0.06, female: 0.06, joint: 0.06, regPct: 0.01 },
  Odisha:         { male: 0.05,  female: 0.05, joint: 0.05, regPct: 0.01 },
  "Madhya Pradesh":{ male: 0.09, female: 0.09, joint: 0.09, regPct: 0.01 },
  Chhattisgarh:   { male: 0.07,  female: 0.07, joint: 0.07, regPct: 0.01 },
  Jharkhand:      { male: 0.07,  female: 0.07, joint: 0.07, regPct: 0.01 },
  Assam:          { male: 0.0825,female: 0.0825,joint: 0.0825, regPct: 0.01 },
  Uttarakhand:    { male: 0.05,  female: 0.05, joint: 0.05, regPct: 0.01 },
  "Himachal Pradesh":{ male: 0.08,female: 0.08,joint: 0.08, regPct: 0.01 },
  Bihar:          { male: 0.08,  female: 0.08, joint: 0.08, regPct: 0.01 },
  Tripura:        { male: 0.05,  female: 0.05, joint: 0.05, regPct: 0.01 },
  Manipur:        { male: 0.0825,female: 0.0825,joint: 0.0825, regPct: 0.01 },
  Meghalaya:      { male: 0.096, female: 0.096,joint: 0.096, regPct: 0.01 },
  Nagaland:       { male: 0.0825,female: 0.0825,joint: 0.0825, regPct: 0.01 },
  Sikkim:         { male: 0.08,  female: 0.08, joint: 0.08, regPct: 0.01 },
  Mizoram:        { male: 0.0825,female: 0.0825,joint: 0.0825, regPct: 0.01 },
  "Arunachal Pradesh":{ male: 0.06,female: 0.06,joint: 0.06, regPct: 0.01 },
  Goa:            { male: 0.04,  female: 0.04, joint: 0.04, regPct: 0.01 },
  "Jammu and Kashmir":       { male: 0.08, female: 0.08, joint: 0.08, regPct: 0.01 },
  Ladakh:         { male: 0.06,  female: 0.06, joint: 0.06, regPct: 0.01 },
  Puducherry:     { male: 0.09,  female: 0.09, joint: 0.09, regPct: 0.01 },
  Chandigarh:     { male: 0.07,  female: 0.07, joint: 0.07, regPct: 0.01 },
  "Andaman and Nicobar Islands":{ male: 0.07, female: 0.07, joint: 0.07, regPct: 0.01 },
  "Dadra and Nagar Haveli and Daman and Diu": { male: 0.07, female: 0.07, joint: 0.07, regPct: 0.01 },
  Lakshadweep:    { male: 0.06,  female: 0.06, joint: 0.06, regPct: 0.01 },
}

export const GST_RATES = {
  affordable: 0.01,        // 1% — affordable residential (under-construction, first-purchase, <₹45L, ≤60 sqm)
  nonAffordable: 0.05,     // 5% — non-affordable residential under-construction
  commercial: 0.12,        // 12% — commercial property under-construction
  rtm: 0,                  // 0% — ready-to-move-in (residential or commercial)
} as const

export const PMAY_SCHEMES = [
  {
    code: "MIG-I" as const,
    incomeMin: 600000,
    incomeMax: 1200000,
    loanCap: 900000,
    propertyCap: 3500000,
    subsidyPct: 0.04,
    subsidyCap: 165000,
  },
  {
    code: "MIG-II" as const,
    incomeMin: 1200000,
    incomeMax: 1800000,
    loanCap: 1200000,
    propertyCap: 3500000,
    subsidyPct: 0.03,
    subsidyCap: 235000,
  },
]

export const PAYMENT_PLAN_TEMPLATES: Record<
  "CLP" | "DP" | "Flexi" | "TimeLinked" | "Subvention",
  Array<{ description: string; pct: number; milestone?: string }>
> = {
  CLP: [
    { description: "On Booking",                pct: 10, milestone: "booking" },
    { description: "On Excavation",              pct: 10, milestone: "excavation" },
    { description: "On Foundation",              pct: 20, milestone: "foundation" },
    { description: "On RCC Completion",          pct: 10, milestone: "rcc" },
    { description: "On Brickwork",               pct: 10, milestone: "brickwork" },
    { description: "On Plaster",                 pct: 10, milestone: "plaster" },
    { description: "On Flooring",               pct: 10, milestone: "flooring" },
    { description: "On Possession",              pct: 20, milestone: "possession" },
  ],
  DP: [
    { description: "On Booking",                pct: 95, milestone: "booking" },
    { description: "On Possession",              pct: 5,  milestone: "possession" },
  ],
  Flexi: [
    { description: "On Booking",                pct: 40, milestone: "booking" },
    { description: "Within 60 days of Booking", pct: 30, milestone: "60_days" },
    { description: "On Possession",              pct: 30, milestone: "possession" },
  ],
  TimeLinked: [
    { description: "On Booking",                pct: 20, milestone: "booking" },
    { description: "At 6 months",                pct: 30, milestone: "6_months" },
    { description: "At 12 months",               pct: 30, milestone: "12_months" },
    { description: "On Possession",              pct: 20, milestone: "possession" },
  ],
  Subvention: [
    { description: "On Booking (Customer Share)",pct: 5,  milestone: "booking" },
    { description: "On Possession (Bank Pays)", pct: 95, milestone: "possession" },
  ],
}

// State RERA portal deep-links (MahaRERA / UPRERA / etc.)
export const RERA_PORTAL_LINKS: Record<string, string> = {
  Maharashtra:                       "https://maharera.maharashtra.gov.in/",
  "Uttar Pradesh":                   "https://up-rera.in/",
  "Tamil Nadu":                       "https://tnrera.tn.gov.in/",
  Karnataka:                         "https://karnarera.karnataka.gov.in/",
  Gujarat:                           "https://gujrera.gujarat.gov.in/",
  Telangana:                         "https://tserera.telangana.gov.in/",
  Rajasthan:                         "https://rajrera.rajasthan.gov.in/",
  Kerala:                            "https://keralarera.kerala.gov.in/",
  Punjab:                            "https://pbrera.gov.in/",
  Haryana:                          "https://haryanarera.gov.in/",
  "Madhya Pradesh":                  "https://mp-rera.gov.in/",
  Odisha:                           "https://orera.odisha.gov.in/",
  "West Bengal":                     "https://wbrera.gov.in/",
  "Andhra Pradesh":                   "https://apprera.ap.gov.in/",
  Uttarakhand:                      "https://ukrerain.in/",
  Bihar:                            "https://bharegistration.bihar.gov.in/rera/",
  Jharkhand:                        "https://jharera.jharkhand.gov.in/",
  Chhattisgarh:                     "https://cgrera.cg.gov.in/",
  Assam:                            "https://assamrera.in/",
  "Himachal Pradesh":                "https://hprera.hp.gov.in/",
  Tripura:                          "https://trrera.tripura.gov.in/",
  Goa:                              "https://goarera.gov.in/",
  "Jammu and Kashmir":               "https://jakrera.nic.in/",
}

// ─── Types ─────────────────────────────────────────────────────────────────

export interface EmiInput {
  propertyPrice: number
  state: string
  gender: "male" | "female" | "joint"
  isAffordable: boolean
  isCommercial: boolean
  isReadyToMove: boolean
  loanPct: number         // 0-100
  tenureMonths: number
  interestRate: number   // annual %
  planType: "CLP" | "DP" | "Flexi" | "TimeLinked" | "Subvention"
  pmayEligible: boolean
  pmayScheme?: "MIG-I" | "MIG-II"
  pmayIncome?: number
}

export interface AmortizationRow {
  month: number
  emi: number
  principal: number
  interest: number
  balance: number
}

export interface PaymentPlanRow {
  installment: number
  description: string
  amount: number
  duePct: number
  milestone?: string
  dueDate?: Date
}

export interface EmiBreakdown {
  basePrice: number
  gstRate: number
  gstAmount: number
  stampDuty: number
  stampDutyRate: number
  registrationFee: number
  registrationRate: number
  registrationCap?: number
  tdsAmount: number
  tdsRate: number
  tdsApplies: boolean
  loanAmount: number
  downPayment: number
  emi: number
  emiWithoutSubsidy: number
  pmaySubsidy: number
  pmaySubsidyPct: number
  emiAfterSubsidy: number
  totalInterest: number
  totalPayable: number
  netOutflow: number
  amortization: AmortizationRow[]
  paymentPlan: PaymentPlanRow[]
  warnings: string[]
}

// ─── Helpers ───────────────────────────────────────────────────────────────

function round2(n: number): number { return Math.round((n + Number.EPSILON) * 100) / 100 }

export function formatINR(n: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency", currency: "INR", maximumFractionDigits: 0,
  }).format(n)
}

export function getStateList(): string[] {
  return Object.keys(STAMP_DUTY_RATES)
}

export function getReraPortalLink(state: string): string | null {
  return RERA_PORTAL_LINKS[state] ?? null
}

// ─── Core calculators ──────────────────────────────────────────────────────

export function calculateStampDuty(
  price: number,
  state: string,
  gender: "male" | "female" | "joint",
): { stampDuty: number; registrationFee: number; rate: number; regRate: number; regCap?: number } {
  const cfg = STAMP_DUTY_RATES[state]
  if (!cfg) {
    // Fallback to 6% / 1% if state unknown
    return {
      stampDuty: round2(price * 0.06),
      registrationFee: round2(price * 0.01),
      rate: 0.06,
      regRate: 0.01,
    }
  }
  const rate = gender === "female" ? cfg.female : gender === "joint" ? cfg.joint : cfg.male
  const stampDuty = round2(price * rate)
  let registrationFee = round2(price * cfg.regPct)
  if (cfg.regCap && registrationFee > cfg.regCap) registrationFee = cfg.regCap
  return { stampDuty, registrationFee, rate, regRate: cfg.regPct, regCap: cfg.regCap }
}

export function calculateGst(
  price: number,
  isAffordable: boolean,
  isCommercial: boolean,
  isReadyToMove: boolean,
): { gstRate: number; gstAmount: number } {
  if (isReadyToMove) return { gstRate: 0, gstAmount: 0 }
  if (isCommercial) return { gstRate: GST_RATES.commercial, gstAmount: round2(price * GST_RATES.commercial) }
  if (isAffordable) return { gstRate: GST_RATES.affordable, gstAmount: round2(price * GST_RATES.affordable) }
  return { gstRate: GST_RATES.nonAffordable, gstAmount: round2(price * GST_RATES.nonAffordable) }
}

export function calculateTds(price: number, stampDutyValue: number): {
  tdsRate: number; tdsAmount: number; threshold: number; applies: boolean
} {
  const threshold = 5000000 // ₹50L — TDS 194-IA
  const base = Math.max(price, stampDutyValue)
  const applies = base > threshold
  const tdsAmount = applies ? round2(base * 0.01) : 0
  return { tdsRate: 0.01, tdsAmount, threshold, applies }
}

export function calculateEmi(
  principal: number,
  annualRatePct: number,
  tenureMonths: number,
): { emi: number; totalInterest: number; totalPayable: number; amortization: AmortizationRow[] } {
  if (principal <= 0 || tenureMonths <= 0) {
    return { emi: 0, totalInterest: 0, totalPayable: 0, amortization: [] }
  }
  const r = annualRatePct / 12 / 100
  if (r === 0) {
    const emi0 = round2(principal / tenureMonths)
    return {
      emi: emi0,
      totalInterest: 0,
      totalPayable: round2(principal),
      amortization: Array.from({ length: tenureMonths }, (_, i) => ({
        month: i + 1,
        emi: emi0,
        principal: emi0,
        interest: 0,
        balance: round2(principal - emi0 * (i + 1)),
      })),
    }
  }
  const pow = Math.pow(1 + r, tenureMonths)
  const emiRaw = (principal * r * pow) / (pow - 1)
  const emi = round2(emiRaw)
  const amortization: AmortizationRow[] = []
  let balance = principal
  for (let m = 1; m <= tenureMonths; m++) {
    const interest = round2(balance * r)
    const principalComp = round2(emi - interest)
    balance = round2(balance - principalComp)
    amortization.push({ month: m, emi, principal: principalComp, interest, balance: Math.max(0, balance) })
  }
  const totalPayable = round2(emi * tenureMonths)
  const totalInterest = round2(totalPayable - principal)
  return { emi, totalInterest, totalPayable, amortization }
}

export function calculatePmaySubsidy(
  loanAmount: number,
  income: number,
  propertyPrice: number,
  scheme?: "MIG-I" | "MIG-II",
): {
  eligible: boolean
  scheme: "MIG-I" | "MIG-II" | null
  subsidyAmount: number
  subsidyPct: number
  emiReduction: number
} {
  if (!scheme) {
    // Auto-detect based on income
    const match = PMAY_SCHEMES.find(s => income >= s.incomeMin && income < s.incomeMax)
    if (!match) return { eligible: false, scheme: null, subsidyAmount: 0, subsidyPct: 0, emiReduction: 0 }
    return computePmay(loanAmount, income, propertyPrice, match)
  }
  const match = PMAY_SCHEMES.find(s => s.code === scheme)
  if (!match) return { eligible: false, scheme: null, subsidyAmount: 0, subsidyPct: 0, emiReduction: 0 }
  return computePmay(loanAmount, income, propertyPrice, match)
}

function computePmay(
  loanAmount: number,
  income: number,
  propertyPrice: number,
  scheme: typeof PMAY_SCHEMES[number],
): {
  eligible: boolean
  scheme: "MIG-I" | "MIG-II" | null
  subsidyAmount: number
  subsidyPct: number
  emiReduction: number
} {
  // Eligibility: income within range + property within cap + loan within cap
  const eligible =
    income >= scheme.incomeMin &&
    income < scheme.incomeMax &&
    propertyPrice <= scheme.propertyCap
  if (!eligible) {
    return { eligible: false, scheme: null, subsidyAmount: 0, subsidyPct: 0, emiReduction: 0 }
  }
  // Subsidy is on the FIRST loan-cap portion of the loan
  const cappedLoanForSubsidy = Math.min(loanAmount, scheme.loanCap)
  const subsidyAmount = Math.min(
    round2(cappedLoanForSubsidy * scheme.subsidyPct),
    scheme.subsidyCap,
  )
  // EMI reduction = EMI on (subsidyAmount, scheme tenure — typically 20yr) — simplified: use same tenure as loan
  return {
    eligible: true,
    scheme: scheme.code,
    subsidyAmount,
    subsidyPct: scheme.subsidyPct,
    emiReduction: 0, // Computed downstream in calculateEmiTotal where we know the interest rate + tenure
  }
}

export function buildPaymentPlan(
  planType: "CLP" | "DP" | "Flexi" | "TimeLinked" | "Subvention",
  propertyPrice: number,
  gstAmount: number,
  monthsToPossession?: number,
): PaymentPlanRow[] {
  const template = PAYMENT_PLAN_TEMPLATES[planType]
  if (!template) return []
  const total = propertyPrice + gstAmount
  const today = new Date()
  const months = monthsToPossession ?? 18 // default 18 months
  return template.map((row, idx) => {
    let dueDate: Date | undefined
    if (row.milestone === "booking") dueDate = today
    else if (row.milestone === "60_days") dueDate = addDays(today, 60)
    else if (row.milestone === "6_months") dueDate = addMonths(today, 6)
    else if (row.milestone === "12_months") dueDate = addMonths(today, 12)
    else if (row.milestone === "possession") dueDate = addMonths(today, months)
    return {
      installment: idx + 1,
      description: row.description,
      amount: round2(total * row.pct / 100),
      duePct: row.pct,
      milestone: row.milestone,
      dueDate,
    }
  })
}

function addDays(date: Date, days: number): Date {
  const d = new Date(date)
  d.setDate(d.getDate() + days)
  return d
}

function addMonths(date: Date, months: number): Date {
  const d = new Date(date)
  d.setMonth(d.getMonth() + months)
  return d
}

// ─── Master orchestrator ───────────────────────────────────────────────────

export function calculateEmiTotal(input: EmiInput): EmiBreakdown {
  const warnings: string[] = []
  const { propertyPrice, state, gender, isAffordable, isCommercial, isReadyToMove, loanPct, tenureMonths, interestRate, planType, pmayEligible, pmayScheme, pmayIncome } = input

  // 1. GST
  const gst = calculateGst(propertyPrice, isAffordable, isCommercial, isReadyToMove)
  if (isReadyToMove) warnings.push("Ready-to-move-in property — no GST applicable (ITC may be claimed by builder).")
  if (isAffordable && !isReadyToMove) warnings.push("Affordable GST 1% only valid for first-time residential buyer (carpet ≤ 60 sqm + price ≤ ₹45L). Verify eligibility.")
  if (isCommercial && !isReadyToMove) warnings.push("Commercial GST 12% — buyer may be able to claim ITC if GST-registered.")

  // 2. Stamp duty + registration
  const sd = calculateStampDuty(propertyPrice, state, gender)
  if (sd.stampDuty > 500000) warnings.push(`Stamp duty exceeds ₹5L (${formatINR(sd.stampDuty)}) — verify state-specific rebates / female-buyer discount.`)
  if (gender === "female" && sd.rate < STAMP_DUTY_RATES[state]?.male) {
    warnings.push(`Female-buyer stamp duty concession (${(sd.rate * 100).toFixed(2)}% vs ${(STAMP_DUTY_RATES[state].male * 100).toFixed(2)}% for male) applied.`)
  }

  // 3. TDS 194-IA
  const tds = calculateTds(propertyPrice, sd.stampDuty)
  if (tds.applies) {
    warnings.push(`TDS 1% (₹${formatINR(tds.tdsAmount)}) applicable under Sec 194-IA — buyer must deposit via Form 26QB within 30 days from end of month of payment. Apply on max(agreement, stampDuty).`)
  }

  // 4. Loan + EMI
  const loanBase = propertyPrice + gst.gstAmount
  const loanAmount = round2(loanBase * loanPct / 100)
  const downPayment = round2(loanBase - loanAmount)
  if (downPayment < loanBase * 0.2) warnings.push("Down-payment < 20% — most banks require 20%+ margin.")

  const emiWithoutSubsidyResult = calculateEmi(loanAmount, interestRate, tenureMonths)
  let emiAfterSubsidy = emiWithoutSubsidyResult.emi
  let pmaySubsidy = 0
  let pmaySubsidyPct = 0
  let pmaySchemeDetected: "MIG-I" | "MIG-II" | null = null

  if (pmayEligible) {
    const pmay = calculatePmaySubsidy(
      loanAmount,
      pmayIncome ?? 0,
      propertyPrice,
      pmayScheme,
    )
    if (pmay.eligible) {
      pmaySubsidy = pmay.subsidyAmount
      pmaySubsidyPct = pmay.subsidyPct
      pmaySchemeDetected = pmay.scheme
      const reducedPrincipal = Math.max(0, loanAmount - pmaySubsidy)
      const afterSubsidy = calculateEmi(reducedPrincipal, interestRate, tenureMonths)
      emiAfterSubsidy = afterSubsidy.emi
      warnings.push(`PMAY ${pmaySchemeDetected} subsidy of ${formatINR(pmaySubsidy)} credited upfront — EMI reduced from ${formatINR(emiWithoutSubsidyResult.emi)} to ${formatINR(emiAfterSubsidy)}.`)
    } else {
      warnings.push(`PMAY subsidy requested but not eligible (income/property/loan outside ${pmayScheme || "any"} scheme). Verify income proof + property price cap.`)
    }
  }

  // 5. Net outflow
  const totalEmiPayments = round2(emiAfterSubsidy * tenureMonths)
  const netOutflow = round2(
    downPayment +
    sd.stampDuty +
    sd.registrationFee +
    tds.tdsAmount +
    totalEmiPayments,
  )

  // 6. Payment plan
  const paymentPlan = buildPaymentPlan(planType, propertyPrice, gst.gstAmount, undefined)

  return {
    basePrice: propertyPrice,
    gstRate: gst.gstRate,
    gstAmount: gst.gstAmount,
    stampDuty: sd.stampDuty,
    stampDutyRate: sd.rate,
    registrationFee: sd.registrationFee,
    registrationRate: sd.regRate,
    registrationCap: sd.regCap,
    tdsAmount: tds.tdsAmount,
    tdsRate: tds.tdsRate,
    tdsApplies: tds.applies,
    loanAmount,
    downPayment,
    emi: emiAfterSubsidy,
    emiWithoutSubsidy: emiWithoutSubsidyResult.emi,
    pmaySubsidy,
    pmaySubsidyPct,
    emiAfterSubsidy,
    totalInterest: round2(totalEmiPayments - (loanAmount - pmaySubsidy)),
    totalPayable: totalEmiPayments,
    netOutflow,
    amortization: emiWithoutSubsidyResult.amortization,
    paymentPlan,
    warnings,
  }
}
