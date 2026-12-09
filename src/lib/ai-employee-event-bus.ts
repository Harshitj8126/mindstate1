// ─────────────────────────────────────────────────────────────────────────────
// ai-employee-event-bus.ts — Inter-agent event bus for the 6 AI Employees.
// ─────────────────────────────────────────────────────────────────────────────
// Implements vision A.3: the inter-agent event bus. The six agents are a
// coordinated team sharing signals in real time.
//
// Architecture:
//   - Uses Node's EventEmitter for in-process pub/sub (upgradeable to Redis
//     pub/sub later — the interface is the same, only the transport changes)
//   - All events are namespaced as `{topic}.{subtopic}` per the vision
//   - Every event is also persisted to the DB (AiActionLog) for audit trail
//   - Subscribers can be async (return Promises) — the bus awaits them
//
// Core event topics (from vision A.3):
//   booking.created · booking.cancelled · booking.no_show
//   payment.failed · payment.reconciled
//   stock.low · stock.critical
//   complaint.logged · sentiment.trend_down
//   campaign.proposed · po.drafted
//
// Usage:
//   import { eventBus } from "@/lib/ai-employee-event-bus"
//   eventBus.emit("booking.created", { tenantId, appointmentId, ... })
//   eventBus.subscribe("stock.low", async (event) => { ... })
// ─────────────────────────────────────────────────────────────────────────────

import { EventEmitter } from "events"
import { db } from "@/lib/db"

// ─── Types ──────────────────────────────────────────────────────────────────

export type EventTopic =
  | "booking.created"
  | "booking.cancelled"
  | "booking.no_show"
  | "payment.failed"
  | "payment.reconciled"
  | "stock.low"
  | "stock.critical"
  | "complaint.logged"
  | "sentiment.trend_down"
  | "campaign.proposed"
  | "po.drafted"
  // Extended topics for Phase 4
  | "no_show.risk_high"
  | "bundle.pattern_found"
  | "cashflow.shortfall_predicted"
  | "anomaly.detected"
  | "demand.spike_predicted"
  | "bottleneck.detected"
  | "sentiment.declining"
  | "waitlist.slot_opened"
  | "review.draft_ready"
  // ─── Phase C — Proactive AI via ASSET push ────────────────────────────────
  | "asset.inquiry_spike"
  | "asset.promo_underperformed"
  | "asset.winback_candidate"
  // ─── R5 Marketer Phase 3 deep validation — missing topics ──────────────────
  | "broadcast.sent"
  | "churn.risk"
  | "festival.upcoming"
  // ─── R6 Back-Office Phase 1A — new event topics for back-office coordination ──
  | "report.daily_ready"
  | "compliance.deadline_approaching"
  | "cashflow.anomaly_detected"
  | "invoice.overdue_pattern"
  | "ticket.ai_created"
  | "payroll.run_proposed"
  | "gst.filing_ready"
  // ─── R6 Back-Office Phase 3 — supplier price change event for R4 routing ──
  | "supplier.price_change"

export interface AgentEvent {
  topic: EventTopic
  tenantId: string
  roleId?: string // which AI Employee emitted this
  data: Record<string, any>
  timestamp: string
}

type Subscriber = (event: AgentEvent) => void | Promise<void>

// ─── Event Bus Implementation ───────────────────────────────────────────────

class AgentEventBus {
  private emitter = new EventEmitter()
  private subscribers: Map<EventTopic, Subscriber[]> = new Map()

  constructor() {
    this.emitter.setMaxListeners(100) // up to 6 roles × multiple subscriptions
  }

  /**
   * Subscribe to an event topic. The subscriber is called whenever any agent
   * emits an event on that topic for the same tenant.
   *
   * Multiple subscribers can listen to the same topic — they are all called
   * in registration order. Async subscribers are awaited.
   */
  subscribe(topic: EventTopic, subscriber: Subscriber): void {
    if (!this.subscribers.has(topic)) {
      this.subscribers.set(topic, [])
    }
    this.subscribers.get(topic)!.push(subscriber)
    this.emitter.on(topic, subscriber)
  }

  /**
   * Unsubscribe from a topic.
   */
  unsubscribe(topic: EventTopic, subscriber: Subscriber): void {
    this.emitter.off(topic, subscriber)
    const subs = this.subscribers.get(topic)
    if (subs) {
      const idx = subs.indexOf(subscriber)
      if (idx >= 0) subs.splice(idx, 1)
    }
  }

  /**
   * Emit an event to all subscribers. Also persists the event to the
   * AiActionLog for audit trail (vision A.5).
   *
   * Subscribers are called sequentially — async subscribers are awaited.
   */
  async emit(topic: EventTopic, event: Omit<AgentEvent, "topic" | "timestamp">): Promise<void> {
    const fullEvent: AgentEvent = {
      ...event,
      topic,
      timestamp: new Date().toISOString(),
    }

    // Persist to audit log
    try {
      await db.aiActionLog.create({
        data: {
          tenantId: fullEvent.tenantId,
          roleId: fullEvent.roleId || null,
          actionType: `event:${topic}`,
          behaviorMode: "responsive",
          authorityTier: "autonomous",
          reasoningTrace: JSON.stringify({
            eventTopic: topic,
            data: fullEvent.data,
            emittedBy: fullEvent.roleId,
          }),
          result: `Event emitted: ${topic}`,
          duration: 0,
        },
      })
    } catch (e) {
      console.error("[event-bus] audit log failed:", e)
    }

    // Notify subscribers
    const subscribers = this.subscribers.get(topic) || []
    for (const sub of subscribers) {
      try {
        await sub(fullEvent)
      } catch (e) {
        console.error(`[event-bus] subscriber error for ${topic}:`, e)
      }
    }
  }

  /**
   * Get all registered topics (for debugging).
   */
  getTopics(): EventTopic[] {
    return Array.from(this.subscribers.keys())
  }

  /**
   * Get subscriber count for a topic.
   */
  getSubscriberCount(topic: EventTopic): number {
    return this.subscribers.get(topic)?.length || 0
  }
}

// ─── Singleton event bus ────────────────────────────────────────────────────

export const eventBus = new AgentEventBus()

// Idempotency flag for initializeCrossRoleSubscriptions (avoids duplicate
// handlers when called from multiple crons/routes in the same process).
let crossRoleInitialized = false

// resetCrossRoleSubscriptions — test helper to reset the idempotency flag
// so tests can re-register handlers in isolation.
export function resetCrossRoleSubscriptions(): void {
  crossRoleInitialized = false
}

// ─── Pre-wired cross-role subscriptions (vision A.3 "out of the box") ────────
// These are the automatic cross-agent behaviors the vision describes:
//   - Sales Associate checks Operations' stock signal before pitching
//   - Marketing pauses a promo when Customer Support flags sentiment dip
//   - Customer Support root-cause clusters become Operations items
//   - Accountant notifies on payment failure so Receptionist doesn't confirm

export function initializeCrossRoleSubscriptions(): void {
  // Idempotency guard — calling multiple times is a no-op (avoids duplicate
  // handlers when the function is called from multiple crons/routes in the
  // same process).
  if (crossRoleInitialized) return
  crossRoleInitialized = true

  // 1. Sales Associate listens to stock.critical — don't pitch out-of-stock items
  eventBus.subscribe("stock.critical", async (event) => {
    console.log(`[event-bus] Sales Associate notified: stock.critical for ${event.data.productName}`)
    // The Sales Associate role will see this in shared context and avoid pitching
  })

  // 2. Marketing Manager listens to sentiment.trend_down — pause promos
  eventBus.subscribe("sentiment.trend_down", async (event) => {
    console.log(`[event-bus] Marketing Manager notified: sentiment.trend_down — pausing promos`)
    // TODO: pause scheduled campaigns for this tenant
  })

  // 3. Operations Manager listens to complaint clusters from Customer Support
  eventBus.subscribe("complaint.logged", async (event) => {
    if (event.data.rootCauseCluster) {
      console.log(`[event-bus] Operations Manager notified: complaint cluster "${event.data.rootCauseCluster}"`)
      // TODO: open structured internal review item
    }
  })

  // 4. Receptionist listens to payment.failed — don't confirm booking against failed payment
  eventBus.subscribe("payment.failed", async (event) => {
    if (event.data.appointmentId) {
      console.log(`[event-bus] Receptionist notified: payment.failed for appointment ${event.data.appointmentId}`)
      // TODO: flag the appointment as "payment pending — do not confirm"
    }
  })

  // 5. Operations Manager listens to po.drafted — ready for approval
  eventBus.subscribe("po.drafted", async (event) => {
    console.log(`[event-bus] Operations Manager notified: PO drafted for ${event.data.productName} (₹${event.data.amount})`)
  })

  // 6. Receptionist listens to booking.cancelled — notify waitlist
  eventBus.subscribe("booking.cancelled", async (event) => {
    if (event.data.appointmentId) {
      console.log(`[event-bus] Receptionist notified: booking.cancelled — triggering waitlist auto-fill`)
      try {
        // Call salon-waitlist.notifyWaitlistOnCancellation — the function that
        // flips waiting entries to "notified" + sends WhatsApp notifications.
        // This is the R1 Phase 4 fix for audit gap #4.
        const { notifyWaitlistOnCancellation } = await import("./salon-waitlist")
        const tenantId = event.tenantId
        await notifyWaitlistOnCancellation(tenantId, {
          id: event.data.appointmentId,
          tenantId,
          serviceId: event.data.serviceId,
          stylistId: event.data.stylistId,
          scheduledAt: new Date(event.data.scheduledAt),
          duration: event.data.duration,
        })
      } catch (e: any) {
        console.error("[event-bus] booking.cancelled waitlist handler failed:", e?.message || e)
      }
    }
  })

  // 7. R7 Personal Assistant listens to review.draft_ready — include R5 proposals
  //    in the next daily briefing.
  //
  // Closed-loop fix: R5 publishes review.draft_ready for every proposal it
  // creates (broadcast, campaign, asset-promotion, campaign_pause) + for
  // every campaign-pause notification. Without this subscriber, R5's
  // proposals were invisible to R7 — the owner never saw "New broadcast
  // proposal ready for review" in the daily briefing. Now this subscriber
  // converts the event into a pending_in_briefing AiActionLog row (roleId=R7),
  // which the briefing-generator reads at line 76-93 + includes in the next
  // briefing as a "Pending Alerts" item.
  eventBus.subscribe("review.draft_ready", async (event) => {
    try {
      const data = event.data || {}
      const proposalType = data.proposalType || "proposal"
      const title = data.title || "Untitled proposal"
      // PII-safe alert text — uses the title only (R5 ensures the title
      // doesn't contain customer PII — see handleChurnRiskEvent fix).
      const alertText = `New ${proposalType} proposal ready for review: ${title}`
      // Write a pending_in_briefing AiActionLog row that the R7 briefing
      // generator picks up at the next daily briefing cron.
      const { db } = await import("./db")
      await db.aiActionLog.create({
        data: {
          tenantId: event.tenantId,
          roleId: "R7",
          actionType: "pending_in_briefing",
          behaviorMode: "predictive",
          authorityTier: "notify_only",
          proposalId: data.proposalId || null,
          reasoningTrace: JSON.stringify({
            alertText,
            source: event.roleId || "R5",
            proposalType,
            proposalId: data.proposalId || null,
            title,
            timestamp: new Date().toISOString(),
          }),
          result: alertText,
          duration: 0,
        },
      })
      console.log(`[event-bus] R7 briefed: review.draft_ready from ${event.roleId} — ${title}`)
    } catch (err: any) {
      console.error("[event-bus] review.draft_ready handler failed:", err?.message || err)
    }
  })

  console.log("[event-bus] Cross-role subscriptions initialized (7 pre-wired, including R5→R7 review.draft_ready)")
}
