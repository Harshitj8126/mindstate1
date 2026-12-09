// src/lib/r6-backoffice/compliance-dashboard.ts
//
// R6 Back-Office Assistant — Phase 4: Compliance Dashboard.
//
// Aggregates 6 compliance sources into a unified calendar view:
//   1. GST-1 + GST-3B → gst-manager.ts (this phase) + R7ComplianceTracker
//   2. TDS → tds-manager.ts (this phase) + R7ComplianceTracker
//   3. PF + ESI → R7ComplianceTracker
//   4. RERA → R7ComplianceTracker (real estate vertical only)
//   5. FSSAI + license → R7ComplianceTracker + RestComplianceLicense (restaurant)
//
// Filters by tenant's businessType + computes daysRemaining + isOverdue.

import { db } from "@/lib/db"

// ─── Types ────────────────────────────────────────────────────────────────────

export interface R6ComplianceCalendar {
  tenantId: string
  generatedAt: Date
  horizonDays: number
  upcomingDeadlines: Array<{
    id: string
    type: "gst_1" | "gst_3b" | "tds" | "pf_esi" | "rera" | "fssai_license"
    title: string
    dueDate: Date
    daysRemaining: number
    isFiled: boolean
    filingWindowOpen: boolean
    leadDays: number
    appliesToVerticals: string[]
    source: string
  }>
  statusByType: Record<string, { nextDeadline: Date | null; lastFiled: Date | null; isOverdue: boolean }>
  overdueCount: number
  suggestedNextAction: { type: string; dueDate: Date; daysRemaining: number; rationale: string } | null
}

// ─── 3.1 getComplianceCalendar ─────────────────────────────────────────────────

export async function getComplianceCalendar(
  tenantId: string,
  days = 90,
): Promise<R6ComplianceCalendar> {
  const now = new Date()
  const horizonEnd = new Date(now.getTime() + days * 86400000)

  // Load tenant businessType
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { businessType: true },
  }).catch(() => null)
  const businessType = tenant?.businessType || "retail"

  // Load R7ComplianceTracker items (covers GST, TDS, PF/ESI, RERA, FSSAI, professional tax, etc.)
  const trackerItems = await db.r7ComplianceTracker.findMany({
    where: {
      tenantId,
      dueDate: { lte: horizonEnd },
    },
    select: { id: true, complianceType: true, dueDate: true, status: true, filedAt: true },
  }).catch(() => [])

  // Map compliance types to R6 calendar types
  const typeMap: Record<string, R6ComplianceCalendar["upcomingDeadlines"][0]["type"]> = {
    gst_return: "gst_3b",
    tds_payment: "tds",
    pf_esi_payment: "pf_esi",
    rera_quarterly: "rera",
    fssai_renewal: "fssai_license",
    trade_license: "fssai_license",
    drug_license: "fssai_license",
    professional_tax: "pf_esi",
  }

  // Vertical applicability
  const verticalApplicability: Record<string, string[]> = {
    gst_1: ["restaurant", "medical_store", "retail", "electronics", "msme", "salon", "real_estate", "services", "d2c_brands"],
    gst_3b: ["restaurant", "medical_store", "retail", "electronics", "msme", "salon", "real_estate", "services", "d2c_brands"],
    tds: ["restaurant", "medical_store", "retail", "electronics", "msme", "salon", "real_estate", "services", "d2c_brands"],
    pf_esi: ["restaurant", "medical_store", "retail", "electronics", "msme", "salon", "services", "d2c_brands"],
    rera: ["real_estate"],
    fssai_license: ["restaurant", "medical_store", "retail", "d2c_brands"],
  }

  const upcomingDeadlines: R6ComplianceCalendar["upcomingDeadlines"] = []

  for (const item of trackerItems) {
    const calendarType = typeMap[item.complianceType] || "fssai_license"
    const appliesTo = verticalApplicability[calendarType] || []
    if (!appliesTo.includes(businessType)) continue

    const daysRemaining = Math.ceil((item.dueDate.getTime() - now.getTime()) / 86400000)
    const isFiled = item.status === "filed" || item.filedAt !== null
    const filingWindowOpen = daysRemaining <= 30 // filing window opens 30 days before deadline

    upcomingDeadlines.push({
      id: item.id,
      type: calendarType,
      title: `${item.complianceType.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())} due ${item.dueDate.toISOString().slice(0, 10)}`,
      dueDate: item.dueDate,
      daysRemaining,
      isFiled,
      filingWindowOpen,
      leadDays: 7,
      appliesToVerticals: appliesTo,
      source: "R7ComplianceTracker",
    })
  }

  // Add GST-1 + GST-3B from gst-manager (computed deadlines)
  // GST-1 is due on the 11th of the following month; GST-3B on the 20th
  const currentMonth = now.getMonth() + 1
  const currentYear = now.getFullYear()
  const gst1DueDate = new Date(currentYear, currentMonth, 11) // 11th of next month
  const gst3bDueDate = new Date(currentYear, currentMonth, 20) // 20th of next month

  if (verticalApplicability.gst_1.includes(businessType)) {
    // Check if GST-1 is already tracked in R7ComplianceTracker
    const gst1Tracked = trackerItems.some((t) => t.complianceType === "gst_return")
    if (!gst1Tracked && gst1DueDate <= horizonEnd) {
      upcomingDeadlines.push({
        id: `gst1_${currentYear}_${currentMonth}`,
        type: "gst_1",
        title: `GSTR-1 for ${new Date(currentYear, currentMonth - 1).toLocaleString("en-IN", { month: "long" })} ${currentYear}`,
        dueDate: gst1DueDate,
        daysRemaining: Math.ceil((gst1DueDate.getTime() - now.getTime()) / 86400000),
        isFiled: false,
        filingWindowOpen: true,
        leadDays: 7,
        appliesToVerticals: verticalApplicability.gst_1,
        source: "gst-manager",
      })
    }

    const gst3bTracked = trackerItems.some((t) => t.complianceType === "gst_return")
    if (!gst3bTracked && gst3bDueDate <= horizonEnd) {
      upcomingDeadlines.push({
        id: `gst3b_${currentYear}_${currentMonth}`,
        type: "gst_3b",
        title: `GSTR-3B for ${new Date(currentYear, currentMonth - 1).toLocaleString("en-IN", { month: "long" })} ${currentYear}`,
        dueDate: gst3bDueDate,
        daysRemaining: Math.ceil((gst3bDueDate.getTime() - now.getTime()) / 86400000),
        isFiled: false,
        filingWindowOpen: true,
        leadDays: 7,
        appliesToVerticals: verticalApplicability.gst_3b,
        source: "gst-manager",
      })
    }
  }

  // Sort by daysRemaining ascending
  upcomingDeadlines.sort((a, b) => a.daysRemaining - b.daysRemaining)

  // Compute statusByType
  const statusByType: R6ComplianceCalendar["statusByType"] = {}
  const types = ["gst_1", "gst_3b", "tds", "pf_esi", "rera", "fssai_license"]
  for (const type of types) {
    const items = upcomingDeadlines.filter((d) => d.type === type)
    const next = items.find((d) => !d.isFiled)
    const lastFiled = items.find((d) => d.isFiled)
    statusByType[type] = {
      nextDeadline: next?.dueDate || null,
      lastFiled: lastFiled?.dueDate || null,
      isOverdue: next ? next.daysRemaining < 0 : false,
    }
  }

  // Overdue count
  const overdueCount = upcomingDeadlines.filter((d) => !d.isFiled && d.daysRemaining < 0).length

  // Suggested next action (first non-filed deadline with smallest daysRemaining)
  const nextAction = upcomingDeadlines.find((d) => !d.isFiled && d.daysRemaining >= 0)
  const suggestedNextAction = nextAction
    ? {
        type: nextAction.type,
        dueDate: nextAction.dueDate,
        daysRemaining: nextAction.daysRemaining,
        rationale: `${nextAction.title} is due in ${nextAction.daysRemaining} days. Prepare the filing now.`,
      }
    : null

  return {
    tenantId,
    generatedAt: now,
    horizonDays: days,
    upcomingDeadlines,
    statusByType,
    overdueCount,
    suggestedNextAction,
  }
}
