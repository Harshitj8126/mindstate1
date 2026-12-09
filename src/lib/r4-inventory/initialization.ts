// src/lib/r4-inventory/initialization.ts
//
// R4 Inventory Manager — Phase 1A: R4 Activation Initialization.
//
// Called when R4 is activated for a tenant (from the subscription activation
// route or the first daily tick). Idempotent — creates the R4InventoryPreferences
// row with defaults, initializes the event bus subscriptions (Phase 1A stub),
// + logs an AiActionLog row for the activation.
//
// Mirrors R5's initializeR5OnActivation pattern.

import { db } from "@/lib/db"

// ─── initializeR4OnActivation ────────────────────────────────────────────────

export async function initializeR4OnActivation(tenantId: string): Promise<void> {
  try {
    // 1. Create R4InventoryPreferences row with defaults (idempotent upsert)
    try {
      await db.r4InventoryPreferences.upsert({
        where: { tenantId },
        create: { tenantId },
        update: {}, // don't overwrite existing preferences
      })
      console.log(`[r4-init] R4InventoryPreferences initialized for tenant ${tenantId}`)
    } catch (err: any) {
      console.warn("[r4-init] R4InventoryPreferences upsert failed (non-fatal):", err?.message || err)
    }

    // 2. Initialize event bus subscriptions (Phase 1A stub — Phase 2 will add real subscribers)
    try {
      const { initializeR4EventSubscriptions } = await import("./event-subscriptions")
      initializeR4EventSubscriptions()
      console.log("[r4-init] Event bus subscriptions initialized (Phase 1A stub)")
    } catch (err: any) {
      console.warn("[r4-init] event subscriptions failed (non-fatal):", err?.message || err)
    }

    // 3. Log the activation in AiActionLog (for audit trail)
    try {
      await db.aiActionLog.create({
        data: {
          tenantId,
          roleId: "R4",
          actionType: "r4_activated",
          behaviorMode: "predictive",
          authorityTier: "notify_only",
          reasoningTrace: JSON.stringify({
            itemType: "r4_activation",
            actionId: "initialize",
            timestamp: new Date().toISOString(),
          }),
          result: `R4 Inventory Manager activated for tenant ${tenantId}`,
          duration: 0,
        },
      })
    } catch {}

    console.log(`[r4-init] R4 Inventory Manager activated for tenant ${tenantId}`)
  } catch (err: any) {
    console.error("[r4-init] initializeR4OnActivation failed:", err?.message || err)
  }
}
