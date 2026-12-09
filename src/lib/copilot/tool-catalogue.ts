// src/lib/copilot/tool-catalogue.ts
//
// Phase E1 — Enterprise AI Copilot foundation.
//
// Replaces the old hard-coded `toolRegistry` Map in `src/lib/tool-registry.ts`
// with a Prisma-backed, self-describing capability catalogue. The catalogue:
//
//   1. Reads from the `CopilotTool` table (populated by
//      `bun run db:seed:capability-map`).
//   2. Layers per-tenant `TenantToolOverride` rows on top (enable/disable,
//      custom description, custom examples) — never weakens safety fields
//      like `destructive`, `requiresConfirmation`, or `rbacRoles`.
//   3. Falls back to the legacy in-memory `tool-registry.ts` registry if the
//      Prisma table is empty (e.g. before the seed runs). This guarantees
//      the existing 31 tools keep working through the migration.
//   4. Returns OpenAI-compatible `tools` arrays ready to pass to
//      `createChatWithRetry({ tools })` from `src/lib/ai.ts`.
//
// Used by:
//   - src/lib/ai-agent-loop.ts (customer-facing chatbot — migrated to read
//     from this catalogue with a thin adapter that preserves all Phase B/C/D
//     behaviour)
//   - src/lib/copilot/agent-loop.ts (new Plan→Act→Verify owner copilot loop)
//
// See: backups/AI-COPILOT-ENTERPRISE-20261007/MASTER-PROMPT.md (Phase E1)

import { db } from "../db"
import {
  getToolsForIndustry as getLegacyToolsForIndustry,
  getRegisteredTool as getLegacyRegisteredTool,
  executeTool as legacyExecuteTool,
  type ToolDefinition,
  type ToolResult,
} from "../tool-registry"

// ─── Types ────────────────────────────────────────────────────────────────

export interface CopilotToolRecord {
  slug: string
  name: string
  description: string
  vertical: string | null
  inputSchema: any // JSON Schema object
  outputSchema: any | null
  preconditions: string[] // array of state predicates
  handlerRef: string // "api/v1/asset-promotions#create" | "service:auto-erp/createBooking" | "terminal:finish"
  method: "POST" | "GET" | "service" | "terminal"
  path: string | null
  destructive: boolean
  requiresConfirmation: boolean
  examples: any[]
  successCheck: any
  costEstimate: number
  enabled: boolean
  rbacRoles: string[] | null
}

export interface CopilotToolWithExecutor extends CopilotToolRecord {
  executor: (tenantId: string, args: any, ctx?: ToolExecutionContext) => Promise<ToolResult>
}

export interface ToolExecutionContext {
  tenantId: string
  userId: string
  sessionId: string
  userRole: string
}

// ─── In-memory cache (per-tenant, per-industry) ────────────────────────────
//
// Prisma queries are fast but the catalogue is read on every Copilot turn.
// We cache by `${tenantId}:${businessType}` for 60 seconds (TTL). The cache
// is invalidated when a tool or override is written (caller calls
// `invalidateCatalogueCache`).

interface CatalogueCacheEntry {
  tools: CopilotToolWithExecutor[]
  expiresAt: number
}
const catalogueCache = new Map<string, CatalogueCacheEntry>()
const CATALOGUE_CACHE_TTL_MS = 60_000

export function invalidateCatalogueCache(tenantId?: string) {
  if (!tenantId) {
    catalogueCache.clear()
    return
  }
  for (const key of catalogueCache.keys()) {
    if (key.startsWith(`${tenantId}:`)) catalogueCache.delete(key)
  }
}

// ─── Prisma → record mapper ────────────────────────────────────────────────

function parseJsonArray(raw: string | null | undefined): any[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function parseJson(raw: string | null | undefined): any {
  if (!raw) return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function mapPrismaToRecord(row: any): CopilotToolRecord {
  return {
    slug: row.slug,
    name: row.name,
    description: row.description,
    vertical: row.vertical,
    inputSchema: parseJson(row.inputSchema) || { type: "object", properties: {} },
    outputSchema: parseJson(row.outputSchema),
    preconditions: parseJsonArray(row.preconditions),
    handlerRef: row.handlerRef,
    method: row.method as CopilotToolRecord["method"],
    path: row.path,
    destructive: !!row.destructive,
    requiresConfirmation: !!row.requiresConfirmation,
    examples: parseJsonArray(row.examples),
    successCheck: parseJson(row.successCheck),
    costEstimate: row.costEstimate ?? 1,
    enabled: !!row.enabled,
    rbacRoles: row.rbacRoles ? row.rbacRoles.split(",").map((s: string) => s.trim()).filter(Boolean) : null,
  }
}

// ─── Legacy fallback adapter ───────────────────────────────────────────────
//
// If the Prisma `CopilotTool` table is empty (e.g. before the seed runs), we
// fall back to the legacy in-memory registry. This guarantees the existing
// 31 tools keep working through the Phase E1 migration — no behaviour change
// for the customer-facing chatbot.
//
// The adapter wraps each legacy `ToolDefinition` in a `CopilotToolRecord` so
// the rest of the code can treat the catalogue uniformly.

function legacyDefinitionToRecord(def: ToolDefinition, industries: string[]): CopilotToolRecord {
  // The legacy `parameters` shape is `{ key: { type, description, required?, enum? } }`.
  // Convert to a strict JSON Schema object.
  const properties: Record<string, any> = {}
  const required: string[] = []
  for (const [key, spec] of Object.entries(def.parameters || {})) {
    properties[key] = {
      type: spec.type,
      description: spec.description,
      ...(spec.enum ? { enum: spec.enum } : {}),
    }
    if (spec.required) required.push(key)
  }
  return {
    slug: def.name, // legacy tools use the bare name as the slug
    name: def.name,
    description: def.description,
    vertical: industries.length === 1 ? industries[0] : null,
    inputSchema: { type: "object", properties, required, additionalProperties: false },
    outputSchema: null,
    preconditions: [],
    handlerRef: `legacy:${def.name}`,
    method: "service",
    path: null,
    destructive: !!def.mutates,
    requiresConfirmation: !!def.mutates,
    examples: [],
    successCheck: null,
    costEstimate: def.mutates ? 3 : 1,
    enabled: true,
    rbacRoles: null,
  }
}

function legacyRecordWithExecutor(record: CopilotToolRecord): CopilotToolWithExecutor {
  return {
    ...record,
    executor: async (tenantId, args) => legacyExecuteTool(tenantId, record.slug, args),
  }
}

// ─── Public API ────────────────────────────────────────────────────────────

/**
 * Get the full set of tools available for a given business type, with
 * per-tenant overrides layered on top.
 *
 * Returns tools as `CopilotToolWithExecutor[]` — each carries an `executor`
 * function that the agent loop can call directly.
 *
 * If the Prisma `CopilotTool` table is empty, falls back to the legacy
 * in-memory registry (preserves existing 31 tools).
 *
 * @param businessType Tenant.businessType — restaurant|retail|salon|...
 * @param tenantId      Tenant ID for overrides. Pass undefined to skip overrides.
 * @param options.includeStubs  If true, also return stub tools (auto-discovered
 *                              routes whose executors are not yet wired). Default
 *                              false — the customer-facing chatbot only sees
 *                              wired tools. The new owner-copilot agent loop
 *                              passes true so the planner can discover features.
 */
const VERTICAL_ALIASES: Record<string, string[]> = {
  d2c_brands: ["d2c_brands", "retail"],
  food_beverage: ["food_beverage", "restaurant"],
  restaurant: ["restaurant", "food_beverage"],
  pharmacies_wellness: ["pharmacies_wellness", "medical_store", "pharmacy"],
  medical_store: ["medical_store", "pharmacies_wellness", "pharmacy"],
  supermarkets_kirana: ["supermarkets_kirana", "retail", "kirana"],
  retail: ["retail", "supermarkets_kirana", "kirana"],
  kirana: ["kirana", "retail", "supermarkets_kirana"],
  health_diagnostics: ["health_diagnostics", "clinic", "medical_store"],
  clinic: ["clinic", "health_diagnostics", "medical_store"],
  academies_fitness: ["academies_fitness", "coaching", "Coaching"],
  coaching: ["coaching", "Coaching", "academies_fitness"],
  salons_spas: ["salons_spas", "salon"],
  salon: ["salon", "salons_spas"],
  laundry_appliances: ["laundry_appliances", "services"],
  services: ["services", "laundry_appliances"],
  auto: ["auto", "auto_service"],
  auto_service: ["auto_service", "auto"],
}

export function getVerticalAliases(businessType: string): string[] {
  const normalized = (businessType || "retail").trim()
  return VERTICAL_ALIASES[normalized] || [normalized]
}

export interface GetToolsOptions {
  includeStubs?: boolean
}

export async function getToolsForIndustry(
  businessType: string,
  tenantId?: string,
  options: GetToolsOptions = {}
): Promise<CopilotToolWithExecutor[]> {
  const includeStubs = options.includeStubs ?? false
  const cacheKey = `${tenantId ?? "_"}:${businessType}:${includeStubs ? "stubs" : "wired"}`
  const cached = catalogueCache.get(cacheKey)
  if (cached && cached.expiresAt > Date.now()) {
    return cached.tools
  }

  const verticalAliases = getVerticalAliases(businessType)

  // ─── Try Prisma first ──────────────────────────────────────────────────
  let prismaRows: any[] = []
  try {
    prismaRows = await db.copilotTool.findMany({
      where: {
        enabled: true,
        OR: [{ vertical: { in: verticalAliases } }, { vertical: null }],
      },
    })
  } catch (err: any) {
    // If Prisma throws (e.g. schema not migrated yet), fall back to legacy
    console.warn("[copilot/tool-catalogue] Prisma query failed, using legacy fallback:", err?.message)
  }

  let tools: CopilotToolWithExecutor[]

  if (prismaRows.length > 0) {
    // ─── Prisma-backed path ──────────────────────────────────────────────
    let overrides: any[] = []
    if (tenantId) {
      try {
        overrides = await db.tenantToolOverride.findMany({
          where: { tenantId, toolSlug: { in: prismaRows.map((r) => r.slug) } },
        })
      } catch {
        overrides = []
      }
    }
    const overrideMap = new Map(overrides.map((o) => [o.toolSlug, o]))

    tools = prismaRows
      .filter((row) => {
        const override = overrideMap.get(row.slug)
        if (override && override.enabled === false) return false
        // Filter stubs unless explicitly requested
        if (!includeStubs && row.handlerRef && row.handlerRef.startsWith("api/")) return false
        return true
      })
      .map((row) => {
        const record = mapPrismaToRecord(row)
        const override = overrideMap.get(row.slug)
        if (override?.customDescription) {
          record.description = override.customDescription
        }
        if (override?.customExamples) {
          const extra = parseJsonArray(override.customExamples)
          if (extra.length > 0) record.examples = [...record.examples, ...extra]
        }
        return { ...record, executor: makeExecutor(record) }
      })
  } else {
    // ─── Legacy fallback path ────────────────────────────────────────────
    const legacyDefs = getLegacyToolsForIndustry(businessType)
    tools = legacyDefs.map((def) => {
      // Look up the industries for this tool to set the `vertical` correctly
      const registered = getLegacyRegisteredTool(def.name)
      const industries = registered?.industries || ["*"]
      const record = legacyDefinitionToRecord(def, industries)
      return legacyRecordWithExecutor(record)
    })
  }

  catalogueCache.set(cacheKey, { tools, expiresAt: Date.now() + CATALOGUE_CACHE_TTL_MS })
  return tools
}

/**
 * Get a single tool by slug. Useful for the executor + the planner.
 */
export async function getTool(
  slug: string,
  tenantId?: string,
  businessType?: string
): Promise<CopilotToolWithExecutor | null> {
  // Try Prisma
  let prismaRow: any = null
  try {
    prismaRow = await db.copilotTool.findUnique({ where: { slug } })
  } catch {
    // fall through to legacy
  }
  if (prismaRow) {
    const record = mapPrismaToRecord(prismaRow)
    let override: any = null
    if (tenantId) {
      try {
        override = await db.tenantToolOverride.findUnique({
          where: { tenantId_toolSlug: { tenantId, toolSlug: slug } },
        })
      } catch {
        override = null
      }
    }
    if (override?.enabled === false) return null
    if (override?.customDescription) record.description = override.customDescription
    if (override?.customExamples) {
      const extra = parseJsonArray(override.customExamples)
      if (extra.length > 0) record.examples = [...record.examples, ...extra]
    }
    return { ...record, executor: makeExecutor(record) }
  }

  // Legacy fallback
  const legacy = getLegacyRegisteredTool(slug)
  if (legacy) {
    const record = legacyDefinitionToRecord(legacy.definition, legacy.industries)
    return legacyRecordWithExecutor(record)
  }
  return null
}

/**
 * Check if a tool mutates state (requires confirmation before executing).
 */
export function isMutationTool(tool: CopilotToolRecord): boolean {
  return tool.destructive || tool.requiresConfirmation
}

/**
 * Convert a list of CopilotToolRecords to the OpenAI-compatible `tools` array
 * expected by `createChatWithRetry({ tools })`.
 */
export function toOpenAITools(tools: CopilotToolRecord[]): any[] {
  return tools.map((t) => ({
    type: "function",
    function: {
      name: t.slug,
      // Mark destructive tools so the LLM knows to ask for confirmation
      description: t.description + (t.requiresConfirmation ? " (REQUIRES USER CONFIRMATION before executing)" : ""),
      parameters: t.inputSchema,
    },
  }))
}

/**
 * Traverse the capability graph: return the slugs of all tools that the
 * given tool depends on (`prerequisite` edges) or produces (`produces` edges).
 */
export async function getCapabilityEdges(
  toolSlug: string,
  relation: "prerequisite" | "produces" | "consumes"
): Promise<string[]> {
  let tool: any = null
  try {
    tool = await db.copilotTool.findUnique({ where: { slug: toolSlug }, select: { id: true } })
  } catch {
    return []
  }
  if (!tool) return []
  let edges: any[] = []
  try {
    edges = await db.copilotCapabilityEdge.findMany({
      where: { fromToolId: tool.id, relation },
      select: { toTool: { select: { slug: true } } },
    })
  } catch {
    return []
  }
  return edges.map((e: any) => e.toTool.slug)
}

/**
 * Count the tools in the catalogue. Used by the seed script + tests.
 */
export async function countTools(): Promise<number> {
  try {
    return await db.copilotTool.count()
  } catch {
    return 0
  }
}

// ─── Executor factory ─────────────────────────────────────────────────────
//
// `makeExecutor` returns a function that, when called, dispatches the tool
// invocation based on `handlerRef`:
//
//   - `legacy:<name>`        → fall through to the legacy `executeTool`
//   - `service:<path>`       → dynamic import of `src/lib/<path>.ts` + call
//                              the named function. Used for higher-level
//                              "skill" tools (Phase E3).
//   - `api/v1/<path>#<verb>` → in-process fetch to a Next.js route. NOT a
//                              real HTTP hop — we call the route handler
//                              function directly. (Phase E3 will wire this.)
//   - `terminal:finish`      → terminal tool, no executor needed
//   - `terminal:ask_user`    → terminal tool, no executor needed
//
// For Phase E1, only the `legacy:` and `terminal:` handlers are wired. The
// `service:` and `api/v1:` handlers will be wired in Phase E3 when the
// vertical skill coverage is added.

function makeExecutor(record: CopilotToolRecord): (tenantId: string, args: any, ctx?: ToolExecutionContext) => Promise<ToolResult> {
  if (record.handlerRef.startsWith("legacy:")) {
    return async (tenantId, args) => legacyExecuteTool(tenantId, record.slug, args)
  }
  if (record.handlerRef.startsWith("terminal:")) {
    // Terminal tools are handled by the agent loop directly, not executed
    // through the executor. Return a no-op success.
    return async () => ({ success: true, data: { terminal: true, kind: record.handlerRef.replace("terminal:", "") } })
  }
  // Phase E3: check the in-process handler registry first. If wired, use it.
  // The handlers are registered at module load time by tool-handlers.ts.
  // We use a lazy dynamic import to avoid a circular dependency (tool-handlers.ts
  // imports from tool-catalogue.ts for the ToolExecutionContext type).
  if (record.handlerRef.startsWith("service:") || record.handlerRef === "frontend:navigate") {
    return async (tenantId, args, ctx) => {
      try {
        const { getToolHandler } = await import("./tool-handlers")
        const handler = getToolHandler(record.handlerRef)
        if (handler) return await handler(tenantId, args, ctx)
        return {
          success: false,
          data: null,
          error: `No handler wired for ${record.slug} (handlerRef: ${record.handlerRef}). Phase E3 will wire this.`,
        }
      } catch (err: any) {
        return { success: false, data: null, error: `Handler import failed: ${err?.message}` }
      }
    }
  }
  if (record.handlerRef.startsWith("api/")) {
    // Phase E3+: in-process API route calls. For now, return a stub.
    return async (_tenantId, args) => ({
      success: false,
      data: null,
      error: `API handler not yet wired for ${record.slug} (handlerRef: ${record.handlerRef}). Use the service: handler instead.`,
    })
  }
  return async () => ({ success: false, data: null, error: `Unknown handlerRef: ${record.handlerRef}` })
}
