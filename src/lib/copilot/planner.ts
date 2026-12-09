// src/lib/copilot/planner.ts
//
// Phase E2 — S3 Planner LLM call for the Plan→Act→Verify agent loop.
//
// The Planner receives:
//   - The user's command (NL text)
//   - The available tools (from the catalogue, filtered by tenant + vertical)
//   - The conversation history (episodic memory)
//   - The tenant's semantic memory (per-tenant facts)
//   - The owner directives + persona overrides
//
// It produces:
//   - A plan: an ordered list of tool calls with arguments
//   - OR a single `ask_user` call (missing required argument)
//   - OR a single `finish` call (task already done)
//
// The Planner uses `createChatWithRetry` from `src/lib/ai.ts` with
// `tools: [finish, ask_user, ...selected]`, `tool_choice: "auto"`,
// `temperature: 0`, `thinking: enabled` (high-quality plan).
//
// See: backups/AI-COPILOT-ENTERPRISE-20261007/MASTER-PROMPT.md (§4.1 S3, Phase E2)

import { createChatWithRetry } from "../ai"
import { db } from "../db"
import {
  getToolsForIndustry,
  toOpenAITools,
  type CopilotToolWithExecutor,
} from "./tool-catalogue"
import { getCapabilityEdges } from "./tool-catalogue"
// Phase E5 — context builder
import {
  buildCopilotSystemContext,
  formatContextForPlannerPrompt,
  type CopilotSystemContext,
} from "./context-builder"

// ─── Types ────────────────────────────────────────────────────────────────

export interface PlannedStep {
  toolSlug: string
  args: any
  reasoning?: string
}

export interface PlannerResult {
  /** The ordered list of tool calls to execute. Empty if the planner emitted a terminal call instead. */
  steps: PlannedStep[]
  /** If the planner emitted `finish`, the summary. */
  finishSummary?: string
  /** If the planner emitted `ask_user`, the question + options. */
  askUserQuestion?: string
  askUserOptions?: string[]
  /** The raw reasoning trace (for the audit log). */
  reasoningTrace: string
  /** Whether the planner succeeded. */
  success: boolean
  error?: string
}

// ─── System prompt builder ─────────────────────────────────────────────────

function buildPlannerSystemPrompt(opts: {
  businessName: string
  businessType: string
  tools: CopilotToolWithExecutor[]
  tenantFacts?: string
  ownerDirectives?: string
  /** Phase E5: rich per-tenant context (replaces tenantFacts + ownerDirectives
   * when provided). Formatted via `formatContextForPlannerPrompt`. */
  systemContextBlock?: string
  /** Phase E5: extra "most relevant tools" block, prepended above the main
   * Available tools list when feature-doc RAG retrieved the top 12 docs. */
  topToolsHint?: string
  /** Phase F3: the role persona (for AI Employees). Prepended to the prompt. */
  rolePersona?: string
}): string {
  const toolList = opts.tools
    .map((t) => `- ${t.slug}: ${t.description}${t.requiresConfirmation ? " [REQUIRES CONFIRMATION]" : ""}`)
    .join("\n")

  // Phase E5 — when a systemContext is provided, it replaces the legacy
  // tenantFacts + ownerDirectives sections (the systemContext already
  // includes both, plus the tenant profile + top tool docs + recent turns).
  // We keep the legacy `tenantFacts` + `ownerDirectives` params for backward
  // compatibility (Phase A tests call plan() directly without a systemContext).
  const contextBlock =
    opts.systemContextBlock ||
    [
      opts.tenantFacts ? `# Per-tenant facts (use these to personalize)\n${opts.tenantFacts}\n` : "",
      opts.ownerDirectives ? `# Owner directives (MUST follow)\n${opts.ownerDirectives}\n` : "",
    ].filter(Boolean).join("\n")

  // Phase F3 — prepend the role persona for AI Employees
  const personaBlock = opts.rolePersona ? `# Role\n${opts.rolePersona}\n` : ""

  return `${personaBlock}You are the Planner for the MindStack AI Copilot at ${opts.businessName} (a ${opts.businessType} business).

Your job is to read the owner's natural-language command and produce a PLAN: an ordered list of tool calls that will accomplish the request. You think BEFORE you act — the Executor will run your plan step-by-step and a Reflector will verify each result.

# Available tools
${toolList}

${opts.topToolsHint ? `# Most relevant tools for this request (feature-doc RAG)\n${opts.topToolsHint}\n` : ""}
# Rules
1. ALWAYS produce a plan that uses the tools above. Do NOT generate prose responses — the Executor will call the tools and the final response will be assembled after.
2. If you have all the information you need, call 'finish' as the LAST step with a 1-2 sentence summary of what will be done.
3. If you are MISSING a required argument you cannot derive (e.g. the user said "create a promotion" but didn't specify the discount %), call 'ask_user' with a clear question and 2-5 concrete options.
4. NEVER call 'ask_user' more than once in a single plan. If multiple args are missing, ask the most important one first.
5. Respect the tool order: if a tool has preconditions (e.g. "create promotion" requires "storefront published"), the plan must check or satisfy them first.
6. For destructive tools (marked [REQUIRES CONFIRMATION]), the Executor will pause and ask the user to confirm before running them. You don't need to ask for confirmation yourself — just include them in the plan.
7. Keep the plan as short as possible. Prefer 1-3 tool calls. Never exceed 6 tool calls in a single plan.
8. If the "Most relevant tools" section above is present, prefer those tools — they were retrieved via semantic RAG as the best matches for the user's command. You may still use other tools if a prerequisite requires it.

${contextBlock}

Respond with tool_calls only — no prose.`
}

// ─── Public API ────────────────────────────────────────────────────────────

/**
 * Plan a course of action for the user's command.
 *
 * @returns PlannerResult with the ordered steps, or a terminal call (finish/ask_user).
 *
 * Phase E5: if `systemContext` is provided, the planner uses the richer
 * per-tenant context (tenant profile + top tool docs from feature-doc RAG +
 * per-tenant facts + owner directives + recent turns) instead of the bare
 * `tenantFacts` + `ownerDirectives` params. Backward compatibility: if
 * `systemContext` is NOT provided, the planner falls back to the legacy
 * behavior (loads tenantFacts from the DB + accepts ownerDirectives param).
 */
export async function plan(params: {
  tenantId: string
  userId: string
  userRole: string
  command: string
  businessName: string
  businessType: string
  conversationHistory?: { role: string; content: string }[]
  ownerDirectives?: string
  /** Phase E5: rich per-tenant context from `buildCopilotSystemContext`. */
  systemContext?: CopilotSystemContext
  /** Phase F3: restrict the planner to a subset of tools (for AI Employees).
   * When undefined, the planner sees all tools. */
  toolsSubset?: string[]
  /** Phase F3: the role persona (for AI Employees).
   * Prepended to the system prompt. */
  rolePersona?: string
}): Promise<PlannerResult> {
  const {
    tenantId,
    command,
    businessName,
    businessType,
    conversationHistory = [],
    ownerDirectives,
    systemContext,
    toolsSubset,
    rolePersona,
  } = params

  // 1. Get the wired, executable tools for this business type so the LLM receives
  //    a clean, token-efficient schema list (<120 tools) instead of 700+ unexecuted stubs.
  let tools: CopilotToolWithExecutor[] = []
  try {
    tools = await getToolsForIndustry(businessType, tenantId, { includeStubs: false })
  } catch (err: any) {
    return { steps: [], reasoningTrace: `Failed to load tools: ${err?.message}`, success: false, error: err?.message }
  }

  // Phase F3: filter tools to the subset (for AI Employees)
  if (toolsSubset && toolsSubset.length > 0) {
    tools = tools.filter((t) => toolsSubset.includes(t.slug))
  }

  if (tools.length === 0) {
    return {
      steps: [],
      reasoningTrace: "No tools available for this business type.",
      success: false,
      error: `No tools available for business type '${businessType}'`,
    }
  }

  // 2. Phase E5: if a systemContext is provided, use it directly (it
  //    already has the tenant facts, owner directives, top tool docs, etc.).
  //    Otherwise fall back to loading tenantFacts from the DB (legacy path).
  let tenantFacts = ""
  let systemContextBlock: string | undefined
  let topToolsHint: string | undefined

  if (systemContext) {
    systemContextBlock = formatContextForPlannerPrompt(systemContext)
    if (systemContext.topToolDocs && systemContext.topToolDocs.length > 0) {
      topToolsHint = systemContext.topToolDocs
        .map((d) => `- ${d.slug}: ${d.description.slice(0, 160)}`)
        .join("\n")
    }
  } else {
    // Legacy path — load per-tenant semantic memory from the DB
    try {
      const memories = await db.copilotTenantSkillMemory.findMany({
        where: { tenantId },
        select: { skillSlug: true, facts: true },
      })
      if (memories.length > 0) {
        tenantFacts = memories.map((m) => `- ${m.skillSlug}: ${m.facts}`).join("\n")
      }
    } catch {
      // ignore — memory is best-effort
    }
  }

  // 3. Build the system prompt
  const systemPrompt = buildPlannerSystemPrompt({
    businessName,
    businessType,
    tools,
    tenantFacts: tenantFacts || undefined,
    ownerDirectives,
    systemContextBlock,
    topToolsHint,
    rolePersona, // Phase F3
  })

  // 4. Build the messages array (system + history + user command)
  const messages: any[] = [
    { role: "system", content: systemPrompt },
    ...conversationHistory.slice(-8).map((m) => ({
      role: m.role === "user" ? "user" : "assistant",
      content: m.content,
    })),
    { role: "user", content: command },
  ]

  // 5. Build the OpenAI-compatible tools array
  const nativeTools = toOpenAITools(tools)

  // 6. Call the LLM with tools enabled + thinking enabled (high-quality plan)
  let completion: any
  try {
    completion = await createChatWithRetry({
      messages,
      tools: nativeTools,
      tool_choice: "auto",
      temperature: 0,
      thinking: { type: "enabled" },
    })
  } catch (err: any) {
    return {
      steps: [],
      reasoningTrace: `Planner LLM call failed: ${err?.message}`,
      success: false,
      error: `Planner LLM call failed: ${err?.message}`,
    }
  }

  const assistantMessage = completion?.choices?.[0]?.message
  const reasoningTrace = assistantMessage?.reasoning || assistantMessage?.thinking_content || "(no reasoning captured)"

  // 7. Parse the response — extract tool_calls (with JSON-array fallback for providers that emit JSON text)
  let rawToolCalls: any[] = assistantMessage?.tool_calls || []
  if (rawToolCalls.length === 0) {
    const rawContent = (assistantMessage?.content || "").trim()
    const jsonMatch = rawContent.match(/```(?:json)?\s*([\s\S]*?)```/i)
    const candidate = (jsonMatch ? jsonMatch[1] : rawContent).trim()
    if (candidate.startsWith("[") || candidate.startsWith("{")) {
      try {
        const parsed = JSON.parse(candidate)
        const arr = Array.isArray(parsed) ? parsed : [parsed]
        const extracted = arr
          .filter((item) => item && typeof (item.tool || item.name) === "string")
          .map((item) => ({
            function: {
              name: String(item.tool || item.name),
              arguments: JSON.stringify(item.arguments || item.args || {}),
            },
          }))
        if (extracted.length > 0) {
          rawToolCalls = extracted
        }
      } catch {
        // Not a JSON tool plan — treat as normal prose summary below
      }
    }
  }

  if (rawToolCalls.length === 0) {
    // No tool calls — the LLM returned prose (e.g. a general answer). Treat as a finish with the prose as summary.
    const prose = (assistantMessage?.content || "").trim()
    if (prose) {
      return {
        steps: [],
        finishSummary: prose,
        reasoningTrace,
        success: true,
      }
    }
    return {
      steps: [],
      reasoningTrace,
      success: false,
      error: "Planner returned no tool calls and no prose.",
    }
  }

  // 8. Convert tool_calls to PlannedStep[]
  const steps: PlannedStep[] = []
  let finishSummary: string | undefined
  let askUserQuestion: string | undefined
  let askUserOptions: string[] | undefined

  for (const tc of rawToolCalls) {
    const toolSlug = tc.function.name
    let args: any = {}
    try {
      args = JSON.parse(tc.function.arguments || "{}")
    } catch {
      args = {}
    }
    if (toolSlug === "finish") {
      finishSummary = args.summary || args.task_complete ? String(args.summary || "") : "Task complete."
    } else if (toolSlug === "ask_user") {
      askUserQuestion = args.question
      askUserOptions = args.options
    } else {
      steps.push({ toolSlug, args })
    }
  }

  return {
    steps,
    finishSummary,
    askUserQuestion,
    askUserOptions,
    reasoningTrace,
    success: true,
  }
}

/**
 * Validate a plan against the capability graph: if any step has unsatisfied
 * prerequisites, return an error. (Phase E2 returns the error; Phase E3
 * will auto-insert prerequisite steps.)
 */
export async function validatePlan(steps: PlannedStep[]): Promise<{ valid: boolean; missing: string[] }> {
  const missing: string[] = []
  const executedSlugs = new Set<string>()
  for (const step of steps) {
    const prereqs = await getCapabilityEdges(step.toolSlug, "prerequisite")
    for (const prereq of prereqs) {
      if (!executedSlugs.has(prereq)) {
        missing.push(`Step '${step.toolSlug}' requires prerequisite '${prereq}' which is not in the plan.`)
      }
    }
    executedSlugs.add(step.toolSlug)
  }
  return { valid: missing.length === 0, missing }
}
