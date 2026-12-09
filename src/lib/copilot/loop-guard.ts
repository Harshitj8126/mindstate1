// src/lib/copilot/loop-guard.ts
//
// Phase E2 — Loop prevention guardrail for the Plan→Act→Verify agent loop.
//
// Directly implements the pattern from MASTER-PROMPT.md §4.8:
//
//   - iteration_count: u8 = 0, MAX_ITER = 8
//   - visited_states: Set<state_hash> = {}
//   - recent_tool_calls: RingBuf<(tool_slug, args_hash)> capacity=4
//
//   fn check(turn):
//     iteration_count += 1
//     if iteration_count > MAX_ITER: return LoopBounded("max_iterations")
//     state_hash = sha256(turn.plan + turn.pending_tool + turn.tool_args)
//     if state_hash in visited_states: return LoopBounded("state_repeated")
//     visited_states.insert(state_hash)
//     args_hash = sha256(turn.tool_slug + turn.tool_args)
//     if recent_tool_calls.contains((tool_slug, args_hash)):
//       return LoopBounded("action_repeated")
//     recent_tool_calls.push((tool_slug, args_hash))
//     // repetition meta-check: cheap LLM call every 4 iterations
//     if iteration_count % 4 == 0 and looks_repetitive(recent_tool_calls):
//       return LoopBounded("meta_detected_repetition")
//     return Continue
//
// The guard is enforced at S6 (VERIFY RESULT) every iteration. When
// `LoopBounded` fires, the loop transitions to (S8) ASK USER with a
// structured message. After 3 consecutive ask_user turns without
// progress, the loop escalates to a human handoff (creates a Ticket of
// type `copilot_handoff`).
//
// See: backups/AI-COPILOT-ENTERPRISE-20261007/MASTER-PROMPT.md (§4.8, Phase E2)

import { createHash } from "crypto"

// ─── Constants ────────────────────────────────────────────────────────────

export const MAX_ITERATIONS = 8
export const RECENT_CALLS_WINDOW = 4 // RingBuf capacity
export const META_CHECK_INTERVAL = 4 // every N iterations, do a meta-check
export const MAX_ASK_USER_IN_A_ROW = 3 // after N ask_user turns, escalate

// ─── Types ────────────────────────────────────────────────────────────────

export type LoopGuardOutcome =
  | { kind: "Continue" }
  | { kind: "LoopBounded"; reason: "max_iterations" | "state_repeated" | "action_repeated" | "meta_detected_repetition"; message: string }

export interface ToolCallSignature {
  toolSlug: string
  argsHash: string
}

export interface LoopGuardState {
  iterationCount: number
  visitedStates: Set<string>
  recentToolCalls: ToolCallSignature[]
  askUserCountInARow: number
}

// ─── Helpers ──────────────────────────────────────────────────────────────

function sha256(input: string): string {
  return createHash("sha256").update(input).digest("hex").slice(0, 16) // 16 chars is enough for dedup
}

/**
 * Hash a tool call's args into a stable string. We sort the keys so
 * `{a: 1, b: 2}` and `{b: 2, a: 1}` produce the same hash.
 */
export function hashArgs(args: any): string {
  if (args === null || args === undefined) return "null"
  try {
    const stable = JSON.stringify(args, Object.keys(args).sort())
    return sha256(stable)
  } catch {
    return sha256(JSON.stringify(args))
  }
}

/**
 * Hash the full (plan, pending_tool, tool_args) tuple. This is the
 * "state hash" used for state-hash deduplication — detects oscillation
 * between two states.
 */
export function hashState(plan: any, toolSlug: string, toolArgs: any): string {
  const planStr = typeof plan === "string" ? plan : JSON.stringify(plan || {})
  const argsStr = JSON.stringify(toolArgs || {})
  return sha256(`${planStr}|${toolSlug}|${argsStr}`)
}

/**
 * Cheap heuristic check: do the last N tool calls look repetitive?
 * (Same tool called multiple times, or the same args-hash recurring.)
 */
export function looksRepetitive(recentCalls: ToolCallSignature[]): boolean {
  if (recentCalls.length < 2) return false
  // Check 1: same tool slug called 3+ times in the window
  const slugCounts: Record<string, number> = {}
  for (const c of recentCalls) {
    slugCounts[c.toolSlug] = (slugCounts[c.toolSlug] || 0) + 1
  }
  for (const count of Object.values(slugCounts)) {
    if (count >= 3) return true
  }
  // Check 2: same args hash recurring 2+ times (calling with identical args)
  const argsCounts: Record<string, number> = {}
  for (const c of recentCalls) {
    argsCounts[c.argsHash] = (argsCounts[c.argsHash] || 0) + 1
  }
  for (const count of Object.values(argsCounts)) {
    if (count >= 2) return true
  }
  return false
}

// ─── LoopGuard class ──────────────────────────────────────────────────────

export class LoopGuard {
  state: LoopGuardState

  constructor() {
    this.state = {
      iterationCount: 0,
      visitedStates: new Set<string>(),
      recentToolCalls: [],
      askUserCountInARow: 0,
    }
  }

  /**
   * Check if the current turn is allowed to proceed. Called at S6 every
   * iteration, BEFORE executing the tool.
   *
   * Returns Continue or LoopBounded with a reason + human-readable message.
   */
  check(turn: {
    plan: any
    toolSlug: string
    toolArgs: any
  }): LoopGuardOutcome {
    this.state.iterationCount += 1

    // 1. Max-iteration cap
    if (this.state.iterationCount > MAX_ITERATIONS) {
      return {
        kind: "LoopBounded",
        reason: "max_iterations",
        message: `I've reached the maximum of ${MAX_ITERATIONS} tool-call iterations for this task. Let me stop and ask you what to do next.`,
      }
    }

    // 2. State-hash deduplication
    const stateHash = hashState(turn.plan, turn.toolSlug, turn.toolArgs)
    if (this.state.visitedStates.has(stateHash)) {
      return {
        kind: "LoopBounded",
        reason: "state_repeated",
        message: "I notice I'm about to repeat a step I've already tried. Let me stop and ask you what to do next.",
      }
    }
    this.state.visitedStates.add(stateHash)

    // 3. Repeated-action detection
    const argsHash = hashArgs(turn.toolArgs)
    const signature: ToolCallSignature = { toolSlug: turn.toolSlug, argsHash }
    const existing = this.state.recentToolCalls.find(
      (c) => c.toolSlug === signature.toolSlug && c.argsHash === signature.argsHash
    )
    if (existing) {
      return {
        kind: "LoopBounded",
        reason: "action_repeated",
        message: `I notice I'm about to call '${turn.toolSlug}' with the same arguments I've already tried. Let me stop and ask you what to do next.`,
      }
    }

    // Push to ring buffer (keep last RECENT_CALLS_WINDOW)
    this.state.recentToolCalls.push(signature)
    if (this.state.recentToolCalls.length > RECENT_CALLS_WINDOW) {
      this.state.recentToolCalls.shift()
    }

    // 4. Repetition meta-check (cheap heuristic, no LLM call for Phase E2)
    if (this.state.iterationCount % META_CHECK_INTERVAL === 0 && looksRepetitive(this.state.recentToolCalls)) {
      return {
        kind: "LoopBounded",
        reason: "meta_detected_repetition",
        message: "I notice my recent tool calls are looking repetitive. Let me stop and ask you what to do next.",
      }
    }

    return { kind: "Continue" }
  }

  /**
   * Record that an `ask_user` turn happened. After MAX_ASK_USER_IN_A_ROW
   * consecutive asks without progress, the loop should escalate to a
   * human handoff.
   */
  recordAskUser(): boolean {
    this.state.askUserCountInARow += 1
    return this.state.askUserCountInARow >= MAX_ASK_USER_IN_A_ROW
  }

  /**
   * Record that progress was made (a non-ask_user tool call succeeded).
   * Resets the ask_user counter.
   */
  recordProgress(): void {
    this.state.askUserCountInARow = 0
  }

  /**
   * Get a snapshot of the current state (for logging/audit).
   */
  snapshot(): LoopGuardState {
    return {
      iterationCount: this.state.iterationCount,
      visitedStates: new Set(this.state.visitedStates),
      recentToolCalls: [...this.state.recentToolCalls],
      askUserCountInARow: this.state.askUserCountInARow,
    }
  }
}
