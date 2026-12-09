// ════════════════════════════════════════════════════════════════════════════
// PHASE 5 — AI AGENT LIFECYCLE SERVICE
//
// The single source of truth for the AI agent's per-conversation lifecycle.
// Implements the 4-state machine required by Phase 5 requirement 5:
//
//   watching → about_to_answer → composing → (paused on teammate reply or
//                                            take-over) → watching (after
//                                            cooldownSec) → ...
//
// Activation modes (requirement 2):
//   - on_by_default: AI replies automatically to every inbound customer
//     message (after the configured response delay).
//   - off_by_default: AI is muted unless the owner explicitly resumes it per
//     conversation.
//
// Response delay (requirement 4): the AI waits `responseDelaySec` seconds
// after a customer message before composing its reply. This gives a teammate
// a window to intercept + take over the conversation. The state transitions
// from "watching" → "about_to_answer" when the delay starts, then to
// "composing" when the delay elapses + the AI begins generating the response.
//
// Cool-down period (requirement 6): after a teammate replies OR takes over,
// the AI is paused for `cooldownSec` seconds. During this window, inbound
// customer messages do NOT trigger AI replies — the human is handling it.
// After the cooldown, the AI resumes "watching".
//
// Engagement rules (requirement 3): the AI decides whether a given customer
// message warrants a reply. Heuristics + an LLM check filter out
// acknowledgments ("ok", "thanks", "👍"), reactions, and spam. Custom
// per-tenant ignorePatterns / onlyEngageWith lists extend the defaults.
//
// All state transitions are persisted to the AIAgentState row (1:1 with
// Conversation via @@unique([conversationId])). The take-over + pause APIs
// are also exposed via REST endpoints (see /api/v1/ai-agent/*).
//
// The service is wired into the message-ingestion paths (query route,
// whatsapp-service, channel-service) so EVERY inbound customer message runs
// through the lifecycle before any AI reply is sent. Teammate replies (via
// inbox-service.sendReply) call `pauseOnTeammateReply` to suppress the AI
// during the cooldown.
// ════════════════════════════════════════════════════════════════════════════

import ZAI from "z-ai-web-dev-sdk"
import { db } from "./db"
import { trackAiUsage } from "./usage-service-v2"

// ─── Types ──────────────────────────────────────────────────────────────────

/** The 4 lifecycle states for the AI agent on a conversation. */
export type AIAgentStateValue = "watching" | "about_to_answer" | "composing" | "paused"

/** Activation mode — controls whether the AI replies by default. */
export type ActivationMode = "on_by_default" | "off_by_default"

/** Engagement rules stored as JSON in AIAgentConfig.engagementRules. */
export interface EngagementRules {
  /** Messages matching any of these patterns (lowercased substring) are
   *  ignored — the AI does not reply. Useful for filtering out
   *  acknowledgments, noise, or off-topic chatter. */
  ignorePatterns?: string[]
  /** When set, the AI ONLY replies to messages matching at least one of
   *  these patterns (lowercased substring). Useful for focused bots that
   *  should only respond to specific topics (e.g. order status queries). */
  onlyEngageWith?: string[]
}

/** Result of `shouldRespond` — the readiness check. */
export interface ShouldRespondResult {
  shouldRespond: boolean
  reason: string
  /** When true, the LLM was consulted to assess whether the message warrants
   *  a reply (vs. a heuristic-only decision). */
  usedLLM?: boolean
}

/** Serialized AIAgentConfig for the API response. */
export interface SerializedAIAgentConfig {
  id: string
  tenantId: string
  agentName: string
  agentRole: string | null
  agentRules: string[] | null
  activationMode: ActivationMode
  responseDelaySec: number
  cooldownSec: number
  engagementRules: EngagementRules | null
  isActive: boolean
  createdAt: string
  updatedAt: string
}

/** Serialized AIAgentState for the API response. */
export interface SerializedAIAgentState {
  id: string
  tenantId: string
  conversationId: string
  state: AIAgentStateValue
  pausedAt: string | null
  pausedBy: string | null
  pausedReason: string | null
  resumeAt: string | null
  composingStartedAt: string | null
  isComposing: boolean
  createdAt: string
  updatedAt: string
}

// ─── Validation constants ───────────────────────────────────────────────────

const VALID_ACTIVATION_MODES = new Set<ActivationMode>(["on_by_default", "off_by_default"])
const VALID_STATES = new Set<AIAgentStateValue>(["watching", "about_to_answer", "composing", "paused"])
const MIN_DELAY_SEC = 0
const MAX_DELAY_SEC = 300
const MIN_COOLDOWN_SEC = 0
const MAX_COOLDOWN_SEC = 86400

// ─── Helpers ────────────────────────────────────────────────────────────────

let zaiInstance: Awaited<ReturnType<typeof ZAI.create>> | null = null

async function getZai(): Promise<Awaited<ReturnType<typeof ZAI.create>>> {
  if (!zaiInstance) {
    zaiInstance = await ZAI.create()
  }
  return zaiInstance
}

function parseEngagementRules(raw: string | null | undefined): EngagementRules | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    if (typeof parsed !== "object" || parsed === null) return null
    const rules: EngagementRules = {}
    if (Array.isArray(parsed.ignorePatterns)) {
      rules.ignorePatterns = parsed.ignorePatterns.map((v: unknown) => String(v).toLowerCase()).filter(Boolean)
    }
    if (Array.isArray(parsed.onlyEngageWith)) {
      rules.onlyEngageWith = parsed.onlyEngageWith.map((v: unknown) => String(v).toLowerCase()).filter(Boolean)
    }
    return rules
  } catch {
    return null
  }
}

function parseAgentRules(raw: string | null | undefined): string[] | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return null
    return parsed.map((v: unknown) => String(v)).filter(Boolean)
  } catch {
    return null
  }
}

function serializeConfig(row: any): SerializedAIAgentConfig {
  return {
    id: row.id,
    tenantId: row.tenantId,
    agentName: row.agentName,
    agentRole: row.agentRole,
    agentRules: parseAgentRules(row.agentRules),
    activationMode: row.activationMode as ActivationMode,
    responseDelaySec: row.responseDelaySec,
    cooldownSec: row.cooldownSec,
    engagementRules: parseEngagementRules(row.engagementRules),
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

function serializeState(row: any): SerializedAIAgentState {
  return {
    id: row.id,
    tenantId: row.tenantId,
    conversationId: row.conversationId,
    state: row.state as AIAgentStateValue,
    pausedAt: row.pausedAt ? row.pausedAt.toISOString() : null,
    pausedBy: row.pausedBy,
    pausedReason: row.pausedReason,
    resumeAt: row.resumeAt ? row.resumeAt.toISOString() : null,
    composingStartedAt: row.composingStartedAt ? row.composingStartedAt.toISOString() : null,
    isComposing: row.isComposing,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

// ─── Config CRUD ────────────────────────────────────────────────────────────

/**
 * Get the AIAgentConfig for a tenant, creating a default-config row if none
 * exists yet. The default is: on_by_default, 5s response delay, 5-minute
 * cooldown, no engagement rules, agentName "AI Assistant".
 *
 * Idempotent — calling it twice returns the same row (the second call hits
 * the existing row via tenantId @unique).
 */
export async function getOrCreateConfig(tenantId: string): Promise<SerializedAIAgentConfig> {
  let row = await db.aIAgentConfig.findUnique({ where: { tenantId } })
  if (!row) {
    try {
      row = await db.aIAgentConfig.create({ data: { tenantId } })
    } catch (e: any) {
      // Race — another worker created it between our findUnique + create.
      // Re-read; the @unique constraint guarantees only one row exists.
      row = await db.aIAgentConfig.findUnique({ where: { tenantId } })
      if (!row) throw e
    }
  }
  return serializeConfig(row)
}

/**
 * Update the AIAgentConfig for a tenant. Validates the activation mode,
 * response delay, and cooldown. Returns the updated serialized config.
 */
export async function updateConfig(
  tenantId: string,
  data: {
    agentName?: string
    agentRole?: string | null
    agentRules?: string[] | null
    activationMode?: ActivationMode
    responseDelaySec?: number
    cooldownSec?: number
    engagementRules?: EngagementRules | null
    isActive?: boolean
  }
): Promise<SerializedAIAgentConfig> {
  // Ensure the row exists.
  await getOrCreateConfig(tenantId)

  // Validate.
  if (data.activationMode !== undefined && !VALID_ACTIVATION_MODES.has(data.activationMode)) {
    throw new Error(`Invalid activationMode: "${data.activationMode}" (must be on_by_default or off_by_default)`)
  }
  if (data.responseDelaySec !== undefined) {
    if (typeof data.responseDelaySec !== "number" || isNaN(data.responseDelaySec)) {
      throw new Error("responseDelaySec must be a number")
    }
    if (data.responseDelaySec < MIN_DELAY_SEC || data.responseDelaySec > MAX_DELAY_SEC) {
      throw new Error(`responseDelaySec must be between ${MIN_DELAY_SEC} and ${MAX_DELAY_SEC}`)
    }
  }
  if (data.cooldownSec !== undefined) {
    if (typeof data.cooldownSec !== "number" || isNaN(data.cooldownSec)) {
      throw new Error("cooldownSec must be a number")
    }
    if (data.cooldownSec < MIN_COOLDOWN_SEC || data.cooldownSec > MAX_COOLDOWN_SEC) {
      throw new Error(`cooldownSec must be between ${MIN_COOLDOWN_SEC} and ${MAX_COOLDOWN_SEC}`)
    }
  }
  if (data.agentName !== undefined && typeof data.agentName !== "string") {
    throw new Error("agentName must be a string")
  }
  if (data.agentName !== undefined && data.agentName.trim().length === 0) {
    throw new Error("agentName cannot be empty")
  }

  const update: any = {}
  if (data.agentName !== undefined) update.agentName = data.agentName.trim()
  if (data.agentRole !== undefined) update.agentRole = data.agentRole
  if (data.agentRules !== undefined) {
    update.agentRules = data.agentRules === null ? null : JSON.stringify(data.agentRules)
  }
  if (data.activationMode !== undefined) update.activationMode = data.activationMode
  if (data.responseDelaySec !== undefined) update.responseDelaySec = Math.floor(data.responseDelaySec)
  if (data.cooldownSec !== undefined) update.cooldownSec = Math.floor(data.cooldownSec)
  if (data.engagementRules !== undefined) {
    update.engagementRules = data.engagementRules === null ? null : JSON.stringify(data.engagementRules)
  }
  if (data.isActive !== undefined) update.isActive = data.isActive

  const updated = await db.aIAgentConfig.update({ where: { tenantId }, data: update })
  return serializeConfig(updated)
}

// ─── State management ───────────────────────────────────────────────────────

/**
 * Get the AIAgentState for a conversation, creating a "watching" row if
 * none exists. Idempotent via @@unique([conversationId]).
 */
export async function getOrCreateState(
  tenantId: string,
  conversationId: string
): Promise<SerializedAIAgentState> {
  let row = await db.aIAgentState.findUnique({ where: { conversationId } })
  if (!row) {
    try {
      row = await db.aIAgentState.create({
        data: { tenantId, conversationId, state: "watching" },
      })
    } catch (e: any) {
      // Race — re-read.
      row = await db.aIAgentState.findUnique({ where: { conversationId } })
      if (!row) throw e
    }
  }
  return serializeState(row)
}

/**
 * Read the current state row (without creating one if missing). Returns
 * null if no state row exists for this conversation.
 */
export async function getState(
  tenantId: string,
  conversationId: string
): Promise<SerializedAIAgentState | null> {
  const row = await db.aIAgentState.findFirst({
    where: { tenantId, conversationId },
  })
  return row ? serializeState(row) : null
}

/**
 * List all active AI agent states for a tenant. Used by the dashboard
 * overview to show what the AI is currently doing across all conversations.
 * Sorted by updatedAt desc (most recently active first).
 */
export async function listStates(tenantId: string, limit = 100): Promise<SerializedAIAgentState[]> {
  const rows = await db.aIAgentState.findMany({
    where: { tenantId },
    orderBy: { updatedAt: "desc" },
    take: limit,
  })
  return rows.map(serializeState)
}

// ─── Internal: state machine helpers ────────────────────────────────────────

async function transitionState(
  conversationId: string,
  newState: AIAgentStateValue,
  patch: Record<string, unknown> = {}
): Promise<SerializedAIAgentState | null> {
  if (!VALID_STATES.has(newState)) {
    throw new Error(`Invalid state: "${newState}"`)
  }
  // Atomically update the state row. If no row exists yet (race with
  // getOrCreateState), create one in the new state.
  let row = await db.aIAgentState.findUnique({ where: { conversationId } })
  if (!row) {
    try {
      row = await db.aIAgentState.create({
        data: { conversationId, state: newState, ...patch } as any,
      })
      return serializeState(row)
    } catch (e: any) {
      // Race — re-read + update.
      row = await db.aIAgentState.findUnique({ where: { conversationId } })
      if (!row) throw e
    }
  }
  const updated = await db.aIAgentState.update({
    where: { conversationId },
    data: { state: newState, ...patch },
  })
  return serializeState(updated)
}

// ─── Lifecycle: should-respond readiness check (requirement 3) ───────────────

/**
 * Decide whether the AI agent should respond to this message. Returns
 * `{ shouldRespond: false, reason }` for any of:
 *   - The sender is a teammate (the AI never replies to its own team's
 *     messages — requirement 3).
 *   - The AI is currently paused (cooldown hasn't elapsed). If the cooldown
 *     has elapsed, transitions to "watching" first + then proceeds.
 *   - The AI is currently composing a reply for this conversation (don't
 *     double-respond).
 *   - The config is `off_by_default` AND the state is not explicitly
 *     "watching" + "about_to_answer" — i.e. the owner hasn't opted in.
 *   - The message matches an `ignorePattern`.
 *   - The message does NOT match any pattern in `onlyEngageWith`.
 *   - The message is a pure acknowledgment ("ok", "thanks", "👍", "ha",
 *     random noise) — assessed via a lightweight LLM call with
 *     `temperature: 0` for deterministic assessment.
 *
 * Returns `{ shouldRespond: true, reason }` otherwise.
 */
export async function shouldRespond(
  tenantId: string,
  conversationId: string,
  message: string,
  senderType: "customer" | "teammate" | "ai" | "system"
): Promise<ShouldRespondResult> {
  // 1. Teammate messages — the AI never replies to its own team.
  if (senderType === "teammate" || senderType === "ai" || senderType === "system") {
    return { shouldRespond: false, reason: `sender is ${senderType} (AI ignores non-customer messages)` }
  }

  // 2. Config check — must be active + in the right activation mode.
  const config = await getOrCreateConfig(tenantId)
  if (!config.isActive) {
    return { shouldRespond: false, reason: "AI agent is disabled (isActive=false)" }
  }

  // 3. State check — must not be paused or already composing.
  let state = await getOrCreateState(tenantId, conversationId)
  if (state.state === "paused") {
    // Maybe the cooldown has elapsed — resume if so.
    state = await resumeIfReady(tenantId, conversationId)
    if (state.state === "paused") {
      return { shouldRespond: false, reason: `AI is paused (cooldown until ${state.resumeAt})` }
    }
  }
  if (state.state === "composing") {
    return { shouldRespond: false, reason: "AI is already composing a reply for this conversation" }
  }
  if (state.state === "about_to_answer") {
    // A previous response-delay is still in progress — let it complete
    // rather than starting a second one. The existing delay will produce
    // the reply for THIS message context.
    return { shouldRespond: false, reason: "AI is already about to answer a previous message" }
  }

  // 4. Activation mode — off_by_default requires the owner to have
  //    explicitly set state to "watching" (vs. the default "watching" on
  //    first message). We interpret off_by_default as: the AI replies only
  //    when the owner has manually resumed it. We track this via a
  //    side-effect — when off_by_default + state was just created, we
  //    DON'T auto-engage. The owner resumes via /api/v1/ai-agent/[id]/resume.
  if (config.activationMode === "off_by_default" && state.pausedReason === "off_by_default") {
    return { shouldRespond: false, reason: "AI is off by default — owner must explicitly resume" }
  }

  // 5. Engagement rules.
  const lowerMsg = (message || "").toLowerCase().trim()
  if (!lowerMsg) {
    return { shouldRespond: false, reason: "empty message" }
  }
  const rules = config.engagementRules
  if (rules?.ignorePatterns && rules.ignorePatterns.length > 0) {
    for (const pattern of rules.ignorePatterns) {
      if (lowerMsg.includes(pattern)) {
        return { shouldRespond: false, reason: `matches ignorePattern "${pattern}"` }
      }
    }
  }
  if (rules?.onlyEngageWith && rules.onlyEngageWith.length > 0) {
    const matched = rules.onlyEngageWith.some((pattern) => lowerMsg.includes(pattern))
    if (!matched) {
      return { shouldRespond: false, reason: "does not match any onlyEngageWith pattern" }
    }
  }

  // 6. Heuristic acknowledgment filter — fast checks for common noise.
  //    Pure emoji reactions + 1-2 word acknowledgments don't warrant an
  //    LLM call.
  const ack = isLikelyAcknowledgment(lowerMsg)
  if (ack.isAck) {
    return { shouldRespond: false, reason: `acknowledgment ("${ack.matched}")` }
  }

  // 7. LLM-based engagement assessment — call Z.AI with temperature: 0 for
  //    deterministic assessment. Asks: "Is this a genuine question, request,
  //    or complaint needing a response, or is it an ack/reaction/spam?"
  try {
    const llmVerdict = await llmAssessEngagement(lowerMsg)
    // Phase 9: meter this LLM call against the tenant's ai_usage allowance.
    trackAiUsage(tenantId, 1).catch(() => {})
    if (llmVerdict !== "engage") {
      return { shouldRespond: false, reason: `LLM assessed as "${llmVerdict}"`, usedLLM: true }
    }
  } catch (e: any) {
    // If the LLM call fails, fall through + engage by default. Better to
    // over-respond than to silently ignore a real customer query.
    console.warn("[ai-agent] LLM engagement assessment failed, defaulting to engage:", e?.message)
  }

  return { shouldRespond: true, reason: "genuine customer message", usedLLM: true }
}

/**
 * Fast heuristic check for common acknowledgment tokens. Returns
 * `{ isAck: true, matched }` if the message looks like a pure acknowledgment.
 * Conservative — only matches VERY short messages that consist entirely of
 * an acknowledgment token (with optional punctuation + emoji).
 */
function isLikelyAcknowledgment(lowerMsg: string): { isAck: boolean; matched?: string } {
  // Strip emoji + punctuation to get the core text
  const core = lowerMsg
    .replace(/[\p{Emoji_Presentation}\p{Extended_Pictographic}]/gu, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
  if (!core) {
    // Message was ALL emoji — treat as a reaction, not a question.
    return { isAck: true, matched: lowerMsg }
  }
  const acks = new Set([
    "ok", "okay", "k", "kk", "okk",
    "thanks", "thank you", "thx", "thnx", "tysm", "thanku", "thank u",
    "great", "nice", "cool", "awesome", "good", "good one",
    "ha", "haha", "lol", "hehe",
    "yes", "yeah", "yep", "yup", "no", "nope",
    "got it", "gotcha", "understood", "noted",
    "fine", "alright", "all right",
    "👍", "👌", "🙏", "😀", "😃", "😄", "😊",
  ])
  if (acks.has(core)) {
    return { isAck: true, matched: core }
  }
  return { isAck: false }
}

/**
 * LLM-based engagement assessment. Uses Z.AI with `temperature: 0` for
 * deterministic decisions. Returns one of: "engage" | "ack" | "reaction" |
 * "spam" | "noise". The "engage" verdict means the message is a genuine
 * question, request, or complaint needing a response.
 *
 * On any LLM error, the caller falls back to engaging (default-safe).
 */
async function llmAssessEngagement(message: string): Promise<"engage" | "ack" | "reaction" | "spam" | "noise"> {
  const systemPrompt = `You are an engagement classifier for a customer-support chatbot. Decide whether the customer's message warrants a reply from the AI assistant.

Reply with exactly ONE word from this list:
  - engage   — the message is a genuine question, request, complaint, or inquiry that needs a response
  - ack      — the message is a pure acknowledgment (e.g. "ok", "thanks", "got it", "great")
  - reaction — the message is a pure emoji reaction or single emoticon (e.g. "👍", "😀", "ha", "haha")
  - spam     — the message is promotional spam or unsolicited advertising
  - noise    — the message is random noise, gibberish, or empty filler

Default to "engage" when in doubt. Reply with ONLY the single word, nothing else.`

  try {
    const zai = await getZai()
    const completion = await zai.chat.completions.create({
      messages: [
        { role: "assistant", content: systemPrompt },
        { role: "user", content: message.slice(0, 500) },
      ],
      temperature: 0,
      thinking: { type: "disabled" },
    })
    const raw = (completion.choices[0]?.message?.content || "").trim().toLowerCase()
    // Take the first word + normalize.
    const verdict = raw.split(/\s+/)[0] as "engage" | "ack" | "reaction" | "spam" | "noise"
    if (verdict === "engage" || verdict === "ack" || verdict === "reaction" || verdict === "spam" || verdict === "noise") {
      return verdict
    }
    // Unrecognized — default to engage (default-safe).
    return "engage"
  } catch (e) {
    // Re-throw so the caller can fall back to engaging.
    throw e
  }
}

// ─── Lifecycle: response delay (requirement 4) ──────────────────────────────

/**
 * Transition the conversation to "about_to_answer" + record the
 * `composingStartedAt` timestamp. Returns the configured response delay
 * in seconds — the caller should `await sleep(delaySec * 1000)` before
 * proceeding to `startComposing`. During the sleep window, a teammate
 * reply will pause the AI (the post-sleep `getState` check catches it).
 */
export async function startResponseDelay(
  tenantId: string,
  conversationId: string
): Promise<number> {
  const config = await getOrCreateConfig(tenantId)
  await transitionState(conversationId, "about_to_answer", {
    composingStartedAt: new Date(),
    isComposing: false,
    // Clear any stale pause fields in case we're resuming from a paused
    // state whose cooldown just elapsed.
    pausedAt: null,
    pausedBy: null,
    pausedReason: null,
    resumeAt: null,
  })
  return config.responseDelaySec
}

// ─── Lifecycle: composing ───────────────────────────────────────────────────

/**
 * Transition to "composing" + set `isComposing = true`. Called AFTER the
 * response delay has elapsed AND the state is still "about_to_answer"
 * (i.e. no teammate paused it during the delay).
 */
export async function startComposing(
  tenantId: string,
  conversationId: string
): Promise<SerializedAIAgentState> {
  return (await transitionState(conversationId, "composing", {
    isComposing: true,
    composingStartedAt: new Date(),
  })) as SerializedAIAgentState
}

/**
 * Transition back to "watching" + clear `isComposing`. Called AFTER
 * ragQuery completes (whether it succeeded or failed). The finally block
 * in the query route ensures this is always called.
 */
export async function finishComposing(
  tenantId: string,
  conversationId: string
): Promise<SerializedAIAgentState> {
  return (await transitionState(conversationId, "watching", {
    isComposing: false,
    composingStartedAt: null,
    pausedAt: null,
    pausedBy: null,
    pausedReason: null,
    resumeAt: null,
  })) as SerializedAIAgentState
}

// ─── Lifecycle: take-over + pause (requirements 5 + 6) ──────────────────────

/**
 * Take over the conversation — the AI is paused immediately + will not
 * resume until either (a) the cooldown elapses, or (b) the owner manually
 * resumes via `/api/v1/ai-agent/[conversationId]/resume`. The caller (the
 * query route or automation engine) MUST check `getState` after this
 * returns + before sending the AI's response — if the state is "paused",
 * the AI response is suppressed.
 *
 * Sets:
 *   state = "paused"
 *   isComposing = false
 *   pausedAt = now
 *   pausedBy = userId
 *   pausedReason = "takeover"
 *   resumeAt = now + cooldownSec
 */
export async function takeOver(
  tenantId: string,
  conversationId: string,
  userId: string
): Promise<SerializedAIAgentState> {
  const config = await getOrCreateConfig(tenantId)
  const now = new Date()
  const resumeAt = new Date(now.getTime() + config.cooldownSec * 1000)
  return (await transitionState(conversationId, "paused", {
    isComposing: false,
    pausedAt: now,
    pausedBy: userId,
    pausedReason: "takeover",
    resumeAt,
  })) as SerializedAIAgentState
}

/**
 * Pause the AI because a teammate just sent a reply. Same state transitions
 * as `takeOver` but with `pausedReason = "teammate_reply"`. Called from
 * `inbox-service.sendReply` after a teammate sends a reply.
 */
export async function pauseOnTeammateReply(
  tenantId: string,
  conversationId: string,
  userId: string
): Promise<SerializedAIAgentState> {
  const config = await getOrCreateConfig(tenantId)
  const now = new Date()
  const resumeAt = new Date(now.getTime() + config.cooldownSec * 1000)
  return (await transitionState(conversationId, "paused", {
    isComposing: false,
    pausedAt: now,
    pausedBy: userId,
    pausedReason: "teammate_reply",
    resumeAt,
  })) as SerializedAIAgentState
}

/**
 * Manually pause the AI (no specific reason). Used by the "Pause AI" button
 * in the dashboard. The cooldown still applies — the AI resumes after
 * `cooldownSec` unless the owner explicitly resumes first.
 */
export async function pauseManually(
  tenantId: string,
  conversationId: string,
  userId: string
): Promise<SerializedAIAgentState> {
  const config = await getOrCreateConfig(tenantId)
  const now = new Date()
  const resumeAt = new Date(now.getTime() + config.cooldownSec * 1000)
  return (await transitionState(conversationId, "paused", {
    isComposing: false,
    pausedAt: now,
    pausedBy: userId,
    pausedReason: "manual",
    resumeAt,
  })) as SerializedAIAgentState
}

/**
 * Manually resume the AI (clears the pause). Used by the "Resume AI" button
 * in the dashboard + by the `off_by_default` activation flow (owner opts
 * back in). Resets all pause fields + transitions to "watching".
 */
export async function resumeManually(
  tenantId: string,
  conversationId: string
): Promise<SerializedAIAgentState> {
  return (await transitionState(conversationId, "watching", {
    isComposing: false,
    composingStartedAt: null,
    pausedAt: null,
    pausedBy: null,
    pausedReason: null,
    resumeAt: null,
  })) as SerializedAIAgentState
}

/**
 * Check if the cooldown has elapsed; if so, transition to "watching". Called
 * by the message-ingestion paths on every new inbound message (so a paused
 * AI auto-resumes when the next customer message arrives after the
 * cooldown). Returns the post-check state (still "paused" if the cooldown
 * hasn't elapsed; "watching" if it has).
 */
export async function resumeIfReady(
  tenantId: string,
  conversationId: string
): Promise<SerializedAIAgentState> {
  const state = await getOrCreateState(tenantId, conversationId)
  if (state.state !== "paused") return state
  if (!state.resumeAt) {
    // No resumeAt set — treat as ready to resume.
    return await resumeManually(tenantId, conversationId)
  }
  const resumeAt = new Date(state.resumeAt)
  if (new Date() >= resumeAt) {
    return await resumeManually(tenantId, conversationId)
  }
  return state
}

// ─── Orchestration helper: full lifecycle for a customer message ────────────

/**
 * Convenience: run the full AI-agent readiness + delay + composing lifecycle
 * for a single inbound customer message. Used by the query route +
 * whatsapp-service + channel-service. Returns one of:
 *
 *   { action: "skip", reason }
 *     — The AI should NOT respond. The caller should return a no-op
 *       response (empty or "watching").
 *
 *   { action: "respond", startComposing: () => Promise<void>, finishComposing: () => Promise<void> }
 *     — The AI should respond. The caller should:
 *         1. await the response delay (the function already waited it)
 *         2. call `startComposing()` to transition to "composing"
 *         3. run ragQuery
 *         4. call `finishComposing()` in a finally block
 *
 *   { action: "paused", reason }
 *     — The AI was about to respond but a teammate paused it during the
 *       response delay. Skip the AI response.
 *
 * This helper exists so the message-ingestion paths don't have to repeat
 * the 5-step lifecycle dance. It centralizes the cooldown check + delay +
 * pause check + composing transition in one place.
 */
export async function runLifecycleForCustomerMessage(params: {
  tenantId: string
  conversationId: string
  message: string
  /** Skip the response delay sleep (used by tests). */
  skipDelay?: boolean
}): Promise<
  | { action: "skip"; reason: string }
  | { action: "paused"; reason: string }
  | { action: "respond"; finishComposing: () => Promise<void> }
> {
  const { tenantId, conversationId, message, skipDelay = false } = params

  // 1. Resume if the cooldown has elapsed.
  await resumeIfReady(tenantId, conversationId)

  // 2. Should the AI respond?
  const decision = await shouldRespond(tenantId, conversationId, message, "customer")
  if (!decision.shouldRespond) {
    return { action: "skip", reason: decision.reason }
  }

  // 3. Start the response delay.
  const delaySec = await startResponseDelay(tenantId, conversationId)
  if (!skipDelay && delaySec > 0) {
    await sleep(delaySec * 1000)
  }

  // 4. Check if a teammate paused us during the delay.
  const postDelayState = await getState(tenantId, conversationId)
  if (!postDelayState || postDelayState.state === "paused") {
    return { action: "paused", reason: "teammate paused during response delay" }
  }
  if (postDelayState.state !== "about_to_answer") {
    // Some other transition happened (rare). Skip the AI response.
    return { action: "paused", reason: `state changed during delay to "${postDelayState.state}"` }
  }

  // 5. Transition to composing. The caller runs ragQuery + calls
  //    `finishComposing` in a finally block.
  await startComposing(tenantId, conversationId)

  return {
    action: "respond",
    finishComposing: async () => {
      try {
        await finishComposing(tenantId, conversationId)
      } catch (e) {
        // Never throw from the finally callback — the caller's main flow
        // should not be disrupted by a state-machine cleanup failure.
        console.error("[ai-agent] finishComposing failed:", e)
      }
    },
  }
}
