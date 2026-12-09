// src/lib/ai-employee/employee-loop.ts
//
// Phase F3 — Shared AI Employee tick runner.
//
// This module replaces the bespoke tick functions (tickReceptionist,
// tickSalesAssociate, etc.) with a single `runEmployeeTick` that:
//   1. Loads the AiEmployeeConfig for the role
//   2. Builds a role-specific command
//   3. Calls the Copilot's `runAgentLoop()` with:
//      - toolsSubset: the role's tool subset
//      - autonomyPolicy: the role's per-action autonomy map
//      - rolePersona: the role's system prompt persona
//   4. The Copilot's Plan→Act→Verify loop runs with the subset of tools
//   5. Proposals go to AiActionProposal (backward compatible)
//   6. Tool calls logged to CopilotAgentTurn (same as the Copilot)
//   7. Durable facts stored in CopilotTenantSkillMemory (same as the Copilot)
//   8. Logs to AiActionLog with roleId + cost
//
// The old tick functions are kept as a fallback — if the Copilot loop fails
// (e.g. LLM unavailable), the old tick function runs instead.
//
// See: backups/AI-EMPLOYEE-ENTERPRISE-20261008/MASTER-PROMPT.md (Phase F3)

import { db } from "../db"
import { runAgentLoop, type AgentLoopResult } from "../copilot/agent-loop"
import {
  getEmployeeConfig,
  getEmployeeToolsSubset,
  getEmployeeCommand,
  getEmployeePersona,
  type AiEmployeeConfig,
} from "./configs"

// ─── Types ────────────────────────────────────────────────────────────────

export interface EmployeeTickResult {
  roleId: string
  roleName: string
  tenantId: string
  copilotResult: AgentLoopResult | null
  fallbackUsed: boolean
  proposalsCreated: number
  actionsExecuted: number
  errors: string[]
  duration: number
  reasoningTrace: any
}

// ─── Public API ────────────────────────────────────────────────────────────

/**
 * Run an AI Employee tick via the shared Copilot loop.
 *
 * This replaces the bespoke tick functions. The Copilot's Plan→Act→Verify
 * loop runs with the role's tools subset + persona + autonomy policy.
 *
 * If the Copilot loop fails (e.g. LLM unavailable), falls back to the old
 * tick function (from ai-employee-agent-loop.ts).
 *
 * @param tenantId The tenant ID
 * @param roleId The role ID ("R1" through "R7" or "R1_receptionist" style)
 * @param customCommand Optional custom command (overrides the config's commandTemplate)
 * @returns The tick result
 */
export async function runEmployeeTick(
  tenantId: string,
  roleId: string,
  customCommand?: string,
): Promise<EmployeeTickResult> {
  const start = Date.now()
  const config = getEmployeeConfig(roleId)

  if (!config) {
    return {
      roleId,
      roleName: "Unknown",
      tenantId,
      copilotResult: null,
      fallbackUsed: false,
      proposalsCreated: 0,
      actionsExecuted: 0,
      errors: [`Unknown role: ${roleId}`],
      duration: Date.now() - start,
      reasoningTrace: {},
    }
  }

  // Get the tenant info
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { name: true, businessType: true },
  })

  if (!tenant) {
    return {
      roleId: config.roleId,
      roleName: config.roleName,
      tenantId,
      copilotResult: null,
      fallbackUsed: false,
      proposalsCreated: 0,
      actionsExecuted: 0,
      errors: ["Tenant not found"],
      duration: Date.now() - start,
      reasoningTrace: {},
    }
  }

  // Build the command
  const command = customCommand || getEmployeeCommand(config.roleId)

  // Get the tools subset + persona + autonomy
  const toolsSubset = getEmployeeToolsSubset(config.roleId)
  const rolePersona = getEmployeePersona(config.roleId, tenant.name)
  const autonomyPolicy = config.autonomy

  // Phase F5: Build learning feedback (approval rate + rejected proposal feedback)
  let learningFeedbackText = ""
  try {
    const { buildLearningFeedback } = await import("./learning-loop")
    const feedback = await buildLearningFeedback(tenantId, config.roleId)
    if (feedback.feedbackText) {
      learningFeedbackText = feedback.feedbackText
    }
  } catch {
    // best-effort
  }

  // Phase F5: Append learning feedback to the persona
  const fullPersona = learningFeedbackText
    ? `${rolePersona}\n\n${learningFeedbackText}`
    : rolePersona

  let copilotResult: AgentLoopResult | null = null
  let fallbackUsed = false
  const errors: string[] = []

  // ─── Try the Copilot loop first ────────────────────────────────────────
  try {
    copilotResult = await runAgentLoop({
      tenantId,
      userId: `ai-employee-${config.roleId}`,
      userRole: "owner", // AI Employees act with owner authority (the autonomyPolicy gates them)
      command: command.replace("{businessName}", tenant.name),
      toolsSubset,
      autonomyPolicy,
      rolePersona: fullPersona,
    })
  } catch (err: any) {
    errors.push(`Copilot loop failed: ${err?.message}`)
    fallbackUsed = true
  }

  // ─── Fallback to the old tick function if the Copilot loop failed ──────
  if (fallbackUsed || !copilotResult) {
    try {
      const { runAgentTick } = await import("../ai-employee-agent-loop")
      const fallbackResult = await runAgentTick(tenantId, config.roleId)

      // Log the fallback to AiActionLog
      try {
        await db.aiActionLog.create({
          data: {
            tenantId,
            roleId: config.roleId,
            actionType: "employee_tick_fallback",
            behaviorMode: "automated",
            authorityTier: "autonomous",
            reasoningTrace: JSON.stringify({
              reason: "Copilot loop failed, fell back to old tick function",
              fallbackResult,
            }),
            result: `${config.roleName} fallback tick: ${fallbackResult.actionsExecuted} actions, ${fallbackResult.proposalsCreated} proposals`,
            duration: Date.now() - start,
          },
        })
      } catch {
        // best-effort
      }

      return {
        roleId: config.roleId,
        roleName: config.roleName,
        tenantId,
        copilotResult: null,
        fallbackUsed: true,
        proposalsCreated: fallbackResult.proposalsCreated,
        actionsExecuted: fallbackResult.actionsExecuted,
        errors: [...errors, ...fallbackResult.errors],
        duration: Date.now() - start,
        reasoningTrace: fallbackResult.reasoningTrace,
      }
    } catch (fallbackErr: any) {
      errors.push(`Fallback tick also failed: ${fallbackErr?.message}`)
      return {
        roleId: config.roleId,
        roleName: config.roleName,
        tenantId,
        copilotResult: null,
        fallbackUsed: true,
        proposalsCreated: 0,
        actionsExecuted: 0,
        errors,
        duration: Date.now() - start,
        reasoningTrace: { error: "Both Copilot loop and fallback failed" },
      }
    }
  }

  // ─── Log to AiActionLog ─────────────────────────────────────────────────
  try {
    await db.aiActionLog.create({
      data: {
        tenantId,
        roleId: config.roleId,
        actionType: "employee_tick",
        behaviorMode: "automated",
        authorityTier: "autonomous",
        reasoningTrace: JSON.stringify({
          copilotIntent: copilotResult?.intent,
          copilotTermination: copilotResult?.terminationReason,
          toolsUsed: copilotResult?.stepsExecuted.map((s) => s.toolSlug),
        }),
        result: `${config.roleName} tick via Copilot loop: ${copilotResult?.toolCallsMade || 0} tool calls, ${copilotResult?.iterations || 0} iterations, ${copilotResult?.completed ? "completed" : "incomplete"}`,
        duration: Date.now() - start,
      },
    })
  } catch {
    // best-effort
  }

  // ─── R1 Phase 4: Process any pending proposals created by this tick ──────
  // Auto-execute (autonomyTier=0), notify owner (autonomyTier=1), or request
  // approval via WhatsApp (autonomyTier=2). This is the fix for "AI Employees
  // are static" — proposals now actually get executed or surfaced.
  let tickProposalResult: { executed: number; notified: number; approvalRequested: number; errors: string[] } | null = null
  try {
    const proposalsCreated = await db.aiActionProposal.findMany({
      where: { tenantId, roleId: config.roleId, status: "pending", createdAt: { gte: new Date(Date.now() - 60 * 1000) } },
      take: 20,
    })
    if (proposalsCreated.length > 0) {
      const { processTickProposals } = await import("../r1-receptionist/proactive-tick-executor")
      tickProposalResult = await processTickProposals({ tenantId, roleId: config.roleId, proposals: proposalsCreated })
      console.log(`[employee-tick] R1 proposals processed:`, tickProposalResult)
    }
  } catch (e: any) {
    console.warn(`[employee-tick] processTickProposals failed:`, e?.message || e)
  }

  return {
    roleId: config.roleId,
    roleName: config.roleName,
    tenantId,
    copilotResult,
    fallbackUsed: false,
    proposalsCreated: copilotResult?.stepsExecuted?.length || 0,
    actionsExecuted: copilotResult?.toolCallsMade || 0,
    errors: copilotResult?.response ? [] : ["No response from Copilot loop"],
    duration: Date.now() - start,
    reasoningTrace: {
      intent: copilotResult?.intent,
      terminationReason: copilotResult?.terminationReason,
      iterations: copilotResult?.iterations,
      steps: copilotResult?.stepsExecuted,
    },
  }
}

/**
 * Run all active AI Employee ticks for a tenant via the Copilot loop.
 * Used by the scheduler.
 */
export async function runAllEmployeeTicks(tenantId: string): Promise<EmployeeTickResult[]> {
  const activeRoles = await db.aiEmployeeRoleConfig.findMany({
    where: { tenantId, isActive: true },
    select: { roleId: true },
  })

  const results: EmployeeTickResult[] = []
  for (const role of activeRoles) {
    const result = await runEmployeeTick(tenantId, role.roleId)
    results.push(result)
  }

  return results
}
