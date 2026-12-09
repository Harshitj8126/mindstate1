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
// Phase F3: use the shared Copilot loop for AI Employee ticks
import { runEmployeeTick } from "./ai-employee/employee-loop"

// ─── Role schedules ────────────────────────────────────────────────────────

export interface RoleSchedule {
  roleId: string
  roleName: string
  cronPattern: string
  description: string
}

export const ROLE_SCHEDULES: RoleSchedule[] = [
  {
    roleId: "R1",
    roleName: "Receptionist",
    cronPattern: "*/5 9-21 * * *", // every 5 min during 9 AM - 9 PM
    description: "Every 5 minutes during business hours — no-show scoring, waitlist auto-fill, reminders",
  },
  {
    roleId: "R2",
    roleName: "Salesperson",
    cronPattern: "0 * * * *", // hourly
    description: "Hourly — co-purchase pattern mining, reorder timing prediction",
  },
  {
    roleId: "R3",
    roleName: "Customer Service",
    cronPattern: "0 18 * * *", // daily at 6 PM
    description: "Daily at 6 PM — cash flow forecast, anomaly detection, complaint triage",
  },
  {
    roleId: "R4",
    roleName: "Inventory Manager",
    cronPattern: "0 10 * * *", // daily at 10 AM
    description: "Daily at 10 AM — stock alerts, reorder suggestions, expiry tracking",
  },
  {
    roleId: "R5",
    roleName: "Marketer",
    cronPattern: "0 9 * * *", // daily at 9 AM
    description: "Daily at 9 AM — festival campaigns, broadcast copy, audience segmentation",
  },
  {
    roleId: "R6",
    roleName: "Back-Office Assistant",
    cronPattern: "*/15 9-21 * * *", // every 15 min during business hours
    description: "Every 15 minutes during business hours — sentiment trajectory, complaint themes, daily reports",
  },
  {
    roleId: "R7",
    roleName: "Personal Assistant",
    cronPattern: "0 9 * * *", // daily at 9 AM
    description: "Daily at 9 AM — LLM daily briefing, pending actions, push notification",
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

  // ─── Phase C: Run proactive AI detectors ────────────────────────────────
  // The detectors run for ALL active tenants (not just those with AI Employee
  // roles enabled) because inquiry spikes + win-back candidates can happen
  // for any business on ASSET.
  try {
    const { detectInquirySpikes, detectUnderperformingPromos, detectWinbackCandidates } = await import("./ai-employee-asset-detectors")
    // detectInquirySpikes: hourly at minute 5
    if (now.getMinutes() >= 5 && now.getMinutes() < 10) {
      console.log("[scheduler] Running detectInquirySpikes...")
      await detectInquirySpikes().catch((e: any) => console.error("[scheduler] detectInquirySpikes failed:", e?.message))
    }
    // detectUnderperformingPromos: every 6h (at hours 0, 6, 12, 18)
    if (now.getHours() % 6 === 0 && now.getMinutes() < 5) {
      console.log("[scheduler] Running detectUnderperformingPromos...")
      await detectUnderperformingPromos().catch((e: any) => console.error("[scheduler] detectUnderperformingPromos failed:", e?.message))
    }
    // detectWinbackCandidates: daily at 8 AM
    if (now.getHours() === 8 && now.getMinutes() < 5) {
      console.log("[scheduler] Running detectWinbackCandidates...")
      await detectWinbackCandidates().catch((e: any) => console.error("[scheduler] detectWinbackCandidates failed:", e?.message))
    }
  } catch (e: any) {
    console.error("[scheduler] Phase C detectors failed to load:", e?.message)
  }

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
        // Phase F3: try the Copilot loop first, fall back to the old tick
        let result: AgentTickResult
        try {
          const employeeResult = await runEmployeeTick(tenant.id, role.roleId)
          if (employeeResult.fallbackUsed || !employeeResult.copilotResult) {
            // Copilot loop failed — use the old tick
            result = await runAgentTick(tenant.id, role.roleId)
          } else {
            // Copilot loop succeeded — convert to AgentTickResult format
            result = {
              roleId: role.roleId,
              roleName: schedule.roleName,
              tenantId: tenant.id,
              actionsExecuted: employeeResult.actionsExecuted,
              proposalsCreated: employeeResult.proposalsCreated,
              eventsEmitted: 0,
              errors: employeeResult.errors,
              duration: employeeResult.duration,
              reasoningTrace: employeeResult.reasoningTrace,
            }
          }
        } catch {
          // Copilot loop threw — use the old tick
          result = await runAgentTick(tenant.id, role.roleId)
        }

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
  try {
    const employeeResult = await runEmployeeTick(tenantId, roleId)
    if (!employeeResult.fallbackUsed && employeeResult.copilotResult) {
      return {
        roleId,
        roleName: ROLE_SCHEDULES.find((s) => s.roleId === roleId)?.roleName || roleId,
        tenantId,
        actionsExecuted: employeeResult.actionsExecuted,
        proposalsCreated: employeeResult.proposalsCreated,
        eventsEmitted: 0,
        errors: employeeResult.errors,
        duration: employeeResult.duration,
        reasoningTrace: employeeResult.reasoningTrace,
      }
    }
  } catch {
    // Fall back to legacy tick if Copilot tick throws
  }
  return runAgentTick(tenantId, roleId)
}
