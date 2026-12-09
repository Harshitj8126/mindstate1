// ai-copilot-service.ts — Phase A: Unified Agent Orchestrator service.
//
// Session + message + feedback + directive + persona management for the
// AI Copilot dashboard tab. The AI Copilot is an ADDITION to the existing
// 21 dashboard tabs — it does NOT replace them. Owners can NL-command
// across tabs OR still click tabs manually.
//
// Models: AICopilotSession, AICopilotMessage, OwnerDirective, AIPersonaOverride
// (defined in prisma/schema.prisma — Phase A block at end).
//
// Used by:
//   - src/lib/ai-agent.ts (the orchestrator that calls processOwnerCommand)
//   - 12 routes under /api/v1/ai-copilot/*
//   - src/components/dashboard/tabs/ai-copilot-tab.tsx (UI)

import { db } from "./db"

// ─── Types ──────────────────────────────────────────────────────────────────

export interface CopilotSessionSummary {
  id: string
  title: string | null
  isActive: boolean
  lastMessageAt: string
  createdAt: string
  messageCount: number
}

export interface CopilotMessageSummary {
  id: string
  role: string
  content: string
  intent: string | null
  plan: any
  actionsTaken: any
  reasoningTrace: string | null
  feedback: string | null
  feedbackNote: string | null
  followUpSuggestions: string[]
  createdAt: string
}

export interface OwnerDirectiveSummary {
  id: string
  directive: string
  category: string
  ruleJson: any
  isHardLimit: boolean
  isActive: boolean
  createdBy: string
  createdAt: string
}

export interface PersonaOverrideSummary {
  id: string
  overrideText: string
  category: string
  isActive: boolean
  createdBy: string
  createdAt: string
}

// ─── Session Management ─────────────────────────────────────────────────────

export async function createSession(
  tenantId: string,
  userId: string,
  title?: string
): Promise<{ id: string; title: string | null; createdAt: string }> {
  const session = await db.aICopilotSession.create({
    data: { tenantId, userId, title: title ?? null, isActive: true },
  })
  return { id: session.id, title: session.title, createdAt: session.createdAt.toISOString() }
}

export async function getSession(
  tenantId: string,
  sessionId: string
): Promise<{ id: string; title: string | null; isActive: boolean; createdAt: string } | null> {
  const s = await db.aICopilotSession.findFirst({
    where: { id: sessionId, tenantId },
    select: { id: true, title: true, isActive: true, createdAt: true, messages: { select: { id: true }, take: 1 } },
  })
  if (!s) return null
  return { id: s.id, title: s.title, isActive: s.isActive, createdAt: s.createdAt.toISOString() }
}

export async function listSessions(
  tenantId: string,
  userId: string,
  limit = 10
): Promise<CopilotSessionSummary[]> {
  const sessions = await db.aICopilotSession.findMany({
    where: { tenantId, userId, isActive: true },
    orderBy: { lastMessageAt: "desc" },
    take: limit,
    select: {
      id: true,
      title: true,
      isActive: true,
      lastMessageAt: true,
      createdAt: true,
      _count: { select: { messages: true } },
    },
  })
  return sessions.map((s) => ({
    id: s.id,
    title: s.title,
    isActive: s.isActive,
    lastMessageAt: s.lastMessageAt.toISOString(),
    createdAt: s.createdAt.toISOString(),
    messageCount: s._count.messages,
  }))
}

export async function deleteSession(tenantId: string, sessionId: string): Promise<void> {
  // First verify the session belongs to the tenant
  const s = await db.aICopilotSession.findFirst({ where: { id: sessionId, tenantId }, select: { id: true } })
  if (!s) throw new Error(`Session ${sessionId} not found`)
  await db.aICopilotSession.delete({ where: { id: sessionId } })
}

export async function renameSession(
  tenantId: string,
  sessionId: string,
  title: string
): Promise<void> {
  const s = await db.aICopilotSession.findFirst({ where: { id: sessionId, tenantId }, select: { id: true } })
  if (!s) throw new Error(`Session ${sessionId} not found`)
  await db.aICopilotSession.update({ where: { id: sessionId }, data: { title } })
}

// ─── Message Management ─────────────────────────────────────────────────────

export async function appendMessage(
  sessionId: string,
  tenantId: string,
  role: string,
  content: string,
  extras?: Partial<{
    modality: string
    intent: string
    plan: any
    actionsTaken: any
    reasoningTrace: string
    feedback: string
    feedbackNote: string
    followUpSuggestions: string[]
    imageUrl: string  // Phase D
  }>
): Promise<{ id: string; createdAt: string }> {
  const msg = await db.aICopilotMessage.create({
    data: {
      sessionId,
      tenantId,
      role,
      content,
      modality: extras?.modality ?? "text",
      intent: extras?.intent ?? null,
      plan: extras?.plan ? JSON.stringify(extras.plan) : null,
      actionsTaken: extras?.actionsTaken ? JSON.stringify(extras.actionsTaken) : null,
      reasoningTrace: extras?.reasoningTrace ?? null,
      feedback: extras?.feedback ?? null,
      feedbackNote: extras?.feedbackNote ?? null,
      followUpSuggestions: extras?.followUpSuggestions ? JSON.stringify(extras.followUpSuggestions) : null,
      imageUrl: (extras as any)?.imageUrl ?? null,
    },
  })
  // Update session's lastMessageAt + auto-title (if first message + no title yet)
  await db.aICopilotSession.update({
    where: { id: sessionId },
    data: { lastMessageAt: new Date() },
  })
  const sess = await db.aICopilotSession.findUnique({ where: { id: sessionId }, select: { title: true, messages: { select: { content: true }, take: 1, orderBy: { createdAt: "asc" } } } })
  if (sess && !sess.title && role === "user" && content.length > 0) {
    const autoTitle = content.slice(0, 60) + (content.length > 60 ? "…" : "")
    await db.aICopilotSession.update({ where: { id: sessionId }, data: { title: autoTitle } })
  }
  return { id: msg.id, createdAt: msg.createdAt.toISOString() }
}

export async function listMessages(
  tenantId: string,
  sessionId: string,
  limit = 50
): Promise<CopilotMessageSummary[]> {
  // Verify the session belongs to the tenant
  const s = await db.aICopilotSession.findFirst({ where: { id: sessionId, tenantId }, select: { id: true } })
  if (!s) return []
  const msgs = await db.aICopilotMessage.findMany({
    where: { sessionId },
    orderBy: { createdAt: "asc" },
    take: limit,
  })
  return msgs.map((m) => ({
    id: m.id,
    role: m.role,
    content: m.content,
    intent: m.intent,
    plan: m.plan ? safeParse(m.plan) : null,
    actionsTaken: m.actionsTaken ? safeParse(m.actionsTaken) : null,
    reasoningTrace: m.reasoningTrace,
    feedback: m.feedback,
    feedbackNote: m.feedbackNote,
    followUpSuggestions: m.followUpSuggestions ? safeParse(m.followUpSuggestions) : [],
    imageUrl: (m as any).imageUrl ?? null,  // Phase D
    createdAt: m.createdAt.toISOString(),
  }))
}

function safeParse(s: string): any {
  try { return JSON.parse(s) } catch { return null }
}

// ─── Feedback ───────────────────────────────────────────────────────────────

export async function recordFeedback(
  tenantId: string,
  messageId: string,
  feedback: "up" | "down",
  note?: string
): Promise<void> {
  const msg = await db.aICopilotMessage.findFirst({ where: { id: messageId, tenantId }, select: { id: true } })
  if (!msg) throw new Error(`Message ${messageId} not found`)
  await db.aICopilotMessage.update({
    where: { id: messageId },
    data: { feedback, feedbackNote: note ?? null },
  })
}

// ─── Suggested Commands ─────────────────────────────────────────────────────

export async function getSuggestedCommands(tenantId: string): Promise<string[]> {
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { businessType: true },
  })
  const base = ["Today's sales", "Top 3 customers", "Low stock items", "Weekly report"]
  const byType: Record<string, string[]> = {
    restaurant: ["Today's reservations", "Kitchen wait time", "Top selling dishes"],
    medical_store: ["Expiring drugs in 60 days", "Refill reminders due"],
    electronics: ["Warranty expiring in 30 days", "Service requests pending"],
    salon: ["Today's appointments", "Stylist availability"],
    real_estate: ["Active leads", "Site visits scheduled"],
    msme: ["Compliance deadlines", "Outstanding invoices"],
    retail: ["Reorder needed", "Top selling items"],
    auto_service: ["Active service jobs", "Parts low in stock"],
    travel: ["Pending bookings", "Visa queries pending"],
    agency: ["Active client campaigns", "Team workload"],
  }
  return [...base, ...(byType[tenant?.businessType ?? ""] ?? [])]
}

// ─── Owner Directives ───────────────────────────────────────────────────────

export async function createOwnerDirective(
  tenantId: string,
  userId: string,
  directive: string,
  category: string,
  isHardLimit = false,
  ruleJson?: any,
  sessionId?: string
): Promise<OwnerDirectiveSummary> {
  const d = await db.ownerDirective.create({
    data: {
      tenantId,
      directive,
      category,
      isHardLimit,
      ruleJson: ruleJson ? JSON.stringify(ruleJson) : null,
      createdFromSessionId: sessionId ?? null,
      createdBy: userId,
    },
  })
  return {
    id: d.id,
    directive: d.directive,
    category: d.category,
    ruleJson: d.ruleJson ? safeParse(d.ruleJson) : null,
    isHardLimit: d.isHardLimit,
    isActive: d.isActive,
    createdBy: d.createdBy,
    createdAt: d.createdAt.toISOString(),
  }
}

export async function listOwnerDirectives(
  tenantId: string,
  includeInactive = false
): Promise<OwnerDirectiveSummary[]> {
  const directives = await db.ownerDirective.findMany({
    where: includeInactive ? { tenantId } : { tenantId, isActive: true },
    orderBy: { createdAt: "desc" },
  })
  return directives.map((d) => ({
    id: d.id,
    directive: d.directive,
    category: d.category,
    ruleJson: d.ruleJson ? safeParse(d.ruleJson) : null,
    isHardLimit: d.isHardLimit,
    isActive: d.isActive,
    createdBy: d.createdBy,
    createdAt: d.createdAt.toISOString(),
  }))
}

export async function toggleOwnerDirective(
  tenantId: string,
  directiveId: string,
  isActive: boolean
): Promise<void> {
  const d = await db.ownerDirective.findFirst({ where: { id: directiveId, tenantId }, select: { id: true } })
  if (!d) throw new Error(`Directive ${directiveId} not found`)
  await db.ownerDirective.update({ where: { id: directiveId }, data: { isActive } })
}

export async function deleteOwnerDirective(tenantId: string, directiveId: string): Promise<void> {
  const d = await db.ownerDirective.findFirst({ where: { id: directiveId, tenantId }, select: { id: true } })
  if (!d) throw new Error(`Directive ${directiveId} not found`)
  await db.ownerDirective.delete({ where: { id: directiveId } })
}

// ─── Persona Overrides ──────────────────────────────────────────────────────

export async function createPersonaOverride(
  tenantId: string,
  userId: string,
  overrideText: string,
  category: string,
  sessionId?: string
): Promise<PersonaOverrideSummary> {
  const o = await db.aIPersonaOverride.create({
    data: {
      tenantId,
      overrideText,
      category,
      createdFromSessionId: sessionId ?? null,
      createdBy: userId,
    },
  })
  return {
    id: o.id,
    overrideText: o.overrideText,
    category: o.category,
    isActive: o.isActive,
    createdBy: o.createdBy,
    createdAt: o.createdAt.toISOString(),
  }
}

export async function listPersonaOverrides(
  tenantId: string,
  includeInactive = false
): Promise<PersonaOverrideSummary[]> {
  const overrides = await db.aIPersonaOverride.findMany({
    where: includeInactive ? { tenantId } : { tenantId, isActive: true },
    orderBy: { createdAt: "desc" },
  })
  return overrides.map((o) => ({
    id: o.id,
    overrideText: o.overrideText,
    category: o.category,
    isActive: o.isActive,
    createdBy: o.createdBy,
    createdAt: o.createdAt.toISOString(),
  }))
}

export async function togglePersonaOverride(
  tenantId: string,
  overrideId: string,
  isActive: boolean
): Promise<void> {
  const o = await db.aIPersonaOverride.findFirst({ where: { id: overrideId, tenantId }, select: { id: true } })
  if (!o) throw new Error(`Override ${overrideId} not found`)
  await db.aIPersonaOverride.update({ where: { id: overrideId }, data: { isActive } })
}

export async function deletePersonaOverride(tenantId: string, overrideId: string): Promise<void> {
  const o = await db.aIPersonaOverride.findFirst({ where: { id: overrideId, tenantId }, select: { id: true } })
  if (!o) throw new Error(`Override ${overrideId} not found`)
  await db.aIPersonaOverride.delete({ where: { id: overrideId } })
}

// ─── Owner Context Builder ─────────────────────────────────────────────────

// Builds the multi-line "owner context" string appended to the AI Copilot's
// system prompt. Includes active directives + persona overrides.
// Used by src/lib/ai-agent.ts when constructing the LLM call.
export async function buildOwnerContext(tenantId: string): Promise<string> {
  const directives = await listOwnerDirectives(tenantId)
  const personas = await listPersonaOverrides(tenantId)

  const parts: string[] = []

  if (directives.length > 0) {
    parts.push("ACTIVE OWNER DIRECTIVES (MUST follow):")
    directives.forEach((d, i) => {
      const tag = d.isHardLimit ? "[HARD]" : "[SOFT]"
      parts.push(`${i + 1}. ${tag} [${d.category}] ${d.directive}`)
    })
    parts.push("")
  }

  if (personas.length > 0) {
    parts.push("ACTIVE PERSONA OVERRIDES:")
    personas.forEach((p, i) => {
      parts.push(`${i + 1}. [${p.category}] ${p.overrideText}`)
    })
    parts.push("")
  }

  return parts.join("\n")
}

// ─── Directive Enforcement Helpers ──────────────────────────────────────────

// Checks whether a given action would violate any active hard directive.
// Returns the first blocking directive (with reason) or null if no block.
export interface DirectiveBlock {
  directiveId: string
  directiveText: string
  reason: string
}

export async function checkDirectiveBlock(
  tenantId: string,
  action: {
    type: "marketing_action" | "customer_outreach" | "order_action"
    channel?: "whatsapp" | "sms" | "asset_push" | "email"
    scheduledTime?: Date
  }
): Promise<DirectiveBlock | null> {
  const directives = await listOwnerDirectives(tenantId)
  for (const d of directives) {
    if (!d.isActive) continue
    // time_restriction directive: ruleJson might be {noWhatsAppAfter: "21:00", noWhatsAppBefore: "08:00"}
    if (d.category === "time_restriction" && d.ruleJson) {
      const after = d.ruleJson.noWhatsAppAfter
      const before = d.ruleJson.noWhatsAppBefore
      if (action.channel === "whatsapp" && (after || before)) {
        const now = new Date()
        const hourMin = now.getHours() * 100 + now.getMinutes()
        if (after && hourMin >= parseTimeString(after)) {
          return {
            directiveId: d.id,
            directiveText: d.directive,
            reason: `Cannot send WhatsApp now — your directive says no WhatsApp after ${after}. Current time: ${formatHHMM(hourMin)}.`,
          }
        }
        if (before && hourMin <= parseTimeString(before)) {
          return {
            directiveId: d.id,
            directiveText: d.directive,
            reason: `Cannot send WhatsApp now — your directive says no WhatsApp before ${before}. Current time: ${formatHHMM(hourMin)}.`,
          }
        }
      }
    }
  }
  return null
}

function parseTimeString(t: string): number {
  // "21:00" → 2100
  const [h, m] = t.split(":").map(Number)
  return (h || 0) * 100 + (m || 0)
}

function formatHHMM(hm: number): string {
  const h = Math.floor(hm / 100)
  const m = hm % 100
  return `${h.toString().padStart(2, "0")}:${m.toString().padStart(2, "0")}`
}
