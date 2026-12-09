// src/lib/r7-assistant/compliance-tracker.ts
//
// R7 Personal Assistant — Phase 5: Compliance Tracker.
//
// Tracks regulatory compliance deadlines (GST returns, FSSAI renewal, TDS,
// PF/ESI, trade license, drug license, RERA quarterly, professional tax).
// Seeded by seedComplianceItems() per tenant + per vertical. The proactive
// detector (Phase 3) queries this for items due within 7 days.
//
// Phase 5 Do Not #2: "Do NOT auto-file compliance items. R7 pre-fills the
// forms + reminds the owner, but the owner must review + file. R7 never
// files GST returns or compliance documents without explicit owner action."
//
// ─── Compliance types per vertical ──────────────────────────────────────────
//   gst_return        — All (with GSTIN) — GSTR-3B due on 20th of each month
//   tds_payment       — MSME, Coaching (with payroll) — quarterly by 7th
//   pf_esi_payment    — MSME, Coaching (with PF/ESI) — monthly by 15th
//   fssai_renewal     — Medical/Pharmacy, Restaurant, Retail (food) — annual
//   trade_license     — All — annual
//   drug_license      — Medical/Pharmacy — annual
//   rera_quarterly    — Real Estate — quarterly
//   professional_tax  — All (with staff) — annual/semi-annual

import { db } from "@/lib/db"

// ─── Types ───────────────────────────────────────────────────────────────────

export type ComplianceType =
  | "gst_return"
  | "tds_payment"
  | "pf_esi_payment"
  | "fssai_renewal"
  | "trade_license"
  | "drug_license"
  | "rera_quarterly"
  | "professional_tax"

export interface R7ComplianceItem {
  id: string
  tenantId: string
  complianceType: ComplianceType
  dueDate: Date
  status: "pending" | "filed" | "overdue"
  preFilledDataJson: string | null
  filedAt: Date | null
  filedBy: string | null
  reminderSentAt: Date | null
  daysUntilDue: number
}

// ─── 3.1 seedComplianceItems ─────────────────────────────────────────────────
//
// Seeds the compliance items for a tenant based on their business type.
// Idempotent — if the items already exist (same complianceType + dueDate),
// they're not re-created.

export async function seedComplianceItems(
  tenantId: string,
  businessType?: string,
): Promise<{ created: number; skipped: number }> {
  // Load the tenant if businessType wasn't passed
  if (!businessType) {
    const tenant = await db.tenant.findUnique({
      where: { id: tenantId },
      select: { businessType: true },
    })
    businessType = tenant?.businessType || "retail"
  }

  const itemsToSeed = getComplianceItemsForVertical(businessType)
  let created = 0
  let skipped = 0

  for (const item of itemsToSeed) {
    // Check if this compliance item already exists (same type + dueDate within 1 day)
    const existing = await db.r7ComplianceTracker.findFirst({
      where: {
        tenantId,
        complianceType: item.complianceType,
        dueDate: {
          gte: new Date(item.dueDate.getTime() - 24 * 60 * 60 * 1000),
          lte: new Date(item.dueDate.getTime() + 24 * 60 * 60 * 1000),
        },
      },
      select: { id: true },
    }).catch(() => null)

    if (existing) {
      skipped++
      continue
    }

    try {
      await db.r7ComplianceTracker.create({
        data: {
          tenantId,
          complianceType: item.complianceType,
          dueDate: item.dueDate,
          status: "pending",
          preFilledDataJson: item.preFilledDataJson || null,
        },
      })
      created++
    } catch (err: any) {
      console.error(`[r7-compliance] seed ${item.complianceType} failed:`, err?.message || err)
      skipped++
    }
  }

  return { created, skipped }
}

// ─── getComplianceItemsForVertical ──────────────────────────────────────────
//
// Returns the compliance items to seed for a given vertical, with their
// computed due dates.

interface ComplianceItemToSeed {
  complianceType: ComplianceType
  dueDate: Date
  preFilledDataJson?: string
}

function getComplianceItemsForVertical(businessType: string): ComplianceItemToSeed[] {
  const items: ComplianceItemToSeed[] = []
  const now = new Date()

  // GST return (GSTR-3B due on 20th of each month) — all verticals
  let gstDue = new Date(now.getFullYear(), now.getMonth(), 20)
  if (gstDue < now) gstDue.setMonth(gstDue.getMonth() + 1)
  items.push({
    complianceType: "gst_return",
    dueDate: gstDue,
    preFilledDataJson: JSON.stringify({
      formType: "GSTR-3B",
      period: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`,
      notes: "Pre-filled with this month's revenue + GST liability. Review + file on the GST portal.",
    }),
  })

  // TDS payment (quarterly, by 7th of next quarter) — MSME + Coaching
  if (businessType === "msme" || businessType === "coaching") {
    const tdsDue = getNextQuarterSeventh(now)
    items.push({
      complianceType: "tds_payment",
      dueDate: tdsDue,
      preFilledDataJson: JSON.stringify({
        formType: "TDS Challan",
        quarter: getQuarter(now),
        notes: "Pre-filled with the quarter's TDS deductions. Review + pay via TIN-NSDL.",
      }),
    })
  }

  // PF/ESI payment (monthly, by 15th) — MSME + Coaching
  if (businessType === "msme" || businessType === "coaching") {
    let pfDue = new Date(now.getFullYear(), now.getMonth(), 15)
    if (pfDue < now) pfDue.setMonth(pfDue.getMonth() + 1)
    items.push({
      complianceType: "pf_esi_payment",
      dueDate: pfDue,
      preFilledDataJson: JSON.stringify({
        formType: "PF/ESI Challan",
        month: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`,
        notes: "Pre-filled with this month's PF + ESI contributions. Review + pay on the EPFO portal.",
      }),
    })
  }

  // FSSAI renewal (annual) — Medical/Pharmacy, Restaurant, Retail (food)
  if (businessType === "medical_store" || businessType === "restaurant" || businessType === "retail") {
    // Default: 1 year from now (the owner can edit the actual FSSAI expiry in the dashboard)
    const fssaiDue = new Date(now.getFullYear() + 1, now.getMonth(), now.getDate())
    items.push({
      complianceType: "fssai_renewal",
      dueDate: fssaiDue,
      preFilledDataJson: JSON.stringify({
        formType: "FSSAI Renewal",
        licenseType: businessType === "medical_store" ? "pharmacy" : "food business",
        notes: "FSSAI license renewal. Start the renewal process 60 days before expiry.",
      }),
    })
  }

  // Trade license (annual) — all verticals
  const tradeLicenseDue = new Date(now.getFullYear() + 1, now.getMonth(), now.getDate())
  items.push({
    complianceType: "trade_license",
    dueDate: tradeLicenseDue,
    preFilledDataJson: JSON.stringify({
      formType: "Trade License Renewal",
      notes: "Annual trade license renewal. Check with your municipal corporation.",
    }),
  })

  // Drug license (annual) — Medical/Pharmacy only
  if (businessType === "medical_store") {
    const drugLicenseDue = new Date(now.getFullYear() + 1, now.getMonth(), now.getDate())
    items.push({
      complianceType: "drug_license",
      dueDate: drugLicenseDue,
      preFilledDataJson: JSON.stringify({
        formType: "Drug License Renewal",
        notes: "Pharmacy drug license renewal. File with the State Drugs Control Department.",
      }),
    })
  }

  // RERA quarterly (quarterly, by quarter end) — Real Estate only
  if (businessType === "real_estate") {
    const reraDue = getNextQuarterEnd(now)
    items.push({
      complianceType: "rera_quarterly",
      dueDate: reraDue,
      preFilledDataJson: JSON.stringify({
        formType: "RERA Quarterly Update",
        quarter: getQuarter(now),
        notes: "Pre-filled with the quarter's project status. Review + file on the RERA portal.",
      }),
    })
  }

  // Professional tax (annual/semi-annual) — all verticals with staff
  const profTaxDue = new Date(now.getFullYear() + 1, now.getMonth(), now.getDate())
  items.push({
    complianceType: "professional_tax",
    dueDate: profTaxDue,
    preFilledDataJson: JSON.stringify({
      formType: "Professional Tax",
      notes: "Annual professional tax. Check your state's commercial tax department.",
    }),
  })

  return items
}

// ─── 3.2 checkComplianceStatus ──────────────────────────────────────────────
//
// Returns all compliance items with their status + daysUntilDue.

export async function checkComplianceStatus(tenantId: string): Promise<R7ComplianceItem[]> {
  const rows = await db.r7ComplianceTracker.findMany({
    where: { tenantId },
    orderBy: { dueDate: "asc" },
  })

  const now = new Date()
  return rows.map((row) => {
    const daysUntilDue = Math.ceil((row.dueDate.getTime() - now.getTime()) / (24 * 60 * 60 * 1000))
    let status: "pending" | "filed" | "overdue" = row.status as any
    // Auto-mark as overdue if past the due date + not filed
    if (status === "pending" && daysUntilDue < 0) {
      status = "overdue"
    }
    return {
      id: row.id,
      tenantId: row.tenantId,
      complianceType: row.complianceType as ComplianceType,
      dueDate: row.dueDate,
      status,
      preFilledDataJson: row.preFilledDataJson,
      filedAt: row.filedAt,
      filedBy: row.filedBy,
      reminderSentAt: row.reminderSentAt,
      daysUntilDue,
    }
  })
}

// ─── 3.3 markComplianceFiled ─────────────────────────────────────────────────
//
// Marks a compliance item as filed + seeds the NEXT item (e.g. if GSTR-3B
// for October is filed, create GSTR-3B for November due on the 20th).
//
// Phase 5 Do Not #2: this is called only when the owner explicitly files
// (via the dashboard or a WhatsApp "filed" reply). R7 never auto-files.

export async function markComplianceFiled(
  tenantId: string,
  complianceId: string,
  filedBy: string,
): Promise<{ filed: boolean; nextItemSeeded: boolean; error?: string }> {
  try {
    const item = await db.r7ComplianceTracker.findFirst({
      where: { id: complianceId, tenantId },
    })
    if (!item) {
      return { filed: false, nextItemSeeded: false, error: "Compliance item not found" }
    }
    if (item.status === "filed") {
      return { filed: false, nextItemSeeded: false, error: "Already filed" }
    }

    // Mark as filed
    await db.r7ComplianceTracker.update({
      where: { id: complianceId },
      data: {
        status: "filed",
        filedAt: new Date(),
        filedBy,
      },
    })

    // Seed the next item (based on the compliance type's frequency)
    const nextItem = computeNextComplianceItem(item.complianceType as ComplianceType, item.dueDate)
    if (nextItem) {
      // Check if the next item already exists
      const existing = await db.r7ComplianceTracker.findFirst({
        where: {
          tenantId,
          complianceType: nextItem.complianceType,
          dueDate: {
            gte: new Date(nextItem.dueDate.getTime() - 24 * 60 * 60 * 1000),
            lte: new Date(nextItem.dueDate.getTime() + 24 * 60 * 60 * 1000),
          },
        },
      }).catch(() => null)

      if (!existing) {
        await db.r7ComplianceTracker.create({
          data: {
            tenantId,
            complianceType: nextItem.complianceType,
            dueDate: nextItem.dueDate,
            status: "pending",
            preFilledDataJson: nextItem.preFilledDataJson || null,
          },
        })
        return { filed: true, nextItemSeeded: true }
      }
    }

    return { filed: true, nextItemSeeded: false }
  } catch (err: any) {
    console.error("[r7-compliance] markComplianceFiled failed:", err?.message || err)
    return { filed: false, nextItemSeeded: false, error: String(err?.message || err).slice(0, 100) }
  }
}

// ─── 3.4 detectComplianceDeadlines (for the proactive detector) ─────────────
//
// Returns compliance items due within 7 days (for the proactive detector to
// alert the owner). Replaces the Phase 3 hardcoded GST due date with a real
// query against R7ComplianceTracker.

export async function detectComplianceDeadlines(
  tenantId: string,
): Promise<Array<{
  id: string
  complianceType: ComplianceType
  dueDate: Date
  daysUntilDue: number
  status: string
}>> {
  const sevenDaysFromNow = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
  const now = new Date()

  const rows = await db.r7ComplianceTracker.findMany({
    where: {
      tenantId,
      status: "pending",
      dueDate: { lte: sevenDaysFromNow, gte: now },
    },
    orderBy: { dueDate: "asc" },
  })

  return rows.map((row) => ({
    id: row.id,
    complianceType: row.complianceType as ComplianceType,
    dueDate: row.dueDate,
    daysUntilDue: Math.ceil((row.dueDate.getTime() - now.getTime()) / (24 * 60 * 60 * 1000)),
    status: row.status,
  }))
}

// ─── 3.5 formatComplianceForBriefing ─────────────────────────────────────────
//
// Returns a string for the briefing's TODO section showing compliance items
// due within 7 days.

export async function formatComplianceForBriefing(tenantId: string): Promise<string> {
  const items = await detectComplianceDeadlines(tenantId)
  if (items.length === 0) return ""

  let msg = `📋 TODO:\n`
  for (const item of items) {
    const label = formatComplianceType(item.complianceType)
    if (item.daysUntilDue <= 3) {
      msg += `- ${label} due ${item.dueDate.toLocaleDateString("en-IN")} (in ${item.daysUntilDue} days). I've pre-filled it — review + file.\n`
    } else {
      msg += `- ${label} due ${item.dueDate.toLocaleDateString("en-IN")} (in ${item.daysUntilDue} days).\n`
    }
  }
  return msg
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function formatComplianceType(type: ComplianceType): string {
  const labels: Record<ComplianceType, string> = {
    gst_return: "GSTR-3B",
    tds_payment: "TDS Payment",
    pf_esi_payment: "PF/ESI Payment",
    fssai_renewal: "FSSAI Renewal",
    trade_license: "Trade License",
    drug_license: "Drug License",
    rera_quarterly: "RERA Quarterly",
    professional_tax: "Professional Tax",
  }
  return labels[type] || type.replace("_", " ")
}

function getNextQuarterSeventh(now: Date): Date {
  const month = now.getMonth()
  // Quarters: Jan-Mar (Q4 of FY), Apr-Jun (Q1), Jul-Sep (Q2), Oct-Dec (Q3)
  // TDS due by 7th of the month AFTER the quarter ends
  let nextQuarterMonth: number
  if (month <= 2) nextQuarterMonth = 3  // Jan-Mar → April 7
  else if (month <= 5) nextQuarterMonth = 6  // Apr-Jun → July 7
  else if (month <= 8) nextQuarterMonth = 9  // Jul-Sep → Oct 7
  else nextQuarterMonth = 0  // Oct-Dec → Jan 7 (next year)

  const year = nextQuarterMonth === 0 ? now.getFullYear() + 1 : now.getFullYear()
  return new Date(year, nextQuarterMonth, 7)
}

function getNextQuarterEnd(now: Date): Date {
  const month = now.getMonth()
  let quarterEndMonth: number
  if (month <= 2) quarterEndMonth = 2  // Q4: Jan-Mar → March 31
  else if (month <= 5) quarterEndMonth = 5  // Q1: Apr-Jun → June 30
  else if (month <= 8) quarterEndMonth = 8  // Q2: Jul-Sep → Sep 30
  else quarterEndMonth = 11  // Q3: Oct-Dec → Dec 31

  let due = new Date(now.getFullYear(), quarterEndMonth, 31)
  if (due < now) {
    // Move to next quarter end
    due = new Date(now.getFullYear() + (quarterEndMonth === 11 ? 1 : 0), (quarterEndMonth + 3) % 12, 31)
  }
  return due
}

function getQuarter(now: Date): string {
  const month = now.getMonth()
  if (month <= 2) return "Q4 (Jan-Mar)"
  if (month <= 5) return "Q1 (Apr-Jun)"
  if (month <= 8) return "Q2 (Jul-Sep)"
  return "Q3 (Oct-Dec)"
}

function computeNextComplianceItem(
  type: ComplianceType,
  currentDate: Date,
): ComplianceItemToSeed | null {
  const nextDate = new Date(currentDate)

  switch (type) {
    case "gst_return":
      nextDate.setMonth(nextDate.getMonth() + 1)
      return {
        complianceType: "gst_return",
        dueDate: nextDate,
        preFilledDataJson: JSON.stringify({
          formType: "GSTR-3B",
          period: `${nextDate.getFullYear()}-${String(nextDate.getMonth() + 1).padStart(2, "0")}`,
          notes: "Pre-filled with this month's revenue + GST liability.",
        }),
      }
    case "tds_payment":
      nextDate.setMonth(nextDate.getMonth() + 3)
      return {
        complianceType: "tds_payment",
        dueDate: nextDate,
        preFilledDataJson: JSON.stringify({ formType: "TDS Challan", notes: "Next quarter's TDS." }),
      }
    case "pf_esi_payment":
      nextDate.setMonth(nextDate.getMonth() + 1)
      return {
        complianceType: "pf_esi_payment",
        dueDate: nextDate,
        preFilledDataJson: JSON.stringify({ formType: "PF/ESI Challan", notes: "Next month's PF/ESI." }),
      }
    case "fssai_renewal":
      nextDate.setFullYear(nextDate.getFullYear() + 1)
      return { complianceType: "fssai_renewal", dueDate: nextDate }
    case "trade_license":
      nextDate.setFullYear(nextDate.getFullYear() + 1)
      return { complianceType: "trade_license", dueDate: nextDate }
    case "drug_license":
      nextDate.setFullYear(nextDate.getFullYear() + 1)
      return { complianceType: "drug_license", dueDate: nextDate }
    case "rera_quarterly":
      nextDate.setMonth(nextDate.getMonth() + 3)
      return { complianceType: "rera_quarterly", dueDate: nextDate }
    case "professional_tax":
      nextDate.setFullYear(nextDate.getFullYear() + 1)
      return { complianceType: "professional_tax", dueDate: nextDate }
    default:
      return null
  }
}
