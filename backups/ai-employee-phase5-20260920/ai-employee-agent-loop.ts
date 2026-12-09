// ─────────────────────────────────────────────────────────────────────────────
// ai-employee-agent-loop.ts — Autonomous agent execution loop for the 6
// AI Employee roles.
// ─────────────────────────────────────────────────────────────────────────────
// This is the "brain" that runs each AI Employee on its schedule. It:
//   1. Builds a role-specific system prompt (Part A + role prompt + context)
//   2. Fetches shared context (stock, bookings, sentiment, cash flow)
//   3. Runs predictive + responsive capabilities relevant to the role
//   4. Creates AiActionProposal entries for approval-gated actions
//   5. Executes autonomous actions directly (within authority tier)
//   6. Logs every action to AiActionLog with reasoning trace
//
// Each role has a different "tick" — the set of tasks it runs each cycle:
//   R1 Receptionist:     every 5 min during business hours
//   R2 Sales Associate:  every 1 hour
//   R3 Accountant:      daily at 6 PM
//   R4 Marketing Manager: daily at 10 AM
//   R5 Operations Manager: daily at 9 AM
//   R6 Customer Support:  every 15 min during business hours
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db"
import { eventBus, initializeCrossRoleSubscriptions } from "./ai-employee-event-bus"
import { sharedContext } from "./ai-employee-shared-context"
import { initializeResponsiveSubscriptions } from "./ai-employee-responsive"
import {
  scoreNoShowRisk,
  mineCoPurchasePatterns,
  predictReorderTiming,
  forecastCashFlow,
  detectAnomalies,
  trackSentimentTrajectory,
  forecastDemand,
  forecastExpiryAwareReorder,
  detectBottlenecks,
  aggregateComplaintThemes,
  predictCustomerLTV,
} from "./ai-employee-predictive"
import {
  handleBookingCancellation,
  handlePaymentFailure,
  handleStockCritical,
  handleComplaintEscalation,
  handleSentimentDip,
  initializeResponsiveSubscriptions as initResponsive,
} from "./ai-employee-responsive"

// ─── Types ──────────────────────────────────────────────────────────────────

export type ServiceResult<T = unknown> = { success: true; data: T } | { success: false; error: string }

export interface AgentTickResult {
  roleId: string
  roleName: string
  tenantId: string
  actionsExecuted: number
  proposalsCreated: number
  eventsEmitted: number
  errors: string[]
  duration: number
  reasoningTrace: any
}

// ─── Role tick functions ────────────────────────────────────────────────────
// Each function runs one "tick" of a role for a specific tenant.

// ─── R1 Receptionist Tick ───────────────────────────────────────────────────
export async function tickReceptionist(tenantId: string): Promise<AgentTickResult> {
  const start = Date.now()
  let actionsExecuted = 0
  let proposalsCreated = 0
  let eventsEmitted = 0
  const errors: string[] = []
  const reasoningTrace: any = { role: "R1_receptionist", tasks: [] }

  try {
    // Task 1: Score no-show risk for all upcoming appointments (next 48h)
    const now = new Date()
    const future48 = new Date()
    future48.setHours(future48.getHours() + 48)

    const upcoming = await db.salonAppointment.findMany({
      where: {
        tenantId,
        scheduledAt: { gte: now, lte: future48 },
        status: { in: ["booked", "confirmed", "pending_payment"] },
      },
      select: { id: true },
    })

    let highRiskCount = 0
    for (const appt of upcoming) {
      const result = await scoreNoShowRisk(tenantId, appt.id)
      if (result.success) {
        if (result.data.riskLevel === "high") highRiskCount++
        actionsExecuted++
      } else {
        errors.push(`No-show scoring failed for ${appt.id}: ${result.error}`)
      }
    }
    reasoningTrace.tasks.push({
      name: "no_show_scoring",
      appointments: upcoming.length,
      highRisk: highRiskCount,
    })

    // Task 2: Check for cancellations that need waitlist auto-fill
    const recentlyCancelled = await db.salonAppointment.findMany({
      where: {
        tenantId,
        status: "cancelled",
        cancelledAt: { gte: new Date(Date.now() - 10 * 60 * 1000) }, // last 10 min
      },
      select: { id: true },
    })

    for (const appt of recentlyCancelled) {
      await handleBookingCancellation(tenantId, appt.id)
      eventsEmitted++
      actionsExecuted++
    }
    reasoningTrace.tasks.push({
      name: "waitlist_auto_fill",
      cancellationsProcessed: recentlyCancelled.length,
    })

  } catch (e: any) {
    errors.push(e?.message)
  }

  return {
    roleId: "R1_receptionist",
    roleName: "Receptionist",
    tenantId,
    actionsExecuted,
    proposalsCreated,
    eventsEmitted,
    errors,
    duration: Date.now() - start,
    reasoningTrace,
  }
}

// ─── R2 Sales Associate Tick ────────────────────────────────────────────────
export async function tickSalesAssociate(tenantId: string): Promise<AgentTickResult> {
  const start = Date.now()
  let actionsExecuted = 0
  let proposalsCreated = 0
  let eventsEmitted = 0
  const errors: string[] = []
  const reasoningTrace: any = { role: "R2_sales_associate", tasks: [] }

  try {
    // Task 1: Mine co-purchase patterns
    const patternsResult = await mineCoPurchasePatterns(tenantId)
    if (patternsResult.success) {
      const patterns = patternsResult.data
      if (patterns.length > 0) {
        // Create a proposal for the top bundle
        const top = patterns[0]
        await db.aiActionProposal.create({
          data: {
            tenantId,
            roleId: "R2_sales_associate",
            proposalType: "bundle_proposal",
            title: `New bundle suggestion: ${top.proposedBundleName}`,
            description: `Found co-purchase pattern: "${top.itemA}" and "${top.itemB}" bought together ${top.coOccurrenceCount} times (lift ${top.lift}, confidence ${top.confidence}). Propose as a combo package?`,
            actionData: JSON.stringify(top),
            autonomyTier: 2, // approval-gated
            behaviorMode: "predictive",
            priority: "medium",
            reasoningTrace: JSON.stringify({
              dataUsed: `${patterns.length} co-purchase patterns found from transaction history`,
              decision: `Propose "${top.proposedBundleName}" as new combo`,
              rationale: `Lift ${top.lift} means these items are bought together ${top.lift}x more often than chance`,
            }),
          },
        })
        proposalsCreated++
      }
      eventsEmitted++
      actionsExecuted++
    } else {
      errors.push(`Co-purchase mining failed: ${patternsResult.error}`)
    }
    reasoningTrace.tasks.push({ name: "co_purchase_mining", patternsFound: patternsResult.success ? patternsResult.data.length : 0 })

    // Task 2: Predict reorder timing for consumable products
    const reorderResult = await predictReorderTiming(tenantId)
    if (reorderResult.success) {
      const nudges = reorderResult.data.filter(r => r.shouldNudge)
      for (const nudge of nudges) {
        // Create a proposal to nudge the customer
        await db.aiActionProposal.create({
          data: {
            tenantId,
            roleId: "R2_sales_associate",
            proposalType: "reorder_nudge",
            title: `Reorder nudge: ${nudge.productName} for ${nudge.customerName}`,
            description: `${nudge.customerName}'s ${nudge.productName} is estimated to run out in ${nudge.daysUntilRunOut} days (last purchased ${nudge.lastPurchaseDate.toLocaleDateString()}). Send a timely reorder nudge?`,
            actionData: JSON.stringify(nudge),
            autonomyTier: 1, // notify-only (can auto-send)
            behaviorMode: "predictive",
            priority: "medium",
            reasoningTrace: JSON.stringify({
              dataUsed: `Purchase cadence: ${nudge.estimatedUsageDays} days between purchases, last purchase ${nudge.lastPurchaseDate}`,
              decision: `Nudge ${nudge.customerName} about ${nudge.productName}`,
              rationale: `Product estimated to run out in ${nudge.daysUntilRunOut} days — right moment for a nudge`,
            }),
          },
        })
        proposalsCreated++
      }
      actionsExecuted++
    } else {
      errors.push(`Reorder prediction failed: ${reorderResult.error}`)
    }
    reasoningTrace.tasks.push({ name: "reorder_prediction", nudges: reorderResult.success ? reorderResult.data.filter(r => r.shouldNudge).length : 0 })

  } catch (e: any) {
    errors.push(e?.message)
  }

  return {
    roleId: "R2_sales_associate",
    roleName: "Sales Associate",
    tenantId,
    actionsExecuted,
    proposalsCreated,
    eventsEmitted,
    errors,
    duration: Date.now() - start,
    reasoningTrace,
  }
}

// ─── R3 Accountant Tick ────────────────────────────────────────────────────
export async function tickAccountant(tenantId: string): Promise<AgentTickResult> {
  const start = Date.now()
  let actionsExecuted = 0
  let proposalsCreated = 0
  let eventsEmitted = 0
  const errors: string[] = []
  const reasoningTrace: any = { role: "R3_accountant", tasks: [] }

  try {
    // Task 1: Cash flow forecast
    const cfResult = await forecastCashFlow(tenantId)
    if (cfResult.success) {
      const cf = cfResult.data
      if (cf.expectedShortfall && cf.expectedShortfall > 0) {
        await db.aiActionProposal.create({
          data: {
            tenantId,
            roleId: "R3_accountant",
            proposalType: "cashflow_alert",
            title: `⚠️ Cash flow shortfall predicted: ₹${Math.round(cf.expectedShortfall).toLocaleString("en-IN")}`,
            description: `Confirmed revenue for next 90 days is ₹${Math.round(cf.confirmedRevenue90d).toLocaleString("en-IN")} vs historical average of ₹${Math.round(cf.historicalAvg90d).toLocaleString("en-IN")}. Trend: ${cf.trend}. Shortfall estimated at ₹${Math.round(cf.expectedShortfall).toLocaleString("en-IN")} around ${cf.shortfallDate?.toLocaleDateString()}.`,
            actionData: JSON.stringify(cf),
            autonomyTier: 1, // notify-only
            behaviorMode: "predictive",
            priority: "high",
            reasoningTrace: JSON.stringify({
              dataUsed: `Confirmed 90d revenue ₹${cf.confirmedRevenue90d} vs historical ₹${cf.historicalAvg90d}`,
              decision: "Flag shortfall to owner",
              rationale: `Revenue is ${(cf.confirmedRevenue90d / cf.historicalAvg90d * 100).toFixed(0)}% of historical average — below 70% threshold`,
            }),
          },
        })
        proposalsCreated++
      }
      eventsEmitted++
      actionsExecuted++
    } else {
      errors.push(`Cash flow forecast failed: ${cfResult.error}`)
    }
    reasoningTrace.tasks.push({ name: "cashflow_forecast", shortfall: cfResult.success ? cfResult.data.expectedShortfall : null })

    // Task 2: Detect anomalies
    const anomalyResult = await detectAnomalies(tenantId)
    if (anomalyResult.success) {
      for (const anomaly of anomalyResult.data) {
        await db.aiActionProposal.create({
          data: {
            tenantId,
            roleId: "R3_accountant",
            proposalType: "anomaly_flag",
            title: `Anomaly: ${anomaly.type.replace(/_/g, " ")}`,
            description: anomaly.description,
            actionData: JSON.stringify(anomaly),
            autonomyTier: 1, // notify-only (informational)
            behaviorMode: "predictive",
            priority: anomaly.severity === "alert" ? "high" : "medium",
            reasoningTrace: JSON.stringify({
              dataUsed: anomaly.data,
              decision: "Flag for owner review",
              rationale: "Pattern detected that is statistically unusual — 'worth a look', not an accusation",
            }),
          },
        })
        proposalsCreated++
      }
      actionsExecuted++
    } else {
      errors.push(`Anomaly detection failed: ${anomalyResult.error}`)
    }
    reasoningTrace.tasks.push({ name: "anomaly_detection", anomalies: anomalyResult.success ? anomalyResult.data.length : 0 })

  } catch (e: any) {
    errors.push(e?.message)
  }

  return {
    roleId: "R3_accountant",
    roleName: "Accountant",
    tenantId,
    actionsExecuted,
    proposalsCreated,
    eventsEmitted,
    errors,
    duration: Date.now() - start,
    reasoningTrace,
  }
}

// ─── R4 Marketing Manager Tick ─────────────────────────────────────────────
export async function tickMarketingManager(tenantId: string): Promise<AgentTickResult> {
  const start = Date.now()
  let actionsExecuted = 0
  let proposalsCreated = 0
  let eventsEmitted = 0
  const errors: string[] = []
  const reasoningTrace: any = { role: "R4_marketing_manager", tasks: [] }

  try {
    // Task 1: Check sentiment dip → pause marketing if needed
    const sentimentResult = await handleSentimentDip(tenantId)
    if (sentimentResult.success) {
      if (sentimentResult.data.shouldPauseMarketing) {
        await db.aiActionProposal.create({
          data: {
            tenantId,
            roleId: "R4_marketing_manager",
            proposalType: "campaign_pause",
            title: "Pause marketing — sentiment declining",
            description: sentimentResult.data.action,
            actionData: JSON.stringify(sentimentResult.data),
            autonomyTier: 2, // approval-gated
            behaviorMode: "predictive",
            priority: "high",
            reasoningTrace: JSON.stringify({
              dataUsed: `${sentimentResult.data.decliningPct}% of customers showing declining sentiment`,
              decision: "Propose pausing all promotional campaigns",
              rationale: "Vision: 'never blast a cheerful discount during a service-quality dip'",
            }),
          },
        })
        proposalsCreated++
      }
      actionsExecuted++
    } else {
      errors.push(`Sentiment check failed: ${sentimentResult.error}`)
    }
    reasoningTrace.tasks.push({ name: "sentiment_check", shouldPause: sentimentResult.success ? sentimentResult.data.shouldPauseMarketing : false })

    // Task 2: Predict LTV for top customers
    const customers = await db.salonCustomer.findMany({
      where: { tenantId, totalVisits: { gte: 3 } },
      select: { id: true, name: true, lifetimeValue: true },
      orderBy: { lifetimeValue: "desc" },
      take: 10,
    })

    let vipCount = 0
    for (const cust of customers) {
      const ltvResult = await predictCustomerLTV(tenantId, cust.id)
      if (ltvResult.success) {
        if (ltvResult.data.tier === "vip") vipCount++
        actionsExecuted++
      }
    }
    reasoningTrace.tasks.push({ name: "ltv_prediction", customersAnalyzed: customers.length, vipCount })

  } catch (e: any) {
    errors.push(e?.message)
  }

  return {
    roleId: "R4_marketing_manager",
    roleName: "Marketing Manager",
    tenantId,
    actionsExecuted,
    proposalsCreated,
    eventsEmitted,
    errors,
    duration: Date.now() - start,
    reasoningTrace,
  }
}

// ─── R5 Operations Manager Tick ─────────────────────────────────────────────
export async function tickOperationsManager(tenantId: string): Promise<AgentTickResult> {
  const start = Date.now()
  let actionsExecuted = 0
  let proposalsCreated = 0
  let eventsEmitted = 0
  const errors: string[] = []
  const reasoningTrace: any = { role: "R5_operations_manager", tasks: [] }

  try {
    // Task 1: Check stock levels for critical items
    const stockFacts = await sharedContext.getStockLevels(tenantId)
    const criticalItems = stockFacts.filter(s => s.isCritical)

    for (const item of criticalItems) {
      const result = await handleStockCritical(tenantId, item.productId)
      if (result.success) {
        proposalsCreated++
        eventsEmitted++
      } else {
        errors.push(`Stock critical handling failed for ${item.productId}: ${result.error}`)
      }
      actionsExecuted++
    }
    reasoningTrace.tasks.push({ name: "stock_check", criticalItems: criticalItems.length })

    // Task 2: Forecast demand for tomorrow
    const tomorrow = new Date()
    tomorrow.setDate(tomorrow.getDate() + 1)
    const demandResult = await forecastDemand(tenantId, tomorrow)
    if (demandResult.success) {
      if (demandResult.data.spikeHours.length > 0) {
        await db.aiActionProposal.create({
          data: {
            tenantId,
            roleId: "R5_operations_manager",
            proposalType: "staffing_suggestion",
            title: `Demand spike tomorrow at ${demandResult.data.spikeHours.map((h: number) => `${h}:00`).join(", ")}`,
            description: demandResult.data.recommendation,
            actionData: JSON.stringify(demandResult.data),
            autonomyTier: 1, // notify-only
            behaviorMode: "predictive",
            priority: "medium",
            reasoningTrace: JSON.stringify({
              dataUsed: `Historical booking data for ${tomorrow.getDay()} weekday`,
              decision: "Suggest adding staff for spike hours",
              rationale: `Expected bookings at spike hours are 50%+ above average`,
            }),
          },
        })
        proposalsCreated++
      }
      actionsExecuted++
    } else {
      errors.push(`Demand forecast failed: ${demandResult.error}`)
    }
    reasoningTrace.tasks.push({ name: "demand_forecast", spikeHours: demandResult.success ? demandResult.data.spikeHours.length : 0 })

    // Task 3: Expiry-aware reorder check
    const reorderResult = await forecastExpiryAwareReorder(tenantId)
    if (reorderResult.success) {
      for (const reorder of reorderResult.data) {
        await db.aiActionProposal.create({
          data: {
            tenantId,
            roleId: "R5_operations_manager",
            proposalType: "reorder",
            title: `Reorder: ${reorder.productName} (${reorder.recommendedOrderQty} units)`,
            description: `Current stock: ${reorder.currentStock} (reorder point: ${reorder.reorderPoint}). Recommended order: ${reorder.recommendedOrderQty} units${reorder.reasonForReduction ? ` (reduced from ${reorder.standardReorderQty} — ${reorder.reasonForReduction})` : ""}. Usage rate: ${reorder.usageRatePerWeek}/week.`,
            actionData: JSON.stringify(reorder),
            autonomyTier: 2, // approval-gated
            behaviorMode: "predictive",
            priority: reorder.currentStock <= 0 ? "urgent" : "high",
            reasoningTrace: JSON.stringify({
              dataUsed: `Stock ${reorder.currentStock} vs reorder point ${reorder.reorderPoint}, usage ${reorder.usageRatePerWeek}/week${reorder.shelfLifeDays ? `, shelf life ${reorder.shelfLifeDays} days` : ""}`,
              decision: `Order ${reorder.recommendedOrderQty} units`,
              rationale: reorder.reasonForReduction || "Standard reorder point reached",
            }),
          },
        })
        proposalsCreated++
      }
      actionsExecuted++
    } else {
      errors.push(`Expiry-aware reorder failed: ${reorderResult.error}`)
    }
    reasoningTrace.tasks.push({ name: "expiry_aware_reorder", reorders: reorderResult.success ? reorderResult.data.length : 0 })

    // Task 4: Detect bottlenecks
    const bottleneckResult = await detectBottlenecks(tenantId)
    if (bottleneckResult.success) {
      if (bottleneckResult.data.bottlenecks.length > 0) {
        await db.aiActionProposal.create({
          data: {
            tenantId,
            roleId: "R5_operations_manager",
            proposalType: "bottleneck_flag",
            title: `Bottleneck: ${bottleneckResult.data.bottlenecks[0].hour}:00 hour`,
            description: bottleneckResult.data.recommendation,
            actionData: JSON.stringify(bottleneckResult.data),
            autonomyTier: 1, // notify-only
            behaviorMode: "predictive",
            priority: "medium",
            reasoningTrace: JSON.stringify({
              dataUsed: `${bottleneckResult.data.bottlenecks.length} bottleneck hours detected from appointment history`,
              decision: "Flag to owner for process review",
              rationale: "Recurring overrun at specific hours indicates a process issue",
            }),
          },
        })
        proposalsCreated++
      }
      actionsExecuted++
    } else {
      errors.push(`Bottleneck detection failed: ${bottleneckResult.error}`)
    }
    reasoningTrace.tasks.push({ name: "bottleneck_detection", bottlenecks: bottleneckResult.success ? bottleneckResult.data.bottlenecks.length : 0 })

  } catch (e: any) {
    errors.push(e?.message)
  }

  return {
    roleId: "R5_operations_manager",
    roleName: "Operations Manager",
    tenantId,
    actionsExecuted,
    proposalsCreated,
    eventsEmitted,
    errors,
    duration: Date.now() - start,
    reasoningTrace,
  }
}

// ─── R6 Customer Support Tick ──────────────────────────────────────────────
export async function tickCustomerSupport(tenantId: string): Promise<AgentTickResult> {
  const start = Date.now()
  let actionsExecuted = 0
  let proposalsCreated = 0
  let eventsEmitted = 0
  const errors: string[] = []
  const reasoningTrace: any = { role: "R6_customer_support", tasks: [] }

  try {
    // Task 1: Track sentiment trajectory
    const sentimentResult = await trackSentimentTrajectory(tenantId)
    if (sentimentResult.success) {
      const declining = sentimentResult.data.declining
      for (const cust of declining) {
        await db.aiActionProposal.create({
          data: {
            tenantId,
            roleId: "R6_customer_support",
            proposalType: "sentiment_checkin",
            title: `Sentiment declining: ${cust.customerName || cust.customerId}`,
            description: `Customer sentiment trajectory: ${cust.sentimentTrajectory.join(" → ")}. ${cust.complaintCount} complaints. Consider a proactive, non-transactional check-in.`,
            actionData: JSON.stringify(cust),
            autonomyTier: 1, // notify-only (can auto-send a check-in)
            behaviorMode: "predictive",
            priority: "medium",
            reasoningTrace: JSON.stringify({
              dataUsed: `Sentiment trajectory: ${cust.sentimentTrajectory.join(" → ")}`,
              decision: "Propose a gentle check-in before a formal complaint is filed",
              rationale: "Vision: 'catch the slow decline before it becomes a blow-up'",
            }),
          },
        })
        proposalsCreated++
      }
      actionsExecuted++
    } else {
      errors.push(`Sentiment tracking failed: ${sentimentResult.error}`)
    }
    reasoningTrace.tasks.push({ name: "sentiment_trajectory", decliningCustomers: sentimentResult.success ? sentimentResult.data.declining.length : 0 })

    // Task 2: Aggregate complaint themes
    const themesResult = await aggregateComplaintThemes(tenantId)
    if (themesResult.success) {
      if (themesResult.data.themes.length > 0) {
        const topTheme = themesResult.data.themes[0]
        await db.aiActionProposal.create({
          data: {
            tenantId,
            roleId: "R6_customer_support",
            proposalType: "complaint_cluster",
            title: `Complaint cluster: "${topTheme.theme}" (${topTheme.count} mentions)`,
            description: `${topTheme.count} customers mentioned "${topTheme.theme}" in recent feedback (avg rating ${topTheme.avgRating}). ${themesResult.data.recommendation}`,
            actionData: JSON.stringify(themesResult.data),
            autonomyTier: 1, // notify-only — forwarded to Operations Manager
            behaviorMode: "predictive",
            priority: "high",
            reasoningTrace: JSON.stringify({
              dataUsed: `${themesResult.data.total} negative feedback entries, ${themesResult.data.themes.length} themes identified`,
              decision: "Forward complaint cluster to Operations Manager",
              rationale: "Vision: 'hand that cluster to the Operations agent so it becomes an actual fix'",
            }),
          },
        })
        proposalsCreated++
      }
      actionsExecuted++
    } else {
      errors.push(`Complaint aggregation failed: ${themesResult.error}`)
    }
    reasoningTrace.tasks.push({ name: "complaint_themes", themes: themesResult.success ? themesResult.data.themes.length : 0 })

  } catch (e: any) {
    errors.push(e?.message)
  }

  return {
    roleId: "R6_customer_support",
    roleName: "Customer Support",
    tenantId,
    actionsExecuted,
    proposalsCreated,
    eventsEmitted,
    errors,
    duration: Date.now() - start,
    reasoningTrace,
  }
}

// ─── Master tick dispatcher ─────────────────────────────────────────────────
// Runs the appropriate tick function for a given role + tenant.

export async function runAgentTick(
  tenantId: string,
  roleId: string,
): Promise<AgentTickResult> {
  switch (roleId) {
    case "R1_receptionist":
      return tickReceptionist(tenantId)
    case "R2_sales_associate":
      return tickSalesAssociate(tenantId)
    case "R3_accountant":
      return tickAccountant(tenantId)
    case "R4_marketing_manager":
      return tickMarketingManager(tenantId)
    case "R5_operations_manager":
      return tickOperationsManager(tenantId)
    case "R6_customer_support":
      return tickCustomerSupport(tenantId)
    default:
      return {
        roleId,
        roleName: "Unknown",
        tenantId,
        actionsExecuted: 0,
        proposalsCreated: 0,
        eventsEmitted: 0,
        errors: [`Unknown role: ${roleId}`],
        duration: 0,
        reasoningTrace: {},
      }
  }
}

// ─── Run all active roles for a tenant ──────────────────────────────────────
export async function runAllActiveRoles(tenantId: string): Promise<AgentTickResult[]> {
  const activeRoles = await db.aiEmployeeRoleConfig.findMany({
    where: { tenantId, isActive: true },
    select: { roleId: true },
  })

  const results: AgentTickResult[] = []
  for (const role of activeRoles) {
    const result = await runAgentTick(tenantId, role.roleId)
    results.push(result)

    // Log the tick result to AiActionLog
    try {
      await db.aiActionLog.create({
        data: {
          tenantId,
          roleId: role.roleId,
          actionType: "agent_tick",
          behaviorMode: "automated",
          authorityTier: "autonomous",
          reasoningTrace: JSON.stringify(result.reasoningTrace),
          result: `Tick completed: ${result.actionsExecuted} actions, ${result.proposalsCreated} proposals, ${result.eventsEmitted} events, ${result.errors.length} errors`,
          duration: result.duration,
        },
      })
    } catch (e) {
      console.error("[agent-loop] log failed:", e)
    }
  }

  return results
}
