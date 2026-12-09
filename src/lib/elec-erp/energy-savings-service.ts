// energy-savings-service.ts — Appliance energy efficiency savings calculator.
//
// Electronics ERP Phase 3.
//
// BEE (Bureau of Energy Efficiency) star ratings are mandatory for ACs,
// refrigerators, washing machines and TVs in India. A 5-star AC uses ~22% less
// power than a 3-star AC and ~40% less than a 1-star AC — over a year of use,
// the savings easily offset the price premium. This service computes:
//   - product vs comparison annual kWh + ₹ savings
//   - 5-year cumulative ₹ savings
//   - payback period (years for the price premium to pay itself back)
//   - 1-star vs 3-star vs 5-star comparison table
//
// Defaults based on BEE 2024 reference values + average Indian tariffs (~₹8/kWh).

import { db } from "../db"

// ─── Types ────────────────────────────────────────────────────────────────────

export interface SavingsCalcInput {
  productId: string
  comparisonProductId?: string | null
  hoursPerDayUsage: number
  daysPerYearUsage: number
  electricityRate?: number
  customerPhone?: string | null
}

export interface StarComparisonRow {
  star: number
  watts: number
  annualKwh: number
  annualRupees: number
  savingsVs5star: number
}

export interface StarRatingComparisonResult {
  productId: string
  productName: string
  category: string
  defaultUsageHoursPerDay: number
  defaultUsageDaysPerYear: number
  electricityRate: number
  rows: StarComparisonRow[]
}

export interface ElectricityRateResult {
  state: string | null
  rate: number
}

// ─── Constants ────────────────────────────────────────────────────────────────

// Category-default 3-star reference watts (per spec). Match by category keyword.
const CATEGORY_DEFAULT_WATTS: Array<{ keywords: string[]; watts: number }> = [
  { keywords: ["ac", "air conditioner", "airconditioner", "split ac", "window ac"], watts: 1850 },
  { keywords: ["refrigerator", "fridge", "fridge"], watts: 200 },
  { keywords: ["washing", "washer", "washing machine"], watts: 500 },
  { keywords: ["tv", "television", "led tv", "smart tv"], watts: 120 },
  { keywords: ["water purifier", "purifier", "ro", "water filter"], watts: 40 },
  { keywords: ["microwave", "microwave oven", "oven"], watts: 1000 },
]

const FALLBACK_DEFAULT_WATTS = 1000

// BEE star-rating → watts (for AC, the only category with a public BEE table
// that's stable year-over-year; other categories use a similar shape but we
// don't have authoritative tables here, so we use the AC table as a default
// and let the caller pass a product with its own specsJson if available).
const STAR_TO_WATTS: Record<number, number> = {
  1: 2400,
  2: 2200,
  3: 1850,
  4: 1600,
  5: 1450,
}

// State electricity rate map (₹/kWh) — subset per spec.
const STATE_ELECTRICITY_RATE: Record<string, number> = {
  maharashtra: 9.0,
  karnataka: 8.0,
  tamilnadu: 8.0,
  tamil_nadu: 8.0,
  delhi: 8.5,
  gujarat: 7.5,
  westbengal: 8.0,
  west_bengal: 8.0,
  uttarpradesh: 7.0,
  uttar_pradesh: 7.0,
}

const DEFAULT_RATE = 8.0

// Default usage scenario for star comparison.
const DEFAULT_USAGE_HOURS_PER_DAY = 8
const DEFAULT_USAGE_DAYS_PER_YEAR = 120

// Default price premium (₹) when no comparison product is supplied.
const DEFAULT_PRICE_PREMIUM = 5000

// ─── Helpers ──────────────────────────────────────────────────────────────────

function safeParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function extractWattsFromSpecs(specs: Record<string, unknown>): number | null {
  const keys = ["power_consumption_watts", "power_consumption", "wattage", "power_watts", "powerWatts", "watts"]
  for (const k of keys) {
    const v = specs[k]
    if (typeof v === "number" && v > 0) return v
    if (typeof v === "string") {
      const parsed = parseFloat(v.replace(/[^\d.]/g, ""))
      if (!isNaN(parsed) && parsed > 0) return parsed
    }
  }
  return null
}

function categoryDefaultWatts(category: string | null | undefined): number {
  if (!category) return FALLBACK_DEFAULT_WATTS
  const lower = category.toLowerCase().trim()
  for (const entry of CATEGORY_DEFAULT_WATTS) {
    if (entry.keywords.some((kw) => lower.includes(kw))) return entry.watts
  }
  return FALLBACK_DEFAULT_WATTS
}

function normalizeState(state: string | null | undefined): string | null {
  if (!state) return null
  return state.toLowerCase().trim().replace(/\s+/g, "_")
}

// ─── calculateSavings ─────────────────────────────────────────────────────────

export async function calculateSavings(tenantId: string, input: SavingsCalcInput) {
  const product = await db.elecProduct.findFirst({
    where: { id: input.productId, tenantId },
    select: { id: true, name: true, price: true, category: true, specsJson: true },
  })
  if (!product) throw new Error(`Product ${input.productId} not found`)

  const productSpecs = safeParse<Record<string, unknown>>(product.specsJson, {})
  const productWattsRaw = extractWattsFromSpecs(productSpecs)
  const productWatts: number = productWattsRaw && productWattsRaw > 0
    ? productWattsRaw
    : categoryDefaultWatts(product.category)

  let comparisonProduct: { id: string; price: number; category: string; specsJson: string | null } | null = null
  let comparisonWatts: number
  if (input.comparisonProductId) {
    comparisonProduct = await db.elecProduct.findFirst({
      where: { id: input.comparisonProductId, tenantId },
      select: { id: true, price: true, category: true, specsJson: true },
    })
    if (!comparisonProduct) throw new Error(`Comparison product ${input.comparisonProductId} not found`)
    const cmpSpecs = safeParse<Record<string, unknown>>(comparisonProduct.specsJson, {})
    const cmpWattsRaw = extractWattsFromSpecs(cmpSpecs)
    comparisonWatts = cmpWattsRaw && cmpWattsRaw > 0
      ? cmpWattsRaw
      : categoryDefaultWatts(comparisonProduct.category)
  } else {
    // No explicit comparison product → use category-default 3-star reference.
    comparisonWatts = categoryDefaultWatts(product.category)
  }

  const rate = input.electricityRate && input.electricityRate > 0 ? input.electricityRate : DEFAULT_RATE

  const productAnnualKwh = (productWatts * input.hoursPerDayUsage * input.daysPerYearUsage) / 1000
  const comparisonAnnualKwh = (comparisonWatts * input.hoursPerDayUsage * input.daysPerYearUsage) / 1000
  const annualSavingsKwh = comparisonAnnualKwh - productAnnualKwh
  const annualSavingsRupees = annualSavingsKwh * rate
  const fiveYearSavingsRupees = annualSavingsRupees * 5

  // Price premium: product.price - comparisonProduct.price, OR ₹5000 default.
  let pricePremium: number
  if (comparisonProduct) {
    pricePremium = product.price - comparisonProduct.price
  } else {
    pricePremium = DEFAULT_PRICE_PREMIUM
  }

  const paybackYears = annualSavingsRupees > 0 ? pricePremium / annualSavingsRupees : Infinity

  const calculationJson = JSON.stringify({
    product: {
      id: product.id,
      name: product.name,
      watts: productWatts,
      price: product.price,
      category: product.category,
      source: productWatts === productWattsRaw ? "specsJson" : "category_default",
    },
    comparison: {
      id: comparisonProduct?.id ?? null,
      watts: comparisonWatts,
      price: comparisonProduct?.price ?? null,
      source: comparisonProduct ? "product" : "category_default",
    },
    usage: {
      hoursPerDay: input.hoursPerDayUsage,
      daysPerYear: input.daysPerYearUsage,
      electricityRate: rate,
    },
    results: {
      productAnnualKwh,
      comparisonAnnualKwh,
      annualSavingsKwh,
      annualSavingsRupees,
      fiveYearSavingsRupees,
      pricePremium,
      paybackYears: paybackYears === Infinity ? null : paybackYears,
    },
  })

  const calc = await db.elecEnergySavingsCalc.create({
    data: {
      tenantId,
      productId: product.id,
      comparisonProductId: comparisonProduct?.id ?? null,
      customerPhone: input.customerPhone ?? null,
      hoursPerDayUsage: input.hoursPerDayUsage,
      daysPerYearUsage: input.daysPerYearUsage,
      electricityRate: rate,
      productAnnualKwh,
      comparisonAnnualKwh,
      annualSavingsKwh,
      annualSavingsRupees,
      fiveYearSavingsRupees,
      paybackYears: paybackYears === Infinity ? null : paybackYears,
      calculationJson,
    },
  })

  return calc
}

// ─── getCalculationById ───────────────────────────────────────────────────────

export async function getCalculationById(tenantId: string, calcId: string) {
  return db.elecEnergySavingsCalc.findFirst({
    where: { id: calcId, tenantId },
    include: {
      product: { select: { id: true, name: true, brand: true, model: true, category: true, price: true } },
    },
  })
}

// ─── getCalculationsForCustomer ───────────────────────────────────────────────

export async function getCalculationsForCustomer(tenantId: string, customerPhone: string) {
  return db.elecEnergySavingsCalc.findMany({
    where: { tenantId, customerPhone },
    orderBy: { createdAt: "desc" },
    include: {
      product: { select: { id: true, name: true, brand: true, model: true, category: true, price: true } },
    },
  })
}

// ─── getDefaultElectricityRate ────────────────────────────────────────────────

export async function getDefaultElectricityRate(
  _tenantId: string,
  state?: string | null,
): Promise<ElectricityRateResult> {
  const key = normalizeState(state)
  const rate = (key && STATE_ELECTRICITY_RATE[key]) || DEFAULT_RATE
  return { state: state ?? null, rate }
}

// ─── getStarRatingComparison ──────────────────────────────────────────────────
// Shows 1-star vs 3-star vs 5-star annual kWh + ₹ savings for a product.

export async function getStarRatingComparison(
  tenantId: string,
  productId: string,
): Promise<StarRatingComparisonResult> {
  const product = await db.elecProduct.findFirst({
    where: { id: productId, tenantId },
    select: { id: true, name: true, category: true, specsJson: true },
  })
  if (!product) throw new Error(`Product ${productId} not found`)

  // If the product's own specsJson has a power value, treat it as the 3-star
  // baseline and scale the 1-star/2-star/4-star/5-star rows proportionally
  // (using the AC BEE table ratios). Otherwise use the AC table directly.
  const specs = safeParse<Record<string, unknown>>(product.specsJson, {})
  const ownWatts = extractWattsFromSpecs(specs)

  // The reference watts for the star table — prefer the product's own
  // 3-star baseline if available; else use the AC BEE 3-star (1850W).
  const ref3Star = ownWatts && ownWatts > 0 ? ownWatts : STAR_TO_WATTS[3]

  // Compute scale: ratio of each star to 3-star from the AC BEE table.
  const scale: Record<number, number> = {
    1: STAR_TO_WATTS[1] / STAR_TO_WATTS[3],
    2: STAR_TO_WATTS[2] / STAR_TO_WATTS[3],
    3: 1,
    4: STAR_TO_WATTS[4] / STAR_TO_WATTS[3],
    5: STAR_TO_WATTS[5] / STAR_TO_WATTS[3],
  }

  const rate = DEFAULT_RATE
  const hours = DEFAULT_USAGE_HOURS_PER_DAY
  const days = DEFAULT_USAGE_DAYS_PER_YEAR

  const rows: StarComparisonRow[] = []
  let fiveStarRupees = 0
  for (const star of [1, 2, 3, 4, 5]) {
    const watts = Math.round(ref3Star * scale[star])
    const annualKwh = (watts * hours * days) / 1000
    const annualRupees = annualKwh * rate
    if (star === 5) fiveStarRupees = annualRupees
    rows.push({ star, watts, annualKwh, annualRupees, savingsVs5star: 0 })
  }
  // savingsVs5star = this row's annualRupees - 5-star's annualRupees (positive = more expensive).
  for (const row of rows) {
    row.savingsVs5star = Math.round((row.annualRupees - fiveStarRupees) * 100) / 100
  }

  return {
    productId: product.id,
    productName: product.name,
    category: product.category,
    defaultUsageHoursPerDay: hours,
    defaultUsageDaysPerYear: days,
    electricityRate: rate,
    rows,
  }
}
