// src/lib/dynamic-pricing-service.ts
//
// ASSET marketplace dynamic pricing engine — Phase 5.
//
// A merchant can attach rules to a listing (or tenant-wide) that adjust the
// listed price at checkout time based on context:
//
//   ruleType        | condition (JSON)                 | effect
//   ───────────────────────────────────────────────────────────────────────
//   time_of_day     | { start: "18:00", end: "22:00" }   | happy-hour surge
//   weather         | { condition: "rain"|"heat"|"cold" }| rain surge / heat clearance
//   demand          | { ordersLast24h: { gte: 50 } }    | high-demand surge
//   inventory_level | { qtyRemaining: { lte: 5 } }      | low-stock surge
//                   | { qtyRemaining: { gte: 100 } }   | overstock clearance
//   day_of_week     | { days: ["sat","sun"] }            | weekend pricing
//   holiday         | { date: "2026-12-25" }            | festive pricing
//
// Each rule has a priceMultiplier (1.0 = no change, 1.1 = +10%) or a
// fixedPricePaise (absolute override). Rules are evaluated in priority order
// (higher first; ties broken by createdAt ASC) and the FIRST matching rule
// wins — we do not stack multipliers (avoids runaway compounding).
//
// Cap: if listing.mrp > 0, the final price is clamped to ≤ mrp*100 paise
// (a dynamic-pricing surge cannot exceed MRP per the Legal Metrology Act).
//
// All money in paise (Int).

import { db } from "@/lib/db"

// ─── Types ───────────────────────────────────────────────────────────────────

export type RuleType =
  | "time_of_day"
  | "weather"
  | "demand"
  | "inventory_level"
  | "day_of_week"
  | "holiday"

export interface PriceRuleContext {
  now?: Date
  weatherCondition?: "rain" | "heat" | "cold" | "clear"
  tempC?: number
  ordersLast24h?: number
  unitsSoldLast24h?: number
  qtyRemaining?: number
}

export interface PriceRuleCondition {
  start?: string // "HH:MM"
  end?: string
  days?: string[] // ["mon","tue",...]
  date?: string // "YYYY-MM-DD"
  condition?: "rain" | "heat" | "cold"
  tempC?: { min?: number; max?: number }
  ordersLast24h?: { gte?: number; lte?: number }
  unitsSoldLast24h?: { gte?: number; lte?: number }
  qtyRemaining?: { gte?: number; lte?: number }
}

export interface EvaluatePriceResult {
  finalPricePaise: number
  originalPricePaise: number
  appliedRuleId?: string
  appliedRuleType?: string
  appliedRules: Array<{ id: string; ruleType: string; multiplier?: number; fixedPricePaise?: number }>
  cappedAtMrp: boolean
}

export interface CreatePriceRuleInput {
  listingId?: string
  ruleType: RuleType
  condition: PriceRuleCondition
  priceMultiplier?: number
  fixedPricePaise?: number
  priority?: number
  startDate?: Date
  endDate?: Date
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

const DAY_OF_WEEK_CODES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"]

function parseCondition(raw: string | null): PriceRuleCondition {
  if (!raw) return {}
  try {
    return JSON.parse(raw) as PriceRuleCondition
  } catch {
    return {}
  }
}

function timeInRange(now: Date, start: string, end: string): boolean {
  const toMin = (s: string) => {
    const [h, m] = s.split(":").map(Number)
    return (h || 0) * 60 + (m || 0)
  }
  const cur = now.getHours() * 60 + now.getMinutes()
  const s = toMin(start)
  const e = toMin(end)
  if (s <= e) return cur >= s && cur <= e
  // Wraps midnight (e.g. 22:00 → 02:00)
  return cur >= s || cur <= e
}

function compareThreshold(value: number | undefined, threshold: { gte?: number; lte?: number } | undefined): boolean {
  if (!threshold) return false
  if (value === undefined) return false
  if (threshold.gte !== undefined && value < threshold.gte) return false
  if (threshold.lte !== undefined && value > threshold.lte) return false
  return true
}

function matchesRule(
  ruleType: string,
  cond: PriceRuleCondition,
  ctx: PriceRuleContext,
  listingQty: number | null | undefined,
): boolean {
  const now = ctx.now ?? new Date()
  switch (ruleType) {
    case "time_of_day": {
      if (!cond.start || !cond.end) return false
      return timeInRange(now, cond.start, cond.end)
    }
    case "weather": {
      if (cond.condition) {
        if (ctx.weatherCondition !== cond.condition) return false
      }
      if (cond.tempC) {
        const t = ctx.tempC
        if (t === undefined) return false
        if (cond.tempC.min !== undefined && t < cond.tempC.min) return false
        if (cond.tempC.max !== undefined && t > cond.tempC.max) return false
      }
      return true
    }
    case "demand": {
      if (cond.ordersLast24h) {
        if (!compareThreshold(ctx.ordersLast24h ?? 0, cond.ordersLast24h)) return false
      }
      if (cond.unitsSoldLast24h) {
        if (!compareThreshold(ctx.unitsSoldLast24h ?? 0, cond.unitsSoldLast24h)) return false
      }
      return true
    }
    case "inventory_level": {
      const qty = ctx.qtyRemaining ?? listingQty ?? 0
      if (!compareThreshold(qty, cond.qtyRemaining)) return false
      return true
    }
    case "day_of_week": {
      if (!cond.days || cond.days.length === 0) return false
      const todayCode = DAY_OF_WEEK_CODES[now.getDay()]
      return cond.days.includes(todayCode)
    }
    case "holiday": {
      if (!cond.date) return false
      const todayStr = now.toISOString().slice(0, 10)
      return cond.date === todayStr
    }
    default:
      return false
  }
}

// ─── evaluatePriceRules ──────────────────────────────────────────────────────
export async function evaluatePriceRules(
  listingId: string,
  context: PriceRuleContext = {},
): Promise<EvaluatePriceResult> {
  const listing = await db.assetListing.findUnique({
    where: { id: listingId },
    select: {
      id: true,
      tenantId: true,
      price: true,
      sellingPrice: true,
      mrp: true,
      quantityInStock: true,
    },
  })
  if (!listing) throw new Error(`Listing ${listingId} not found`)
  const originalPricePaise = Math.round(
    (listing.sellingPrice > 0 ? listing.sellingPrice : listing.price) * 100,
  )

  // Fetch rules: tenant-wide (listingId=null) + this listing's. Active + within
  // any startDate/endDate window. Order by priority desc, createdAt asc.
  const now = context.now ?? new Date()
  const rules = await db.dynamicPriceRule.findMany({
    where: {
      tenantId: listing.tenantId,
      isActive: true,
      OR: [
        { listingId: null },
        { listingId },
      ],
      startDate: { lte: now },
      endDate: { gte: now },
    },
    orderBy: [{ priority: "desc" }, { createdAt: "asc" }],
  })

  // Default context: if the caller didn't pass qtyRemaining, use the listing's
  // current stock; if no ordersLast24h, fetch it from the order table.
  let ctxOrdersLast24h = context.ordersLast24h
  let ctxUnitsSoldLast24h = context.unitsSoldLast24h
  if (ctxOrdersLast24h === undefined || ctxUnitsSoldLast24h === undefined) {
    const since = new Date(now.getTime() - 24 * 60 * 60 * 1000)
    // Count orders that included this listing in the last 24h.
    const recent = await db.marketplaceOrder.findMany({
      where: {
        tenantId: listing.tenantId,
        placedAt: { gte: since },
      },
      select: { itemsSnapshotJson: true },
    })
    let orderCount = 0
    let unitCount = 0
    for (const r of recent) {
      const items: any[] = JSON.parse(r.itemsSnapshotJson || "[]")
      const hit = items.find((it) => it.listingId === listingId)
      if (hit) {
        orderCount += 1
        unitCount += Number(hit.quantity || 0)
      }
    }
    if (ctxOrdersLast24h === undefined) ctxOrdersLast24h = orderCount
    if (ctxUnitsSoldLast24h === undefined) ctxUnitsSoldLast24h = unitCount
  }

  const effectiveCtx: PriceRuleContext = {
    now,
    weatherCondition: context.weatherCondition,
    tempC: context.tempC,
    ordersLast24h: ctxOrdersLast24h,
    unitsSoldLast24h: ctxUnitsSoldLast24h,
    qtyRemaining: context.qtyRemaining ?? listing.quantityInStock ?? undefined,
  }

  const appliedRules: EvaluatePriceResult["appliedRules"] = []
  let computedPricePaise = originalPricePaise
  let appliedRuleId: string | undefined
  let appliedRuleType: string | undefined

  for (const rule of rules) {
    const cond = parseCondition(rule.conditionJson)
    if (!matchesRule(rule.ruleType, cond, effectiveCtx, listing.quantityInStock)) continue
    // First match wins (priority desc → earliest rule with highest priority).
    if (rule.fixedPricePaise !== null && rule.fixedPricePaise !== undefined) {
      computedPricePaise = rule.fixedPricePaise
    } else {
      computedPricePaise = Math.round(originalPricePaise * rule.priceMultiplier)
    }
    appliedRuleId = rule.id
    appliedRuleType = rule.ruleType
    appliedRules.push({
      id: rule.id,
      ruleType: rule.ruleType,
      multiplier: rule.fixedPricePaise === null ? rule.priceMultiplier : undefined,
      fixedPricePaise: rule.fixedPricePaise ?? undefined,
    })
    break
  }

  // Cap at MRP (Legal Metrology Act — final price cannot exceed printed MRP).
  let cappedAtMrp = false
  if (listing.mrp && listing.mrp > 0) {
    const mrpPaise = Math.round(listing.mrp * 100)
    if (computedPricePaise > mrpPaise) {
      computedPricePaise = mrpPaise
      cappedAtMrp = true
    }
  }
  // Floor at 0 — never let a discount rule push the price negative.
  if (computedPricePaise < 0) computedPricePaise = 0

  return {
    finalPricePaise: computedPricePaise,
    originalPricePaise,
    appliedRuleId,
    appliedRuleType,
    appliedRules,
    cappedAtMrp,
  }
}

// ─── createPriceRule ──────────────────────────────────────────────────────────
export async function createPriceRule(tenantId: string, data: CreatePriceRuleInput) {
  return db.dynamicPriceRule.create({
    data: {
      tenantId,
      listingId: data.listingId ?? null,
      ruleType: data.ruleType,
      conditionJson: JSON.stringify(data.condition),
      priceMultiplier: data.priceMultiplier ?? 1.0,
      fixedPricePaise: data.fixedPricePaise ?? null,
      isActive: true,
      priority: data.priority ?? 0,
      startDate: data.startDate ?? null,
      endDate: data.endDate ?? null,
    },
  })
}

// ─── listPriceRules ───────────────────────────────────────────────────────────
export async function listPriceRules(
  tenantId: string,
  filters: { isActive?: boolean; listingId?: string; ruleType?: string } = {},
) {
  const where: any = { tenantId }
  if (filters.isActive !== undefined) where.isActive = filters.isActive
  if (filters.listingId !== undefined) {
    // null means tenant-wide; we return both tenant-wide + this listing's rules
    where.OR = [{ listingId: null }, { listingId: filters.listingId }]
  }
  if (filters.ruleType) where.ruleType = filters.ruleType
  return db.dynamicPriceRule.findMany({
    where,
    orderBy: [{ priority: "desc" }, { createdAt: "asc" }],
  })
}

// ─── updatePriceRule ──────────────────────────────────────────────────────────
export async function updatePriceRule(
  tenantId: string,
  ruleId: string,
  patch: Partial<{
    ruleType: string
    condition: PriceRuleCondition
    priceMultiplier: number
    fixedPricePaise: number | null
    isActive: boolean
    priority: number
    startDate: Date | null
    endDate: Date | null
  }>,
) {
  const data: any = {}
  if (patch.ruleType !== undefined) data.ruleType = patch.ruleType
  if (patch.condition !== undefined) data.conditionJson = JSON.stringify(patch.condition)
  if (patch.priceMultiplier !== undefined) data.priceMultiplier = patch.priceMultiplier
  if (patch.fixedPricePaise !== undefined) data.fixedPricePaise = patch.fixedPricePaise
  if (patch.isActive !== undefined) data.isActive = patch.isActive
  if (patch.priority !== undefined) data.priority = patch.priority
  if (patch.startDate !== undefined) data.startDate = patch.startDate
  if (patch.endDate !== undefined) data.endDate = patch.endDate
  return db.dynamicPriceRule.updateMany({ where: { id: ruleId, tenantId }, data })
}

// ─── deletePriceRule (soft delete) ─────────────────────────────────────────────
export async function deletePriceRule(tenantId: string, ruleId: string) {
  return db.dynamicPriceRule.updateMany({
    where: { id: ruleId, tenantId },
    data: { isActive: false },
  })
}

// ─── getPriceRuleHistory ──────────────────────────────────────────────────────
// Returns a per-day series of the listing's effective price over a date range.
// For each day we evaluate the rules against a synthetic context (now=that day
// noon, no weather/demand override) — so the merchant can preview what the
// dynamic-price engine would have charged each day.
export async function getPriceRuleHistory(
  listingId: string,
  dateRange: { from: Date; to: Date },
): Promise<Array<{ date: string; finalPricePaise: number; originalPricePaise: number; appliedRuleType?: string }>> {
  const listing = await db.assetListing.findUnique({
    where: { id: listingId },
    select: { tenantId: true },
  })
  if (!listing) return []
  const rules = await db.dynamicPriceRule.findMany({
    where: {
      tenantId: listing.tenantId,
      isActive: true,
      OR: [{ listingId: null }, { listingId }],
    },
    orderBy: [{ priority: "desc" }, { createdAt: "asc" }],
  })
  const baseListing = await db.assetListing.findUnique({
    where: { id: listingId },
    select: { price: true, sellingPrice: true, mrp: true },
  })
  const originalPricePaise = Math.round(
    (baseListing && baseListing.sellingPrice > 0 ? baseListing.sellingPrice : baseListing?.price ?? 0) * 100,
  )
  const mrpPaise = baseListing?.mrp ? Math.round(baseListing.mrp * 100) : null

  const out: Array<{ date: string; finalPricePaise: number; originalPricePaise: number; appliedRuleType?: string }> = []
  const cur = new Date(dateRange.from)
  cur.setHours(12, 0, 0, 0)
  const end = new Date(dateRange.to)
  end.setHours(12, 0, 0, 0)
  while (cur <= end) {
    let price = originalPricePaise
    let appliedRuleType: string | undefined
    for (const r of rules) {
      const cond = parseCondition(r.conditionJson)
      // Build context for "this day at noon" — no weather/demand signals so
      // those rule types just won't match (intentional — historical weather
      // is out of scope; the merchant sees the deterministic rule types).
      if (!matchesRule(r.ruleType, cond, { now: cur }, undefined)) continue
      if (r.fixedPricePaise !== null && r.fixedPricePaise !== undefined) {
        price = r.fixedPricePaise
      } else {
        price = Math.round(originalPricePaise * r.priceMultiplier)
      }
      appliedRuleType = r.ruleType
      break
    }
    if (mrpPaise !== null && price > mrpPaise) price = mrpPaise
    if (price < 0) price = 0
    out.push({
      date: cur.toISOString().slice(0, 10),
      finalPricePaise: price,
      originalPricePaise,
      appliedRuleType,
    })
    cur.setDate(cur.getDate() + 1)
  }
  return out
}
