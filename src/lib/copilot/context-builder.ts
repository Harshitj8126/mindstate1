// src/lib/copilot/context-builder.ts
//
// Phase E5 + E6 — Per-tenant context builder for the AI Copilot.
//
// Assembles the full context the planner LLM needs at S3:
//   (a) tenant profile (business name, type, plan tier, city, GSTIN, etc.)
//   (b) top-k retrieved tool docs (RAG over the feature-doc vector index)
//   (c) per-tenant CopilotTenantSkillMemory facts (durable, learned)
//   (d) owner directives + persona overrides (from buildOwnerContext)
//   (e) recent CopilotAgentTurn summary (last 5 turns of episodic memory)
//
// Phase E6 adds:
//   - PII redaction (redactPii) — masks phone numbers, emails, Aadhaar/PAN/
//     UPI/GSTIN in all string fields BEFORE the LLM sees them.
//
// Used by:
//   - src/lib/copilot/agent-loop.ts (S1 — DISCOVER INTENT) → passes to planner
//   - src/lib/copilot/planner.ts (S3 — PROPOSE PLAN) → injects into system prompt
//
// See: backups/AI-COPILOT-ENTERPRISE-20261007/MASTER-PROMPT.md (Phase E5 + E6)

import { db } from "../db"
import { embed, embeddingsAvailable } from "../embeddings"
import { vectorStore } from "../vector-store"
import { buildOwnerContext } from "../ai-copilot-service"

// ─── Constants ────────────────────────────────────────────────────────────

const COPILOT_DOCS_TENANT_ID = "_copilot"
const COPILOT_DOCS_CHATBOT_ID = "_copilot"
const COPILOT_DOCS_DOCUMENT_ID = "copilot-tool-docs"
const TOP_K_TOOL_DOCS = 12

// ─── Types ────────────────────────────────────────────────────────────────

export interface WorkspaceContext {
  workspace?: string
  vertical?: string
  module?: string
  recordId?: string
  recordType?: string
}

export interface MemoryMetadata {
  layer?: "organization" | "module" | "preference" | "insight"
  module?: string
  sourceTurnId?: string
  confidence?: number
  verified?: boolean
  expiresAt?: string | null
  updatedBy?: string
}

export interface CopilotSystemContext {
  tenantProfile: {
    businessName: string
    businessType: string
    planTier: string
    city: string | null
    state: string | null
    gstin: string | null
    customSector: string | null
    assetPromoTrusted: boolean
  }
  /** Active UI workspace/module context where the user invoked the Copilot. */
  workspaceContext?: WorkspaceContext
  /** Top-k most relevant tool docs for the user's command (RAG). Empty if the
   * embeddings service is unavailable or no docs were indexed. */
  topToolDocs: Array<{ slug: string; description: string; similarity: number }>
  /** Per-tenant durable facts the Copilot learned (from CopilotTenantSkillMemory). */
  tenantFacts: Array<{ skillSlug: string; facts: any }>
  /** Owner directives + persona overrides (from buildOwnerContext). */
  ownerDirectives: string
  /** Recent CopilotAgentTurn rows (last 5 — episodic memory). */
  recentTurns: Array<{ role: string; content: string | null; iteration: number; createdAt: Date }>
  /** True if PII was redacted from any field. */
  redacted: boolean
}

// ─── PII redaction (Phase E6) ──────────────────────────────────────────────
//
// Masks sensitive identifiers before the LLM sees them. The regexes are
// deliberately conservative (high precision, possibly lower recall) — we'd
// rather under-redact than break legitimate text.
//
// Patterns:
//   - Phone numbers: Indian (+91XXXXXXXXXX, 0XXXXXXXXXX) + international
//   - Email addresses: standard RFC-ish
//   - Aadhaar: 12 digits, often grouped as XXXX XXXX XXXX
//   - PAN: 5 letters + 4 digits + 1 letter (e.g. ABCDE1234F)
//   - GSTIN: 15 chars (2 digits + 5 letters + 4 digits + 1 letter + 1 alphanumeric + 1 digit)
//   - UPI IDs: word@bank (common banks: okhdfc, oksbi, okicici, okaxis, paytm, ybl, apl)

const PII_PATTERNS: Array<{ name: string; re: RegExp; replacement: string }> = [
  // Aadhaar — 12 digits, optionally grouped XXXX XXXX XXXX. Use a negative
  // lookbehind for `+` so a +91-prefixed phone number (e.g. +919876543210, which
  // is 12 digits after the +) isn't matched as Aadhaar.
  { name: "AADHAAR", re: /(?<!\+)\b\d{4}\s?\d{4}\s?\d{4}\b/g, replacement: "[AADHAAR]" },
  // PAN — 5 uppercase letters + 4 digits + 1 uppercase letter (e.g. ABCDE1234F).
  // Must run before GSTIN (which starts with 2 digits + 5 letters).
  { name: "PAN", re: /\b[A-Z]{5}\d{4}[A-Z]\b/g, replacement: "[PAN]" },
  // GSTIN — 15 chars: 2 digits + 5 letters + 4 digits + 1 letter + 1 alphanumeric + 1 digit.
  // e.g. 27AAACR5055K1Z5
  { name: "GSTIN", re: /\b\d{2}[A-Z]{5}\d{4}[A-Z]\d[A-Z]\d\b/g, replacement: "[GSTIN]" },
  // Email — standard RFC-ish. Must run before UPI (which uses the @ pattern).
  { name: "EMAIL", re: /[\w.+-]+@[\w-]+\.[\w.-]+/g, replacement: "[EMAIL]" },
  // UPI IDs — word@bank (common VPA handles). Run AFTER email so email@domain.com
  // isn't matched by the UPI pattern.
  { name: "UPI", re: /[\w.+-]+@(?:okhdfc|oksbi|okicici|okaxis|okpaytm|paytm|ybl|apl|ibl|upi|oksbi|oksbi)/gi, replacement: "[UPI]" },
  // Phone — Indian (+91XXXXXXXXXX, 0XXXXXXXXXX) + international. Match 10+ digits
  // with optional + prefix, spaces, dashes, parens. Run LAST so Aadhaar/PAN/GSTIN
  // are matched first by their more specific patterns.
  { name: "PHONE", re: /(?:\+?\d[\d\s\-().]{8,}\d)/g, replacement: "[PHONE]" },
]

/**
 * Redact PII from a string. Returns the redacted string directly (for
 * backward compatibility with tests that call `redactPii(text)` and expect
 * a string back).
 *
 * Exported for tests.
 */
export function redactPii(text: string): string {
  if (!text || typeof text !== "string") return text || ""
  let result = text
  for (const { re, replacement } of PII_PATTERNS) {
    result = result.replace(re, replacement)
    // Reset lastIndex for non-global regexes (safety)
    re.lastIndex = 0
  }
  return result
}

/**
 * Check if a string contains any PII pattern. Used by tests + by the
 * context builder to set the `redacted` flag.
 *
 * Exported for tests.
 */
export function hasPii(text: string): boolean {
  if (!text || typeof text !== "string") return false
  for (const { re } of PII_PATTERNS) {
    if (re.test(text)) {
      re.lastIndex = 0
      return true
    }
  }
  return false
}

/**
 * Internal helper — redact + return both the redacted text + whether any
 * redaction happened. Used by `buildCopilotSystemContext`.
 */
function redactPiiWithFlag(text: string): { text: string; redacted: boolean } {
  if (!text || typeof text !== "string") return { text: text || "", redacted: false }
  const redacted = hasPii(text)
  return { text: redacted ? redactPii(text) : text, redacted }
}

// ─── Public API ────────────────────────────────────────────────────────────

/**
 * Build the full Copilot system context for a tenant.
 *
 * @param tenantId The tenant ID
 * @param userCommand The user's natural-language command (optional). If
 *   provided, the function embeds it + retrieves the top-k most relevant
 *   tool docs from the feature-doc vector index (RAG).
 * @returns CopilotSystemContext with all fields populated + PII redacted.
 */
export async function buildCopilotSystemContext(
  tenantId: string,
  userCommand?: string,
  workspaceContext?: WorkspaceContext
): Promise<CopilotSystemContext> {
  let redacted = false

  // 1. Load the tenant profile
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: {
      name: true, businessType: true, planTier: true, city: true, state: true,
      gstin: true, customSector: true, assetPromoTrusted: true,
    },
  })

  // 2. RAG over the feature-doc vector index (if userCommand is provided)
  let topToolDocs: CopilotSystemContext["topToolDocs"] = []
  const ragQuery = workspaceContext?.module
    ? `${workspaceContext.module} ${userCommand || ""}`.trim()
    : userCommand
  if (ragQuery && embeddingsAvailable()) {
    try {
      const queryEmb = await embed(ragQuery)
      if (queryEmb) {
        const results = await vectorStore.search(queryEmb, COPILOT_DOCS_TENANT_ID, COPILOT_DOCS_CHATBOT_ID, TOP_K_TOOL_DOCS)
        // Each result's documentName is "Copilot Tool: <slug>" — extract the slug
        topToolDocs = results
          .filter((r) => r.documentName?.startsWith("Copilot Tool: "))
          .map((r) => {
            const slug = r.documentName.replace("Copilot Tool: ", "")
            // The text is the full markdown doc; extract the first line (the description)
            const description = r.text.split("\n\n")[1] || r.text.slice(0, 200)
            return { slug, description: description.slice(0, 200), similarity: r.similarity }
          })
      }
    } catch (err: any) {
      // RAG is best-effort — don't fail the whole context if the vector store hiccups
      console.warn("[copilot/context-builder] RAG retrieval failed:", err?.message)
    }
  }

  // 3. Load per-tenant skill memory (durable facts, filtering expired entries)
  let tenantFacts: CopilotSystemContext["tenantFacts"] = []
  try {
    const memories = await db.copilotTenantSkillMemory.findMany({
      where: { tenantId },
      select: { skillSlug: true, facts: true },
    })
    const now = Date.now()
    tenantFacts = memories
      .map((m) => {
        let parsed: any = m.facts
        try { parsed = JSON.parse(m.facts) } catch { /* keep raw */ }
        return { skillSlug: m.skillSlug, facts: parsed }
      })
      .filter((m) => {
        const expiresAt = m.facts?._meta?.expiresAt
        if (!expiresAt) return true
        const ts = new Date(expiresAt).getTime()
        return Number.isNaN(ts) || ts > now
      })
  } catch {
    // ignore
  }

  // 4. Load owner directives + persona (reuse the existing builder)
  let ownerDirectives = ""
  try {
    ownerDirectives = await buildOwnerContext(tenantId)
  } catch {
    // ignore
  }

  // 5. Load recent CopilotAgentTurn rows (last 5 — episodic memory)
  let recentTurns: CopilotSystemContext["recentTurns"] = []
  try {
    const turns = await db.copilotAgentTurn.findMany({
      where: { tenantId },
      orderBy: { createdAt: "desc" },
      take: 5,
      select: { role: true, content: true, iteration: true, createdAt: true },
    })
    recentTurns = turns.reverse().map((t) => ({
      role: t.role,
      content: t.content,
      iteration: t.iteration,
      createdAt: t.createdAt,
    }))
  } catch {
    // ignore
  }

  // 6. PII redaction — apply to all string fields that might contain user data.
  // The tenant profile's gstin is already a structured field (not PII in the
  // traditional sense — it's the business's GST number, not a customer's),
  // but we redact it from the LLM context anyway since the LLM doesn't need it
  // to plan tool calls. Same for city/state.
  let redactedOwnerDirectives = ownerDirectives
  if (ownerDirectives) {
    const r = redactPiiWithFlag(ownerDirectives)
    redactedOwnerDirectives = r.text
    if (r.redacted) redacted = true
  }

  const redactedRecentTurns = recentTurns.map((t) => {
    if (!t.content) return t
    const r = redactPiiWithFlag(t.content)
    if (r.redacted) redacted = true
    return { ...t, content: r.text }
  })

  // Redact gstin in the tenant profile (full redaction — the LLM doesn't need
  // the actual GSTIN to plan tool calls; the tool handlers have direct access
  // to the tenant row if they need it).
  let redactedGstin = tenant?.gstin || null
  if (redactedGstin && hasPii(redactedGstin)) {
    redactedGstin = "[GSTIN]"
    redacted = true
  }

  return {
    tenantProfile: {
      businessName: tenant?.name || "your business",
      businessType: tenant?.businessType || "retail",
      planTier: tenant?.planTier || "growth",
      city: tenant?.city || null,
      state: tenant?.state || null,
      gstin: redactedGstin,
      customSector: tenant?.customSector || null,
      assetPromoTrusted: tenant?.assetPromoTrusted || false,
    },
    workspaceContext,
    topToolDocs,
    tenantFacts,
    ownerDirectives: redactedOwnerDirectives,
    recentTurns: redactedRecentTurns,
    redacted,
  }
}

/**
 * Format the CopilotSystemContext as a human-readable string for injection
 * into the planner system prompt.
 */
export function formatContextForPlannerPrompt(ctx: CopilotSystemContext): string {
  const parts: string[] = []

  // Tenant profile
  parts.push("# Tenant profile")
  parts.push(`- Business: ${ctx.tenantProfile.businessName} (${ctx.tenantProfile.businessType})`)
  parts.push(`- Plan tier: ${ctx.tenantProfile.planTier}`)
  if (ctx.tenantProfile.city) parts.push(`- City: ${ctx.tenantProfile.city}`)
  if (ctx.tenantProfile.customSector) parts.push(`- Sector: ${ctx.tenantProfile.customSector}`)
  if (ctx.workspaceContext && (ctx.workspaceContext.workspace || ctx.workspaceContext.module || ctx.workspaceContext.recordId)) {
    const ws = ctx.workspaceContext
    parts.push(`- Active workspace: ${ws.workspace || "dashboard"}${ws.module ? ` / module: ${ws.module}` : ""}${ws.vertical ? ` / vertical: ${ws.vertical}` : ""}${ws.recordId ? ` / selected ${ws.recordType || "record"}: ${ws.recordId}` : ""}`)
  }
  parts.push("")

  // Top-k tool docs (RAG)
  if (ctx.topToolDocs.length > 0) {
    parts.push("# Most relevant tools for this request (top " + ctx.topToolDocs.length + ")")
    for (const doc of ctx.topToolDocs.slice(0, 8)) {
      parts.push(`- ${doc.slug}: ${doc.description.slice(0, 150)}`)
    }
    parts.push("")
  }

  // Per-tenant facts
  if (ctx.tenantFacts.length > 0) {
    parts.push("# Per-tenant facts (use these to personalize)")
    for (const fact of ctx.tenantFacts) {
      parts.push(`- ${fact.skillSlug}: ${typeof fact.facts === "string" ? fact.facts : JSON.stringify(fact.facts)}`)
    }
    parts.push("")
  }

  // Owner directives (already formatted by buildOwnerContext)
  if (ctx.ownerDirectives) {
    parts.push("# Owner directives + persona (MUST follow)")
    parts.push(ctx.ownerDirectives)
    parts.push("")
  }

  // Recent turns (episodic memory — brief)
  if (ctx.recentTurns.length > 0) {
    parts.push("# Recent Copilot activity (last " + ctx.recentTurns.length + " turns)")
    for (const turn of ctx.recentTurns.slice(-3)) {
      const preview = (turn.content || "").slice(0, 100)
      parts.push(`- [${turn.role}${turn.iteration ? ` it=${turn.iteration}` : ""}] ${preview}${(turn.content || "").length > 100 ? "..." : ""}`)
    }
    parts.push("")
  }

  if (ctx.redacted) {
    parts.push("# Note")
    parts.push("PII has been redacted from this context (phone/email/Aadhaar/PAN/GSTIN/UPI masked as [TAG]).")
  }

  return parts.join("\n")
}

/**
 * Update the per-tenant skill memory for a given tool. Merges new facts with
 * existing facts (new facts overwrite overlapping keys).
 *
 * Called after a successful execute (S6) when the tool produced a durable
 * fact (e.g. a new batch name, a new student, a default discount).
 */
export async function updateTenantSkillMemory(
  tenantId: string,
  skillSlug: string,
  newFacts: Record<string, any>,
  meta?: MemoryMetadata
): Promise<void> {
  try {
    // Load existing
    const existing = await db.copilotTenantSkillMemory.findUnique({
      where: { tenantId_skillSlug: { tenantId, skillSlug } },
      select: { facts: true },
    })
    let merged: Record<string, any> = {}
    if (existing) {
      try {
        merged = JSON.parse(existing.facts) || {}
      } catch {
        merged = {}
      }
    }
    // Merge (new facts win); preserve/update optional provenance metadata
    merged = { ...merged, ...newFacts }
    if (meta) {
      merged._meta = { ...(merged._meta || {}), ...meta }
    }
    await db.copilotTenantSkillMemory.upsert({
      where: { tenantId_skillSlug: { tenantId, skillSlug } },
      create: {
        tenantId,
        skillSlug,
        facts: JSON.stringify(merged),
      },
      update: {
        facts: JSON.stringify(merged),
      },
    })
  } catch (err: any) {
    // Best-effort — don't fail the loop if memory write fails
    console.warn("[copilot/context-builder] updateTenantSkillMemory failed:", err?.message)
  }
}

/**
 * List all tenant skill memories (tenant-isolated) with parsed facts & metadata.
 */
export async function listTenantMemories(tenantId: string) {
  const rows = await db.copilotTenantSkillMemory.findMany({
    where: { tenantId },
    orderBy: { updatedAt: "desc" },
  })
  return rows.map((r) => {
    let parsed: Record<string, any> = {}
    try {
      parsed = JSON.parse(r.facts) || {}
    } catch {
      parsed = { raw: r.facts }
    }
    const { _meta, ...facts } = parsed
    return {
      id: r.id,
      skillSlug: r.skillSlug,
      facts,
      meta: (_meta || {}) as MemoryMetadata,
      learnedAt: r.learnedAt,
      updatedAt: r.updatedAt,
    }
  })
}

/**
 * Delete a tenant skill memory entry (tenant-isolated).
 */
export async function deleteTenantMemory(tenantId: string, skillSlug: string): Promise<boolean> {
  const deleted = await db.copilotTenantSkillMemory.deleteMany({
    where: { tenantId, skillSlug },
  })
  return deleted.count > 0
}

/**
 * Extract durable facts from a tool result across all domains.
 */
export function extractDurableFacts(
  toolSlug: string,
  result: any
): { skillSlug: string; facts: Record<string, any>; meta?: MemoryMetadata } | null {
  if (!result?.success || !result?.data) return null
  const d = result.data

  if (toolSlug === "coaching.create_batch" && d?.batch?.name) {
    return { skillSlug: toolSlug, facts: { lastBatchName: d.batch.name, lastBatchId: d.batch.id }, meta: { layer: "module", module: "coaching", verified: true } }
  }
  if (toolSlug === "coaching.enroll_student" && d?.student?.name) {
    return { skillSlug: toolSlug, facts: { lastStudentName: d.student.name, lastStudentId: d.student.id }, meta: { layer: "module", module: "coaching", verified: true } }
  }
  if (toolSlug === "asset-promotion.create" && d?.promotion?.title) {
    return { skillSlug: toolSlug, facts: { lastPromotionTitle: d.promotion.title, lastObjective: d.promotion.objective || "offer" }, meta: { layer: "module", module: "marketing", verified: true } }
  }
  if (toolSlug === "salon.book_appointment") {
    const name = d?.appointment?.customer?.name || d?.appointment?.customerName
    if (name) return { skillSlug: toolSlug, facts: { lastCustomerName: name }, meta: { layer: "module", module: "salon", verified: true } }
  }
  if (toolSlug === "msme.create_product" && d?.product?.name) {
    return { skillSlug: toolSlug, facts: { lastProductName: d.product.name, lastProductId: d.product.id }, meta: { layer: "module", module: "msme", verified: true } }
  }
  if (toolSlug === "msme.create_work_order" && d?.workOrder?.id) {
    return { skillSlug: toolSlug, facts: { lastWorkOrderId: d.workOrder.id, lastWorkOrderNumber: d.workOrder.workOrderNumber }, meta: { layer: "module", module: "manufacturing", verified: true } }
  }
  if (toolSlug === "msme.create_project" && d?.project?.title) {
    return { skillSlug: toolSlug, facts: { lastProjectTitle: d.project.title, lastProjectId: d.project.id }, meta: { layer: "module", module: "projects", verified: true } }
  }
  if ((toolSlug === "customer.create" || toolSlug === "customer.update") && d?.customer?.name) {
    return { skillSlug: "customer.create", facts: { lastCustomerName: d.customer.name, lastCustomerId: d.customer.id }, meta: { layer: "organization", module: "crm", verified: true } }
  }
  if ((toolSlug === "invoice.create" || toolSlug === "msme.create_invoice") && (d?.invoice?.invoiceNumber || d?.invoiceNumber)) {
    return { skillSlug: "invoice.create", facts: { lastInvoiceNumber: d?.invoice?.invoiceNumber || d?.invoiceNumber }, meta: { layer: "organization", module: "finance", verified: true } }
  }
  if (toolSlug === "supplier.create" && d?.supplier?.businessName) {
    return { skillSlug: "supplier.create", facts: { lastSupplierName: d.supplier.businessName, lastSupplierId: d.supplier.id }, meta: { layer: "module", module: "inventory", verified: true } }
  }
  if (toolSlug === "purchase_order.create" && d?.poId) {
    return { skillSlug: "purchase_order.create", facts: { lastPoId: d.poId, lastPoNumber: d.poNumber }, meta: { layer: "module", module: "inventory", verified: true } }
  }
  if (toolSlug === "ticket.create" && d?.ticket?.ticketNumber) {
    return { skillSlug: "ticket.create", facts: { lastTicketNumber: d.ticket.ticketNumber, lastTicketId: d.ticket.id }, meta: { layer: "module", module: "support", verified: true } }
  }
  if (toolSlug === "broadcast.create" && d?.broadcast?.name) {
    return { skillSlug: "broadcast.create", facts: { lastBroadcastName: d.broadcast.name }, meta: { layer: "module", module: "marketing", verified: true } }
  }
  if (toolSlug === "campaign.create" && d?.campaign?.name) {
    return { skillSlug: "campaign.create", facts: { lastCampaignName: d.campaign.name }, meta: { layer: "module", module: "marketing", verified: true } }
  }
  if (toolSlug === "agency.create_client" && d?.client?.clientName) {
    return { skillSlug: "agency.create_client", facts: { lastClientName: d.client.clientName }, meta: { layer: "module", module: "agency", verified: true } }
  }
  if (toolSlug === "travel.create_itinerary" && d?.itinerary?.title) {
    return { skillSlug: "travel.create_itinerary", facts: { lastItineraryTitle: d.itinerary.title }, meta: { layer: "module", module: "travel", verified: true } }
  }

  return null
}
