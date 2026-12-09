// src/lib/r4-inventory/event-publishing.ts
//
// R4 Inventory Manager — Phase 1A: Event Publishing.
//
// R4 publishes events to the cross-agent event bus:
//   1. review.draft_ready — when R4 creates any proposal → R7 includes in the next briefing
//   2. po.drafted — when R4 creates a PO (Phase 1B) → R6 will check compliance (future)
//   3. stock.received (uses review.draft_ready with proposalType="grn") — when R4 creates a GRN (Phase 1B)
//
// Phase 1A only publishes review.draft_ready (the PO/GRN executors come in Phase 1B).

import { db } from "@/lib/db"
import { eventBus, type EventTopic } from "../ai-employee-event-bus"

// ─── publishR4Event ──────────────────────────────────────────────────────────

export async function publishR4Event(
  tenantId: string,
  topic: EventTopic,
  data: Record<string, any>,
): Promise<void> {
  try {
    await eventBus.emit(topic, { tenantId, roleId: "R4", data })
    await db.aiActionLog.create({
      data: {
        tenantId,
        roleId: "R4",
        actionType: `event:${topic}`,
        behaviorMode: "predictive",
        authorityTier: "notify_only",
        reasoningTrace: JSON.stringify({ topic, dataKeys: Object.keys(data) }),
        result: `Published event: ${topic}`,
        duration: 0,
      },
    })
  } catch (err: any) {
    console.error("[r4-events] publishR4Event failed:", err?.message || err)
  }
}

// ─── publishReviewDraftReady ─────────────────────────────────────────────────
//
// R4 publishes review.draft_ready after creating any proposal. R7 subscribes
// to this topic (via the cross-role subscription in ai-employee-event-bus.ts)
// + creates a pending_in_briefing AiActionLog row that R7's briefing-generator
// reads → includes "New inventory proposal ready: <title>" in the next briefing.

export async function publishReviewDraftReady(
  tenantId: string,
  proposalId: string,
  proposalType: string,
  title: string,
): Promise<void> {
  await publishR4Event(tenantId, "review.draft_ready", {
    proposalId,
    proposalType,
    title,
    source: "R4",
  })
}

// ─── publishPodDrafted (Phase 1B will call this) ─────────────────────────────
//
// R4 publishes po.drafted after creating a PurchaseOrder. R6 (Back-Office) will
// subscribe to this topic (when R6 is built) + check PO compliance (GST, TDS).

export async function publishPodDrafted(
  tenantId: string,
  poId: string,
  supplierId: string | null,
  totalAmount: number,
  items: Array<{ productId: string; quantity: number }>,
): Promise<void> {
  await publishR4Event(tenantId, "po.drafted", {
    poId,
    supplierId,
    totalAmount,
    itemCount: items.length,
    source: "R4",
  })
}

// ─── publishStockReceived (Phase 1B will call this) ──────────────────────────
//
// R4 publishes review.draft_ready (with proposalType="grn") after creating a GRN.
// R7 includes "Stock received: <productName> <qty>" in the next briefing.

export async function publishStockReceived(
  tenantId: string,
  grnId: string,
  productName: string,
  receivedQty: number,
): Promise<void> {
  await publishR4Event(tenantId, "review.draft_ready", {
    proposalId: grnId,
    proposalType: "grn",
    title: `Stock received: ${productName} — ${receivedQty} units`,
    source: "R4",
  })
}
