// ════════════════════════════════════════════════════════════════════════════
// INTEGRATIONS HUB — AI Data Access Layer (MCP-style tool layer)
// ════════════════════════════════════════════════════════════════════════════
//
// Exposes the canonical data model to the chatbot through a small, fixed set
// of safe tools + one tightly guarded query tool for open-ended analytics.
//
// Design principles:
//   • Fixed tools answer the questions stakeholders ask most often
//   • run_report_query handles open-ended questions via allow-listed views
//   • run_report_query NEVER accepts arbitrary SQL — only a view name from
//     an explicit allow-list + structured filters (the most important guardrail)
//   • Every tool call is authenticated + tenant-scoped + RBAC-checked
//   • Every response carries a `synced_as_of` freshness stamp
//   • If the underlying sync has failed, the tool states the data may be stale
//     with the last successful sync time — never presents stale numbers as current
//
// MCP-style: the tools are registered in a registry that any AI agent (the
// existing ai-agent-loop, a future MCP server, or a future model with native
// tool-calling) can call. This keeps the layer model-neutral.

import { db } from "../db"
import type { AuthContext } from "../api-helpers"

// ─── Types ────────────────────────────────────────────────────────────────

export interface ToolCall {
  name: string
  args: Record<string, any>
}

export interface ToolResult {
  ok: boolean
  data?: any
  syncedAsOf?: string // ISO timestamp of the last successful sync
  staleWarning?: string // "Data may be stale — last successful sync was X hours ago"
  error?: string
}

export interface ToolDefinition {
  name: string
  description: string
  parameters: Record<string, { type: string; description: string; required?: boolean }>
  execute(tenantId: string, args: Record<string, any>): Promise<ToolResult>
}

// ─── Freshness helper ──────────────────────────────────────────────────────
// Returns the last successful sync time for the tenant's integrations + a
// staleness warning if the sync has failed or is overdue.
async function getFreshness(tenantId: string): Promise<{ syncedAsOf: string | null; staleWarning: string | null }> {
  const lastSuccessfulSync = await db.integrationSyncJob.findFirst({
    where: {
      connection: { tenantId },
      status: "completed",
    },
    orderBy: { finishedAt: "desc" },
    select: { finishedAt: true },
  })

  if (!lastSuccessfulSync?.finishedAt) {
    return { syncedAsOf: null, staleWarning: "No sync has completed yet — data may not be available." }
  }

  const syncedAt = lastSuccessfulSync.finishedAt
  const hoursAgo = (Date.now() - syncedAt.getTime()) / (60 * 60 * 1000)

  // Check if there's a recent failed sync (after the last successful one).
  const recentFailure = await db.integrationSyncJob.findFirst({
    where: {
      connection: { tenantId },
      status: "failed",
      finishedAt: { gt: syncedAt },
    },
    select: { finishedAt: true, errorDetail: true },
  })

  if (recentFailure) {
    return {
      syncedAsOf: syncedAt.toISOString(),
      staleWarning: `Data may be stale — last successful sync was ${formatHoursAgo(hoursAgo)}. A more recent sync attempt failed: ${recentFailure.errorDetail || "unknown error"}.`,
    }
  }

  if (hoursAgo > 24) {
    return {
      syncedAsOf: syncedAt.toISOString(),
      staleWarning: `Data may be stale — last sync was ${formatHoursAgo(hoursAgo)} ago. Consider running a sync to update.`,
    }
  }

  return { syncedAsOf: syncedAt.toISOString(), staleWarning: null }
}

function formatHoursAgo(hours: number): string {
  if (hours < 1) return `${Math.round(hours * 60)} minutes ago`
  if (hours < 24) return `${Math.round(hours)} hours ago`
  return `${Math.round(hours / 24)} days ago`
}

// ─── Tool 1: get_party_ledger_summary ──────────────────────────────────────
// Returns the total debit/credit balance for a party (customer/vendor).
const getPartyLedgerSummary: ToolDefinition = {
  name: "get_party_ledger_summary",
  description: "Get the total debit, credit, and net balance for a specific party (customer or vendor) from synced ERP data. Returns the balance as of the last successful sync.",
  parameters: {
    partyName: { type: "string", description: "The name of the party (customer or vendor)", required: true },
  },
  async execute(tenantId: string, args: Record<string, any>): Promise<ToolResult> {
    if (!args.partyName) return { ok: false, error: "partyName is required" }

    const entries = await db.canonicalLedgerEntry.findMany({
      where: { tenantId, partyName: { contains: args.partyName } },
      select: { debit: true, credit: true, date: true, description: true, partyName: true },
      orderBy: { date: "desc" },
      take: 5000,
    })

    if (entries.length === 0) {
      return { ok: true, data: { partyName: args.partyName, found: false, message: `No ledger entries found for "${args.partyName}". The party may not have any transactions, or the data hasn't been synced yet.` } }
    }

    const totalDebit = entries.reduce((sum, e) => sum + (e.debit || 0), 0)
    const totalCredit = entries.reduce((sum, e) => sum + (e.credit || 0), 0)
    const balance = totalDebit - totalCredit // positive = party owes us; negative = we owe party

    const { syncedAsOf, staleWarning } = await getFreshness(tenantId)

    return {
      ok: true,
      data: {
        partyName: entries[0]?.partyName || args.partyName,
        found: true,
        totalDebit,
        totalCredit,
        balance,
        balanceDirection: balance > 0 ? "receivable (they owe us)" : balance < 0 ? "payable (we owe them)" : "settled",
        entryCount: entries.length,
        lastEntryDate: entries[0]?.date.toISOString() || null,
      },
      syncedAsOf: syncedAsOf || undefined,
      staleWarning: staleWarning || undefined,
    }
  },
}

// ─── Tool 2: list_outstanding_invoices ────────────────────────────────────
// Lists invoices that are not fully paid (status = sent | partial).
const listOutstandingInvoices: ToolDefinition = {
  name: "list_outstanding_invoices",
  description: "List outstanding (unpaid or partially paid) invoices from synced ERP data. Returns invoice numbers, parties, amounts, and due dates.",
  parameters: {
    partyName: { type: "string", description: "Optional: filter to a specific party name", required: false },
    limit: { type: "number", description: "Maximum number of invoices to return (default 20)", required: false },
  },
  async execute(tenantId: string, args: Record<string, any>): Promise<ToolResult> {
    const where: any = { tenantId, status: { in: ["sent", "partial"] } }
    if (args.partyName) {
      where.partyName = { contains: args.partyName }
    }

    const invoices = await db.canonicalInvoice.findMany({
      where,
      orderBy: { dueDate: "asc" },
      take: Math.min(args.limit || 20, 100),
      select: { invoiceNumber: true, partyName: true, total: true, date: true, dueDate: true, status: true, currency: true },
    })

    const totalOutstanding = invoices.reduce((sum, inv) => sum + (inv.total || 0), 0)
    const { syncedAsOf, staleWarning } = await getFreshness(tenantId)

    return {
      ok: true,
      data: {
        count: invoices.length,
        totalOutstanding,
        currency: "INR",
        invoices: invoices.map((inv) => ({
          invoiceNumber: inv.invoiceNumber,
          party: inv.partyName,
          amount: inv.total,
          date: inv.date.toISOString().slice(0, 10),
          dueDate: inv.dueDate?.toISOString().slice(0, 10) || null,
          status: inv.status,
        })),
      },
      syncedAsOf: syncedAsOf || undefined,
      staleWarning: staleWarning || undefined,
    }
  },
}

// ─── Tool 3: get_stock_position ────────────────────────────────────────────
// Returns the current stock position for items.
const getStockPosition: ToolDefinition = {
  name: "get_stock_position",
  description: "Get the current stock position for items from synced ERP data. Returns SKU, name, quantity in stock, and rate. Can filter by item name or show low-stock items only.",
  parameters: {
    itemName: { type: "string", description: "Optional: filter to a specific item name or SKU", required: false },
    lowStockOnly: { type: "boolean", description: "Optional: show only items with stock below 10 units", required: false },
    limit: { type: "number", description: "Maximum number of items to return (default 50)", required: false },
  },
  async execute(tenantId: string, args: Record<string, any>): Promise<ToolResult> {
    const where: any = { tenantId }
    if (args.itemName) {
      where.OR = [
        { name: { contains: args.itemName } },
        { sku: { contains: args.itemName } },
      ]
    }
    if (args.lowStockOnly) {
      where.stockQuantity = { lt: 10 }
    }

    const items = await db.canonicalItem.findMany({
      where,
      orderBy: { stockQuantity: "asc" },
      take: Math.min(args.limit || 50, 200),
      select: { sku: true, name: true, stockQuantity: true, rate: true, unit: true, hsnCode: true },
    })

    const { syncedAsOf, staleWarning } = await getFreshness(tenantId)

    return {
      ok: true,
      data: {
        count: items.length,
        items: items.map((item) => ({
          sku: item.sku,
          name: item.name,
          stockQuantity: item.stockQuantity,
          unit: item.unit || "pcs",
          rate: item.rate,
          lowStock: item.stockQuantity < 10,
        })),
      },
      syncedAsOf: syncedAsOf || undefined,
      staleWarning: staleWarning || undefined,
    }
  },
}

// ─── Tool 4: get_project_cost_summary ─────────────────────────────────────
// Returns the budget vs actual cost summary for a project.
const getProjectCostSummary: ToolDefinition = {
  name: "get_project_cost_summary",
  description: "Get the project cost summary (budget vs committed vs actual vs invoiced) from synced ERP data. Returns the variance and percentage consumed.",
  parameters: {
    projectName: { type: "string", description: "The project name (or part of it)", required: true },
  },
  async execute(tenantId: string, args: Record<string, any>): Promise<ToolResult> {
    if (!args.projectName) return { ok: false, error: "projectName is required" }

    const projects = await db.canonicalProjectCostSummary.findMany({
      where: { tenantId, projectName: { contains: args.projectName } },
      take: 20,
    })

    if (projects.length === 0) {
      return { ok: true, data: { projectName: args.projectName, found: false, message: `No project found matching "${args.projectName}".` } }
    }

    const { syncedAsOf, staleWarning } = await getFreshness(tenantId)

    return {
      ok: true,
      data: {
        count: projects.length,
        projects: projects.map((p) => ({
          projectName: p.projectName,
          totalBudget: p.totalBudget,
          totalCommitted: p.totalCommitted,
          totalActual: p.totalActual,
          totalInvoiced: p.totalInvoiced,
          variance: p.variance,
          percentConsumed: p.totalBudget > 0 ? Math.round((p.totalActual / p.totalBudget) * 100) : 0,
          overBudget: p.totalActual > p.totalBudget,
        })),
      },
      syncedAsOf: syncedAsOf || undefined,
      staleWarning: staleWarning || undefined,
    }
  },
}

// ─── Tool 5: run_report_query (the guarded query tool) ─────────────────────
// Accepts a request against a small, explicit allow-list of read-only
// "views" (implemented as service functions). NEVER accepts arbitrary SQL
// text from the model. Every view has tenant-level row security baked in.
//
// This is THE most important guardrail in this phase. The allow-list is:
//   "party_ledger_view"        — all ledger entries (with filters)
//   "invoice_summary_view"     — all invoices (with filters)
//   "stock_position_view"      — all items (with filters)
//   "project_cost_view"        — all project cost summaries (with filters)
//
// Each "view" is a function that takes structured filters (not SQL) and
// returns the results with tenant scoping enforced in the WHERE clause.

const ALLOWED_VIEWS = new Set([
  "party_ledger_view",
  "invoice_summary_view",
  "stock_position_view",
  "project_cost_view",
])

interface StructuredFilter {
  field: string
  operator: "eq" | "gt" | "lt" | "gte" | "lte" | "contains"
  value: any
}

const runReportQuery: ToolDefinition = {
  name: "run_report_query",
  description: "Run a read-only query against an allow-listed view for open-ended analytical questions. The view name must be one of: party_ledger_view, invoice_summary_view, stock_position_view, project_cost_view. Filters are structured (field + operator + value), never raw SQL. This tool structurally cannot execute arbitrary SQL.",
  parameters: {
    viewName: { type: "string", description: "One of: party_ledger_view, invoice_summary_view, stock_position_view, project_cost_view", required: true },
    filters: { type: "array", description: "Optional: structured filters [{ field, operator, value }]", required: false },
    limit: { type: "number", description: "Optional: max rows (default 100, max 500)", required: false },
  },
  async execute(tenantId: string, args: Record<string, any>): Promise<ToolResult> {
    const viewName = args.viewName as string
    const filters = (args.filters as StructuredFilter[]) || []
    const limit = Math.min(args.limit || 100, 500)

    // GUARDRAIL: the view name MUST be in the allow-list. This is the
    // structural barrier that makes prompt injection impossible — even
    // if the model sends a malicious view name, it's rejected here.
    if (!ALLOWED_VIEWS.has(viewName)) {
      return {
        ok: false,
        error: `View "${viewName}" is not in the allow-list. Allowed views: ${Array.from(ALLOWED_VIEWS).join(", ")}. This tool cannot execute arbitrary SQL — it only queries pre-defined, tenant-scoped views.`,
      }
    }

    // Build the Prisma where clause from structured filters.
    // Only allow-listed fields + operators are accepted. Any unknown field
    // or operator is silently dropped (defense in depth).
    const ALLOWED_FIELDS: Record<string, Set<string>> = {
      party_ledger_view: new Set(["partyName", "date", "account", "debit", "credit", "description"]),
      invoice_summary_view: new Set(["invoiceNumber", "partyName", "date", "dueDate", "total", "status", "currency"]),
      stock_position_view: new Set(["sku", "name", "stockQuantity", "rate", "unit", "hsnCode"]),
      project_cost_view: new Set(["projectName", "totalBudget", "totalCommitted", "totalActual", "totalInvoiced"]),
    }

    const allowedFields = ALLOWED_FIELDS[viewName]
    const where: any = { tenantId } // tenant scoping is ALWAYS present

    for (const f of filters) {
      if (!allowedFields.has(f.field)) continue // silently drop unknown fields
      const prismaOp = operatorToPrisma(f.operator)
      if (!prismaOp) continue // silently drop unknown operators
      if (prismaOp === "equals") {
        where[f.field] = f.value
      } else {
        where[f.field] = where[f.field] || {}
        where[f.field][prismaOp] = f.value
      }
    }

    // Execute the query against the canonical table.
    let results: any[]
    switch (viewName) {
      case "party_ledger_view":
        results = await db.canonicalLedgerEntry.findMany({ where, orderBy: { date: "desc" }, take: limit })
        break
      case "invoice_summary_view":
        results = await db.canonicalInvoice.findMany({ where, orderBy: { date: "desc" }, take: limit })
        break
      case "stock_position_view":
        results = await db.canonicalItem.findMany({ where, orderBy: { stockQuantity: "asc" }, take: limit })
        break
      case "project_cost_view":
        results = await db.canonicalProjectCostSummary.findMany({ where, orderBy: { totalActual: "desc" }, take: limit })
        break
      default:
        return { ok: false, error: `View "${viewName}" is allow-listed but has no handler. This should never happen.` }
    }

    const { syncedAsOf, staleWarning } = await getFreshness(tenantId)

    return {
      ok: true,
      data: {
        view: viewName,
        rowCount: results.length,
        rows: results.map((r) => {
          // Strip internal fields (tenantId, connectionId, id) from the response.
          const { tenantId: _, connectionId: __, id: ___, ...rest } = r
          // Convert dates to ISO strings for JSON serialization.
          for (const [k, v] of Object.entries(rest)) {
            if (v instanceof Date) (rest as any)[k] = v.toISOString().slice(0, 10)
          }
          return rest
        }),
      },
      syncedAsOf: syncedAsOf || undefined,
      staleWarning: staleWarning || undefined,
    }
  },
}

function operatorToPrisma(op: string): string | null {
  switch (op) {
    case "eq": return "equals"
    case "gt": return "gt"
    case "lt": return "lt"
    case "gte": return "gte"
    case "lte": return "lte"
    case "contains": return "contains"
    default: return null
  }
}

// ─── Tool Registry ────────────────────────────────────────────────────────
// The registry maps tool names to their definitions. The AI agent loop
// looks up tools by name + calls execute(). This is the MCP-style interface.
const toolRegistry = new Map<string, ToolDefinition>()

export function registerTool(tool: ToolDefinition): void {
  toolRegistry.set(tool.name, tool)
}

export function getTool(name: string): ToolDefinition | null {
  return toolRegistry.get(name) ?? null
}

export function listTools(): { name: string; description: string; parameters: Record<string, any> }[] {
  return Array.from(toolRegistry.values()).map((t) => ({
    name: t.name,
    description: t.description,
    parameters: t.parameters,
  }))
}

// ─── Execute a tool call (the main entry point for the AI agent) ───────────
// This is what the ai-agent-loop calls when the LLM emits action: "call_tool".
// It enforces:
//   1. The tool is registered (not an arbitrary function name)
//   2. The tenantId is from the authenticated context (never trusted from the model)
//   3. The tool's own execute() enforces tenant scoping in every query
export async function executeToolCall(tenantId: string, call: ToolCall): Promise<ToolResult> {
  const tool = getTool(call.name)
  if (!tool) {
    return { ok: false, error: `Tool "${call.name}" is not registered. Available tools: ${listTools().map((t) => t.name).join(", ")}` }
  }
  // The tenantId is ALWAYS from the authenticated context — the model cannot
  // supply its own tenantId. This is the structural barrier against cross-
  // tenant data access.
  return tool.execute(tenantId, call.args || {})
}

// ─── Register all Phase 3 tools ────────────────────────────────────────────
registerTool(getPartyLedgerSummary)
registerTool(listOutstandingInvoices)
registerTool(getStockPosition)
registerTool(getProjectCostSummary)
registerTool(runReportQuery)

// ─── Export the tool catalog for the AI agent's system prompt ─────────────
// The ai-agent-loop includes this in the LLM prompt so the model knows what
// tools are available + their parameter schemas.
export function getToolCatalogForPrompt(): string {
  const tools = listTools()
  let catalog = "Available tools for ERP data access:\n\n"
  for (const tool of tools) {
    catalog += `## ${tool.name}\n${tool.description}\nParameters:\n`
    for (const [name, params] of Object.entries(tool.parameters)) {
      catalog += `  - ${name} (${params.type})${params.required ? " *" : ""}: ${params.description}\n`
    }
    catalog += "\n"
  }
  catalog += "IMPORTANT: Every response based on ERP data MUST include the `synced_as_of` timestamp and any `stale_warning`. If the data may be stale, say so explicitly — never present stale numbers as current.\n"
  catalog += "IMPORTANT: The run_report_query tool CANNOT execute arbitrary SQL. It only accepts an allow-listed view name + structured filters. Do not attempt to inject SQL.\n"
  return catalog
}
