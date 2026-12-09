// src/lib/r6-backoffice/initialization.ts
//
// R6 Back-Office Assistant — Phase 1A: R6 Activation Initialization.
//
// Called when R6 is activated for a tenant. Idempotent — creates the
// R6BackOfficePreferences row, seeds R6-specific compliance items (TDS, PF-ESI),
// initializes event bus subscriptions (Phase 1A stub), re-registers cross-role
// subscriptions, + logs an AiActionLog row.

import { db } from "@/lib/db"

export async function initializeR6OnActivation(tenantId: string): Promise<void> {
  try {
    // 1. Create R6BackOfficePreferences row with defaults (idempotent upsert)
    try {
      await db.r6BackOfficePreferences.upsert({
        where: { tenantId },
        create: { tenantId },
        update: {},
      })
      console.log(`[r6-init] R6BackOfficePreferences initialized for tenant ${tenantId}`)
    } catch (err: any) {
      console.warn("[r6-init] R6BackOfficePreferences upsert failed (non-fatal):", err?.message || err)
    }

    // 2. Seed R7 compliance items (R7 handles gst_return, fssai_renewal, etc.)
    try {
      const { seedComplianceItems } = await import("../r7-assistant/compliance-tracker")
      await seedComplianceItems(tenantId)
    } catch (err: any) {
      console.warn("[r6-init] R7 seedComplianceItems failed (non-fatal):", err?.message || err)
    }

    // 3. Seed R6-specific compliance items (TDS quarterly + PF-ESI monthly)
    try {
      await seedR6ComplianceItems(tenantId)
    } catch (err: any) {
      console.warn("[r6-init] seedR6ComplianceItems failed (non-fatal):", err?.message || err)
    }

    // 4. Initialize event bus subscriptions (Phase 1A stub)
    try {
      const { initializeR6EventSubscriptions } = await import("./event-subscriptions")
      initializeR6EventSubscriptions()
    } catch (err: any) {
      console.warn("[r6-init] event subscriptions failed (non-fatal):", err?.message || err)
    }

    // 5. Re-register cross-role subscriptions
    try {
      const { initializeCrossRoleSubscriptions } = await import("../ai-employee-event-bus")
      initializeCrossRoleSubscriptions()
    } catch (err: any) {
      console.warn("[r6-init] initializeCrossRoleSubscriptions failed (non-fatal):", err?.message || err)
    }

    // 6. Log the activation in AiActionLog
    try {
      await db.aiActionLog.create({
        data: {
          tenantId,
          roleId: "R6",
          actionType: "r6_activated",
          behaviorMode: "predictive",
          authorityTier: "notify_only",
          reasoningTrace: JSON.stringify({
            itemType: "r6_activation",
            actionId: "initialize",
            timestamp: new Date().toISOString(),
          }),
          result: `R6 Back-Office Assistant activated for tenant ${tenantId}`,
          duration: 0,
        },
      })
    } catch {}

    console.log(`[r6-init] R6 Back-Office Assistant activated for tenant ${tenantId}`)
  } catch (err: any) {
    console.error("[r6-init] initializeR6OnActivation failed:", err?.message || err)
  }
}

// ─── seedR6ComplianceItems ─────────────────────────────────────────────────────
// R6 adds 2 compliance items R7 doesn't seed by default: tds_payment (quarterly)
// + pf_esi_payment (monthly). Idempotent.

export async function seedR6ComplianceItems(tenantId: string): Promise<{ created: number; skipped: number }> {
  let created = 0
  let skipped = 0
  const now = new Date()

  // TDS quarterly due dates
  const tdsDueDate = getNextTdsDueDate(now)
  const existingTds = await db.r7ComplianceTracker.findFirst({
    where: {
      tenantId, complianceType: "tds_payment",
      dueDate: { gte: new Date(tdsDueDate.getTime() - 86400000), lte: new Date(tdsDueDate.getTime() + 86400000) },
    },
  }).catch(() => null)
  if (!existingTds) {
    try {
      await db.r7ComplianceTracker.create({
        data: { tenantId, complianceType: "tds_payment", dueDate: tdsDueDate, status: "pending" },
      })
      created++
    } catch {}
  } else { skipped++ }

  // PF-ESI monthly due date (15th of next month)
  const pfEsiDueDate = new Date(now.getFullYear(), now.getMonth() + 1, 15)
  const existingPfEsi = await db.r7ComplianceTracker.findFirst({
    where: {
      tenantId, complianceType: "pf_esi_payment",
      dueDate: { gte: new Date(pfEsiDueDate.getTime() - 86400000), lte: new Date(pfEsiDueDate.getTime() + 86400000) },
    },
  }).catch(() => null)
  if (!existingPfEsi) {
    try {
      await db.r7ComplianceTracker.create({
        data: { tenantId, complianceType: "pf_esi_payment", dueDate: pfEsiDueDate, status: "pending" },
      })
      created++
    } catch {}
  } else { skipped++ }

  return { created, skipped }
}

function getNextTdsDueDate(now: Date): Date {
  const year = now.getFullYear()
  const dueDates = [
    new Date(year, 4, 31),      // May 31 — Q4 (Jan-Mar) due
    new Date(year, 6, 31),      // Jul 31 — Q1 (Apr-Jun) due
    new Date(year, 9, 31),      // Oct 31 — Q2 (Jul-Sep) due
    new Date(year + 1, 0, 31),  // Jan 31 next year — Q3 (Oct-Dec) due
  ]
  const upcoming = dueDates.filter((d) => d.getTime() >= now.getTime())
  if (upcoming.length > 0) return upcoming[0]
  return new Date(year + 1, 4, 31)
}
