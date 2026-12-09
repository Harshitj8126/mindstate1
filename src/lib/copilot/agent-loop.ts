// src/lib/copilot/agent-loop.ts
//
// Phase E2 — Plan→Act→Verify agent loop for the AI Copilot.
//
// This is the new owner-facing Copilot loop that replaces the single-pass
// `processOwnerCommand` dispatcher in `src/lib/ai-agent.ts`. It implements
// the state machine from MASTER-PROMPT.md §4.1:
//
//   [START] user message
//      ↓
//   (S1) DISCOVER INTENT — embed intent; RAG over skill docs + capability graph
//      ↓
//   (S2) FETCH RELEVANT SKILLS — load skill defs (inputSchema, examples, preconditions)
//      ↓
//   (S3) PROPOSE PLAN — Planner LLM call (no execution). Validate vs graph prereqs.
//      ↓
//   (S4) CONFIRM WITH USER — if any step.destructive || requiresConfirm, render
//         proposal/preview; user Approve / Edit / Cancel
//      ↓
//   (S5) EXECUTE NEXT TOOL — RBAC check → input-schema validate → run handler.
//         Log {tool,args,result,cost,latency} to audit + telemetry.
//      ↓
//   (S6) VERIFY RESULT — Reflection. Loop-guard: iteration cap, repeated-action
//         hash, state-hash dedup.
//      ↓
//   (S7) ERROR RECOVERY — bounded retry (≤N) with corrected args; else escalate.
//      ↓
//   (S8) ASK USER / ESCALATE — clarification (missing arg) or human handoff (low conf.)
//      ↓
//   (S9) REPORT BACK — finish tool, task_complete=true → [END]
//
// Loop guards (§4.8) are enforced at S6 every iteration. The mandatory
// `finish` and `ask_user` terminal tools are the only clean exits besides
// caps/timeouts.
//
// See: backups/AI-COPILOT-ENTERPRISE-20261007/MASTER-PROMPT.md (§4.1, Phase E2)

import { db } from "../db"
import { createChatWithRetry } from "../ai"
import {
  getToolsForIndustry,
  getTool,
  type CopilotToolWithExecutor,
  type ToolExecutionContext,
  invalidateCatalogueCache,
} from "./tool-catalogue"
import { executeCopilotTool } from "./tool-executor"
import { plan as callPlanner, validatePlan, type PlannedStep, type PlannerResult } from "./planner"
import { reflect, isStubResult } from "./reflector"
import { LoopGuard, MAX_ITERATIONS, MAX_ASK_USER_IN_A_ROW } from "./loop-guard"
import {
  createSession,
  getSession,
  appendMessage,
  listMessages,
  buildOwnerContext,
} from "../ai-copilot-service"
import {
  buildCopilotSystemContext,
  updateTenantSkillMemory,
  extractDurableFacts,
  type CopilotSystemContext,
  type WorkspaceContext,
} from "./context-builder"
import { publishCopilotEvent } from "./copilot-realtime-client"

// ─── Types ────────────────────────────────────────────────────────────────

export interface AgentLoopInput {
  tenantId: string
  userId: string
  userRole?: string
  command: string
  imageUrl?: string
  sessionId?: string
  conversationHistory?: { role: string; content: string }[]
  modality?: "text" | "voice" | "image"
  /** Active UI workspace/module context for automatic scoping. */
  workspaceContext?: WorkspaceContext
  /** Phase F3: restrict the planner to a subset of tools (for AI Employees).
   * When undefined, the planner sees all tools (for the owner Copilot). */
  toolsSubset?: string[]
  /** Phase F3: per-action autonomy policy (for AI Employees).
   * When provided, overrides the tool's requiresConfirmation flag.
   * Map of toolSlug → "auto" | "notify" | "approve". */
  autonomyPolicy?: Record<string, "auto" | "notify" | "approve">
  /** Phase F3: the role persona (for AI Employees).
   * Injected into the planner system prompt. */
  rolePersona?: string
}

export interface AgentLoopStepResult {
  stepIndex: number
  toolSlug: string
  args: any
  result: any
  durationMs: number
  isStub: boolean
}

export interface AgentLoopResult {
  response: string
  intent: string
  plan: PlannedStep[]
  /** Backward-compatible with the old processOwnerCommand result shape. Maps from stepsExecuted. */
  actionsTaken: any[]
  stepsExecuted: AgentLoopStepResult[]
  reasoningTrace: string
  sessionId: string
  messageId: string
  followUpSuggestions: string[]
  /** If the loop paused at S4 (confirmation needed), the pending approval ID. */
  pendingApprovalId?: string
  /** Whether the loop terminated cleanly via finish. */
  completed: boolean
  /** The reason the loop terminated (for the audit log). */
  terminationReason: string
  /** If the loop escalated to a human handoff, the ticket ID. */
  handoffTicketId?: string
  /** Number of tool calls made. */
  toolCallsMade: number
  /** Number of ask_user turns. */
  askUserCount: number
  /** Total iterations of the loop. */
  iterations: number
}

// ─── Constants ────────────────────────────────────────────────────────────

const MAX_RETRIES_PER_STEP = 1 // allow 1 retry per step on failure
const HANDOFF_TICKET_TYPE = "copilot_handoff"
const BUDGET_RESET_INTERVAL_DAYS = 30 // monthly reset of tokensUsedThisMonth
const CHARS_PER_TOKEN_ESTIMATE = 4 // rough — ~4 chars/token for English text

// ─── Phase E6 — Per-tenant budget check ──────────────────────────────────
//
// Before the planner runs (S1), we:
//   1. Upsert a `CopilotTenantBudget` row for the tenant (defaults: 500k
//      token monthly cap, 0 tokens used).
//   2. Reset `tokensUsedThisMonth` to 0 if `lastResetAt` is more than 30
//      days old (lazy monthly reset).
//   3. If `tokensUsedThisMonth >= monthlyTokenCap`:
//      - If the tenant's businessType is in `failClosedVerticals` (CSV) →
//        return a fail-closed response (the agent-loop returns immediately
//        with `intent: "budget_exceeded"`).
//      - Otherwise → set `budgetWarning` so the planner is told to keep
//        responses concise (fail-open / degraded mode).
//
// Returns `{ budgetExceeded: boolean, failClosed: boolean, budgetWarning?: string }`.

interface BudgetCheckResult {
  budgetExceeded: boolean
  failClosed: boolean
  budgetWarning?: string
}

async function ensureTenantBudget(
  tenantId: string,
  businessType: string
): Promise<{ budget: any; check: BudgetCheckResult }> {
  let budget: any
  try {
    budget = await db.copilotTenantBudget.upsert({
      where: { tenantId },
      create: { tenantId, monthlyTokenCap: 500000, tokensUsedThisMonth: 0, failClosedVerticals: null },
      update: {},
    })
  } catch (err: any) {
    // If the upsert fails (e.g. DB not yet migrated), proceed without a
    // budget — the loop fails open. Phase E6 test verifies the upsert works.
    return {
      budget: null,
      check: { budgetExceeded: false, failClosed: false },
    }
  }

  // Lazy monthly reset
  const now = new Date()
  const lastReset = new Date(budget.lastResetAt)
  const daysSinceReset = (now.getTime() - lastReset.getTime()) / (1000 * 60 * 60 * 24)
  if (daysSinceReset >= BUDGET_RESET_INTERVAL_DAYS) {
    try {
      budget = await db.copilotTenantBudget.update({
        where: { tenantId },
        data: { tokensUsedThisMonth: 0, lastResetAt: now },
      })
    } catch {
      // ignore — best-effort reset
    }
  }

  // Check cap
  const exceeded = budget.tokensUsedThisMonth >= budget.monthlyTokenCap
  if (!exceeded) {
    return { budget, check: { budgetExceeded: false, failClosed: false } }
  }

  // Check fail-closed verticals (CSV)
  const csv = (budget.failClosedVerticals || "").split(",").map((s: string) => s.trim()).filter(Boolean)
  const failClosed = csv.includes(businessType)
  return {
    budget,
    check: {
      budgetExceeded: true,
      failClosed,
      budgetWarning: failClosed ? undefined : "Budget exceeded — keep responses concise.",
    },
  }
}

/**
 * Estimate the tokens consumed by one agent-loop invocation. Rough
 * heuristic: (chars in system prompt + user command + tool results) / 4.
 */
function estimateTokensUsed(
  command: string,
  systemContextBlock: string | undefined,
  stepsExecuted: AgentLoopStepResult[]
): number {
  const systemChars = (systemContextBlock || "").length
  const commandChars = (command || "").length
  const toolResultChars = stepsExecuted.reduce(
    (sum, s) => sum + JSON.stringify(s.result || {}).length,
    0
  )
  return Math.ceil((systemChars + commandChars + toolResultChars) / CHARS_PER_TOKEN_ESTIMATE)
}

/**
 * Increment the tenant's monthly token usage. Best-effort — failures are
 * logged but don't break the loop.
 */
async function incrementTokenUsage(tenantId: string, tokens: number): Promise<void> {
  if (tokens <= 0) return
  try {
    await db.copilotTenantBudget.update({
      where: { tenantId },
      data: { tokensUsedThisMonth: { increment: tokens } },
    })
  } catch (err: any) {
    console.warn("[copilot/agent-loop] Failed to increment token usage:", err?.message)
  }
}

/**
 * Phase E5 + E7 gap-fix #12 — after a successful execute, store a durable
 * fact in the tenant's skill memory. Uses `extractDurableFacts` from
 * context-builder.ts (covers 5 slugs: coaching.create_batch,
 * coaching.enroll_student, asset-promotion.create, salon.book_appointment,
 * msme.create_product) — replacing the inline 3-slug version.
 */
async function maybeUpdateSkillMemory(
  tenantId: string,
  step: AgentLoopStepResult
): Promise<void> {
  try {
    if (!step.result?.success) return
    const extracted = extractDurableFacts(step.toolSlug, step.result)
    if (extracted) {
      await updateTenantSkillMemory(tenantId, extracted.skillSlug, extracted.facts, extracted.meta)
    }
  } catch (err: any) {
    console.warn("[copilot/agent-loop] maybeUpdateSkillMemory failed:", err?.message)
  }
}

// ─── Public API: the agent loop ─────────────────────────────────────────

/**
 * Run the Plan→Act→Verify agent loop for the owner's command.
 *
 * This is the new entry point that `processOwnerCommand` in `ai-agent.ts`
 * delegates to (Phase E2). The legacy single-pass pipeline is kept as
 * a fallback for when the loop budget is exhausted or the LLM is unavailable.
 */
export async function runAgentLoop(input: AgentLoopInput): Promise<AgentLoopResult> {
  const { tenantId, userId, userRole = "owner", command, imageUrl, modality = imageUrl ? "image" : "text", workspaceContext, toolsSubset, autonomyPolicy, rolePersona } = input

  // ─── 0. Session setup (reuses AICopilotSession from Phase A) ────────────
  let sessionId = input.sessionId
  if (!sessionId) {
    const newSession = await createSession(tenantId, userId)
    sessionId = newSession.id
  } else {
    const existing = await getSession(tenantId, sessionId)
    if (!existing) {
      const newSession = await createSession(tenantId, userId)
      sessionId = newSession.id
    }
  }

  // Persist the user message
  await appendMessage(sessionId, tenantId, "user", command, { modality, imageUrl: imageUrl || undefined } as any)

  // Load conversation history for the planner
  const history = await listMessages(tenantId, sessionId, 10)
  const convHistory = history
    .filter((m: any) => m.role !== "system")
    .slice(-8)
    .map((m: any) => ({ role: m.role, content: m.content }))

  // ─── Load tenant + owner context ────────────────────────────────────────
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { name: true, businessType: true },
  })
  const businessName = tenant?.name || "your business"
  const businessType = tenant?.businessType || "retail"

  // ─── Initialize loop state ─────────────────────────────────────────────
  // Declared EARLY (before the Phase E6 budget check) so the fail-closed
  // return path can use them.
  const guard = new LoopGuard()
  const stepsExecuted: AgentLoopStepResult[] = []
  let askUserCount = 0
  let toolCallsMade = 0
  let terminationReason = "completed"
  let completed = false
  let pendingApprovalId: string | undefined
  let handoffTicketId: string | undefined
  let finalResponse = ""
  let reasoningTraceParts: string[] = []

  // Helper: map stepsExecuted to the legacy `actionsTaken` shape so the
  // existing frontend + Phase A tests that read `result.actionsTaken` continue
  // to work.
  const buildActionsTaken = () => stepsExecuted.map((s) => ({
    step: s.stepIndex,
    system: "copilot_tool",
    action: s.toolSlug,
    params: s.args,
    result: s.result,
    durationMs: s.durationMs,
  }))

  // ─── Phase E6 — S1 budget check (before the planner runs) ───────────────
  // 1. Upsert a CopilotTenantBudget row with defaults (500k/month cap).
  // 2. Lazy monthly reset of tokensUsedThisMonth.
  // 3. If over budget:
  //    - fail-closed vertical → return immediately with intent: budget_exceeded
  //    - otherwise → fail-open, set budgetWarning (planner keeps responses concise)
  const { check: budgetCheck } = await ensureTenantBudget(tenantId, businessType)
  if (budgetCheck.failClosed) {
    terminationReason = "budget_exceeded"
    finalResponse = "Your monthly AI Copilot budget has been exceeded. Please upgrade your plan or contact support."
    reasoningTraceParts.push("S1: Budget check — FAIL-CLOSED (vertical in failClosedVerticals). Returning budget_exceeded.")
    const msg = await appendMessage(sessionId, tenantId, "assistant", finalResponse, {
      intent: "budget_exceeded",
      plan: [],
      reasoningTrace: reasoningTraceParts.join("\n"),
    })
    return {
      response: finalResponse,
      intent: "budget_exceeded",
      plan: [],
      actionsTaken: buildActionsTaken(),
      stepsExecuted,
      reasoningTrace: reasoningTraceParts.join("\n"),
      sessionId,
      messageId: msg.id,
      followUpSuggestions: ["Upgrade plan", "Contact support"],
      completed: false,
      terminationReason: "budget_exceeded",
      toolCallsMade,
      askUserCount,
      iterations: guard.state.iterationCount,
    }
  }
  if (budgetCheck.budgetExceeded) {
    reasoningTraceParts.push("S1: Budget exceeded — fail-open (degraded). Planner will keep responses concise.")
  }

  // ─── Phase E5 — Build the rich per-tenant context (replaces buildOwnerContext) ─
  // This bundles: tenant profile + top tool docs (feature-doc RAG over the
  // user's command) + per-tenant skill memory + owner directives + recent
  // turns. PII is redacted inside the builder — every caller gets a clean
  // context automatically.
  let systemContext: CopilotSystemContext | undefined
  try {
    systemContext = await buildCopilotSystemContext(tenantId, command, workspaceContext)
    if (systemContext.redacted) {
      reasoningTraceParts.push("S1: PII redacted from system context (see context-builder).")
    }
    if (budgetCheck.budgetWarning) {
      // Inject a "budget exceeded" note into the ownerDirectives block so
      // the planner sees it. We mutate the context in-place (cheap + safe —
      // it's a local object, not shared).
      systemContext.ownerDirectives = (systemContext.ownerDirectives || "") +
        (systemContext.ownerDirectives ? "\n" : "") +
        `BUDGET WARNING: ${budgetCheck.budgetWarning}`
    }
  } catch (err: any) {
    // Graceful: if the context builder fails, fall back to the legacy
    // buildOwnerContext path (no RAG, no recent turns, no skill memory).
    reasoningTraceParts.push(`S1: buildCopilotSystemContext failed (${err?.message}); falling back to buildOwnerContext.`)
    systemContext = undefined
  }

  // Legacy ownerDirectives fallback (used only if systemContext is undefined).
  let ownerDirectives = ""
  if (!systemContext) {
    try {
      ownerDirectives = await buildOwnerContext(tenantId)
    } catch {
      ownerDirectives = ""
    }
  }

  // ─── S1 + S2 + S3: DISCOVER INTENT → FETCH SKILLS → PROPOSE PLAN ────────
  reasoningTraceParts.push("S1-S3: Calling Planner...")
  const plannerResult: PlannerResult = await callPlanner({
    tenantId,
    userId,
    userRole,
    command,
    businessName,
    businessType,
    conversationHistory: convHistory,
    ownerDirectives,
    systemContext,
    // Phase F3: pass the tools subset + role persona for AI Employees
    toolsSubset,
    rolePersona,
  })
  reasoningTraceParts.push(`Planner reasoning: ${plannerResult.reasoningTrace}`)

  if (!plannerResult.success && !plannerResult.steps.length && !plannerResult.finishSummary && !plannerResult.askUserQuestion) {
    // Planner failed completely — return the error
    terminationReason = "planner_failed"
    finalResponse = `I'm sorry, I couldn't plan how to handle that request. ${plannerResult.error || ""}`.trim()
    // Phase E6: account for the planner's tokens even on failure (best-effort).
    const tokensUsed = estimateTokensUsed(command, systemContext ? JSON.stringify(systemContext) : ownerDirectives, stepsExecuted)
    await incrementTokenUsage(tenantId, tokensUsed)
    const msg = await appendMessage(sessionId, tenantId, "assistant", finalResponse, {
      intent: "planner_failed",
      reasoningTrace: reasoningTraceParts.join("\n"),
    })
    return {
      response: finalResponse,
      intent: "planner_failed",
      plan: [],
      actionsTaken: buildActionsTaken(),
      stepsExecuted,
      reasoningTrace: reasoningTraceParts.join("\n"),
      sessionId,
      messageId: msg.id,
      followUpSuggestions: [],
      completed: false,
      terminationReason,
      toolCallsMade,
      askUserCount,
      iterations: guard.state.iterationCount,
    }
  }

  // ─── S3a: Planner emitted finish (task already done — e.g. for a greeting) ─
  if (plannerResult.finishSummary && plannerResult.steps.length === 0) {
    terminationReason = "planner_finish"
    completed = true
    finalResponse = plannerResult.finishSummary
    const msg = await appendMessage(sessionId, tenantId, "assistant", finalResponse, {
      intent: "finish",
      plan: [],
      actionsTaken: [],
      reasoningTrace: reasoningTraceParts.join("\n"),
    })
    return {
      response: finalResponse,
      intent: "finish",
      plan: [],
      actionsTaken: buildActionsTaken(),
      stepsExecuted,
      reasoningTrace: reasoningTraceParts.join("\n"),
      sessionId,
      messageId: msg.id,
      followUpSuggestions: [],
      completed,
      terminationReason,
      toolCallsMade,
      askUserCount,
      iterations: guard.state.iterationCount,
    }
  }

  // ─── S3b: Planner emitted ask_user (missing required argument) ─────────
  if (plannerResult.askUserQuestion) {
    askUserCount += 1
    terminationReason = "planner_ask_user"
    finalResponse = `${plannerResult.askUserQuestion}\n\nOptions: ${(plannerResult.askUserOptions || []).join(", ")}`
    const msg = await appendMessage(sessionId, tenantId, "assistant", finalResponse, {
      intent: "ask_user",
      plan: plannerResult.steps,
      reasoningTrace: reasoningTraceParts.join("\n"),
    })
    return {
      response: finalResponse,
      intent: "ask_user",
      plan: plannerResult.steps,
      actionsTaken: buildActionsTaken(),
      stepsExecuted,
      reasoningTrace: reasoningTraceParts.join("\n"),
      sessionId,
      messageId: msg.id,
      followUpSuggestions: plannerResult.askUserOptions || [],
      completed: false,
      terminationReason,
      toolCallsMade,
      askUserCount,
      iterations: guard.state.iterationCount,
    }
  }

  // ─── S3c: Validate the plan against the capability graph ────────────────
  const validation = await validatePlan(plannerResult.steps)
  if (!validation.valid) {
    reasoningTraceParts.push(`Plan validation failed: ${validation.missing.join("; ")}`)
    // Treat as ask_user — explain the missing prerequisites
    askUserCount += 1
    terminationReason = "prereq_missing"
    finalResponse = `I'd like to help with that, but some prerequisites aren't met yet:\n\n${validation.missing.map((m) => `• ${m}`).join("\n")}\n\nCould you complete those first, or rephrase your request?`
    const msg = await appendMessage(sessionId, tenantId, "assistant", finalResponse, {
      intent: "prereq_missing",
      plan: plannerResult.steps,
      reasoningTrace: reasoningTraceParts.join("\n"),
    })
    return {
      response: finalResponse,
      intent: "prereq_missing",
      plan: plannerResult.steps,
      actionsTaken: buildActionsTaken(),
      stepsExecuted,
      reasoningTrace: reasoningTraceParts.join("\n"),
      sessionId,
      messageId: msg.id,
      followUpSuggestions: [],
      completed: false,
      terminationReason,
      toolCallsMade,
      askUserCount,
      iterations: guard.state.iterationCount,
    }
  }

  // ─── S4: CONFIRM WITH USER (if any step is destructive) ─────────────────
  const hasDestructiveStep = await checkPlanForDestructiveSteps(plannerResult.steps, tenantId, autonomyPolicy)
  if (hasDestructiveStep) {
    // Create a CopilotPendingApproval row
    const approval = await db.copilotPendingApproval.create({
      data: {
        sessionId,
        tenantId,
        userId,
        proposal: JSON.stringify({
          command,
          plan: plannerResult.steps,
          preview: `Plan with ${plannerResult.steps.length} step(s). Destructive step requires confirmation.`,
        }),
        status: "pending",
        expiresAt: new Date(Date.now() + 5 * 60_000),
      },
    })
    pendingApprovalId = approval.id
    void publishCopilotEvent(tenantId, "copilot:approval:new", {
      approvalId: approval.id,
      sessionId,
      command,
      stepsCount: plannerResult.steps.length,
    })
    terminationReason = "pending_approval"
    finalResponse = `Here's my plan:\n\n${plannerResult.steps.map((s, i) => `${i + 1}. ${s.toolSlug}(${JSON.stringify(s.args).slice(0, 80)})`).join("\n")}\n\nSome steps will modify data. Please review and approve to proceed.`
    const msg = await appendMessage(sessionId, tenantId, "assistant", finalResponse, {
      intent: "pending_approval",
      plan: plannerResult.steps,
      reasoningTrace: reasoningTraceParts.join("\n"),
    })
    return {
      response: finalResponse,
      intent: "pending_approval",
      plan: plannerResult.steps,
      actionsTaken: buildActionsTaken(),
      stepsExecuted,
      reasoningTrace: reasoningTraceParts.join("\n"),
      sessionId,
      messageId: msg.id,
      followUpSuggestions: ["Approve", "Edit plan", "Cancel"],
      completed: false,
      terminationReason,
      pendingApprovalId,
      toolCallsMade,
      askUserCount,
      iterations: guard.state.iterationCount,
    }
  }

  // ─── S5-S6: EXECUTE → VERIFY loop ───────────────────────────────────────
  const ctx: ToolExecutionContext = { tenantId, userId, sessionId, userRole }
  let activeSteps: PlannedStep[] = [...plannerResult.steps]
  let replanCount = 0
  for (let i = 0; i < activeSteps.length; i++) {
    const step = activeSteps[i]
    const isLastStep = i === activeSteps.length - 1

    // ─── S6: Loop guard check (BEFORE executing) ─────────────────────────
    const guardResult = guard.check({
      plan: activeSteps,
      toolSlug: step.toolSlug,
      toolArgs: step.args,
    })
    if (guardResult.kind === "LoopBounded") {
      terminationReason = `loop_bounded:${guardResult.reason}`
      askUserCount += 1
      const shouldEscalate = guard.recordAskUser()
      if (shouldEscalate) {
        // Escalate to human handoff
        handoffTicketId = await createHandoffTicket(tenantId, userId, sessionId, command, guardResult.message)
        finalResponse = `I've tried ${guard.state.iterationCount} iterations and I'm stuck. I've created a handoff ticket (#${handoffTicketId}) for our team to look at this manually.\n\nReason: ${guardResult.message}`
        terminationReason = "escalate_handoff"
      } else {
        finalResponse = `${guardResult.message}\n\nCould you confirm what you'd like me to do? Options: try a different approach, do it manually via the dashboard, or cancel.`
      }
      const msg = await appendMessage(sessionId, tenantId, "assistant", finalResponse, {
        intent: "loop_bounded",
        plan: activeSteps,
        actionsTaken: stepsExecuted,
        reasoningTrace: reasoningTraceParts.join("\n") + `\nLoop guard fired: ${guardResult.reason}`,
      })
      return {
        response: finalResponse,
        intent: "loop_bounded",
        plan: activeSteps,
        actionsTaken: buildActionsTaken(),
        stepsExecuted,
        reasoningTrace: reasoningTraceParts.join("\n"),
        sessionId,
        messageId: msg.id,
        followUpSuggestions: [],
        completed: false,
        terminationReason,
        handoffTicketId,
        toolCallsMade,
        askUserCount,
        iterations: guard.state.iterationCount,
      }
    }

    // ─── S5: Execute the tool ────────────────────────────────────────────
    const toolStart = Date.now()
    const tool = await getTool(step.toolSlug, tenantId)

    // Phase F5 gap-fix: Supervisor check for AI Employee actions
    // If an autonomyPolicy is set (AI Employee context), run the Supervisor
    // before executing. If blocked, skip execution and log the reason.
    let effectiveArgs = step.args
    if (autonomyPolicy) {
      try {
        const { checkAndRedact } = await import("../ai-employee/supervisor")
        // Extract roleId from the userId pattern "ai-employee-R5"
        const roleIdMatch = userId.match(/ai-employee-(R\d)/)
        const roleId = roleIdMatch ? roleIdMatch[1] : undefined
        if (roleId) {
          const checkResult = await checkAndRedact(tenantId, roleId, step.toolSlug, step.args)
          if (checkResult.blocked) {
            // Supervisor blocked this action — log + skip execution
            stepsExecuted.push({
              stepIndex: i,
              toolSlug: step.toolSlug,
              args: step.args,
              result: { success: false, data: null, error: `Supervisor blocked: ${checkResult.reason}` },
              durationMs: Date.now() - toolStart,
              isStub: false,
            })
            reasoningTraceParts.push(`S5: Supervisor blocked '${step.toolSlug}': ${checkResult.reason}`)
            continue
          }
          effectiveArgs = checkResult.args
        }
      } catch {
        // Supervisor not available — proceed without check
      }
    }

    const result = await executeCopilotTool(step.toolSlug, effectiveArgs, ctx, {
      skipRbac: false,
      skipValidation: false,
      sessionId,
      iteration: guard.state.iterationCount,
      stateHash: guard.snapshot().visitedStates.size.toString(),
    })
    const durationMs = Date.now() - toolStart
    const isStub = !!tool?.handlerRef?.startsWith("api/") || isStubResult(result)
    toolCallsMade += 1
    stepsExecuted.push({
      stepIndex: i,
      toolSlug: step.toolSlug,
      args: step.args,
      result,
      durationMs,
      isStub,
    })
    reasoningTraceParts.push(`S5: Executed ${step.toolSlug} → ${result.success ? "success" : "failure"} (${durationMs}ms)`)

    // ─── Phase E5 — after a successful execute, store a durable fact in
    // the tenant's skill memory (e.g. last batch name, last student name,
    // last promotion title). Best-effort — failures are logged + swallowed.
    if (result?.success) {
      await maybeUpdateSkillMemory(tenantId, stepsExecuted[stepsExecuted.length - 1])
    }

    // ─── S6: Verify (Reflection + successCheck postcondition) ─────────────
    const reflection = reflect({
      toolSlug: step.toolSlug,
      result,
      isLastStep,
      isStubTool: isStub,
      retriesLeft: replanCount < MAX_RETRIES_PER_STEP ? MAX_RETRIES_PER_STEP - replanCount : 0,
      askUserCountInARow: askUserCount,
      stepIndex: i,
      totalSteps: activeSteps.length,
      successCheck: tool?.successCheck,
    })
    reasoningTraceParts.push(`S6: Reflection → ${reflection.outcome}: ${reflection.reason}`)

    switch (reflection.outcome) {
      case "continue":
        guard.recordProgress()
        continue

      case "finish":
        guard.recordProgress()
        completed = true
        terminationReason = "finish"
        finalResponse = reflection.finishSummary || "Task completed successfully."
        break

      case "replan": {
        replanCount += 1
        reasoningTraceParts.push(`S7: Re-planning after '${step.toolSlug}' failure: ${result?.error || reflection.reason}`)
        try {
          const replanResult = await callPlanner({
            tenantId,
            userId,
            userRole,
            command: `${command}\n\n[Recovery context: Step '${step.toolSlug}' with args ${JSON.stringify(step.args)} failed with: ${result?.error || reflection.reason}. Propose corrected arguments or an alternative step.]`,
            businessName,
            businessType,
            conversationHistory: convHistory,
            ownerDirectives,
            systemContext,
            toolsSubset,
            rolePersona,
          })
          if (replanResult.success && replanResult.steps.length > 0) {
            const replanDestructive = await checkPlanForDestructiveSteps(replanResult.steps, tenantId, autonomyPolicy)
            if (!replanDestructive) {
              activeSteps = [...activeSteps.slice(0, i + 1), ...replanResult.steps]
              reasoningTraceParts.push(`S7: Appended ${replanResult.steps.length} recovery step(s).`)
              continue
            }
          }
        } catch (replanErr: any) {
          reasoningTraceParts.push(`S7: Re-plan call failed (${replanErr?.message}); continuing remaining steps.`)
        }
        continue
      }

      case "ask_user":
        askUserCount += 1
        const shouldEscalate = guard.recordAskUser()
        if (shouldEscalate) {
          handoffTicketId = await createHandoffTicket(tenantId, userId, sessionId, command, reflection.reason)
          finalResponse = `I've hit a problem I can't resolve automatically: ${reflection.reason}\n\nI've created a handoff ticket (#${handoffTicketId}). Our team will look at this.`
          terminationReason = "escalate_handoff"
        } else {
          finalResponse = `${reflection.askUserQuestion || reflection.reason}\n\nOptions: ${(reflection.askUserOptions || ["Try a different approach", "Do it manually", "Cancel"]).join(", ")}`
          terminationReason = "ask_user"
        }
        break

      case "escalate_handoff":
        handoffTicketId = await createHandoffTicket(tenantId, userId, sessionId, command, reflection.reason)
        finalResponse = `I've hit a problem I can't resolve automatically: ${reflection.reason}\n\nI've created a handoff ticket (#${handoffTicketId}). Our team will look at this.`
        terminationReason = "escalate_handoff"
        break
    }

    // If we broke out of the switch with a terminal outcome, stop the loop
    if (reflection.outcome !== "continue" && reflection.outcome !== "replan") {
      break
    }
  }

  // ─── S9: REPORT BACK ──────────────────────────────────────────────────
  if (completed) {
    terminationReason = "finish"
  } else if (terminationReason === "completed") {
    // We exited the loop without an explicit finish — generate a summary
    if (stepsExecuted.length > 0) {
      finalResponse = `I executed ${stepsExecuted.length} step(s): ${stepsExecuted.map((s) => s.toolSlug).join(", ")}. ${stepsExecuted.every((s) => s.result.success) ? "All steps succeeded." : "Some steps had issues."}`
      completed = true
      terminationReason = "finish"
    } else if (!finalResponse) {
      finalResponse = "I wasn't able to complete that request. Could you rephrase or provide more details?"
      terminationReason = "no_progress"
    }
  }

  // Synthesize concrete findings/actions from executed tool outputs into human-readable prose
  if (completed && stepsExecuted.length > 0) {
    try {
      const compactResults = stepsExecuted.map((s) => ({
        tool: s.toolSlug,
        success: s.result.success,
        data: s.result.data ?? null,
        error: s.result.error ?? null,
      }))
      const serialized = JSON.stringify(compactResults).slice(0, 8000)
      const synthCompletion = await createChatWithRetry({
        messages: [
          {
            role: "system",
            content:
              `You are the unified MindStack AI Copilot for ${businessName} (${businessType}). ` +
              `Summarize ONLY the verified database tool results below to directly answer the user's request. ` +
              `Quote exact numbers (INR amounts, counts, order IDs, deal names, SKUs) returned in the JSON. ` +
              `Never invent unprinted figures or pretend a failed step succeeded. Be concise and actionable.`,
          },
          {
            role: "user",
            content: `User request: "${command}"\n\nVerified tool execution results:\n${serialized}`,
          },
        ],
        temperature: 0.1,
      })
      const synthText = synthCompletion?.choices?.[0]?.message?.content?.trim()
      if (synthText) {
        finalResponse = synthText
        reasoningTraceParts.push("S9: Synthesized response from executed tool outputs.")
      }
    } catch {
      // Keep reflector fallback response if synthesis LLM is offline
    }
  }

  // ─── Phase E6 — Account for the tokens used (best-effort) ──────────────
  // Heuristic: (chars in system context + user command + tool results) / 4
  // ≈ tokens. We use the systemContext block when available (it's the
  // richest signal) — otherwise fall back to the legacy ownerDirectives.
  try {
    const tokensUsed = estimateTokensUsed(
      command,
      systemContext ? JSON.stringify(systemContext) : ownerDirectives,
      stepsExecuted
    )
    await incrementTokenUsage(tenantId, tokensUsed)
    reasoningTraceParts.push(`S9: Accounted ${tokensUsed} tokens to tenant budget.`)
  } catch (err: any) {
    console.warn("[copilot/agent-loop] Token accounting failed:", err?.message)
  }

  const msg = await appendMessage(sessionId, tenantId, "assistant", finalResponse, {
    intent: terminationReason,
    plan: plannerResult.steps,
    actionsTaken: stepsExecuted,
    reasoningTrace: reasoningTraceParts.join("\n"),
    followUpSuggestions: terminationReason === "finish"
      ? ["What else can I help you with?"]
      : ["Try rephrasing your request", "Do it manually via the dashboard"],
  })

  return {
    response: finalResponse,
    intent: terminationReason,
    plan: plannerResult.steps,
    actionsTaken: buildActionsTaken(),
    stepsExecuted,
    reasoningTrace: reasoningTraceParts.join("\n"),
    sessionId,
    messageId: msg.id,
    followUpSuggestions: terminationReason === "finish"
      ? ["What else can I help you with?"]
      : ["Try rephrasing your request", "Do it manually via the dashboard"],
    completed,
    terminationReason,
    pendingApprovalId,
    handoffTicketId,
    toolCallsMade,
    askUserCount,
    iterations: guard.state.iterationCount,
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────

/**
 * Check if any step in the plan requires confirmation (destructive or
 * explicitly marked). If yes, the loop pauses at S4.
 *
 * Phase F3: if an `autonomyPolicy` is provided (for AI Employees), it
 * OVERRIDES the tool's `requiresConfirmation` flag. If the policy says
 * "auto" for a tool, skip confirmation even if the tool is destructive.
 */
async function checkPlanForDestructiveSteps(
  steps: PlannedStep[],
  tenantId: string,
  autonomyPolicy?: Record<string, "auto" | "notify" | "approve">,
): Promise<boolean> {
  for (const step of steps) {
    // Phase F3: check the autonomy policy first
    if (autonomyPolicy && autonomyPolicy[step.toolSlug]) {
      const level = autonomyPolicy[step.toolSlug]
      if (level === "auto") continue // skip confirmation
      if (level === "approve") return true // force confirmation
      // "notify" — proceed without confirmation (the owner will be notified)
      continue
    }
    // Fallback to the tool's requiresConfirmation flag
    const tool = await getTool(step.toolSlug, tenantId)
    if (tool && (tool.destructive || tool.requiresConfirmation)) {
      return true
    }
  }
  return false
}

/**
 * Create a handoff ticket when the loop escalates. Uses the existing
 * `Ticket` model from the schema (the customer-support helpdesk).
 */
async function createHandoffTicket(
  tenantId: string,
  userId: string,
  sessionId: string,
  command: string,
  reason: string
): Promise<string> {
  try {
    // Generate the next sequential ticketNumber (TKT-YYYY-NNNN)
    const now = new Date()
    const year = now.getUTCFullYear()
    const count = await db.ticket.count({
      where: { tenantId, ticketNumber: { startsWith: `TKT-${year}-` } },
    })
    const ticketNumber = `TKT-${year}-${String(count + 1).padStart(4, "0")}`
    const ticket = await db.ticket.create({
      data: {
        tenantId,
        ticketNumber,
        title: `Copilot handoff: ${command.slice(0, 80)}`,
        description: `The AI Copilot could not complete this request automatically.\n\nOriginal command: ${command}\n\nReason for handoff: ${reason}\n\nSession ID: ${sessionId}\nUser ID: ${userId}`,
        status: "open",
        priority: "medium",
        sourceType: "ai_agent",
        createdBy: userId,
      },
    })
    return ticket.id
  } catch (err: any) {
    console.warn("[copilot/agent-loop] Failed to create handoff ticket:", err?.message)
    return "unknown"
  }
}
