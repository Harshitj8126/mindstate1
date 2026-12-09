// src/lib/r5-marketer/initialization.ts
//
// R5 Marketer — Phase 3: R5 Activation Initialization.
//
// Called when R5 is activated for a tenant (from the subscription activation
// route or the first daily tick). Seeds the compliance tracker, auto-segments
// customers, initializes marketing preferences, and subscribes to the event
// bus.

import { db } from "@/lib/db"

// ─── 4.1 initializeR5OnActivation ────────────────────────────────────────────

export async function initializeR5OnActivation(tenantId: string): Promise<void> {
  try {
    // 1. Seed compliance items (reuse R7's compliance-tracker)
    try {
      const { seedComplianceItems } = await import("../r7-assistant/compliance-tracker")
      await seedComplianceItems(tenantId)
    } catch (err: any) {
      console.warn("[r5-init] seedComplianceItems failed (non-fatal):", err?.message || err)
    }

    // 2. Auto-segment customers (create initial segments)
    try {
      const { autoSegmentCustomers } = await import("./auto-segmentation")
      const result = await autoSegmentCustomers(tenantId)
      console.log(`[r5-init] Segments: ${result.created} created, ${result.updated} updated`)
    } catch (err: any) {
      console.warn("[r5-init] autoSegmentCustomers failed (non-fatal):", err?.message || err)
    }

    // 3. Initialize R5MarketingPreferences with defaults
    try {
      await db.r5MarketingPreferences.upsert({
        where: { tenantId },
        create: { tenantId },
        update: {},
      })
      console.log("[r5-init] R5MarketingPreferences initialized")
    } catch (err: any) {
      console.warn("[r5-init] R5MarketingPreferences upsert failed (non-fatal):", err?.message || err)
    }

    // 4. Subscribe to the event bus topics
    try {
      const { initializeR5EventSubscriptions } = await import("./event-subscriptions")
      initializeR5EventSubscriptions()
      console.log("[r5-init] Event bus subscriptions initialized")
    } catch (err: any) {
      console.warn("[r5-init] event subscriptions failed (non-fatal):", err?.message || err)
    }

    console.log(`[r5-init] R5 Marketer activated for tenant ${tenantId}`)
  } catch (err: any) {
    console.error("[r5-init] initializeR5OnActivation failed:", err?.message || err)
  }
}
