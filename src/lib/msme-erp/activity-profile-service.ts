// activity-profile-service.ts — MSME activity profile + auto-classification.
//
// MSME ERP Phase 1: Catalog + Compliance + Accounting Core.
//
// One row per tenant (unique on tenantId). Drives the dashboard tab order +
// default workflow (manufacturing shows BOM/Work Orders; services shows Service
// Requests/Timesheets; trading shows Catalog/Inventory).
//
// Classification is auto-computed from investment + turnover per the 2020 revised
// MSME definition:
//   - Micro  : investment ≤ ₹1cr AND turnover ≤ ₹5cr
//   - Small  : investment ≤ ₹10cr AND turnover ≤ ₹50cr
//   - Medium : investment ≤ ₹50cr AND turnover ≤ ₹250cr

import { db } from "../db"

// ─── Constants ───────────────────────────────────────────────────────────────

export const MSME_CLASSIFICATION_THRESHOLDS = {
  micro: { investment: 1_00_00_000, turnover: 5_00_00_000 },     // ₹1cr / ₹5cr
  small: { investment: 10_00_00_000, turnover: 50_00_00_000 },   // ₹10cr / ₹50cr
  medium: { investment: 50_00_00_000, turnover: 250_00_00_000 }, // ₹50cr / ₹250cr
}

// ─── Types ────────────────────────────────────────────────────────────────────

export interface ActivityProfileInput {
  primaryActivityType: "manufacturing" | "trading" | "services"
  subTypes: string[]                  // sub-types within primary
  secondaryActivities?: string[]      // activities beyond primary
  nicCode?: string
  nicDescription?: string
  investmentInr: number
  turnoverInr: number
  employmentCount: number
  womenOwned?: boolean
  scStOwner?: boolean
  minorityOwned?: boolean
  dateOfIncorporation?: Date
  proprietorAadhaar?: string          // hashed (SHA-256)
  businessPan?: string
  address?: string
  state?: string
  district?: string
  pincode?: string
}

// ─── Classification ──────────────────────────────────────────────────────────

/**
 * Compute MSME classification from investment + turnover per the 2020 revised
 * definition. Uses the LIMITING axis — if EITHER investment OR turnover exceeds
 * the threshold for a category, the MSME is bumped up to the next category.
 */
export function computeClassification(
  investmentInr: number,
  turnoverInr: number,
): "micro" | "small" | "medium" {
  const t = MSME_CLASSIFICATION_THRESHOLDS
  if (
    investmentInr <= t.micro.investment &&
    turnoverInr <= t.micro.turnover
  ) return "micro"
  if (
    investmentInr <= t.small.investment &&
    turnoverInr <= t.small.turnover
  ) return "small"
  return "medium"
}

// ─── Dashboard tabs ────────────────────────────────────────────────────────────

/**
 * Returns the ordered list of dashboard tabs based on the tenant's activity
 * profile. A MSME with multiple activity types gets the union of tabs.
 *
 * Tab order priority: dashboard → primary tabs → secondary tabs → common tabs
 */
export function getDashboardTabs(
  primaryActivityType: string,
  secondaryActivities: string[] = [],
): string[] {
  const tabs: string[] = ["dashboard"]

  if (primaryActivityType === "manufacturing" || secondaryActivities.includes("manufacturing")) {
    tabs.push("products", "bom", "work_orders", "shop_floor", "job_work", "inventory")
  }
  if (primaryActivityType === "trading" || secondaryActivities.includes("trading")) {
    tabs.push("products", "price_lists", "inventory")
  }
  if (primaryActivityType === "services" || secondaryActivities.includes("services")) {
    tabs.push("services", "service_requests", "projects", "timesheets", "service_delivery", "customers")
  }

  // Common tabs (always present, deduplicated)
  for (const tab of ["gst", "banking", "payroll", "reports", "ai_insights", "asset_catalog"]) {
    if (!tabs.includes(tab)) tabs.push(tab)
  }

  return tabs
}

// ─── CRUD ─────────────────────────────────────────────────────────────────────

export async function setActivityProfile(
  tenantId: string,
  input: ActivityProfileInput,
) {
  const classification = computeClassification(input.investmentInr, input.turnoverInr)

  return db.msmeActivityProfile.upsert({
    where: { tenantId },
    create: {
      tenantId,
      primaryActivityType: input.primaryActivityType,
      subTypes: JSON.stringify(input.subTypes),
      secondaryActivities: input.secondaryActivities ? JSON.stringify(input.secondaryActivities) : null,
      nicCode: input.nicCode || null,
      nicDescription: input.nicDescription || null,
      classification,
      investmentInr: input.investmentInr,
      turnoverInr: input.turnoverInr,
      employmentCount: input.employmentCount,
      womenOwned: input.womenOwned || false,
      scStOwner: input.scStOwner || false,
      minorityOwned: input.minorityOwned || false,
      dateOfIncorporation: input.dateOfIncorporation || null,
      proprietorAadhaar: input.proprietorAadhaar || null,
      businessPan: input.businessPan || null,
      address: input.address || null,
      state: input.state || null,
      district: input.district || null,
      pincode: input.pincode || null,
    },
    update: {
      primaryActivityType: input.primaryActivityType,
      subTypes: JSON.stringify(input.subTypes),
      secondaryActivities: input.secondaryActivities ? JSON.stringify(input.secondaryActivities) : null,
      nicCode: input.nicCode || null,
      nicDescription: input.nicDescription || null,
      classification,
      investmentInr: input.investmentInr,
      turnoverInr: input.turnoverInr,
      employmentCount: input.employmentCount,
      womenOwned: input.womenOwned || false,
      scStOwner: input.scStOwner || false,
      minorityOwned: input.minorityOwned || false,
      dateOfIncorporation: input.dateOfIncorporation || null,
      proprietorAadhaar: input.proprietorAadhaar || null,
      businessPan: input.businessPan || null,
      address: input.address || null,
      state: input.state || null,
      district: input.district || null,
      pincode: input.pincode || null,
    },
  })
}

export async function getActivityProfile(tenantId: string) {
  return db.msmeActivityProfile.findUnique({
    where: { tenantId },
    select: {
      id: true, primaryActivityType: true, subTypes: true, secondaryActivities: true,
      nicCode: true, nicDescription: true, classification: true,
      investmentInr: true, turnoverInr: true, employmentCount: true,
      womenOwned: true, scStOwner: true, minorityOwned: true,
      dateOfIncorporation: true, businessPan: true,
      address: true, state: true, district: true, pincode: true,
    },
  })
}

/**
 * Get the dashboard tabs for a tenant by looking up the activity profile.
 * Returns the default trading tabs if no profile is set yet.
 */
export async function getDashboardTabsForTenant(tenantId: string): Promise<string[]> {
  const profile = await getActivityProfile(tenantId)
  if (!profile) {
    return getDashboardTabs("trading", [])
  }
  const secondaryActivities = profile.secondaryActivities
    ? JSON.parse(profile.secondaryActivities)
    : []
  return getDashboardTabs(profile.primaryActivityType, secondaryActivities)
}
