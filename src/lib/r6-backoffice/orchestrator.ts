// src/lib/r6-backoffice/orchestrator.ts
//
// R6 Back-Office Assistant — Phase 3: Cross-Agent Orchestrator.
//
// Routes anomalies to the appropriate AI Employee based on `anomaly.recommendedRoute`:
//   1. Creates an R6AnomalyAlert row (with routedToAgent + routedAt filled in)
//   2. Emits the `anomaly.detected` event with the routing info
//   3. Per-route specific triggers:
//      - R4 routing (stock_discrepancy): emits `stock.critical`
//      - R4 routing (supplier_price_hike): emits `anomaly.detected` (R4 subscribes)
//      - R7 routing (most others): emits `anomaly.detected` (R7 includes in the next briefing)
//      - R5 routing (rare — marketing action): emits the event + R5 decides
//      - R1 routing (rare — customer-facing): emits the event + R1 mentions in the next conversation
//
// Also exposes `resolveAnomalyAlert(alertId, resolution)` for the owner to mark
// an alert as acknowledged / false_positive / resolved via the dashboard API route.

import { db } from "@/lib/db"
import type { R6Anomaly } from "./anomaly-detector"

// ─── 1.1 routeAnomalyToAgent ────────────────────────────────────────────────────

export async function routeAnomalyToAgent(
  tenantId: string,
  anomaly: R6Anomaly,
): Promise<{ alertId: string; routedToAgent: string | null } | null> {
  try {
    // 1. Create the R6AnomalyAlert row
    const alert = await db.r6AnomalyAlert.create({
      data: {
        tenantId,
        anomalyType: anomaly.anomalyType,
        severity: anomaly.severity,
        description: anomaly.description,
        metricValue: anomaly.metricValue,
        expectedRange: JSON.stringify(anomaly.expectedRange),
        routedToAgent: anomaly.recommendedRoute,
        routedAt: new Date(),
      },
    })

    // 2. Emit the `anomaly.detected` event with the routing info
    try {
      const { publishR6Event } = await import("./event-publishing")
      await publishR6Event(tenantId, "anomaly.detected", {
        anomalyId: alert.id,
        anomalyType: anomaly.anomalyType,
        severity: anomaly.severity,
        description: anomaly.description,
        metricValue: anomaly.metricValue,
        routedToAgent: anomaly.recommendedRoute,
        detectedAt: new Date().toISOString(),
        source: "r6_backoffice",
      })
    } catch (err: any) {
      console.warn("[r6-orchestrator] publishR6Event(anomaly.detected) failed:", err?.message || err)
    }

    // 3. Per-route specific triggers
    if (anomaly.recommendedRoute === "R4" && anomaly.anomalyType === "stock_discrepancy") {
      // Emit stock.critical (R4 subscribes to this for urgent reorder)
      try {
        const { publishR6Event } = await import("./event-publishing")
        await publishR6Event(tenantId, "stock.critical", {
          anomalyId: alert.id,
          anomalyType: anomaly.anomalyType,
          description: anomaly.description,
          source: "r6_backoffice",
        })
      } catch {}
    }

    if (anomaly.recommendedRoute === "R4" && anomaly.anomalyType === "supplier_price_hike") {
      // Phase 3 P0 fix: emit supplier.price_change event for R4 (reorder strategy)
      // PRD §5.3 + Prompt STEP 3.1 require this event for supplier_price_hike → R4 routing
      try {
        const { publishR6Event } = await import("./event-publishing")
        await publishR6Event(tenantId, "supplier.price_change", {
          anomalyId: alert.id,
          anomalyType: anomaly.anomalyType,
          description: anomaly.description,
          metricValue: anomaly.metricValue,
          expectedRange: anomaly.expectedRange,
          source: "r6_backoffice",
        })
      } catch (err: any) {
        console.warn("[r6-orchestrator] publishR6Event(supplier.price_change) failed:", err?.message || err)
      }
    }

    // R7 routing: the anomaly.detected event (emitted in step 2) is enough — R7's
    // briefing-generator reads recent AiActionLog rows with actionType="event:anomaly.detected"
    // + includes them in the next daily briefing.

    // R5 + R1 routing: also rely on the anomaly.detected event (emitted in step 2).

    console.log(`[r6-orchestrator] anomaly ${anomaly.anomalyType} routed to ${anomaly.recommendedRoute} (alert ${alert.id})`)

    return { alertId: alert.id, routedToAgent: anomaly.recommendedRoute }
  } catch (err: any) {
    console.error("[r6-orchestrator] routeAnomalyToAgent failed:", err?.message || err)
    return null
  }
}

// ─── 1.2 routeAllAnomalies ──────────────────────────────────────────────────────
//
// Called from the every-15-min cron after detectAllBackOfficeAnomalies.
// Routes each anomaly + returns the count of alerts created.

export async function routeAllAnomalies(
  tenantId: string,
  anomalies: R6Anomaly[],
): Promise<{ routed: number; failed: number }> {
  let routed = 0
  let failed = 0
  for (const anomaly of anomalies) {
    const result = await routeAnomalyToAgent(tenantId, anomaly)
    if (result) routed++
    else failed++
  }
  return { routed, failed }
}

// ─── 1.3 resolveAnomalyAlert ────────────────────────────────────────────────────
//
// Marks an alert as resolved (resolution: "acknowledged" | "false_positive" |
// "resolved") + sets resolvedAt. Called by the API route or by R7 via the dashboard.

export async function resolveAnomalyAlert(
  alertId: string,
  tenantId: string,
  resolution: "acknowledged" | "false_positive" | "resolved",
): Promise<boolean> {
  try {
    const alert = await db.r6AnomalyAlert.findUnique({ where: { id: alertId } }).catch(() => null)
    if (!alert || alert.tenantId !== tenantId) return false

    await db.r6AnomalyAlert.update({
      where: { id: alertId },
      data: {
        resolution,
        resolvedAt: new Date(),
      },
    })

    // Log the resolution in AiActionLog
    await db.aiActionLog.create({
      data: {
        tenantId,
        roleId: "R6",
        actionType: `anomaly_${resolution}`,
        reasoningTrace: JSON.stringify({
          anomalyAlertId: alertId,
          anomalyType: alert.anomalyType,
          resolution,
          timestamp: new Date().toISOString(),
        }),
        result: `Anomaly ${alert.anomalyType} marked as ${resolution}`,
        duration: 0,
      },
    })

    return true
  } catch (err: any) {
    console.error("[r6-orchestrator] resolveAnomalyAlert failed:", err?.message || err)
    return false
  }
}
