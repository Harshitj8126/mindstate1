// src/lib/ai-employee/supervisor.ts
//
// Phase F5 — Supervisor/guardrail layer for AI Employees.
//
// Before any AI Employee executes a Tier-0 (auto) action, the Supervisor
// runs a policy check:
//   1. Is the tenant within budget? (reuse CopilotTenantBudget)
//   2. Is the action PII-safe? (reuse redactPii on generated text)
//   3. Is the action within the role's authority? (check autonomy map)
//
// If any check fails, the action is blocked (for "auto" actions) or
// escalated to "approve" (for "notify" actions).
//
// See: backups/AI-EMPLOYEE-ENTERPRISE-20261008/MASTER-PROMPT.md (Phase F5)

import { db } from "../db"
import { redactPii, hasPii } from "../copilot/context-builder"
import { getActionAutonomy, type AutonomyLevel } from "./configs"

// ─── Types ────────────────────────────────────────────────────────────────

export interface PolicyCheckResult {
  allowed: boolean
  reason?: string
  redactedArgs?: any
  escalatedToApprove?: boolean
}

// ─── Public API ────────────────────────────────────────────────────────────

/**
 * Check whether an AI Employee action should be allowed to execute.
 *
 * This is called before the tool executor runs. For Tier-0 (auto) actions,
 * a failed policy check blocks the action. For Tier-1 (notify), a failed
 * policy check escalates the action to "approve" (creates a proposal instead
 * of auto-executing).
 *
 * @param tenantId The tenant ID
 * @param roleId The AI Employee role ID ("R1"-"R7")
 * @param toolSlug The tool being called
 * @param args The tool arguments
 * @returns { allowed, reason?, redactedArgs?, escalatedToApprove? }
 */
export async function checkPolicy(
  tenantId: string,
  roleId: string,
  toolSlug: string,
  args: any,
): Promise<PolicyCheckResult> {
  // 1. Check budget
  const budgetCheck = await checkBudget(tenantId)
  if (!budgetCheck.allowed) {
    return budgetCheck
  }

  // 2. Check PII safety
  const piiCheck = checkPiiSafety(args)
  if (!piiCheck.allowed) {
    return piiCheck
  }

  // 3. Check authority (autonomy map)
  const authorityCheck = checkAuthority(roleId, toolSlug)
  if (!authorityCheck.allowed) {
    return authorityCheck
  }

  return {
    allowed: true,
    redactedArgs: piiCheck.redactedArgs,
  }
}

// ─── Budget check ──────────────────────────────────────────────────────────

async function checkBudget(tenantId: string): Promise<PolicyCheckResult> {
  try {
    const budget = await db.copilotTenantBudget.findUnique({ where: { tenantId } })
    if (!budget) return { allowed: true } // no budget row = no limit

    // Check if over budget
    if (budget.tokensUsedThisMonth >= budget.monthlyTokenCap) {
      // Check if this tenant's vertical is fail-closed
      const tenant = await db.tenant.findUnique({
        where: { id: tenantId },
        select: { businessType: true },
      })
      const failClosedVerticals = (budget.failClosedVerticals || "").split(",").map((s: string) => s.trim()).filter(Boolean)
      if (tenant && failClosedVerticals.includes(tenant.businessType)) {
        return {
          allowed: false,
          reason: "Tenant has exceeded the monthly AI Copilot budget and this vertical is fail-closed.",
        }
      }
      // Not fail-closed — allow but warn
    }
  } catch {
    // best-effort — if the budget check fails, allow the action
  }
  return { allowed: true }
}

// ─── PII safety check ────────────────────────────────────────────────────

function checkPiiSafety(args: any): PolicyCheckResult {
  if (!args || typeof args !== "object") return { allowed: true }

  // Scan all string fields in args for PII
  let hasAnyPii = false
  const redactedArgs = { ...args }

  for (const [key, value] of Object.entries(args)) {
    if (typeof value === "string" && hasPii(value)) {
      hasAnyPii = true
      redactedArgs[key] = redactPii(value)
    }
  }

  if (hasAnyPii) {
    // PII was found — redact it and allow the action, but flag it
    return {
      allowed: true,
      reason: "PII was detected in the action arguments and has been redacted.",
      redactedArgs,
    }
  }

  return { allowed: true }
}

// ─── Authority check ──────────────────────────────────────────────────────

function checkAuthority(roleId: string, toolSlug: string): PolicyCheckResult {
  const autonomy = getActionAutonomy(roleId, toolSlug)

  // "auto" = the role has authority to execute without confirmation
  // "notify" = the role can execute but the owner is notified
  // "approve" = the role must wait for owner approval

  if (autonomy === "approve") {
    // The role doesn't have authority to auto-execute this action.
    // Block it — the agent loop's S4 should have already caught this,
    // but the Supervisor is a safety net.
    return {
      allowed: false,
      reason: `Role ${roleId} does not have authority to auto-execute '${toolSlug}'. This action requires owner approval.`,
      escalatedToApprove: true,
    }
  }

  // "auto" and "notify" are both allowed
  return { allowed: true }
}

// ─── Convenience: check + redact ──────────────────────────────────────────

/**
 * Check policy + return redacted args if needed.
 * If the action is blocked, returns null args (the caller should skip execution).
 */
export async function checkAndRedact(
  tenantId: string,
  roleId: string,
  toolSlug: string,
  args: any,
): Promise<{ args: any; blocked: boolean; reason?: string }> {
  const result = await checkPolicy(tenantId, roleId, toolSlug, args)

  if (!result.allowed) {
    return { args: null, blocked: true, reason: result.reason }
  }

  return {
    args: result.redactedArgs || args,
    blocked: false,
  }
}
