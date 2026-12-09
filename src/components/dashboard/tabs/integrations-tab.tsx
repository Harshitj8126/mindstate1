"use client"

// ════════════════════════════════════════════════════════════════════════════
// INTEGRATIONS-PHASE2-FRONTEND — Spreadsheet upload + mapping wizard +
// Google Sheets OAuth + downloadable templates
// ════════════════════════════════════════════════════════════════════════════
//
// Owner-only dashboard tab for managing ERP / accounting / spreadsheet
// connectors (Tally, Zoho Books, Vyapar, Google Sheets, Excel).
//
// Phase 1 shipped the UI shell (provider catalog, connections list, create
// dialog, detail dialog with 4 tabs). Phase 2 adds the actual spreadsheet
// functionality on top of the same shell:
//
// Phase 2 additions (this file):
//   • Spreadsheet Upload section — dropzone (.xlsx/.xls/.csv) + Browse button
//     + parsed-header/5-row-sample preview + mapping wizard that maps each
//     detected column to a canonical field (Party/Ledger Entry/Invoice/Item)
//     with optional transform rule (parse_date_ddmmyyyy, parse_number, trim,
//     etc.). Auto-loads any saved mapping for the chosen Excel connection
//     and highlights matched columns. Save Mapping → POST /spreadsheet/mapping.
//   • Download Templates section — 4 cards (Ledger / Party / Budget / Item),
//     each starts a download of a pre-headed .xlsx template via an <a download>
//     link to /api/v1/integrations/spreadsheet/templates/:type.
//   • Google Sheets OAuth flow — the "Connect" button on the Google Sheets
//     provider card calls GET /api/v1/integrations/google-sheets/connect to
//     fetch the OAuth authUrl, opens it in a new tab, and lets Google's
//     callback create the connection + redirect back. A 503 (not configured)
//     response shows the env-var configuration hint instead.
//   • Apps Script snippet — when a google_sheets connection is open in the
//     detail dialog, the Overview tab shows an optional collapsible code
//     block + Copy button so the owner can wire up near-real-time push.
//   • Upload History — a 5th tab on the connection detail dialog showing the
//     per-connection upload-batch list (filename, row count, row errors,
//     uploaded time) from GET /connections/:id/upload-batches.
//
// Three sections (Phase 1, unchanged):
//   1. Provider Catalog  — top-of-page grid of 5 provider cards. Each card
//      shows the provider name, an emoji, an "Available" or "Coming Soon"
//      badge, push/delta capability chips, and either a "Connect" button
//      (available) or a "Create Placeholder" button (not yet available).
//      For google_sheets the Connect button starts the OAuth flow (not the
//      Create dialog). For other available providers it opens the Create
//      Connection dialog pre-locked to that provider.
//   2. Connected Integrations List — the tenant's existing connections.
//   3. Connection Detail Dialog — Overview | Sync History | Field Mappings |
//      Audit Log | Upload History (5 tabs in Phase 2).
//
// Backend already built (DO NOT modify):
//   GET    /api/v1/integrations/connections           → { connections, providers }
//   POST   /api/v1/integrations/connections           → { success, connection }
//   GET    /api/v1/integrations/connections/:id       → { connection (detail) }
//   DELETE /api/v1/integrations/connections/:id       → { success }
//   POST   /api/v1/integrations/connections/:id/test  → { ok, message }
//   POST   /api/v1/integrations/connections/:id/sync  → { jobId, status }
//   GET    /api/v1/integrations/connections/:id/sync-jobs → { syncJobs }
//   GET    /api/v1/integrations/connections/:id/upload-batches → { batches }
//   POST   /api/v1/integrations/spreadsheet/upload    (multipart) → { success, batchId, parsed, errors }
//   GET    /api/v1/integrations/spreadsheet/templates/:type → .xlsx file download
//   GET    /api/v1/integrations/spreadsheet/mapping?connectionId=X → { mappings }
//   POST   /api/v1/integrations/spreadsheet/mapping   → { success }
//   GET    /api/v1/integrations/google-sheets/connect → { authUrl } (503 if not configured)
//
// All endpoints are owner-only (403 for non-owners) — see
// src/app/api/v1/integrations/connections/route.ts:30. The render branch
// in dashboard-view.tsx additionally gates at the UI level (rendering only
// when me.user.role === "owner"). This tab also defensively returns a
// NotAuthorized card if accessed directly.
//
// Color rules (per spec — no indigo/blue, except for the "syncing" status
// pill which uses a neutral blue):
//   - Status pills: connected=emerald, error=red, not_connected=gray,
//     agent_offline=amber, syncing=blue (with Loader2 spinner).
//   - Provider availability badge: available=emerald, coming-soon=gray.
//   - Primary actions: brand-green (the deep-forest green from globals.css).
//   - All interactive elements ≥ 44px touch target on mobile.
// ════════════════════════════════════════════════════════════════════════════

import { useCallback, useEffect, useRef, useState } from "react"
import {
  Plug, Plus, RefreshCw, Loader2, AlertCircle, AlertTriangle, Info,
  CheckCircle2, XCircle, ExternalLink, ShieldOff, Trash2, Zap,
  ChevronDown, ChevronRight, Key, FileSpreadsheet, Database,
  Lock, Unlock, Eye, EyeOff, MoreVertical, Activity, Clock,
  ListChecks, History, BookOpen, Settings2, Cable, ArrowLeftRight,
  Upload, Download, FileDown, FileUp, Code2, Copy, Check, Cloud,
  Save, FileText, ArrowUpFromLine, FileWarning,
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label as UILabel } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  Tabs, TabsList, TabsTrigger, TabsContent,
} from "@/components/ui/tabs"
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
  SelectGroup,
  SelectLabel,
} from "@/components/ui/select"
import {
  Table, TableHeader, TableBody, TableHead, TableRow, TableCell,
} from "@/components/ui/table"
import { api, type MeResponse, type ApiError } from "@/lib/api-client"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import { PaymentGatewaySettings } from "./payment-gateway-settings"

// ─── Types (mirror backend Phase 1 contracts) ──────────────────────────────
// Source: src/lib/integrations/connection-service.ts:24-56

export interface ConnectionListItem {
  id: string
  provider: string
  displayName: string
  status: string
  syncFrequencyMinutes: number | null
  lastSyncedAt: string | null
  lastSyncError: string | null
  isSyncing: boolean
  maskedDisplay: string | null
  createdAt: string
}

export interface SupportedProvider {
  id: string
  name: string
  supportsPush: boolean
  supportsDelta: boolean
  available: boolean
}

export interface ConnectionDetail extends ConnectionListItem {
  config: Record<string, any> | null
  fieldMappings: {
    id: string
    sourceField: string
    canonicalField: string
    transformRule: string | null
  }[]
  recentSyncJobs: {
    id: string
    jobType: string
    status: string
    recordsProcessed: number
    recordsFailed: number
    startedAt: string | null
    finishedAt: string | null
    errorDetail: string | null
  }[]
  recentAudit: {
    id: string
    actor: string
    action: string
    occurredAt: string
  }[]
}

// ─── Phase 2 types (mirror backend spreadsheet contracts) ──────────────────

// Parsed spreadsheet payload returned by POST /spreadsheet/upload.
// Mirrors ParsedSpreadsheet in src/lib/integrations/excel-connector.ts:25.
export interface ParsedSpreadsheet {
  headers: string[]
  sampleRows: Record<string, any>[]
  totalRows: number
  headerRowIndex: number
  sheetNames: string[]
}

export interface UploadResponse {
  success: boolean
  batchId: string
  parsed: ParsedSpreadsheet
  errors: { row: number; reason: string }[]
}

// Saved mapping for a connection — returned by GET /spreadsheet/mapping.
export interface SavedMapping {
  id: string
  sourceField: string
  canonicalField: string
  transformRule: string | null
}

// Upload batch entry — returned by GET /connections/:id/upload-batches.
export interface UploadBatch {
  id: string
  filename: string
  rowCount: number
  rowErrors: { row: number; reason: string }[]
  uploadedAt: string
}

// Single column-mapping row in the wizard UI (one per detected header).
export interface MappingRowState {
  sourceField: string
  canonicalField: string // "" = unmapped, else "{type}.{field}"
  transformRule: string // "" = no transform
  matched: boolean // true when this header had a saved mapping auto-applied
}

// ─── Constants ──────────────────────────────────────────────────────────────

// Per-provider presentation metadata — emoji, tagline, capability chips.
// The emoji gives the card a quick visual identity without needing SVG logos
// (logos would require licensing for each brand; the emoji + name is enough
// for Phase 1). Phase 2+ can swap in branded SVGs.
const PROVIDER_META: Record<string, { emoji: string; tagline: string; description: string }> = {
  tally: {
    emoji: "📊",
    tagline: "TallyPrime",
    description: "Sync vouchers, ledgers, masters, and GST returns from TallyPrime via the Tally ODBC agent.",
  },
  zoho: {
    emoji: "📚",
    tagline: "Zoho Books",
    description: "OAuth-based connector for Zoho Books — pull invoices, contacts, items, and chart-of-accounts.",
  },
  vyapar: {
    emoji: "🧾",
    tagline: "Vyapar",
    description: "Sync sales/purchase entries, stock, and GST reports from Vyapar Desktop via agent token.",
  },
  google_sheets: {
    emoji: "📗",
    tagline: "Google Sheets",
    description: "Pull tabular data from a Google Sheet (invoices, inventory, party list). OAuth-based, push-capable.",
  },
  excel: {
    emoji: "📊",
    tagline: "Microsoft Excel",
    description: "Read-only connector for Excel workbooks (.xlsx) uploaded to the platform. No push, no delta.",
  },
}

// Allowed credential types — mirrors ConnectorCredentials.type from
// src/lib/integrations/connector-interface.ts:65. Backend's createSchema
// (route.ts:18-24) accepts any string, but the dropdown restricts to the
// canonical four so the user can't submit junk.
const CREDENTIAL_TYPES = [
  { value: "oauth", label: "OAuth Token" },
  { value: "api_key", label: "API Key" },
  { value: "agent_token", label: "Agent Token" },
  { value: "basic_auth", label: "Basic Auth" },
] as const

const DEFAULT_SYNC_FREQUENCY_MIN = 60
const MIN_SYNC_FREQUENCY_MIN = 5
const MAX_SYNC_FREQUENCY_MIN = 1440

// ─── Phase 2 constants ─────────────────────────────────────────────────────

// Canonical entity types + their fields. The mapping wizard groups the
// canonicalField dropdown by these types. The canonicalField stored in the
// backend is `{type}.{field}` (e.g. "party.name", "ledger_entry.date") so a
// single string is enough to identify both the entity and the field — and
// it stays self-describing when read back from the API.
//
// The field lists mirror the column names of the four starter templates in
// src/lib/integrations/excel-connector.ts:TEMPLATES so a correctly filled
// template needs zero manual mapping (the user can map "Customer Name" →
// "party.name" once and every future Party template upload auto-maps).
interface CanonicalTypeDef {
  value: string // "party" | "ledger_entry" | "invoice" | "item"
  label: string // display label in the Select group header
  fields: { value: string; label: string }[]
}

const CANONICAL_TYPES: CanonicalTypeDef[] = [
  {
    value: "party",
    label: "Party",
    fields: [
      { value: "name", label: "name — Party name" },
      { value: "type", label: "type — customer | vendor | employee | other" },
      { value: "phone", label: "phone — Phone number" },
      { value: "email", label: "email — Email address" },
      { value: "gstin", label: "gstin — GST identification number" },
      { value: "address", label: "address — Full address" },
    ],
  },
  {
    value: "ledger_entry",
    label: "Ledger Entry",
    fields: [
      { value: "date", label: "date — Transaction date" },
      { value: "description", label: "description — Transaction description" },
      { value: "debit", label: "debit — Debit amount" },
      { value: "credit", label: "credit — Credit amount" },
      { value: "account", label: "account — Account head" },
      { value: "partyName", label: "partyName — Party name (customer/vendor)" },
    ],
  },
  {
    value: "invoice",
    label: "Invoice",
    fields: [
      { value: "number", label: "number — Invoice number" },
      { value: "date", label: "date — Invoice date" },
      { value: "partyName", label: "partyName — Customer name" },
      { value: "totalAmount", label: "totalAmount — Invoice total" },
      { value: "gstAmount", label: "gstAmount — GST amount" },
      { value: "lineItems", label: "lineItems — Line items JSON" },
    ],
  },
  {
    value: "item",
    label: "Item",
    fields: [
      { value: "sku", label: "sku — Stock-keeping unit code" },
      { value: "name", label: "name — Item name" },
      { value: "unit", label: "unit — Unit of measure (pcs, kg, ltr…)" },
      { value: "rate", label: "rate — Selling rate per unit" },
      { value: "hsnCode", label: "hsnCode — HSN/SAC code for GST" },
      { value: "gstRate", label: "gstRate — GST rate (5/12/18/28)" },
      { value: "stockQuantity", label: "stockQuantity — Current stock qty" },
    ],
  },
]

// Transform rules — same set the backend applyTransform() understands (see
// excel-connector.ts:218). The "" entry means "no transform".
const TRANSFORM_RULES: { value: string; label: string }[] = [
  { value: "", label: "None" },
  { value: "parse_date_ddmmyyyy", label: "Parse date (DD-MM-YYYY)" },
  { value: "parse_date_mmddyyyy", label: "Parse date (MM/DD/YYYY)" },
  { value: "parse_number", label: "Parse number (strip non-numeric)" },
  { value: "trim", label: "Trim whitespace" },
  { value: "uppercase", label: "Uppercase" },
  { value: "lowercase", label: "Lowercase" },
]

// Template download cards — one per backend TEMPLATES entry. The `type`
// matches the URL segment /api/v1/integrations/spreadsheet/templates/:type.
const TEMPLATE_CARDS: {
  type: "ledger" | "party" | "budget" | "item"
  name: string
  description: string
  emoji: string
}[] = [
  {
    type: "ledger",
    name: "Ledger Import",
    description: "Transaction entries — date, description, debit/credit, account, party.",
    emoji: "📒",
  },
  {
    type: "party",
    name: "Party Master Import",
    description: "Customer / vendor master — name, type, phone, email, GSTIN, address.",
    emoji: "👥",
  },
  {
    type: "budget",
    name: "Project Budget Import",
    description: "Project budgets — name, total, committed, actual, invoiced.",
    emoji: "🎯",
  },
  {
    type: "item",
    name: "Item / Stock Import",
    description: "Items / stock — SKU, name, unit, rate, HSN, GST rate, stock qty.",
    emoji: "📦",
  },
]

// Apps Script snippet — hardcoded mirror of the backend constant
// APPS_SCRIPT_SNIPPET in src/lib/integrations/google-sheets-connector.ts:290.
// Hardcoded here because the snippet is a server constant and we don't want
// to add a /api/v1/integrations/google-sheets/snippet route just to fetch a
// static string. The instructions tell the user to paste this into their
// Google Sheet's Extensions → Apps Script editor for near-real-time push.
const APPS_SCRIPT_SNIPPET = `// MindStack AI — Google Sheets Push Integration
// Install: In your Google Sheet, go to Extensions → Apps Script, paste this
// code, and save. It sends a webhook to MindStack AI whenever the sheet is edited.
//
// Replace MINDSTACK_WEBHOOK_URL with your MindStack AI webhook URL.

const MINDSTACK_WEBHOOK_URL = "https://your-mindstack-domain.com/api/v1/integrations/webhook";

function onEdit(e) {
  if (!e || !e.range) return;
  const sheet = e.range.getSheet();
  const row = e.range.getRow();
  const col = e.range.getColumn();
  const value = e.value;

  const payload = {
    source: "google_sheets",
    spreadsheetId: SpreadsheetApp.getActiveSpreadsheet().getId(),
    sheetName: sheet.getName(),
    row: row,
    column: col,
    value: value,
    timestamp: new Date().toISOString(),
  };

  UrlFetchApp.fetch(MINDSTACK_WEBHOOK_URL, {
    method: "post",
    contentType: "application/json",
    payload: JSON.stringify(payload),
  });
}`

// Accepted file extensions for the dropzone — matches the backend's allow-list
// in src/app/api/v1/integrations/spreadsheet/upload/route.ts:24.
const ACCEPTED_FILE_EXT = [".xlsx", ".xls", ".csv"]
const MAX_UPLOAD_SIZE_BYTES = 10 * 1024 * 1024 // 10 MB — matches excel-connector.ts:42

// ─── Helpers ────────────────────────────────────────────────────────────────

function relativeTime(iso: string | null): string {
  if (!iso) return "Never"
  const then = new Date(iso).getTime()
  if (Number.isNaN(then)) return "Never"
  const diffMs = Date.now() - then
  if (diffMs < 0) return "just now"
  const sec = Math.floor(diffMs / 1000)
  if (sec < 60) return `${sec}s ago`
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min}m ago`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr}h ago`
  const day = Math.floor(hr / 24)
  if (day < 30) return `${day}d ago`
  const mo = Math.floor(day / 30)
  if (mo < 12) return `${mo}mo ago`
  return `${Math.floor(mo / 12)}y ago`
}

function absoluteTime(iso: string | null): string {
  if (!iso) return "—"
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return "—"
  return d.toLocaleString(undefined, {
    year: "numeric", month: "short", day: "2-digit",
    hour: "2-digit", minute: "2-digit",
  })
}

// Status pill — color rules per spec. `syncing` is the ONLY allowed blue
// (with a Loader2 spinner). Everything else uses emerald/red/gray/amber.
function statusPillClass(status: string): { cls: string; label: string; spinning: boolean } {
  switch (status) {
    case "connected":
      return { cls: "bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-900/40 dark:text-emerald-200 dark:border-emerald-800", label: "Connected", spinning: false }
    case "error":
      return { cls: "bg-red-100 text-red-800 border-red-200 dark:bg-red-900/40 dark:text-red-200 dark:border-red-800", label: "Error", spinning: false }
    case "not_connected":
      return { cls: "bg-gray-100 text-gray-700 border-gray-200 dark:bg-gray-800/60 dark:text-gray-300 dark:border-gray-700", label: "Not Connected", spinning: false }
    case "agent_offline":
      return { cls: "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-900/40 dark:text-amber-200 dark:border-amber-800", label: "Agent Offline", spinning: false }
    case "syncing":
      // Syncing is the ONLY allowed blue per the spec.
      return { cls: "bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-900/40 dark:text-sky-200 dark:border-sky-800", label: "Syncing", spinning: true }
    default:
      return { cls: "bg-gray-100 text-gray-700 border-gray-200 dark:bg-gray-800/60 dark:text-gray-300 dark:border-gray-700", label: status || "Unknown", spinning: false }
  }
}

function StatusPill({ status, isSyncing }: { status: string; isSyncing?: boolean }) {
  // If a sync is in progress (isSyncing=true), override the rendered pill
  // to "Syncing" regardless of the stored status — the backend writes the
  // job row first then flips the connection status, so there's a brief
  // window where isSyncing=true but status is still "connected". The UI
  // should show "Syncing" as soon as the job kicks off.
  const effective = isSyncing && status !== "error" ? "syncing" : status
  const meta = statusPillClass(effective)
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium leading-tight whitespace-nowrap",
        meta.cls,
      )}
    >
      {meta.spinning && <Loader2 className="w-3 h-3 animate-spin" />}
      <span>{meta.label}</span>
    </span>
  )
}

// Friendly provider display name — falls back to the raw id if the
// SUPPORTED_PROVIDERS list is empty (e.g. during initial load).
function providerName(providers: SupportedProvider[], id: string): string {
  return providers.find((p) => p.id === id)?.name || PROVIDER_META[id]?.tagline || id
}

function providerEmoji(id: string): string {
  return PROVIDER_META[id]?.emoji || "🔌"
}

// ─── Section 1.7: Payment Gateway (Razorpay) ─────────────────────────────────
// Per-tenant Razorpay onboarding (OAuth + manual key entry). Lets the merchant
// connect their own Razorpay account so they can accept payments from customers
// via UPI, cards, net banking — for chatbot orders, ASSET checkout, walk-in bills.
function PaymentGatewaySection() {
  return (
    <div className="space-y-3">
      <div>
        <h3 className="text-lg font-semibold tracking-tight">Payment Gateway</h3>
        <p className="text-sm text-muted-foreground mt-1">
          Connect your Razorpay account to accept customer payments (UPI, cards, net banking) for chatbot orders and ASSET checkout.
        </p>
      </div>
      <PaymentGatewaySettings />
    </div>
  )
}

// ─── Section 1: Provider Catalog ────────────────────────────────────────────

function ProviderCatalog({
  providers,
  onCreate,
  onGoogleSheetsConnect,
}: {
  providers: SupportedProvider[]
  onCreate: (providerId: string) => void
  onGoogleSheetsConnect: () => void
}) {
  if (!providers.length) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Plug className="w-4 h-4 text-brand" />
            Provider Catalog
          </CardTitle>
          <CardDescription className="text-xs">
            Connect MindStack AI to your accounting / ERP / spreadsheet sources.
          </CardDescription>
        </CardHeader>
        <CardContent className="py-10">
          <div className="flex flex-col items-center text-center text-muted-foreground text-sm">
            <Loader2 className="w-6 h-6 animate-spin mb-2 text-brand" />
            Loading providers…
          </div>
        </CardContent>
      </Card>
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Plug className="w-4 h-4 text-brand" />
          Provider Catalog
        </CardTitle>
        <CardDescription className="text-xs">
          Connect MindStack AI to your accounting / ERP / spreadsheet sources.{" "}
          <span className="text-muted-foreground/80">
            Tally / Zoho / Vyapar adapters ship in a later phase — you can create
            <strong>placeholder connections</strong> now to map fields ahead of
            the rollout. Excel + Google Sheets are live.
          </span>
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
          {providers.map((p) => (
            <ProviderCard
              key={p.id}
              provider={p}
              onCreate={() => onCreate(p.id)}
              onGoogleSheetsConnect={onGoogleSheetsConnect}
            />
          ))}
        </div>
      </CardContent>
    </Card>
  )
}

function ProviderCard({
  provider,
  onCreate,
  onGoogleSheetsConnect,
}: {
  provider: SupportedProvider
  onCreate: () => void
  onGoogleSheetsConnect: () => void
}) {
  const meta = PROVIDER_META[provider.id] || { emoji: "🔌", tagline: provider.name, description: "" }
  // google_sheets has its own OAuth flow (GET /google-sheets/connect → open
  // authUrl in a new tab). Every other available provider uses the standard
  // Create Connection dialog.
  const isGoogleSheets = provider.id === "google_sheets"
  const handleConnect = isGoogleSheets ? onGoogleSheetsConnect : onCreate
  return (
    <div
      className={cn(
        "flex flex-col rounded-lg border bg-card p-4 transition-shadow",
        provider.available
          ? "border-emerald-200 dark:border-emerald-900/60 hover:shadow-md"
          : "border-border hover:border-brand/40 hover:shadow-sm",
      )}
    >
      {/* Header row: emoji + availability badge */}
      <div className="flex items-start justify-between gap-2 mb-3">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={cn(
              "flex items-center justify-center w-11 h-11 rounded-lg text-2xl shrink-0",
              provider.available
                ? "bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60"
                : "bg-muted border border-border",
            )}
            aria-hidden="true"
          >
            {meta.emoji}
          </div>
          <div className="min-w-0">
            <div className="font-semibold text-sm leading-tight truncate">{provider.name}</div>
            <div className="text-[11px] text-muted-foreground leading-tight truncate">{meta.tagline}</div>
          </div>
        </div>
        {provider.available ? (
          <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-900/40 dark:text-emerald-200 dark:border-emerald-800 text-[10px] h-5 px-1.5 py-0 shrink-0">
            Available
          </Badge>
        ) : (
          <Badge className="bg-gray-100 text-gray-600 border-gray-200 dark:bg-gray-800/60 dark:text-gray-300 dark:border-gray-700 text-[10px] h-5 px-1.5 py-0 shrink-0">
            Coming in Phase 2
          </Badge>
        )}
      </div>

      {/* Description */}
      <p className="text-[12px] text-muted-foreground leading-relaxed mb-3 line-clamp-3">
        {meta.description}
      </p>

      {/* Capability chips */}
      <div className="flex flex-wrap gap-1.5 mb-4">
        <Chip ok={provider.supportsPush} label="Push" />
        <Chip ok={provider.supportsDelta} label="Delta Sync" />
      </div>

      {/* Action button — full-width, 44px touch target */}
      <div className="mt-auto">
        {provider.available ? (
          <Button
            onClick={handleConnect}
            size="sm"
            className="w-full min-h-[44px] bg-brand text-brand-foreground hover:bg-brand/90"
          >
            {isGoogleSheets ? (
              <>
                <Cloud className="w-4 h-4 mr-1.5" /> Connect with Google
              </>
            ) : (
              <>
                <Plus className="w-4 h-4 mr-1.5" /> Connect
              </>
            )}
          </Button>
        ) : (
          <Button
            onClick={onCreate}
            size="sm"
            variant="outline"
            className="w-full min-h-[44px] border-brand/40 text-brand hover:bg-brand/10 hover:text-brand"
            title="Create a placeholder connection — sync will not work until the adapter is registered in Phase 2."
          >
            <Plus className="w-4 h-4 mr-1.5" /> Create Placeholder
          </Button>
        )}
      </div>
    </div>
  )
}

function Chip({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-medium leading-tight",
        ok
          ? "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-300 dark:border-emerald-900/60"
          : "bg-muted text-muted-foreground border-border",
      )}
    >
      {ok ? <CheckCircle2 className="w-2.5 h-2.5" /> : <XCircle className="w-2.5 h-2.5" />}
      {label}
    </span>
  )
}

// ─── Section 2: Connected Integrations List ─────────────────────────────────

function ConnectionsList({
  connections,
  providers,
  loading,
  error,
  onRetry,
  onOpenDetail,
  onTest,
  onSync,
  onDisconnect,
  busyId,
}: {
  connections: ConnectionListItem[]
  providers: SupportedProvider[]
  loading: boolean
  error: string | null
  onRetry: () => void
  onOpenDetail: (id: string) => void
  onTest: (c: ConnectionListItem) => void
  onSync: (c: ConnectionListItem) => void
  onDisconnect: (c: ConnectionListItem) => void
  busyId: string | null
}) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <div className="min-w-0">
          <CardTitle className="flex items-center gap-2 text-base">
            <Cable className="w-4 h-4 text-brand" />
            Connected Integrations
            {!loading && !error && (
              <span className="text-xs font-normal text-muted-foreground ml-1">
                ({connections.length})
              </span>
            )}
          </CardTitle>
          <CardDescription className="text-xs">
            Active ERP / accounting connections for this workspace.
          </CardDescription>
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={onRetry}
          disabled={loading}
          className="min-h-[44px] px-3"
          aria-label="Refresh connections"
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
        </Button>
      </CardHeader>
      <CardContent>
        {error ? (
          <div className="rounded-md border border-red-200 bg-red-50 dark:bg-red-950/20 dark:border-red-900/60 p-4 text-sm">
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-red-600 mt-0.5 shrink-0" />
              <div className="min-w-0">
                <div className="font-medium text-red-800 dark:text-red-300">Couldn't load connections</div>
                <div className="text-red-700 dark:text-red-400 text-xs mt-0.5 break-words">{error}</div>
                <Button variant="outline" size="sm" onClick={onRetry} className="mt-3 min-h-[44px] h-9 border-red-300 text-red-700 hover:bg-red-50 dark:border-red-900/60 dark:text-red-300 dark:hover:bg-red-950/40">
                  <RefreshCw className="w-3.5 h-3.5 mr-1.5" /> Try again
                </Button>
              </div>
            </div>
          </div>
        ) : loading ? (
          <ConnectionsListSkeleton />
        ) : connections.length === 0 ? (
          <EmptyState />
        ) : (
          <ul className="divide-y divide-border rounded-md border border-border overflow-hidden">
            {connections.map((c) => (
              <ConnectionRow
                key={c.id}
                connection={c}
                providers={providers}
                onOpenDetail={() => onOpenDetail(c.id)}
                onTest={() => onTest(c)}
                onSync={() => onSync(c)}
                onDisconnect={() => onDisconnect(c)}
                busy={busyId === c.id}
              />
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}

function ConnectionsListSkeleton() {
  return (
    <ul className="divide-y divide-border rounded-md border border-border overflow-hidden">
      {[0, 1, 2].map((i) => (
        <li key={i} className="p-4 flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-muted animate-pulse" />
          <div className="flex-1 space-y-2">
            <div className="h-3.5 w-32 bg-muted animate-pulse rounded" />
            <div className="h-3 w-48 bg-muted/70 animate-pulse rounded" />
          </div>
          <div className="h-6 w-20 bg-muted animate-pulse rounded-full" />
        </li>
      ))}
    </ul>
  )
}

function EmptyState() {
  return (
    <div className="text-center py-10 px-4">
      <div className="mx-auto w-12 h-12 rounded-full bg-muted flex items-center justify-center mb-3">
        <Plug className="w-6 h-6 text-muted-foreground" />
      </div>
      <div className="text-sm font-medium">No integrations connected yet</div>
      <div className="text-xs text-muted-foreground mt-1 max-w-sm mx-auto">
        Choose a provider above to get started. You can create placeholder
        connections for providers coming in Phase 2 — sync won't work until
        the adapter is registered, but you can map fields ahead of time.
      </div>
    </div>
  )
}

function ConnectionRow({
  connection,
  providers,
  onOpenDetail,
  onTest,
  onSync,
  onDisconnect,
  busy,
}: {
  connection: ConnectionListItem
  providers: SupportedProvider[]
  onOpenDetail: () => void
  onTest: () => void
  onSync: () => void
  onDisconnect: () => void
  busy: boolean
}) {
  const meta = PROVIDER_META[connection.provider] || { emoji: "🔌", tagline: connection.provider }
  return (
    <li className="p-3 sm:p-4 hover:bg-accent/40 transition-colors">
      <div className="flex items-center gap-3">
        {/* Clickable area — opens detail */}
        <button
          onClick={onOpenDetail}
          className="flex items-center gap-3 flex-1 min-w-0 text-left min-h-[44px] py-1 rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
          aria-label={`Open detail for ${connection.displayName}`}
        >
          <div className="w-10 h-10 rounded-lg bg-muted border border-border flex items-center justify-center text-xl shrink-0">
            {meta.emoji}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <div className="font-medium text-sm truncate">{connection.displayName}</div>
              <StatusPill status={connection.status} isSyncing={connection.isSyncing} />
            </div>
            <div className="text-[11px] text-muted-foreground truncate mt-0.5">
              {providerName(providers, connection.provider)}
              {connection.maskedDisplay && (
                <span className="ml-1.5 font-mono text-[10px] text-muted-foreground/80">
                  · {connection.maskedDisplay}
                </span>
              )}
            </div>
            <div className="text-[11px] text-muted-foreground mt-0.5 flex items-center gap-1.5">
              <Clock className="w-3 h-3" />
              <span>
                Last synced: <strong className="font-medium">{relativeTime(connection.lastSyncedAt)}</strong>
              </span>
              {connection.syncFrequencyMinutes && (
                <span className="text-muted-foreground/70">
                  · every {connection.syncFrequencyMinutes}m
                </span>
              )}
            </div>
          </div>
        </button>

        {/* Action menu — kebab */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              className="min-h-[44px] min-w-[44px] p-0"
              aria-label={`Actions for ${connection.displayName}`}
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <MoreVertical className="w-4 h-4" />}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuLabel className="text-[11px] text-muted-foreground">Actions</DropdownMenuLabel>
            <DropdownMenuItem onSelect={onOpenDetail} className="min-h-[40px] cursor-pointer">
              <ExternalLink className="w-4 h-4 mr-2" /> View Details
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={onTest}
              className="min-h-[40px] cursor-pointer"
              disabled={connection.isSyncing}
            >
              <Zap className="w-4 h-4 mr-2" /> Test Connection
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={onSync}
              className="min-h-[40px] cursor-pointer"
              disabled={connection.isSyncing}
            >
              <ArrowLeftRight className="w-4 h-4 mr-2" /> Sync Now
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={onDisconnect}
              className="min-h-[40px] cursor-pointer text-red-700 dark:text-red-400 focus:text-red-700 focus:bg-red-50 dark:focus:bg-red-950/40"
            >
              <Trash2 className="w-4 h-4 mr-2" /> Disconnect
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </li>
  )
}

// ─── Section 2.5: Spreadsheet Upload + Mapping Wizard (Phase 2) ────────────
//
// Always shown at the top of the tab (per spec: "always at the top of the tab"
// OR "when an excel connection is selected" — we go with always-visible for
// discoverability). The owner picks an Excel connection from a dropdown,
// drops a file (or browses), and the backend parses it into headers + a
// 5-row sample. The mapping wizard then lets the owner map each detected
// column to a canonical field (Party / Ledger Entry / Invoice / Item) with
// an optional transform rule. Saved mappings auto-apply on next upload.
//
// API contract (owner-only):
//   POST /api/v1/integrations/spreadsheet/upload  (multipart/form-data)
//        → { success, batchId, parsed: { headers, sampleRows, totalRows,
//           headerRowIndex, sheetNames }, errors }
//   GET  /api/v1/integrations/spreadsheet/mapping?connectionId=X
//        → { mappings: [{ id, sourceField, canonicalField, transformRule }] }
//   POST /api/v1/integrations/spreadsheet/mapping
//        → { success }  (body: { connectionId, mappings: [...] })

function SpreadsheetUploadSection({
  connections,
  onCreatedConnection,
}: {
  connections: ConnectionListItem[]
  onCreatedConnection: (providerId: string) => void
}) {
  // Excel connections available for upload (provider === "excel"). The
  // dropdown defaults to the first one if any exist.
  const excelConns = connections.filter((c) => c.provider === "excel")
  const [connectionId, setConnectionId] = useState<string>(excelConns[0]?.id || "")

  // Re-sync the selected connectionId when the excelConns list changes
  // (e.g. after the owner creates a new Excel connection).
  useEffect(() => {
    if (excelConns.length > 0 && !excelConns.find((c) => c.id === connectionId)) {
      setConnectionId(excelConns[0].id)
    } else if (excelConns.length === 0) {
      setConnectionId("")
    }
  }, [excelConns, connectionId])

  // Upload state
  const [uploading, setUploading] = useState(false)
  const [uploadResult, setUploadResult] = useState<UploadResponse | null>(null)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [selectedFileName, setSelectedFileName] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  // Mapping wizard state — one row per detected header
  const [mappingRows, setMappingRows] = useState<MappingRowState[]>([])
  const [savedMappings, setSavedMappings] = useState<SavedMapping[]>([])
  const [savingMapping, setSavingMapping] = useState(false)

  // Load any saved mapping for the chosen connection (so we can auto-apply
  // it once the user uploads a file). We fire this on mount + whenever the
  // connectionId changes.
  const loadSavedMappings = useCallback(async (id: string) => {
    if (!id) {
      setSavedMappings([])
      return
    }
    try {
      const data = await api.get<{ mappings: SavedMapping[] }>(
        `/api/v1/integrations/spreadsheet/mapping?connectionId=${encodeURIComponent(id)}`,
      )
      setSavedMappings(data.mappings || [])
    } catch {
      // Silent fail — the user can still upload + map manually.
      setSavedMappings([])
    }
  }, [])

  useEffect(() => {
    loadSavedMappings(connectionId)
  }, [connectionId, loadSavedMappings])

  // Apply saved mappings to the freshly-detected headers — matches by
  // exact sourceField name. Unmatched headers get "unmapped" + "no transform".
  // Matched headers are flagged so the wizard can highlight them.
  const applySavedMappings = useCallback(
    (headers: string[]): MappingRowState[] => {
      const bySource = new Map(savedMappings.map((m) => [m.sourceField, m]))
      return headers.map((h) => {
        const saved = bySource.get(h)
        return saved
          ? {
              sourceField: h,
              canonicalField: saved.canonicalField,
              transformRule: saved.transformRule || "",
              matched: true,
            }
          : { sourceField: h, canonicalField: "", transformRule: "", matched: false }
      })
    },
    [savedMappings],
  )

  // Reset mapping rows whenever the connectionId changes (so a stale
  // mapping from connection A doesn't bleed into connection B).
  useEffect(() => {
    setMappingRows([])
    setUploadResult(null)
    setUploadError(null)
    setSelectedFileName(null)
  }, [connectionId])

  const handleFile = useCallback(
    async (file: File) => {
      if (!connectionId) {
        toast.error("Pick an Excel connection first (or create one).")
        return
      }
      const ext = file.name.split(".").pop()?.toLowerCase()
      if (!ext || !["xlsx", "xls", "csv"].includes(ext)) {
        toast.error("Only .xlsx, .xls, and .csv files are supported.")
        return
      }
      if (file.size > MAX_UPLOAD_SIZE_BYTES) {
        toast.error(`File too large: ${(file.size / 1024 / 1024).toFixed(1)} MB. Max 10 MB.`)
        return
      }

      setUploading(true)
      setUploadError(null)
      setSelectedFileName(file.name)
      try {
        const fd = new FormData()
        fd.append("file", file)
        fd.append("connectionId", connectionId)
        // Use api.upload (multipart FormData) — it skips the JSON
        // Content-Type so the browser can set the multipart boundary.
        const res = await api.upload<UploadResponse>(
          "/api/v1/integrations/spreadsheet/upload",
          fd,
        )
        setUploadResult(res)
        setMappingRows(applySavedMappings(res.parsed.headers))
        toast.success(
          `Parsed ${res.parsed.totalRows} rows × ${res.parsed.headers.length} columns` +
          (res.errors.length ? ` · ${res.errors.length} row error(s)` : ""),
        )
      } catch (e: any) {
        const msg = e?.message || "Failed to parse spreadsheet"
        setUploadError(msg)
        toast.error(msg)
      } finally {
        setUploading(false)
      }
    },
    [connectionId, applySavedMappings],
  )

  // Drag-and-drop handlers (HTML5 DnD API).
  const onDragOver = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setDragOver(true)
  }
  const onDragLeave = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setDragOver(false)
  }
  const onDrop = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setDragOver(false)
    const file = e.dataTransfer.files?.[0]
    if (file) handleFile(file)
  }

  // Hidden file input — opened by the Browse button.
  const onBrowseClick = () => fileInputRef.current?.click()
  const onFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) handleFile(file)
    // Reset value so the same file can be selected again later.
    e.target.value = ""
  }

  // Save the current mapping → POST /spreadsheet/mapping
  const handleSaveMapping = async () => {
    if (!connectionId) {
      toast.error("Pick an Excel connection first.")
      return
    }
    const filled = mappingRows.filter((r) => r.canonicalField)
    if (filled.length === 0) {
      toast.error("Map at least one column before saving.")
      return
    }
    setSavingMapping(true)
    try {
      await api.post("/api/v1/integrations/spreadsheet/mapping", {
        connectionId,
        mappings: filled.map((r) => ({
          sourceField: r.sourceField,
          canonicalField: r.canonicalField,
          transformRule: r.transformRule || undefined,
        })),
      })
      toast.success(`Saved ${filled.length} field mapping(s) for this connection.`)
      // Refresh the saved-mapping cache so the next upload auto-applies
      // the just-saved mapping (highlighted).
      loadSavedMappings(connectionId)
    } catch (e: any) {
      toast.error(e?.message || "Failed to save mapping")
    } finally {
      setSavingMapping(false)
    }
  }

  // Update a single mapping row (canonicalField or transformRule).
  const updateRow = (i: number, patch: Partial<MappingRowState>) => {
    setMappingRows((prev) =>
      prev.map((r, idx) => (idx === i ? { ...r, ...patch, matched: patch.matched ?? r.matched } : r)),
    )
  }

  // Reset everything (clear upload + mapping)
  const handleReset = () => {
    setUploadResult(null)
    setUploadError(null)
    setSelectedFileName(null)
    setMappingRows([])
  }

  const matchedCount = mappingRows.filter((r) => r.matched).length
  const filledCount = mappingRows.filter((r) => r.canonicalField).length

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <FileSpreadsheet className="w-4 h-4 text-brand" />
          Spreadsheet Upload
          <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-900/40 dark:text-emerald-200 dark:border-emerald-800 text-[10px] h-5 px-1.5 py-0">
            Phase 2
          </Badge>
        </CardTitle>
        <CardDescription className="text-xs">
          Upload an Excel / CSV file, preview the detected columns, and map
          each column to a canonical field (Party / Ledger Entry / Invoice / Item).
          Saved mappings auto-apply on future uploads.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        {/* Connection picker */}
        <div className="space-y-1.5">
          <UILabel className="text-xs font-medium">Excel connection</UILabel>
          {excelConns.length === 0 ? (
            <div className="rounded-md border border-amber-200 bg-amber-50 dark:bg-amber-950/20 dark:border-amber-900/60 p-3 text-[12px] text-amber-800 dark:text-amber-300 flex items-start gap-2">
              <FileWarning className="w-4 h-4 mt-0.5 shrink-0" />
              <div className="min-w-0">
                <div className="font-medium">No Excel connection yet.</div>
                <div className="mt-0.5">
                  Create one from the <strong>Excel</strong> card in the Provider Catalog above,
                  then come back here to upload a file.
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => onCreatedConnection("excel")}
                  className="mt-2 min-h-[40px] h-9 border-amber-300 text-amber-800 hover:bg-amber-100 dark:border-amber-900/60 dark:text-amber-300 dark:hover:bg-amber-950/40"
                >
                  <Plus className="w-3.5 h-3.5 mr-1.5" /> Create Excel connection
                </Button>
              </div>
            </div>
          ) : (
            <Select value={connectionId} onValueChange={setConnectionId}>
              <SelectTrigger className="w-full min-h-[44px]">
                <SelectValue placeholder="Pick an Excel connection" />
              </SelectTrigger>
              <SelectContent>
                {excelConns.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    <FileSpreadsheet className="w-3.5 h-3.5 mr-2 inline" />
                    {c.displayName}
                    <span className="ml-1.5 text-[10px] text-muted-foreground">
                      · {c.maskedDisplay || "File Upload"}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {savedMappings.length > 0 && (
            <p className="text-[11px] text-emerald-700 dark:text-emerald-400 mt-1 flex items-center gap-1">
              <CheckCircle2 className="w-3 h-3" />
              {savedMappings.length} saved mapping(s) for this connection —
              matched columns will be auto-filled on upload.
            </p>
          )}
        </div>

        {/* Dropzone */}
        <div
          onDragOver={onDragOver}
          onDragLeave={onDragLeave}
          onDrop={onDrop}
          role="button"
          tabIndex={0}
          aria-label="Drop a spreadsheet file here, or click Browse"
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault()
              onBrowseClick()
            }
          }}
          onClick={onBrowseClick}
          className={cn(
            "relative rounded-lg border-2 border-dashed p-6 sm:p-8 text-center cursor-pointer transition-colors min-h-[140px] flex flex-col items-center justify-center gap-2",
            dragOver
              ? "border-brand bg-brand/5"
              : "border-border hover:border-brand/50 hover:bg-accent/40",
            uploading && "pointer-events-none opacity-70",
          )}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept={ACCEPTED_FILE_EXT.join(",")}
            onChange={onFileInputChange}
            className="sr-only"
            aria-hidden="true"
          />
          {uploading ? (
            <>
              <Loader2 className="w-7 h-7 text-brand animate-spin" />
              <div className="text-sm font-medium text-brand">Parsing spreadsheet…</div>
              <div className="text-[11px] text-muted-foreground">{selectedFileName}</div>
            </>
          ) : (
            <>
              <ArrowUpFromLine className="w-7 h-7 text-muted-foreground" />
              <div className="text-sm font-medium">
                Drop your spreadsheet here, or{" "}
                <span className="text-brand underline underline-offset-2">browse</span>
              </div>
              <div className="text-[11px] text-muted-foreground">
                Supports .xlsx, .xls, .csv · max 10 MB
              </div>
            </>
          )}
        </div>

        {/* Upload error */}
        {uploadError && (
          <div className="rounded-md border border-red-200 bg-red-50 dark:bg-red-950/20 dark:border-red-900/60 p-3 text-[12px] text-red-700 dark:text-red-300">
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
              <div className="min-w-0">
                <div className="font-medium">Upload failed</div>
                <div className="mt-0.5 break-words">{uploadError}</div>
              </div>
            </div>
          </div>
        )}

        {/* Upload result — headers + 5-row sample */}
        {uploadResult && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="text-xs text-muted-foreground">
                Batch <span className="font-mono">{uploadResult.batchId.slice(-8)}</span> ·
                <strong className="text-foreground ml-1">{uploadResult.parsed.totalRows}</strong> rows ·
                <strong className="text-foreground ml-1">{uploadResult.parsed.headers.length}</strong> columns
                {uploadResult.parsed.sheetNames.length > 0 && (
                  <span className="ml-1.5">
                    · sheets: {uploadResult.parsed.sheetNames.join(", ")}
                  </span>
                )}
                {uploadResult.parsed.headerRowIndex > 0 && (
                  <span className="ml-1.5">
                    · header on row {uploadResult.parsed.headerRowIndex + 1}
                  </span>
                )}
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={handleReset}
                className="min-h-[40px] h-9 text-xs"
              >
                Clear
              </Button>
            </div>

            {/* 5-row sample preview table */}
            <div className="rounded-md border border-border overflow-hidden">
              <div className="bg-muted/40 px-3 py-1.5 text-[11px] font-medium border-b border-border">
                Sample preview (first 5 rows)
              </div>
              <div className="overflow-x-auto max-h-72 overflow-y-auto">
                <Table>
                  <TableHeader className="sticky top-0">
                    <TableRow className="bg-muted/60">
                      <TableHead className="w-10 text-[10px] text-muted-foreground">#</TableHead>
                      {uploadResult.parsed.headers.map((h) => {
                        const matched = mappingRows.find((r) => r.sourceField === h)?.matched
                        return (
                          <TableHead
                            key={h}
                            className={cn(
                              "text-[11px] font-mono whitespace-nowrap",
                              matched && "text-emerald-700 dark:text-emerald-400",
                            )}
                          >
                            {h}
                            {matched && <CheckCircle2 className="w-3 h-3 inline ml-1" />}
                          </TableHead>
                        )
                      })}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {uploadResult.parsed.sampleRows.length === 0 ? (
                      <TableRow>
                        <TableCell
                          colSpan={uploadResult.parsed.headers.length + 1}
                          className="text-center text-xs text-muted-foreground py-6"
                        >
                          No data rows detected.
                        </TableCell>
                      </TableRow>
                    ) : (
                      uploadResult.parsed.sampleRows.map((row, i) => (
                        <TableRow key={i}>
                          <TableCell className="text-[10px] text-muted-foreground tabular-nums">{i + 1}</TableCell>
                          {uploadResult.parsed.headers.map((h) => {
                            const v = row[h]
                            const display = v === null || v === undefined ? "" : String(v)
                            return (
                              <TableCell
                                key={h}
                                className="text-[11px] whitespace-nowrap max-w-[180px] truncate"
                                title={display}
                              >
                                {display || <span className="text-muted-foreground/40">—</span>}
                              </TableCell>
                            )
                          })}
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            </div>

            {/* Upload-time parse errors (per-row) */}
            {uploadResult.errors.length > 0 && (
              <div className="rounded-md border border-amber-200 bg-amber-50 dark:bg-amber-950/20 dark:border-amber-900/60 p-2.5 text-[11px] text-amber-800 dark:text-amber-300 max-h-32 overflow-y-auto">
                <div className="font-medium mb-1 flex items-center gap-1">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  {uploadResult.errors.length} row-level error(s):
                </div>
                <ul className="list-disc list-inside space-y-0.5">
                  {uploadResult.errors.slice(0, 20).map((e, i) => (
                    <li key={i}>
                      Row <span className="font-mono">{e.row}</span>: {e.reason}
                    </li>
                  ))}
                  {uploadResult.errors.length > 20 && (
                    <li className="italic">… and {uploadResult.errors.length - 20} more.</li>
                  )}
                </ul>
              </div>
            )}

            {/* Mapping wizard */}
            <MappingWizard
              rows={mappingRows}
              updateRow={updateRow}
              matchedCount={matchedCount}
              filledCount={filledCount}
              onSave={handleSaveMapping}
              saving={savingMapping}
              disabled={!connectionId}
            />
          </div>
        )}
      </CardContent>
    </Card>
  )
}

// ─── Mapping wizard — one row per detected header ──────────────────────────
// For each detected column:
//   - sourceField (read-only)
//   - canonicalField dropdown — grouped by entity (Party / Ledger Entry /
//     Invoice / Item). Value is `${type}.${field}`.
//   - transformRule dropdown — None / parse_date_ddmmyyyy / parse_number /
//     trim / etc.
// A green badge highlights rows that were auto-filled from a saved mapping.

function MappingWizard({
  rows,
  updateRow,
  matchedCount,
  filledCount,
  onSave,
  saving,
  disabled,
}: {
  rows: MappingRowState[]
  updateRow: (i: number, patch: Partial<MappingRowState>) => void
  matchedCount: number
  filledCount: number
  onSave: () => void
  saving: boolean
  disabled: boolean
}) {
  if (rows.length === 0) return null
  return (
    <div className="rounded-md border border-border overflow-hidden">
      <div className="bg-muted/40 px-3 py-2 border-b border-border flex items-center justify-between gap-2 flex-wrap">
        <div className="text-[11px] font-medium flex items-center gap-2">
          <ArrowLeftRight className="w-3.5 h-3.5 text-brand" />
          Mapping wizard
          <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-900/40 dark:text-emerald-200 dark:border-emerald-800 text-[10px] h-5 px-1.5 py-0">
            {filledCount} mapped
          </Badge>
          {matchedCount > 0 && (
            <Badge className="bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900/60 text-[10px] h-5 px-1.5 py-0">
              {matchedCount} auto-filled
            </Badge>
          )}
        </div>
        <Button
          onClick={onSave}
          disabled={saving || disabled || filledCount === 0}
          size="sm"
          className="min-h-[40px] h-9 bg-brand text-brand-foreground hover:bg-brand/90"
        >
          {saving ? (
            <>
              <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> Saving…
            </>
          ) : (
            <>
              <Save className="w-3.5 h-3.5 mr-1.5" /> Save Mapping
            </>
          )}
        </Button>
      </div>
      <div className="max-h-80 overflow-y-auto">
        <Table>
          <TableHeader className="sticky top-0">
            <TableRow className="bg-muted/60">
              <TableHead className="text-[11px] w-1/3">Source column</TableHead>
              <TableHead className="text-[11px] w-2/5">Canonical field</TableHead>
              <TableHead className="text-[11px] w-1/4">Transform</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r, i) => (
              <TableRow
                key={r.sourceField}
                className={cn(
                  r.matched && "bg-emerald-50/40 dark:bg-emerald-950/20",
                )}
              >
                <TableCell className="text-[11px] align-top">
                  <div className="flex items-center gap-1.5">
                    {r.matched && <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />}
                    <span className="font-mono break-all">{r.sourceField}</span>
                  </div>
                </TableCell>
                <TableCell className="align-top">
                  <Select
                    value={r.canonicalField}
                    onValueChange={(v) => updateRow(i, { canonicalField: v, matched: false })}
                  >
                    <SelectTrigger className="w-full min-h-[40px] text-[11px] h-9">
                      <SelectValue placeholder="— unmapped —" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="">— unmapped —</SelectItem>
                      {CANONICAL_TYPES.map((t) => (
                        <SelectGroup key={t.value}>
                          <SelectLabel className="text-[10px] uppercase tracking-wide">
                            {t.label}
                          </SelectLabel>
                          {t.fields.map((f) => (
                            <SelectItem key={`${t.value}.${f.value}`} value={`${t.value}.${f.value}`}>
                              {f.label}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      ))}
                    </SelectContent>
                  </Select>
                </TableCell>
                <TableCell className="align-top">
                  <Select
                    value={r.transformRule}
                    onValueChange={(v) => updateRow(i, { transformRule: v })}
                    disabled={!r.canonicalField}
                  >
                    <SelectTrigger className="w-full min-h-[40px] text-[11px] h-9">
                      <SelectValue placeholder="None" />
                    </SelectTrigger>
                    <SelectContent>
                      {TRANSFORM_RULES.map((tr) => (
                        <SelectItem key={tr.value || "__none__"} value={tr.value}>
                          {tr.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}

// ─── Section 2.6: Download Templates (Phase 2) ─────────────────────────────
// Four template cards (Ledger / Party / Budget / Item). Clicking a card
// triggers a file download via an <a> with `download` attribute pointing at
// /api/v1/integrations/spreadsheet/templates/:type. The backend returns an
// .xlsx file with the column headers + a description row + a sample row.

function TemplatesSection() {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <FileDown className="w-4 h-4 text-brand" />
          Download Templates
        </CardTitle>
        <CardDescription className="text-xs">
          Download a starter .xlsx template with pre-headed canonical column
          names. A correctly filled template needs zero manual mapping.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          {TEMPLATE_CARDS.map((t) => (
            <TemplateCard key={t.type} card={t} />
          ))}
        </div>
      </CardContent>
    </Card>
  )
}

function TemplateCard({
  card,
}: {
  card: { type: string; name: string; description: string; emoji: string }
}) {
  // Anchor with `download` attribute → browser downloads the file (the
  // backend sets Content-Disposition: attachment).
  const href = `/api/v1/integrations/spreadsheet/templates/${card.type}`
  return (
    <a
      href={href}
      download
      className={cn(
        "flex flex-col rounded-lg border bg-card p-4 transition-shadow",
        "border-emerald-200 dark:border-emerald-900/60 hover:shadow-md hover:border-emerald-300 dark:hover:border-emerald-700",
        "min-h-[160px] focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40",
      )}
      aria-label={`Download ${card.name} template`}
    >
      <div className="flex items-center gap-2 mb-2">
        <div
          className="flex items-center justify-center w-10 h-10 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 text-xl shrink-0"
          aria-hidden="true"
        >
          {card.emoji}
        </div>
        <div className="min-w-0">
          <div className="font-semibold text-sm leading-tight truncate">{card.name}</div>
          <div className="text-[10px] text-muted-foreground uppercase tracking-wide">.xlsx template</div>
        </div>
      </div>
      <p className="text-[11px] text-muted-foreground leading-relaxed mb-3 flex-1 line-clamp-3">
        {card.description}
      </p>
      <div className="mt-auto flex items-center gap-1.5 text-brand text-xs font-medium min-h-[44px]">
        <Download className="w-4 h-4" />
        Download template
      </div>
    </a>
  )
}

// ─── Section 3: Create Connection Dialog ────────────────────────────────────

function CreateConnectionDialog({
  open,
  onOpenChange,
  lockedProviderId,
  providers,
  onCreated,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  lockedProviderId: string | null
  providers: SupportedProvider[]
  onCreated: () => void
}) {
  // Provider: locked to the card the user clicked — the dropdown shows the
  // provider name as read-only (disabled). The user can change to a
  // different provider only by closing the dialog and clicking a different
  // card. This keeps the create flow tied to the provider catalog.
  const [providerId, setProviderId] = useState<string>(lockedProviderId || "")
  const [displayName, setDisplayName] = useState("")
  const [configJson, setConfigJson] = useState("")
  const [configError, setConfigError] = useState<string | null>(null)

  // Collapsible credential section — credentials are optional for Phase 1
  // (the backend allows placeholder connections with no credentials).
  const [credOpen, setCredOpen] = useState(false)
  const [credType, setCredType] = useState<string>("oauth")
  const [credValue, setCredValue] = useState("")
  const [credRefreshToken, setCredRefreshToken] = useState("")
  const [credExpiresAt, setCredExpiresAt] = useState("")
  const [showCredValue, setShowCredValue] = useState(false)

  const [syncFreq, setSyncFreq] = useState<number>(DEFAULT_SYNC_FREQUENCY_MIN)
  const [submitting, setSubmitting] = useState(false)

  // Sync provider with the locked value whenever the dialog opens with a
  // new provider (handles the case where the user clicks card A, closes,
  // then clicks card B without unmounting the dialog).
  useEffect(() => {
    if (open && lockedProviderId) {
      setProviderId(lockedProviderId)
      // Reset transient form state on each open so a stale submit from a
      // prior attempt doesn't leak into the next session.
      setDisplayName("")
      setConfigJson("")
      setConfigError(null)
      setCredOpen(false)
      setCredType("oauth")
      setCredValue("")
      setCredRefreshToken("")
      setCredExpiresAt("")
      setShowCredValue(false)
      setSyncFreq(DEFAULT_SYNC_FREQUENCY_MIN)
    }
  }, [open, lockedProviderId])

  const selectedProvider = providers.find((p) => p.id === providerId)
  const isPlaceholder = selectedProvider && !selectedProvider.available

  const handleSubmit = async () => {
    if (!providerId) {
      toast.error("Please pick a provider.")
      return
    }
    if (!displayName.trim()) {
      toast.error("Display name is required.")
      return
    }
    // Validate config JSON if the user typed anything — the backend stores
    // it as a free-form Record<string, any>, so we parse it client-side first
    // for a fast feedback loop. Empty string = no config (allowed).
    let parsedConfig: Record<string, any> | undefined = undefined
    if (configJson.trim()) {
      try {
        parsedConfig = JSON.parse(configJson)
        if (typeof parsedConfig !== "object" || parsedConfig === null || Array.isArray(parsedConfig)) {
          setConfigError("Config must be a JSON object (not an array or primitive).")
          return
        }
        setConfigError(null)
      } catch (e: any) {
        setConfigError(e?.message || "Invalid JSON")
        return
      }
    }

    // Validate sync frequency range — backend zod schema enforces 5..1440.
    if (syncFreq < MIN_SYNC_FREQUENCY_MIN || syncFreq > MAX_SYNC_FREQUENCY_MIN) {
      toast.error(`Sync frequency must be between ${MIN_SYNC_FREQUENCY_MIN} and ${MAX_SYNC_FREQUENCY_MIN} minutes.`)
      return
    }

    // Validate credential value if the user expanded the section + picked
    // a credential type. Empty value = no credentials (allowed for placeholders).
    const hasCredentials = credOpen && credValue.trim().length > 0
    if (credOpen && credType && !credValue.trim() && (credRefreshToken.trim() || credExpiresAt.trim())) {
      toast.error("Credential value is required when refresh token or expiry is set.")
      return
    }

    setSubmitting(true)
    try {
      const body: any = {
        provider: providerId,
        displayName: displayName.trim(),
        syncFrequencyMinutes: syncFreq,
      }
      if (parsedConfig) body.config = parsedConfig
      if (hasCredentials) {
        const cred: any = { type: credType, value: credValue.trim() }
        if (credRefreshToken.trim()) cred.refreshToken = credRefreshToken.trim()
        if (credExpiresAt.trim()) {
          // Convert the datetime-local string to an ISO datetime — the
          // backend zod schema expects a .datetime() string.
          const d = new Date(credExpiresAt)
          if (!Number.isNaN(d.getTime())) {
            cred.expiresAt = d.toISOString()
          }
        }
        body.credentials = cred
      }

      await api.post<{ success: boolean; connection: ConnectionListItem }>(
        "/api/v1/integrations/connections",
        body,
      )
      toast.success(
        isPlaceholder
          ? "Placeholder connection created — sync will work once the adapter ships in Phase 2."
          : "Connection created",
      )
      onCreated()
      onOpenChange(false)
    } catch (e: any) {
      toast.error(e?.message || "Failed to create connection")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[520px] max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Plus className="w-4 h-4 text-brand" />
            Create Connection
          </DialogTitle>
          <DialogDescription className="text-xs">
            Connect a new ERP / accounting source.{" "}
            {isPlaceholder ? (
              <span className="text-amber-700 dark:text-amber-400 font-medium">
                This provider is not yet available — a placeholder will be created (sync won't work until Phase 2).
              </span>
            ) : null}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-1">
          {/* Provider — locked to the card the user clicked */}
          <div className="space-y-1.5">
            <UILabel className="text-xs font-medium">Provider</UILabel>
            <Select value={providerId} onValueChange={setProviderId} disabled>
              <SelectTrigger className="w-full min-h-[44px]">
                <SelectValue placeholder="Select a provider" />
              </SelectTrigger>
              <SelectContent>
                {(providers.length ? providers : [{ id: providerId, name: providerId, supportsPush: false, supportsDelta: false, available: false }]).map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    <span className="mr-2">{providerEmoji(p.id)}</span>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {selectedProvider && (
              <p className="text-[11px] text-muted-foreground mt-1 leading-relaxed">
                {PROVIDER_META[selectedProvider.id]?.description}
              </p>
            )}
          </div>

          {/* Display name */}
          <div className="space-y-1.5">
            <UILabel htmlFor="conn-name" className="text-xs font-medium">Display name</UILabel>
            <Input
              id="conn-name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="e.g. Main Tally, Office Zoho, GST Sheet"
              className="min-h-[44px]"
              maxLength={100}
            />
            <p className="text-[11px] text-muted-foreground">A short label so you can tell connections apart.</p>
          </div>

          {/* Sync frequency */}
          <div className="space-y-1.5">
            <UILabel htmlFor="conn-freq" className="text-xs font-medium">Sync frequency (minutes)</UILabel>
            <Input
              id="conn-freq"
              type="number"
              value={syncFreq}
              min={MIN_SYNC_FREQUENCY_MIN}
              max={MAX_SYNC_FREQUENCY_MIN}
              onChange={(e) => setSyncFreq(Number(e.target.value) || 0)}
              className="min-h-[44px]"
            />
            <p className="text-[11px] text-muted-foreground">
              Min {MIN_SYNC_FREQUENCY_MIN}, max {MAX_SYNC_FREQUENCY_MIN} (24h). Default {DEFAULT_SYNC_FREQUENCY_MIN} (hourly).
            </p>
          </div>

          {/* Advanced config (collapsible) */}
          <Collapsible>
            <CollapsibleTrigger className="flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors min-h-[44px]">
              <ChevronRight className="w-3.5 h-3.5 transition-transform [[data-state=open]>&]:rotate-90" />
              Advanced — provider config (JSON, optional)
            </CollapsibleTrigger>
            <CollapsibleContent className="pt-2">
              <Textarea
                value={configJson}
                onChange={(e) => setConfigJson(e.target.value)}
                placeholder={`{\n  "companyPath": "C:\\\\Tally\\\\Data\\\\0001",\n  "organizationId": "12345"\n}`}
                className="font-mono text-[11px] min-h-[100px]"
              />
              {configError && (
                <p className="text-[11px] text-red-600 mt-1 flex items-center gap-1">
                  <AlertCircle className="w-3 h-3" /> {configError}
                </p>
              )}
              <p className="text-[11px] text-muted-foreground mt-1">
                Provider-specific non-secret settings (e.g. Tally company path, Zoho org ID, Sheets spreadsheet ID).
                Leave empty for placeholder connections.
              </p>
            </CollapsibleContent>
          </Collapsible>

          {/* Credentials (collapsible) */}
          <Collapsible open={credOpen} onOpenChange={setCredOpen}>
            <CollapsibleTrigger className="flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors min-h-[44px]">
              <ChevronRight className="w-3.5 h-3.5 transition-transform [[data-state=open]>&]:rotate-90" />
              Credentials (optional — skip for placeholders)
            </CollapsibleTrigger>
            <CollapsibleContent className="pt-2 space-y-3">
              <div className="rounded-md border border-amber-200 bg-amber-50 dark:bg-amber-950/20 dark:border-amber-900/60 p-2.5 text-[11px] text-amber-800 dark:text-amber-300 flex items-start gap-2">
                <Lock className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                <span>
                  Credentials are <strong>encrypted at rest</strong> with AES-256-GCM
                  (envelope encryption, see <code>credential-vault.ts</code>). The plaintext
                  value is never returned by any API.
                </span>
              </div>

              {/* Credential type */}
              <div className="space-y-1.5">
                <UILabel className="text-xs font-medium">Type</UILabel>
                <Select value={credType} onValueChange={setCredType}>
                  <SelectTrigger className="w-full min-h-[44px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CREDENTIAL_TYPES.map((t) => (
                      <SelectItem key={t.value} value={t.value}>
                        <Key className="w-3.5 h-3.5 mr-2 inline" />
                        {t.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Credential value (masked) */}
              <div className="space-y-1.5">
                <UILabel htmlFor="cred-value" className="text-xs font-medium">Value</UILabel>
                <div className="relative">
                  <Input
                    id="cred-value"
                    type={showCredValue ? "text" : "password"}
                    value={credValue}
                    onChange={(e) => setCredValue(e.target.value)}
                    placeholder="OAuth token / API key / agent token / password"
                    className="min-h-[44px] pr-10 font-mono text-[11px]"
                    autoComplete="off"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCredValue((v) => !v)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded hover:bg-accent min-h-[36px] min-w-[36px] flex items-center justify-center"
                    aria-label={showCredValue ? "Hide value" : "Show value"}
                  >
                    {showCredValue ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              {/* Refresh token (optional, OAuth) */}
              <div className="space-y-1.5">
                <UILabel htmlFor="cred-refresh" className="text-xs font-medium">Refresh token (optional)</UILabel>
                <Input
                  id="cred-refresh"
                  type="password"
                  value={credRefreshToken}
                  onChange={(e) => setCredRefreshToken(e.target.value)}
                  placeholder="OAuth refresh token (only for OAuth providers)"
                  className="min-h-[44px] font-mono text-[11px]"
                  autoComplete="off"
                />
              </div>

              {/* Expiry (optional) */}
              <div className="space-y-1.5">
                <UILabel htmlFor="cred-exp" className="text-xs font-medium">Expiry (optional)</UILabel>
                <Input
                  id="cred-exp"
                  type="datetime-local"
                  value={credExpiresAt}
                  onChange={(e) => setCredExpiresAt(e.target.value)}
                  className="min-h-[44px]"
                />
              </div>
            </CollapsibleContent>
          </Collapsible>
        </div>

        <DialogFooter className="gap-2 sm:gap-2 pt-2">
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={submitting}
            className="min-h-[44px]"
          >
            Cancel
          </Button>
          <Button
            onClick={handleSubmit}
            disabled={submitting || !providerId}
            className="min-h-[44px] bg-brand text-brand-foreground hover:bg-brand/90"
          >
            {submitting ? (
              <>
                <Loader2 className="w-4 h-4 mr-2 animate-spin" /> Creating…
              </>
            ) : (
              <>
                <Plus className="w-4 h-4 mr-1.5" /> Create Connection
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Section 4: Connection Detail Dialog ────────────────────────────────────

function ConnectionDetailDialog({
  connectionId,
  open,
  onOpenChange,
  providers,
  onSynced,
}: {
  connectionId: string | null
  open: boolean
  onOpenChange: (v: boolean) => void
  providers: SupportedProvider[]
  onSynced: () => void
}) {
  const [detail, setDetail] = useState<ConnectionDetail | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [activeTab, setActiveTab] = useState<"overview" | "sync" | "mappings" | "audit" | "uploads">("overview")

  const load = useCallback(async () => {
    if (!connectionId) return
    setLoading(true)
    setError(null)
    try {
      const data = await api.get<{ connection: ConnectionDetail }>(
        `/api/v1/integrations/connections/${connectionId}`,
      )
      setDetail(data.connection)
    } catch (e: any) {
      setError(e?.message || "Failed to load connection detail")
    } finally {
      setLoading(false)
    }
  }, [connectionId])

  useEffect(() => {
    if (open && connectionId) {
      setActiveTab("overview")
      load()
    }
  }, [open, connectionId, load])

  if (!connectionId) return null

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[640px] max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Cable className="w-4 h-4 text-brand" />
            {detail?.displayName || "Connection Detail"}
          </DialogTitle>
          <DialogDescription className="text-xs">
            {detail ? providerName(providers, detail.provider) : "Loading…"}
            {detail?.maskedDisplay && (
              <span className="ml-1.5 font-mono text-[11px] text-muted-foreground/80">
                · {detail.maskedDisplay}
              </span>
            )}
          </DialogDescription>
        </DialogHeader>

        {loading && !detail ? (
          <div className="py-12 flex flex-col items-center text-muted-foreground text-sm">
            <Loader2 className="w-6 h-6 animate-spin mb-2 text-brand" />
            Loading connection…
          </div>
        ) : error ? (
          <div className="rounded-md border border-red-200 bg-red-50 dark:bg-red-950/20 dark:border-red-900/60 p-3 text-sm text-red-700 dark:text-red-300">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4" />
              <span>{error}</span>
            </div>
            <Button variant="outline" size="sm" onClick={load} className="mt-3 min-h-[40px] h-9">
              <RefreshCw className="w-3.5 h-3.5 mr-1.5" /> Retry
            </Button>
          </div>
        ) : detail ? (
          <>
            {/* Top status row */}
            <div className="flex items-center gap-3 flex-wrap py-1">
              <StatusPill status={detail.status} isSyncing={detail.isSyncing} />
              <span className="text-[11px] text-muted-foreground flex items-center gap-1">
                <Clock className="w-3 h-3" />
                Last synced: <strong className="font-medium">{relativeTime(detail.lastSyncedAt)}</strong>
              </span>
              {detail.syncFrequencyMinutes && (
                <span className="text-[11px] text-muted-foreground">
                  · every {detail.syncFrequencyMinutes}m
                </span>
              )}
            </div>

            <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as any)} className="w-full">
              <TabsList className="w-full max-w-lg">
                <TabsTrigger value="overview" className="flex-1 text-xs"><Info className="w-3.5 h-3.5 mr-1" /> Overview</TabsTrigger>
                <TabsTrigger value="sync" className="flex-1 text-xs"><History className="w-3.5 h-3.5 mr-1" /> Sync</TabsTrigger>
                <TabsTrigger value="mappings" className="flex-1 text-xs"><ListChecks className="w-3.5 h-3.5 mr-1" /> Mappings</TabsTrigger>
                <TabsTrigger value="audit" className="flex-1 text-xs"><BookOpen className="w-3.5 h-3.5 mr-1" /> Audit</TabsTrigger>
                <TabsTrigger value="uploads" className="flex-1 text-xs"><FileUp className="w-3.5 h-3.5 mr-1" /> Uploads</TabsTrigger>
              </TabsList>

              <TabsContent value="overview" className="mt-3">
                <OverviewTab detail={detail} />
              </TabsContent>
              <TabsContent value="sync" className="mt-3">
                <SyncHistoryTab connectionId={detail.id} jobs={detail.recentSyncJobs} />
              </TabsContent>
              <TabsContent value="mappings" className="mt-3">
                <FieldMappingsTab mappings={detail.fieldMappings} />
              </TabsContent>
              <TabsContent value="audit" className="mt-3">
                <AuditLogTab entries={detail.recentAudit} />
              </TabsContent>
              <TabsContent value="uploads" className="mt-3">
                <UploadHistoryTab connectionId={detail.id} />
              </TabsContent>
            </Tabs>

            <DialogFooter className="gap-2 sm:gap-2 pt-2">
              <Button variant="outline" onClick={() => onOpenChange(false)} className="min-h-[44px]">
                Close
              </Button>
              <Button
                onClick={async () => {
                  try {
                    await api.post(`/api/v1/integrations/connections/${detail.id}/sync`)
                    toast.success("Sync started — this may take a few minutes.")
                    onSynced()
                    load() // refresh detail to reflect isSyncing=true
                  } catch (e: any) {
                    toast.error(e?.message || "Failed to start sync")
                  }
                }}
                disabled={detail.isSyncing}
                className="min-h-[44px] bg-brand text-brand-foreground hover:bg-brand/90"
              >
                {detail.isSyncing ? (
                  <>
                    <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> Syncing…
                  </>
                ) : (
                  <>
                    <ArrowLeftRight className="w-4 h-4 mr-1.5" /> Sync Now
                  </>
                )}
              </Button>
            </DialogFooter>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function OverviewTab({ detail }: { detail: ConnectionDetail }) {
  return (
    <div className="space-y-3 text-sm">
      <Row label="Status" value={<StatusPill status={detail.status} isSyncing={detail.isSyncing} />} />
      <Row label="Provider" value={detail.provider} mono />
      <Row label="Display name" value={detail.displayName} />
      <Row label="Masked credential" value={detail.maskedDisplay || "—"} mono />
      <Row label="Last synced" value={absoluteTime(detail.lastSyncedAt)} sub={relativeTime(detail.lastSyncedAt)} />
      <Row label="Sync frequency" value={detail.syncFrequencyMinutes ? `every ${detail.syncFrequencyMinutes} minutes` : "manual only"} />
      <Row label="Created" value={absoluteTime(detail.createdAt)} />
      {detail.lastSyncError && (
        <div className="rounded-md border border-red-200 bg-red-50 dark:bg-red-950/20 dark:border-red-900/60 p-3 text-[12px] text-red-700 dark:text-red-300">
          <div className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
            <div>
              <div className="font-medium">Last sync error</div>
              <div className="mt-0.5 break-words">{detail.lastSyncError}</div>
            </div>
          </div>
        </div>
      )}
      {/* Config JSON — read-only, scrollable */}
      <div className="space-y-1.5">
        <div className="text-[11px] font-medium text-muted-foreground flex items-center gap-1">
          <Settings2 className="w-3 h-3" /> Provider config (read-only)
        </div>
        <pre className="font-mono text-[11px] bg-muted/50 dark:bg-muted/20 border border-border rounded-md p-3 max-h-48 overflow-auto text-foreground/90">
{detail.config ? JSON.stringify(detail.config, null, 2) : "// no provider config — using defaults"}
        </pre>
      </div>

      {/* Google Sheets — optional Apps Script snippet for near-real-time push */}
      {detail.provider === "google_sheets" && <AppsScriptSection />}
    </div>
  )
}

function Row({
  label,
  value,
  sub,
  mono,
}: {
  label: string
  value: React.ReactNode
  sub?: string
  mono?: boolean
}) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-border/60 pb-2">
      <span className="text-[11px] text-muted-foreground font-medium shrink-0 mt-0.5">{label}</span>
      <span className="text-right min-w-0">
        <span className={cn("text-[12px] text-foreground break-words", mono && "font-mono text-[11px]")}>{value}</span>
        {sub && <span className="block text-[10px] text-muted-foreground mt-0.5">{sub}</span>}
      </span>
    </div>
  )
}

function SyncHistoryTab({
  connectionId,
  jobs,
}: {
  connectionId: string
  jobs: ConnectionDetail["recentSyncJobs"]
}) {
  if (!jobs || jobs.length === 0) {
    return (
      <div className="text-center py-8 text-xs text-muted-foreground">
        <History className="w-6 h-6 mx-auto mb-2 opacity-50" />
        No sync jobs yet. Trigger a sync to see history here.
      </div>
    )
  }
  return (
    <div className="rounded-md border border-border overflow-x-auto">
      <table className="w-full text-[11px]">
        <thead className="bg-muted/50">
          <tr className="text-left">
            <th className="px-2.5 py-2 font-medium">Type</th>
            <th className="px-2.5 py-2 font-medium">Status</th>
            <th className="px-2.5 py-2 font-medium text-right">Processed</th>
            <th className="px-2.5 py-2 font-medium text-right">Failed</th>
            <th className="px-2.5 py-2 font-medium">Started</th>
            <th className="px-2.5 py-2 font-medium">Finished</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {jobs.map((j) => (
            <tr key={j.id} className="align-top">
              <td className="px-2.5 py-2 font-mono text-[10px]">{j.jobType}</td>
              <td className="px-2.5 py-2"><SyncJobStatus status={j.status} /></td>
              <td className="px-2.5 py-2 text-right tabular-nums">{j.recordsProcessed}</td>
              <td className="px-2.5 py-2 text-right tabular-nums">
                {j.recordsFailed > 0 ? (
                  <span className="text-red-600 dark:text-red-400 font-medium">{j.recordsFailed}</span>
                ) : (
                  <span className="text-muted-foreground">0</span>
                )}
              </td>
              <td className="px-2.5 py-2 text-muted-foreground">{j.startedAt ? absoluteTime(j.startedAt) : "—"}</td>
              <td className="px-2.5 py-2 text-muted-foreground">{j.finishedAt ? absoluteTime(j.finishedAt) : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {jobs.some((j) => j.errorDetail) && (
        <div className="border-t border-border p-3 space-y-2">
          <div className="text-[10px] font-medium text-muted-foreground">Errors</div>
          {jobs.filter((j) => j.errorDetail).map((j) => (
            <div key={j.id} className="text-[11px] rounded border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/20 p-2 text-red-700 dark:text-red-300">
              <div className="font-mono text-[10px] mb-0.5">{j.jobType} · {absoluteTime(j.finishedAt)}</div>
              <div className="break-words">{j.errorDetail}</div>
            </div>
          ))}
        </div>
      )}
      <div className="border-t border-border bg-muted/30 px-2.5 py-1.5 text-[10px] text-muted-foreground">
        Showing {jobs.length} most recent job(s) for connection {connectionId.slice(-8)}.
      </div>
    </div>
  )
}

function SyncJobStatus({ status }: { status: string }) {
  const map: Record<string, { cls: string; label: string }> = {
    completed: { cls: "bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-900/40 dark:text-emerald-200 dark:border-emerald-800", label: "completed" },
    failed: { cls: "bg-red-100 text-red-800 border-red-200 dark:bg-red-900/40 dark:text-red-200 dark:border-red-800", label: "failed" },
    running: { cls: "bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-900/40 dark:text-sky-200 dark:border-sky-800", label: "running" },
    pending: { cls: "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-900/40 dark:text-amber-200 dark:border-amber-800", label: "pending" },
    abandoned: { cls: "bg-gray-100 text-gray-700 border-gray-200 dark:bg-gray-800/60 dark:text-gray-300 dark:border-gray-700", label: "abandoned" },
  }
  const meta = map[status] || { cls: map.completed.cls, label: status }
  const running = status === "running"
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-medium leading-tight", meta.cls)}>
      {running && <Loader2 className="w-2.5 h-2.5 animate-spin" />}
      {meta.label}
    </span>
  )
}

function FieldMappingsTab({ mappings }: { mappings: ConnectionDetail["fieldMappings"] }) {
  if (!mappings || mappings.length === 0) {
    return (
      <div className="text-center py-8 text-xs text-muted-foreground">
        <ListChecks className="w-6 h-6 mx-auto mb-2 opacity-50" />
        No field mappings defined for this connection yet.
        <div className="text-[10px] mt-1 max-w-sm mx-auto">
          Mapping editing arrives in Phase 2. For Phase 1, the connector
          adapter's default mapping (if any) will be used.
        </div>
      </div>
    )
  }
  return (
    <div className="rounded-md border border-border overflow-x-auto">
      <table className="w-full text-[11px]">
        <thead className="bg-muted/50">
          <tr className="text-left">
            <th className="px-2.5 py-2 font-medium">Source Field</th>
            <th className="px-2.5 py-2 font-medium">Canonical Field</th>
            <th className="px-2.5 py-2 font-medium">Transform</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {mappings.map((m) => (
            <tr key={m.id}>
              <td className="px-2.5 py-2 font-mono text-[10px]">{m.sourceField}</td>
              <td className="px-2.5 py-2 font-mono text-[10px] text-brand">{m.canonicalField}</td>
              <td className="px-2.5 py-2 font-mono text-[10px] text-muted-foreground">{m.transformRule || "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="border-t border-border bg-muted/30 px-2.5 py-1.5 text-[10px] text-muted-foreground">
        {mappings.length} mapping(s) · read-only (Phase 1) · editing arrives in Phase 2.
      </div>
    </div>
  )
}

function AuditLogTab({ entries }: { entries: ConnectionDetail["recentAudit"] }) {
  if (!entries || entries.length === 0) {
    return (
      <div className="text-center py-8 text-xs text-muted-foreground">
        <BookOpen className="w-6 h-6 mx-auto mb-2 opacity-50" />
        No audit log entries yet. Connection lifecycle events (create,
        sync, test, disconnect) will appear here.
      </div>
    )
  }
  return (
    <div className="rounded-md border border-border overflow-x-auto">
      <table className="w-full text-[11px]">
        <thead className="bg-muted/50">
          <tr className="text-left">
            <th className="px-2.5 py-2 font-medium">Action</th>
            <th className="px-2.5 py-2 font-medium">Actor</th>
            <th className="px-2.5 py-2 font-medium">When</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {entries.map((a) => (
            <tr key={a.id}>
              <td className="px-2.5 py-2 font-mono text-[10px]">{a.action}</td>
              <td className="px-2.5 py-2">{a.actor}</td>
              <td className="px-2.5 py-2 text-muted-foreground" title={absoluteTime(a.occurredAt)}>
                {relativeTime(a.occurredAt)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// ─── Phase 2: Apps Script snippet (Google Sheets only) ─────────────────────
// Collapsible code block + Copy button shown in the Overview tab when the
// open connection's provider === "google_sheets". The snippet is hardcoded
// here (mirroring the backend APPS_SCRIPT_SNIPPET constant) so we don't need
// an extra /api/v1/integrations/google-sheets/snippet route just to fetch a
// static string. The Copy button uses navigator.clipboard.writeText.
//
// The instructions tell the user to paste the snippet into their Google
// Sheet's Extensions → Apps Script editor — this enables near-real-time
// push (every onEdit fires a webhook to MindStack AI) instead of polling.

function AppsScriptSection() {
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(APPS_SCRIPT_SNIPPET)
      setCopied(true)
      toast.success("Apps Script snippet copied to clipboard.")
      // Reset the copied check after 2.5s so the user can re-copy and see
      // the visual confirmation again.
      setTimeout(() => setCopied(false), 2500)
    } catch {
      toast.error("Couldn't copy — your browser blocked clipboard access.")
    }
  }

  return (
    <div className="rounded-md border border-emerald-200 bg-emerald-50/40 dark:bg-emerald-950/20 dark:border-emerald-900/60 p-3 space-y-2">
      <Collapsible open={open} onOpenChange={setOpen}>
        <div className="flex items-start justify-between gap-2 flex-wrap">
          <div className="min-w-0">
            <div className="text-[12px] font-medium text-emerald-900 dark:text-emerald-200 flex items-center gap-1.5">
              <Code2 className="w-3.5 h-3.5" />
              Enable real-time push (optional)
            </div>
            <p className="text-[11px] text-emerald-800/80 dark:text-emerald-300/80 mt-0.5 leading-relaxed">
              Go to your Google Sheet → Extensions → Apps Script → paste this
              code → save. This enables near-real-time push instead of polling.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleCopy}
            className="min-h-[40px] h-9 border-emerald-300 text-emerald-800 hover:bg-emerald-100 dark:border-emerald-900/60 dark:text-emerald-300 dark:hover:bg-emerald-950/40"
            aria-label="Copy Apps Script snippet"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 mr-1.5" /> Copied
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5 mr-1.5" /> Copy
              </>
            )}
          </Button>
        </div>
        <CollapsibleTrigger className="flex items-center gap-1 text-[11px] font-medium text-emerald-800 dark:text-emerald-300 hover:text-emerald-900 dark:hover:text-emerald-200 transition-colors min-h-[40px] mt-1">
          <ChevronRight className="w-3.5 h-3.5 transition-transform [[data-state=open]>&]:rotate-90" />
          {open ? "Hide snippet" : "Show snippet"}
        </CollapsibleTrigger>
        <CollapsibleContent className="pt-2">
          <pre className="font-mono text-[10.5px] leading-relaxed bg-emerald-950/95 dark:bg-black/40 text-emerald-50 dark:text-emerald-100 border border-emerald-900/60 rounded-md p-3 max-h-72 overflow-auto">
{APPS_SCRIPT_SNIPPET}
          </pre>
        </CollapsibleContent>
      </Collapsible>
    </div>
  )
}

// ─── Phase 2: Upload History tab (Excel / file-upload connections) ──────────
// 5th tab on the connection detail dialog. Fetches the list of upload
// batches for this connection from GET /connections/:id/upload-batches and
// shows filename, row count, row errors, uploaded time. The errors are
// expandable per-batch (so a batch with 50 errors doesn't blow up the table).

function UploadHistoryTab({ connectionId }: { connectionId: string }) {
  const [batches, setBatches] = useState<UploadBatch[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [expandedId, setExpandedId] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await api.get<{ batches: UploadBatch[] }>(
        `/api/v1/integrations/connections/${connectionId}/upload-batches`,
      )
      setBatches(data.batches || [])
    } catch (e: any) {
      setError(e?.message || "Failed to load upload history")
    } finally {
      setLoading(false)
    }
  }, [connectionId])

  useEffect(() => {
    load()
  }, [load])

  if (loading) {
    return (
      <div className="py-8 flex flex-col items-center text-muted-foreground text-xs">
        <Loader2 className="w-5 h-5 animate-spin mb-2 text-brand" />
        Loading upload history…
      </div>
    )
  }

  if (error) {
    return (
      <div className="rounded-md border border-red-200 bg-red-50 dark:bg-red-950/20 dark:border-red-900/60 p-3 text-xs text-red-700 dark:text-red-300">
        <div className="flex items-center gap-2">
          <AlertCircle className="w-4 h-4" />
          <span>{error}</span>
        </div>
        <Button variant="outline" size="sm" onClick={load} className="mt-3 min-h-[40px] h-9">
          <RefreshCw className="w-3.5 h-3.5 mr-1.5" /> Retry
        </Button>
      </div>
    )
  }

  if (batches.length === 0) {
    return (
      <div className="text-center py-8 text-xs text-muted-foreground">
        <FileUp className="w-6 h-6 mx-auto mb-2 opacity-50" />
        No uploads yet for this connection. Use the Spreadsheet Upload section
        above to upload a file.
      </div>
    )
  }

  return (
    <div className="rounded-md border border-border overflow-hidden">
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/50">
              <TableHead className="text-[11px]">Filename</TableHead>
              <TableHead className="text-[11px] text-right">Rows</TableHead>
              <TableHead className="text-[11px] text-right">Errors</TableHead>
              <TableHead className="text-[11px]">Uploaded</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {batches.map((b) => {
              const errCount = b.rowErrors?.length || 0
              const expanded = expandedId === b.id
              return (
                <TableRow
                  key={b.id}
                  className={cn(
                    errCount > 0 && "cursor-pointer hover:bg-amber-50/40 dark:hover:bg-amber-950/20",
                  )}
                  onClick={() => {
                    if (errCount > 0) setExpandedId(expanded ? null : b.id)
                  }}
                >
                  <TableCell className="text-[11px]">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {errCount > 0 && (
                        <ChevronRight
                          className={cn(
                            "w-3 h-3 shrink-0 text-muted-foreground transition-transform",
                            expanded && "rotate-90",
                          )}
                        />
                      )}
                      <FileSpreadsheet className="w-3.5 h-3.5 shrink-0 text-muted-foreground" />
                      <span className="font-mono break-all">{b.filename}</span>
                    </div>
                    {expanded && errCount > 0 && (
                      <ul className="mt-2 ml-5 list-disc list-inside text-[10px] text-amber-800 dark:text-amber-300 space-y-0.5">
                        {b.rowErrors.slice(0, 30).map((e, i) => (
                          <li key={i}>
                            Row <span className="font-mono">{e.row}</span>: {e.reason}
                          </li>
                        ))}
                        {b.rowErrors.length > 30 && (
                          <li className="italic">… and {b.rowErrors.length - 30} more.</li>
                        )}
                      </ul>
                    )}
                  </TableCell>
                  <TableCell className="text-[11px] text-right tabular-nums">{b.rowCount}</TableCell>
                  <TableCell className="text-[11px] text-right tabular-nums">
                    {errCount > 0 ? (
                      <span className="text-amber-700 dark:text-amber-400 font-medium">
                        {errCount}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">0</span>
                    )}
                  </TableCell>
                  <TableCell
                    className="text-[11px] text-muted-foreground"
                    title={absoluteTime(b.uploadedAt)}
                  >
                    {relativeTime(b.uploadedAt)}
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>
      <div className="border-t border-border bg-muted/30 px-2.5 py-1.5 text-[10px] text-muted-foreground">
        Showing {batches.length} most recent upload(s) for connection {connectionId.slice(-8)}.
      </div>
    </div>
  )
}

// ─── NotAuthorized defensive fallback ──────────────────────────────────────
// The render branch in dashboard-view.tsx already gates on owner role, but
// we add this so a direct call (e.g. by a future code path) doesn't leak the
// UI to a non-owner. Mirrors the pattern in admin-tab.tsx.

function NotAuthorized() {
  return (
    <Card className="max-w-lg mx-auto mt-10">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <ShieldOff className="w-4 h-4 text-red-600" />
          Owner access required
        </CardTitle>
        <CardDescription className="text-xs">
          Integrations are owner-only. Ask your workspace owner to manage ERP connections.
        </CardDescription>
      </CardHeader>
    </Card>
  )
}

// ─── Main component ─────────────────────────────────────────────────────────

interface Props {
  me: MeResponse
  onRefresh?: () => void
}

export function IntegrationsTab({ me, onRefresh }: Props) {
  // Defensive — the render branch already gates, but a direct mount (e.g.
  // a future code path that doesn't go through dashboard-view) would
  // otherwise leak the UI to a non-owner. NOTE: hooks are called unconditionally
  // below — the early-return check sits AFTER the last hook (useEffect) so we
  // don't violate rules-of-hooks.
  const [connections, setConnections] = useState<ConnectionListItem[]>([])
  const [providers, setProviders] = useState<SupportedProvider[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // Dialog state — Create + Detail
  const [createOpen, setCreateOpen] = useState(false)
  const [createProviderId, setCreateProviderId] = useState<string | null>(null)
  const [detailId, setDetailId] = useState<string | null>(null)
  const [detailOpen, setDetailOpen] = useState(false)

  // Per-row busy indicator (Test / Sync / Disconnect) — drives the spinner
  // in the kebab menu so the user gets feedback on which row is acting.
  const [busyId, setBusyId] = useState<string | null>(null)

  // Disconnect confirmation (AlertDialog) — destructive action gets a confirm.
  const [disconnectTarget, setDisconnectTarget] = useState<ConnectionListItem | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await api.get<{ connections: ConnectionListItem[]; providers: SupportedProvider[] }>(
        "/api/v1/integrations/connections",
      )
      setConnections(data.connections || [])
      setProviders(data.providers || [])
    } catch (e: any) {
      setError(e?.message || "Failed to load integrations")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  // Google Sheets OAuth flow — called by the "Connect with Google" button on
  // the google_sheets provider card. Calls GET /google-sheets/connect to
  // fetch the auth URL, opens it in a new tab, and lets the callback create
  // the connection + redirect back. A 503 response (server not configured)
  // shows the env-var configuration hint instead of a generic error.
  // Declared here (before the early-return) so rules-of-hooks holds — the
  // non-owner branch never calls it but the hook order stays stable.
  const handleGoogleSheetsConnect = useCallback(async () => {
    try {
      const res = await api.get<{ authUrl: string }>(
        "/api/v1/integrations/google-sheets/connect",
      )
      if (!res.authUrl) {
        toast.error("Server returned no authorization URL.")
        return
      }
      // Open in a new tab so the OAuth consent screen is full-window. The
      // user can come back to MindStack AI when done — the callback will
      // have created the connection + redirected back to the dashboard.
      window.open(res.authUrl, "_blank", "noopener,noreferrer")
      toast.success("Opening Google consent in a new tab…")
    } catch (e: any) {
      const status = (e as ApiError)?.status
      if (status === 503) {
        // Server says Google Sheets isn't configured — show the env-var hint.
        toast.error(
          "Google Sheets integration requires configuration. Set GOOGLE_SHEETS_CLIENT_ID and GOOGLE_SHEETS_CLIENT_SECRET in the server's .env file.",
          { duration: 10000 },
        )
      } else {
        toast.error(e?.message || "Failed to start Google OAuth flow")
      }
    }
  }, [])

  // Defensive — render branch already gates on owner role, but a direct
  // mount (e.g. a future code path that doesn't go through dashboard-view)
  // would otherwise leak the UI to a non-owner. Hooks must run before this
  // check, so we place it AFTER useEffect + all other hooks.
  if (me.user.role !== "owner") return <NotAuthorized />

  const openCreate = (providerId: string) => {
    setCreateProviderId(providerId)
    setCreateOpen(true)
  }

  const openDetail = (id: string) => {
    setDetailId(id)
    setDetailOpen(true)
  }

  const handleTest = async (c: ConnectionListItem) => {
    setBusyId(c.id)
    try {
      const res = await api.post<{ ok: boolean; message: string }>(
        `/api/v1/integrations/connections/${c.id}/test`,
      )
      if (res.ok) {
        toast.success(res.message || "Connection test passed.")
      } else {
        toast.error(res.message || "Connection test failed.")
      }
      // Refresh — the status may have flipped from error → connected.
      load()
      onRefresh?.()
    } catch (e: any) {
      toast.error(e?.message || "Test failed")
    } finally {
      setBusyId(null)
    }
  }

  const handleSync = async (c: ConnectionListItem) => {
    if (c.isSyncing) {
      toast("A sync is already running for this connection.")
      return
    }
    setBusyId(c.id)
    try {
      const res = await api.post<{ jobId: string; status: string }>(
        `/api/v1/integrations/connections/${c.id}/sync`,
      )
      toast.success(`Sync started (job ${res.jobId.slice(-8)}). Status: ${res.status}.`)
      // Optimistically flip the row to "syncing" so the UI reflects the
      // in-flight job before the next poll cycle.
      setConnections((prev) =>
        prev.map((x) => (x.id === c.id ? { ...x, isSyncing: true } : x)),
      )
      onRefresh?.()
    } catch (e: any) {
      toast.error(e?.message || "Failed to start sync")
    } finally {
      setBusyId(null)
    }
  }

  const handleDisconnectConfirm = async () => {
    if (!disconnectTarget) return
    setBusyId(disconnectTarget.id)
    try {
      await api.delete(`/api/v1/integrations/connections/${disconnectTarget.id}`)
      toast.success("Connection disconnected.")
      setDisconnectTarget(null)
      load()
      onRefresh?.()
    } catch (e: any) {
      toast.error(e?.message || "Failed to disconnect")
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="space-y-4 sm:space-y-6 max-w-5xl mx-auto">
      {/* Header / intro */}
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold flex items-center gap-2">
            <Plug className="w-5 h-5 text-brand" />
            Integrations
          </h2>
          <p className="text-xs text-muted-foreground mt-1 max-w-2xl">
            Connect MindStack AI to your accounting / ERP / spreadsheet sources
            (Tally, Zoho Books, Vyapar, Google Sheets, Excel). Sync invoices,
            ledgers, items, and parties into the canonical data model.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={load}
          disabled={loading}
          className="min-h-[44px]"
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin mr-1.5" /> : <RefreshCw className="w-4 h-4 mr-1.5" />}
          Refresh
        </Button>
      </div>

      {/* Phase 1 notice */}
      <div className="rounded-md border border-amber-200 bg-amber-50 dark:bg-amber-950/20 dark:border-amber-900/60 p-3 text-[12px] text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
        <Info className="w-4 h-4 mt-0.5 shrink-0" />
        <div className="min-w-0">
          <div className="font-medium">Phase 2 — Spreadsheet + Google Sheets live</div>
          <div className="mt-0.5 text-amber-800 dark:text-amber-300 text-[11px] leading-relaxed">
            Excel / CSV upload + mapping wizard + downloadable templates +
            Google Sheets OAuth are live. Tally / Zoho / Vyapar adapters ship in
            a later phase — you can create placeholder connections now to map
            fields ahead of the rollout.
          </div>
        </div>
      </div>

      {/* Section 1: Provider Catalog */}
      <ProviderCatalog
        providers={providers}
        onCreate={openCreate}
        onGoogleSheetsConnect={handleGoogleSheetsConnect}
      />

      {/* Section 1.5: Spreadsheet Upload + Mapping Wizard (Phase 2) */}
      <SpreadsheetUploadSection
        connections={connections}
        onCreatedConnection={openCreate}
      />

      {/* Section 1.6: Download Templates (Phase 2) */}
      <TemplatesSection />

      {/* Section 1.7: Payment Gateway (Razorpay) — per-tenant onboarding */}
      <PaymentGatewaySection />

      {/* Section 2: Connected Integrations List */}
      <ConnectionsList
        connections={connections}
        providers={providers}
        loading={loading}
        error={error}
        onRetry={load}
        onOpenDetail={openDetail}
        onTest={handleTest}
        onSync={handleSync}
        onDisconnect={(c) => setDisconnectTarget(c)}
        busyId={busyId}
      />

      {/* Create Connection dialog */}
      <CreateConnectionDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        lockedProviderId={createProviderId}
        providers={providers}
        onCreated={load}
      />

      {/* Connection Detail dialog */}
      <ConnectionDetailDialog
        connectionId={detailId}
        open={detailOpen}
        onOpenChange={setDetailOpen}
        providers={providers}
        onSynced={load}
      />

      {/* Disconnect confirmation */}
      <AlertDialog
        open={!!disconnectTarget}
        onOpenChange={(v) => { if (!v) setDisconnectTarget(null) }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-base">
              <AlertTriangle className="w-4 h-4 text-amber-600" />
              Disconnect “{disconnectTarget?.displayName}”?
            </AlertDialogTitle>
            <AlertDialogDescription className="text-xs">
              This will revoke the credential, cancel any in-flight sync job,
              and mark the connection as <span className="font-medium">not_connected</span>.
              The connection row is kept for audit history. Field mappings are
              preserved. This action is reversible (you can re-create the
              connection later).
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-[44px]">Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDisconnectConfirm}
              className="min-h-[44px] bg-red-600 text-white hover:bg-red-700"
            >
              <Trash2 className="w-4 h-4 mr-1.5" /> Disconnect
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
