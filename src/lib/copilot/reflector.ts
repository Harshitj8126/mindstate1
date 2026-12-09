// src/lib/copilot/reflector.ts
//
// Phase E2 — S6 Reflection LLM call for the Plan→Act→Verify agent loop.
//
// After each tool executes, the Reflector evaluates:
//   1. Did the tool succeed (vs its `successCheck` predicate)?
//   2. Should the loop continue to the next step, re-plan, or stop?
//   3. If a tool returned "not yet wired" (stub), should we ask the user
//      to do it manually via the UI?
//
// For Phase E2, the Reflector is a HEURISTIC-only check (no LLM call) to
// keep cost down and avoid adding another LLM round-trip per iteration.
// The heuristic covers:
//   - Tool returned success → continue to next step
//   - Tool returned "not yet wired" (stub) → ask user (escalate)
//   - Tool returned failure → re-plan (try once with different args)
//   - Tool returned success but step.requiresConfirmation → pause for S4
//
// Phase E3+ can upgrade this to an LLM-based reflection for more nuanced
// decisions.
//
// See: backups/AI-COPILOT-ENTERPRISE-20261007/MASTER-PROMPT.md (§4.1 S6, Phase E2)

// ─── Types ────────────────────────────────────────────────────────────────

export type ReflectionOutcome = "continue" | "replan" | "ask_user" | "finish" | "escalate_handoff"

export interface ReflectionResult {
  outcome: ReflectionOutcome
  reason: string
  /** If outcome === 'ask_user', the question + options to present. */
  askUserQuestion?: string
  askUserOptions?: string[]
  /** If outcome === 'finish', the summary. */
  finishSummary?: string
}

// ─── Public API ────────────────────────────────────────────────────────────

/**
 * Reflect on the result of a tool execution and decide what to do next.
 *
 * Heuristic (Phase E2 — no LLM call):
 *   - Tool returned success + has more steps → continue
 *   - Tool returned success + last step → finish
 *   - Tool returned "not yet wired" (stub) → ask_user (escalate, don't retry)
 *   - Tool returned failure + retries left → replan (try once)
 *   - Tool returned failure + no retries left → escalate_handoff
 *   - askUserCountInARow ≥ 3 → escalate_handoff
 */
export function reflect(params: {
  toolSlug: string
  result: any // ToolResult
  isLastStep: boolean
  isStubTool: boolean
  retriesLeft: number
  askUserCountInARow: number
  stepIndex: number
  totalSteps: number
}): ReflectionResult {
  const { toolSlug, result, isLastStep, isStubTool, retriesLeft, askUserCountInARow } = params

  // 1. If we've asked the user 3+ times in a row without progress, escalate
  if (askUserCountInARow >= 3) {
    return {
      outcome: "escalate_handoff",
      reason: `Reached ${askUserCountInARow} consecutive ask_user turns without progress — escalating to human handoff.`,
    }
  }

  // 2. If the tool is a stub (not yet wired), ask the user to do it manually
  if (isStubTool || (result?.error && result.error.includes("not yet wired"))) {
    return {
      outcome: "ask_user",
      reason: `Tool '${toolSlug}' is not yet wired as an API. The feature exists but I can't call it directly.`,
      askUserQuestion: `I can't execute '${toolSlug}' automatically yet — this feature needs to be done through the dashboard. Would you like me to guide you through it?`,
      askUserOptions: ["Yes, guide me", "No, try a different approach", "Skip this step"],
    }
  }

  // 3. Tool succeeded
  if (result?.success) {
    if (isLastStep) {
      return {
        outcome: "finish",
        reason: `Last step (${toolSlug}) succeeded — task complete.`,
        finishSummary: `Task completed successfully. Last action: ${toolSlug}.`,
      }
    }
    return {
      outcome: "continue",
      reason: `Step '${toolSlug}' succeeded — continuing to next step.`,
    }
  }

  // 4. Tool failed
  if (retriesLeft > 0) {
    return {
      outcome: "replan",
      reason: `Step '${toolSlug}' failed: ${result?.error || "unknown error"}. Will re-plan with ${retriesLeft} retries left.`,
    }
  }

  // 5. No retries left — escalate to handoff
  return {
    outcome: "escalate_handoff",
    reason: `Step '${toolSlug}' failed and no retries left. Error: ${result?.error || "unknown"}. Escalating to human handoff.`,
  }
}

/**
 * Check if a tool result indicates the tool is a stub (not yet wired).
 */
export function isStubResult(result: any): boolean {
  if (!result?.error) return false
  return (
    result.error.includes("not yet wired") ||
    result.error.includes("not yet implemented") ||
    result.error.includes("Service handler not yet wired") ||
    result.error.includes("API handler not yet wired")
  )
}
