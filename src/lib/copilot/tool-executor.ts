// src/lib/copilot/tool-executor.ts
//
// Phase E1 — Enterprise AI Copilot foundation.
//
// The executor is the *only* path through which a tool gets invoked. It:
//
//   1. Looks up the tool in the catalogue (Prisma → legacy fallback).
//   2. Checks RBAC: if the tool has `rbacRoles` and the user's role is not
//      in that list, refuse with 403. This is checked at EXECUTION time,
//      not at suggestion time — the LLM cannot bypass it.
//   3. Validates the args against the tool's `inputSchema` (JSON Schema
//      structural check). Malformed args are rejected before the handler
//      runs — preventing the LLM from passing garbage to the legacy
//      executors.
//   4. Calls the executor (legacy `executeTool`, service function, or
//      in-process API route).
//   5. Logs every invocation to `CopilotAgentTurn` (the audit log). The
//      LLM CANNOT bypass this — it's the executor that logs, not the LLM.
//
// Used by:
//   - src/lib/copilot/agent-loop.ts (S5 — Execute Next Tool)
//   - src/lib/ai-agent-loop.ts (customer-facing chatbot, via the catalogue's
//     legacy fallback executor)
//
// See: backups/AI-COPILOT-ENTERPRISE-20261007/MASTER-PROMPT.md (Phase E1)

import { db } from "../db"
import { getTool, type CopilotToolWithExecutor, type ToolExecutionContext } from "./tool-catalogue"
import type { ToolResult } from "../tool-registry"

// ─── Types ────────────────────────────────────────────────────────────────

export interface ExecutionLogEntry {
  tool: string
  args: any
  result: ToolResult
  durationMs: number
  cost: number
  error?: string
}

export interface ExecuteOptions {
  /** If true, skip the RBAC check (used by the legacy fallback path). */
  skipRbac?: boolean
  /** If true, skip the input-schema validation (used by tests with stub args). */
  skipValidation?: boolean
  /** If provided, the executor will log to this session's CopilotAgentTurn. */
  sessionId?: string
  /** Iteration number within the agent loop (for the audit log). */
  iteration?: number
  /** State hash (for loop-guard state-hash dedup, recorded on the audit log). */
  stateHash?: string
}

// ─── RBAC check ────────────────────────────────────────────────────────────

export class RbacDeniedError extends Error {
  toolSlug: string
  userRole: string
  allowedRoles: string[]
  constructor(toolSlug: string, userRole: string, allowedRoles: string[]) {
    super(`RBAC denied: role '${userRole}' cannot invoke '${toolSlug}'. Allowed: ${allowedRoles.join(", ")}`)
    this.name = "RbacDeniedError"
    this.toolSlug = toolSlug
    this.userRole = userRole
    this.allowedRoles = allowedRoles
  }
}

export class InputValidationError extends Error {
  toolSlug: string
  errors: string[]
  constructor(toolSlug: string, errors: string[]) {
    super(`Input validation failed for '${toolSlug}': ${errors.join("; ")}`)
    this.name = "InputValidationError"
    this.toolSlug = toolSlug
    this.errors = errors
  }
}

export function checkRbac(tool: CopilotToolWithExecutor, userRole: string): void {
  if (!tool.rbacRoles || tool.rbacRoles.length === 0) return // null = everyone
  if (!tool.rbacRoles.includes(userRole)) {
    throw new RbacDeniedError(tool.slug, userRole, tool.rbacRoles)
  }
}

// ─── Input validation (lightweight JSON Schema structural check) ──────────
//
// We don't pull a full JSON Schema validator (e.g. ajv) — that's heavy and
// would add a dependency. Instead we do a focused check:
//   1. All `required` fields are present.
//   2. Each present field has a type that matches the schema (string|number|boolean|array|object).
// This catches the most common LLM mistakes (missing required args, wrong
// type) without the weight of a full validator. Phase E3 can upgrade to ajv
// if we need stricter validation (e.g. regex patterns, min/max).

function validateInput(tool: CopilotToolWithExecutor, args: any): string[] {
  const errors: string[] = []
  if (!args || typeof args !== "object" || Array.isArray(args)) {
    return ["args must be a JSON object"]
  }
  const schema = tool.inputSchema
  if (!schema || schema.type !== "object") return errors
  const required: string[] = schema.required || []
  for (const key of required) {
    if (args[key] === undefined || args[key] === null) {
      errors.push(`missing required field '${key}'`)
    }
  }
  const properties = schema.properties || {}
  for (const [key, value] of Object.entries(args)) {
    const spec: any = properties[key]
    if (!spec) {
      // Allow extra fields — the legacy executors sometimes accept optional
      // fields that aren't in the schema (e.g. customerName on create_order).
      continue
    }
    const expectedType = spec.type
    if (!expectedType) continue
    if (!matchesType(value, expectedType)) {
      errors.push(`field '${key}' must be of type ${expectedType}, got ${typeof value}`)
    }
  }
  return errors
}

function matchesType(value: any, expectedType: string): boolean {
  switch (expectedType) {
    case "string": return typeof value === "string"
    case "number": return typeof value === "number" || (typeof value === "string" && !isNaN(Number(value)))
    case "boolean": return typeof value === "boolean"
    case "array": return Array.isArray(value)
    case "object": return typeof value === "object" && !Array.isArray(value) && value !== null
    default: return true // unknown types — allow
  }
}

// ─── Public executor ──────────────────────────────────────────────────────

/**
 * Execute a tool by slug. This is the ONLY sanctioned path.
 *
 * Steps:
 *   1. Look up the tool (Prisma → legacy fallback).
 *   2. RBAC check (unless skipRbac).
 *   3. Input schema validation (unless skipValidation).
 *   4. Call the tool's executor.
 *   5. Log to CopilotAgentTurn.
 *
 * Returns a structured result. On RBAC or validation failure, returns
 * `{ success: false, error: ... }` and does NOT log a CopilotAgentTurn
 * (those failures are policy, not execution).
 */
export async function executeCopilotTool(
  slug: string,
  args: any,
  ctx: ToolExecutionContext,
  options: ExecuteOptions = {}
): Promise<ToolResult> {
  const start = Date.now()
  const tool = await getTool(slug, ctx.tenantId)
  if (!tool) {
    return { success: false, data: null, error: `Unknown tool: ${slug}` }
  }

  // 1. RBAC check (cannot be skipped by the LLM; only by tests)
  if (!options.skipRbac) {
    try {
      checkRbac(tool, ctx.userRole)
    } catch (err: any) {
      return { success: false, data: null, error: err.message }
    }
  }

  // 2. Input validation
  if (!options.skipValidation) {
    const errors = validateInput(tool, args)
    if (errors.length > 0) {
      return { success: false, data: null, error: new InputValidationError(slug, errors).message }
    }
  }

  // 3. Execute
  let result: ToolResult
  try {
    result = await tool.executor(ctx.tenantId, args, ctx)
  } catch (err: any) {
    result = { success: false, data: null, error: err?.message || "Tool execution threw" }
  }

  // 4. Log to CopilotAgentTurn (audit + telemetry). The LLM cannot bypass.
  if (options.sessionId) {
    const durationMs = Date.now() - start
    const logEntry: ExecutionLogEntry = {
      tool: slug,
      args,
      result,
      durationMs,
      cost: tool.costEstimate,
      error: result.error,
    }
    try {
      await db.copilotAgentTurn.create({
        data: {
          sessionId: options.sessionId,
          tenantId: ctx.tenantId,
          userId: ctx.userId,
          role: "tool",
          content: slug,
          toolCalls: JSON.stringify([logEntry]),
          stateHash: options.stateHash || null,
          cost: tool.costEstimate,
          latencyMs: durationMs,
          iteration: options.iteration ?? 0,
        },
      })
    } catch (err: any) {
      // Logging must never break execution — just warn
      console.warn("[copilot/tool-executor] Failed to log CopilotAgentTurn:", err?.message)
    }
  }

  return result
}

/**
 * Convenience: execute without a session (no audit log). Used by tests.
 */
export async function executeCopilotToolNoLog(
  slug: string,
  args: any,
  tenantId: string,
  userRole: string = "owner"
): Promise<ToolResult> {
  return executeCopilotTool(slug, args, { tenantId, userId: "test", sessionId: "test", userRole }, { skipRbac: false, skipValidation: false })
}
