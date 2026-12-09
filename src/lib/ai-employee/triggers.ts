// src/lib/ai-employee/triggers.ts
//
// Phase F6 — Proactive trigger types for AI Employees.
//
// Implements 4 trigger types:
//   1. schedule — already wired (cron → scheduler → runEmployeeTick)
//   2. event — event bus subscription → runEmployeeTick
//   3. threshold — periodic metric check → runEmployeeTick
//   4. anomaly — periodic anomaly detection → runEmployeeTick
//
// See: backups/AI-EMPLOYEE-ENTERPRISE-20261008/MASTER-PROMPT.md (Phase F6)

import { db } from "../db"
import { runEmployeeTick } from "./employee-loop"
import { getEmployeeConfig, type AiEmployeeTrigger } from "./configs"
import { getStockLevels, getUpcomingBookings } from "./vertical-dispatchers"

// ─── Types ────────────────────────────────────────────────────────────────

export interface TriggerResult {
  roleId: string
  triggerType: string
  fired: boolean
  reason?: string
}

// ─── Event triggers ────────────────────────────────────────────────────────
//
// Subscribe to event-bus events + trigger runEmployeeTick when a role's
// config has an "event" trigger matching the event name.

const activeEventSubscriptions = new Set<string>()

export async function initializeEventTriggers(): Promise<void> {
  // Wire event bus subscriptions for all 7 roles
  const roleIds = ["R1", "R2", "R3", "R4", "R5", "R6", "R7"]
  for (const roleId of roleIds) {
    const config = getEmployeeConfig(roleId)
    if (!config) continue

    for (const trigger of config.triggers) {
      if (trigger.type !== "event" || !trigger.eventName) continue

      const subKey = `${roleId}:${trigger.eventName}`
      if (activeEventSubscriptions.has(subKey)) continue
      activeEventSubscriptions.add(subKey)

      // Subscribe to the event bus
      try {
        const eventBusModule = await import("../ai-employee-event-bus")
        const bus = eventBusModule.eventBus || eventBusModule.default
        if (bus && typeof bus.subscribe === "function") {
          bus.subscribe(trigger.eventName as any, async (event: any) => {
            if (event.tenantId) {
              console.log(`[triggers] Event '${trigger.eventName}' → running ${roleId} tick for tenant ${event.tenantId}`)
              await runEmployeeTick(event.tenantId, roleId, `Event triggered: ${trigger.eventName}. Details: ${JSON.stringify(event.data || {}).slice(0, 200)}`)
            }
          })
        }
      } catch {
        // event bus not available — skip
      }
    }
  }
}

// ─── Threshold triggers ────────────────────────────────────────────────────
//
// Check metrics (stock levels, etc.) against thresholds defined in each
// role's config. If a threshold is crossed, trigger runEmployeeTick.

export async function checkThresholdTriggers(tenantId: string): Promise<TriggerResult[]> {
  const results: TriggerResult[] = []
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { businessType: true },
  })
  if (!tenant) return results

  const roleIds = ["R1", "R2", "R3", "R4", "R5", "R6", "R7"]
  for (const roleId of roleIds) {
    const config = getEmployeeConfig(roleId)
    if (!config) continue

    // Check if this role is active for this tenant
    const roleConfig = await db.aiEmployeeRoleConfig.findFirst({
      where: { tenantId, roleId, isActive: true },
    })
    if (!roleConfig) continue

    for (const trigger of config.triggers) {
      if (trigger.type !== "threshold") continue

      const fired = await checkThreshold(tenantId, tenant.businessType, trigger)
      if (fired) {
        console.log(`[triggers] Threshold '${trigger.metric} ${trigger.operator} ${trigger.value}' → running ${roleId} tick`)
        await runEmployeeTick(tenantId, roleId, `Threshold triggered: ${trigger.metric} ${trigger.operator} ${trigger.value}. Check the current state and propose actions.`)
        results.push({ roleId, triggerType: "threshold", fired: true, reason: `${trigger.metric} ${trigger.operator} ${trigger.value}` })
      } else {
        results.push({ roleId, triggerType: "threshold", fired: false })
      }
    }
  }

  return results
}

async function checkThreshold(tenantId: string, businessType: string, trigger: AiEmployeeTrigger): Promise<boolean> {
  if (!trigger.metric || !trigger.operator || trigger.value === undefined) return false

  switch (trigger.metric) {
    case "stock.level": {
      const stock = await getStockLevels(tenantId, businessType)
      const lowStockItems = stock.filter((s) => s.isLow && s.quantity <= trigger.value!)
      return lowStockItems.length > 0
    }
    case "customer.churnRisk": {
      // Check if any customers have churnRisk > threshold
      const customers = await db.customer.findMany({
        where: { tenantId, churnRiskScore: { gt: trigger.value } },
        select: { id: true },
        take: 1,
      }).catch(() => [])
      return customers.length > 0
    }
    case "daily.revenue": {
      const todayStart = new Date()
      todayStart.setHours(0, 0, 0, 0)
      const todayRevenue = await db.universalInvoice.aggregate({
        where: { tenantId, status: { in: ["paid", "partial"] }, issuedAt: { gte: todayStart } },
        _sum: { grandTotal: true },
      }).catch(() => ({ _sum: { grandTotal: 0 } }))
      const revenue = todayRevenue._sum?.grandTotal || 0
      if (trigger.operator === "<") return revenue < trigger.value!
      if (trigger.operator === ">") return revenue > trigger.value!
      return false
    }
    default:
      return false
  }
}

// ─── Anomaly triggers ──────────────────────────────────────────────────────
//
// Detect anomalies (revenue drop, stock sudden depletion, complaint spike)
// and trigger runEmployeeTick.

export async function checkAnomalyTriggers(tenantId: string): Promise<TriggerResult[]> {
  const results: TriggerResult[] = []
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { businessType: true },
  })
  if (!tenant) return results

  const roleIds = ["R1", "R2", "R3", "R4", "R5", "R6", "R7"]
  for (const roleId of roleIds) {
    const config = getEmployeeConfig(roleId)
    if (!config) continue

    const roleConfig = await db.aiEmployeeRoleConfig.findFirst({
      where: { tenantId, roleId, isActive: true },
    })
    if (!roleConfig) continue

    for (const trigger of config.triggers) {
      if (trigger.type !== "anomaly") continue

      const anomalyDetected = await detectAnomaly(tenantId, tenant.businessType, trigger)
      if (anomalyDetected) {
        console.log(`[triggers] Anomaly '${trigger.anomalyType}' → running ${roleId} tick`)
        await runEmployeeTick(tenantId, roleId, `Anomaly detected: ${trigger.anomalyType}. Investigate and propose corrective actions.`)
        results.push({ roleId, triggerType: "anomaly", fired: true, reason: trigger.anomalyType })
      } else {
        results.push({ roleId, triggerType: "anomaly", fired: false })
      }
    }
  }

  return results
}

async function detectAnomaly(tenantId: string, businessType: string, trigger: AiEmployeeTrigger): Promise<boolean> {
  if (!trigger.anomalyType) return false
  const windowDays = trigger.windowDays || 7

  switch (trigger.anomalyType) {
    case "revenue_drop": {
      // Compare today's revenue to the 7-day average
      const todayStart = new Date()
      todayStart.setHours(0, 0, 0, 0)
      const weekAgo = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000)

      const todayRevenue = await db.universalInvoice.aggregate({
        where: { tenantId, status: { in: ["paid", "partial"] }, issuedAt: { gte: todayStart } },
        _sum: { grandTotal: true },
      }).catch(() => ({ _sum: { grandTotal: 0 } }))

      const weekRevenue = await db.universalInvoice.aggregate({
        where: { tenantId, status: { in: ["paid", "partial"] }, issuedAt: { gte: weekAgo } },
        _sum: { grandTotal: true },
      }).catch(() => ({ _sum: { grandTotal: 0 } }))

      const today = todayRevenue._sum?.grandTotal || 0
      const weekAvg = (weekRevenue._sum?.grandTotal || 0) / windowDays

      // Anomaly: today's revenue is < 50% of the weekly average
      return weekAvg > 0 && today < weekAvg * 0.5
    }
    case "stock_sudden_depletion": {
      // Check if any stock item dropped by >50% in the last 24h
      // (simplified — just check if any item is at 0)
      const stock = await getStockLevels(tenantId, businessType)
      return stock.some((s) => s.quantity === 0 && s.reorderLevel > 0)
    }
    default:
      return false
  }
}

// ─── Initialize all triggers ────────────────────────────────────────────────

export async function runAllTriggerChecks(tenantId: string): Promise<{
  thresholdResults: TriggerResult[]
  anomalyResults: TriggerResult[]
}> {
  // Initialize event triggers (idempotent — only subscribes once)
  await initializeEventTriggers()

  // Check threshold triggers
  const thresholdResults = await checkThresholdTriggers(tenantId)

  // Check anomaly triggers
  const anomalyResults = await checkAnomalyTriggers(tenantId)

  return { thresholdResults, anomalyResults }
}
