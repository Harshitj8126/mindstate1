// ─────────────────────────────────────────────────────────────────────────────
// ai-employee-scheduler.ts — Cron-based scheduling for the 6 AI Employees.
// ─────────────────────────────────────────────────────────────────────────────
// Each role has a configurable schedule. This module provides:
//   1. Role schedule definitions (when each role runs)
//   2. A cron endpoint handler that runs all due roles
//   3. Per-tenant role enable/disable
//
// Schedule (default):
//   R1 Receptionist:     every 5 min during business hours (9-21)
//   R2 Sales Associate:  hourly
//   R3 Accountant:       daily at 18:00 (6 PM)
//   R4 Marketing Manager: daily at 10:00 (10 AM)
//   R5 Operations Manager: daily at 09:00 (9 AM)
//   R6 Customer Support:  every 15 min during business hours (9-21)
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db"
import { runAgentTick, type AgentTickResult } from "./ai-employee-agent-loop"

// ─── Role schedules ────────────────────────────────────────────────────────

export interface RoleSchedule {
  roleId: string
  roleName: string
  cronPattern: string
  description: string
}

export const ROLE_SCHEDULES: RoleSchedule[] = [
  {
    roleId: "R1_receptionist",
    roleName: "Receptionist",
    cronPattern: "*/5 9-21 * * *", // every 5 min during 9 AM - 9 PM
    description: "Every 5 minutes during business hours — no-show scoring, waitlist auto-fill, reminders",
  },
  {
    roleId: "R2_sales_associate",
    roleName: "Sales Associate",
    cronPattern: "0 * * * *", // hourly
    description: "Hourly — co-purchase pattern mining, reorder timing prediction",
  },
  {
    roleId: "R3_accountant",
    roleName: "Accountant",
    cronPattern: "0 18 * * *", // daily at 6 PM
    description: "Daily at 6 PM — cash flow forecast, anomaly detection, reconciliation check",
  },
  {
    roleId: "R4_marketing_manager",
    roleName: "Marketing Manager",
    cronPattern: "0 10 * * *", // daily at 10 AM
    description: "Daily at 10 AM — sentiment check, LTV prediction, campaign scheduling",
  },
  {
    roleId: "R5_operations_manager",
    roleName: "Operations Manager",
    cronPattern: "0 9 * * *", // daily at 9 AM
    description: "Daily at 9 AM — stock check, demand forecast, expiry-aware reorder, bottleneck detection",
  },
  {
    roleId: "R6_customer_support",
    roleName: "Customer Support",
    cronPattern: "*/15 9-21 * * *", // every 15 min during business hours
    description: "Every 15 minutes during business hours — sentiment trajectory, complaint theme aggregation",
  },
]

// ─── Determine which roles should run now ──────────────────────────────────

function shouldRunNow(schedule: RoleSchedule, now: Date = new Date()): boolean {
  // Parse simplified cron: */N H1-H2 * * *  or  0 H * * *
  const parts = schedule.cronPattern.split(" ")
  const minutePart = parts[0]
  const hourPart = parts[1]
  const currentMinute = now.getMinutes()
  const currentHour = now.getHours()

  // Check minute
  if (minutePart.startsWith("*/")) {
    const interval = parseInt(minutePart.slice(2))
    if (currentMinute % interval !== 0) return false
  } else if (minutePart === "0") {
    if (currentMinute !== 0) return false
  } else {
    // Specific minute — not supported in this simplified parser
    return false
  }

  // Check hour
  if (hourPart.includes("-")) {
    const [start, end] = hourPart.split("-").map(Number)
    if (currentHour < start || currentHour > end) return false
  } else if (hourPart === "*") {
    // Any hour
  } else {
    if (currentHour !== parseInt(hourPart)) return false
  }

  return true
}

// ─── Run all due roles for all active salon tenants ─────────────────────────

export async function runScheduledTicks(): Promise<{
  tenantsProcessed: number
  rolesRun: number
  totalActions: number
  totalProposals: number
  totalErrors: string[]
  results: AgentTickResult[]
}> {
  const now = new Date()
  const dueSchedules = ROLE_SCHEDULES.filter(s => shouldRunNow(s, now))

  if (dueSchedules.length === 0) {
    return {
      tenantsProcessed: 0,
      rolesRun: 0,
      totalActions: 0,
      totalProposals: 0,
      totalErrors: [],
      results: [],
    }
  }

  // Get all active tenants with AI Employee roles enabled
  const tenants = await db.tenant.findMany({
    where: {
      status: "active",
      aiRoleConfigs: { some: { isActive: true } },
    },
    select: { id: true, name: true, businessType: true },
  })

  const allResults: AgentTickResult[] = []
  const allErrors: string[] = []
  let totalActions = 0
  let totalProposals = 0

  for (const tenant of tenants) {
    // Get active roles for this tenant
    const activeRoles = await db.aiEmployeeRoleConfig.findMany({
      where: { tenantId: tenant.id, isActive: true },
      select: { roleId: true },
    })

    for (const role of activeRoles) {
      const schedule = dueSchedules.find(s => s.roleId === role.roleId)
      if (!schedule) continue

      try {
        const result = await runAgentTick(tenant.id, role.roleId)
        allResults.push(result)
        totalActions += result.actionsExecuted
        totalProposals += result.proposalsCreated
        allErrors.push(...result.errors)

        // Log the tick
        try {
          await db.aiActionLog.create({
            data: {
              tenantId: tenant.id,
              roleId: role.roleId,
              actionType: "scheduled_tick",
              behaviorMode: "automated",
              authorityTier: "autonomous",
              reasoningTrace: JSON.stringify(result.reasoningTrace),
              result: `${result.roleName} tick: ${result.actionsExecuted} actions, ${result.proposalsCreated} proposals`,
              duration: result.duration,
            },
          })
        } catch (e) {
          // FK constraint may fail for non-salon tenants — that's OK
        }
      } catch (e: any) {
        allErrors.push(`${tenant.name}/${role.roleId}: ${e?.message}`)
      }
    }
  }

  return {
    tenantsProcessed: tenants.length,
    rolesRun: allResults.length,
    totalActions,
    totalProposals,
    totalErrors: allErrors,
    results: allResults,
  }
}

// ─── Run a specific role for a specific tenant (manual trigger) ─────────────

export async function runRoleForTenant(
  tenantId: string,
  roleId: string,
): Promise<AgentTickResult> {
  return runAgentTick(tenantId, roleId)
}
