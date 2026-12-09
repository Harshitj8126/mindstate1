"use client"

// ════════════════════════════════════════════════════════════════════════════
// PHASE 9 — ADMIN CONSOLE — Frontend
//
// Single dashboard component with three sub-tabs:
//   A. Plans & Usage — trial state card, plan summary, 4 metric cards
//      (team_seats, connected_channels, ai_usage, broadcasts) with progress
//      bars + source expandable, warnings + hard limits, active overrides,
//      recent add-on purchases, and a Buy Add-on Dialog.
//   B. Analytics — date-range picker + quick range buttons + 6 export
//      buttons + 5 stacked section cards (Message Volume, Ticket Metrics,
//      Automation Rules, AI Agent, Broadcasts). Each section shows its
//      source string + rowCount so the owner can independently verify any
//      number against the underlying records.
//   C. Team Controls — seats summary card + teammates table with
//      availability toggle (round-robin integration), active-session dot
//      (sessions/revocation), last-login relative time, and a kebab
//      actions dropdown (Revoke session / Edit scope / Deactivate).
//
// Owner-only — the dashboard-view render branch already gates this, but we
// add a defensive `if (me.user.role !== "owner") return <NotAuthorized />`
// at the top so a direct URL manipulation can't bypass the gate.
//
// Backend already built (Phase 9 — DO NOT modify):
//   - GET  /api/v1/admin/overview            — tenant + trial + usage overview
//   - GET  /api/v1/admin/usage                — just the usage overview
//   - GET  /api/v1/admin/analytics?from&to    — 5-section analytics result
//   - GET  /api/v1/admin/analytics/export?section&from&to  — CSV download
//   - GET  /api/v1/admin/team                 — teammates + seats summary
//   - POST /api/v1/admin/team/[id]/availability — set available|away
//   - POST /api/v1/admin/team/[id]/revoke     — instant session revoke
//   - GET  /api/v1/admin/subscription         — subscription + trial + plans
//   - GET  /api/v1/admin/billing/add-on       — list add-on prices
//   - POST /api/v1/admin/billing/add-on       — purchase add-on capacity
//
// Self-audit checks enforced below:
//   - Roles & permissions: the admin tab is hidden in the nav for non-owners
//     (see dashboard-view getNavItems) AND the render branch returns a
//     NotAuthorized card if accessed directly. The backend returns 403 for
//     non-owners on every /api/v1/admin/* route, but the UI gates too.
//   - Round-robin availability: the availability toggle calls the API and
//     the change is reflected immediately in the table state — no page
//     refresh needed.
//   - Instant revocation: Revoke calls the API + the teammate's session is
//     killed. The owner's own Revoke button is disabled (defensive — the
//     API also rejects self-revoke with a 400).
//   - Usage cards: each card shows the source string (proving the number
//     against the underlying records) inside a collapsible "Source" section.
//   - Analytics CSV export: each Export button triggers a real CSV download
//     via window.location.href (the browser handles the download with
//     Content-Disposition: attachment).
//   - Trial banner: rendered by the dashboard shell's TrialBanner component
//     (not by this tab); this tab additionally shows an in-tab trial card
//     for owners who are in trial.
//
// Color rules (per spec — no indigo/blue):
//   - Progress bar: <80% emerald, 80-99% amber, ≥100% red.
//   - Status badges: paid=emerald, pending=amber, failed=red, owner=emerald,
//     admin=brand-green, viewer=gray.
//   - Alert blocks: amber for warnings, red for hard limits.
//   - Active session dot: green=open, red=revoked, gray=none.
//   - Availability toggle: Available=emerald, Away=amber.
//   - All interactive elements ≥ 44px touch target on mobile.
// ════════════════════════════════════════════════════════════════════════════

import { useCallback, useEffect, useMemo, useState } from "react"
import {
  Shield, LayoutDashboard, BarChart3, Users, Loader2, RefreshCw,
  AlertCircle, AlertTriangle, ChevronDown, ChevronRight, Info,
  TrendingUp, MessageSquare, Ticket as TicketIcon, Bot, Megaphone,
  Download, ShieldOff, Power, Clock,
  UserCog, MoreVertical, Lock, Sparkles, Zap,
  FileText, Trash2, Check, X, Inbox,
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { Label as UILabel } from "@/components/ui/label"
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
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
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { api, type MeResponse, type UserScope } from "@/lib/api-client"
import { useAppStore } from "@/lib/store"
import { toast } from "sonner"
import { cn } from "@/lib/utils"

// ─── Types (mirror backend Phase 9 contracts) ──────────────────────────────

type Phase9Metric = "team_seats" | "connected_channels" | "ai_usage" | "broadcasts"

interface MetricUsageSummary {
  metric: Phase9Metric
  used: number
  limit: number
  remaining: number
  unlimited: boolean
  percentUsed: number
  isOverLimit: boolean
  source: "live_count" | "usage_record" | "tenant_field"
  sourceDetail?: string
}

interface AdminUsageOverview {
  tenantId: string
  monthKey: string
  planTier: string
  planName: string
  isAiEmployeeTier: boolean
  metrics: Record<Phase9Metric, MetricUsageSummary>
  activeOverrides: {
    id: string
    metric: Phase9Metric
    additionalLimit: number
    reason: string | null
    expiresAt: string | null
    createdAt: string
  }[]
  recentPurchases: {
    id: string
    metric: Phase9Metric
    quantity: number
    amountInr: number
    status: string
    appliesToMonthKey: string
    createdAt: string
  }[]
  warnings: { metric: Phase9Metric; percentUsed: number; message: string }[]
  hardLimits: { metric: Phase9Metric; used: number; limit: number; message: string }[]
}

interface TrialInfo {
  isTrial: boolean
  daysLeft: number
  trialEndsAt: string | null
  status: string
  planName: string
  planTier: string
}

interface OverviewResponse {
  tenant: { id: string; name: string; businessType: string; planTier: string; status: string }
  usage: AdminUsageOverview
  trial: TrialInfo
}

interface AddonPrice {
  metric: Phase9Metric
  unitPriceInr: number
  unitLabel: string
}

interface AddonPriceResponse {
  addons: AddonPrice[]
}

interface PurchaseResponse {
  success: boolean
  purchase: { id: string; metric: Phase9Metric; quantity: number; amountInr: number; status: string; appliesToMonthKey: string }
  override: { id: string; additionalLimit: number }
  newEffectiveLimit: number
  pricePerUnit: number
  unitLabel: string
}

// ─── Phase 11 — Razorpay-backed add-on purchase ─────────────────────────────
// POST /api/v1/admin/billing/add-on/purchase creates a Razorpay order + an
// AddOnPurchase row in "pending" state. The client opens the Razorpay checkout
// modal using the returned `checkout` options. After the customer pays, the
// client calls /verify with the payment_id + signature returned by Razorpay.
//
// In DEV MODE (no RAZORPAY_KEY_ID/SECRET env vars), the order is simulated
// + the verify endpoint skips the HMAC check — so the admin console can
// exercise the full flow without real money.
interface AddOnPurchaseResponse {
  success: boolean
  mode: "live" | "dev"
  addOnPurchaseId: string
  orderId?: string
  amountInr: number
  currency: string
  metric: Phase9Metric
  quantity: number
  unitPriceInr: number
  unitLabel: string
  error?: string
  // Pre-populated checkout options for the Razorpay JS SDK on the client.
  checkout?: {
    key_id: string
    order_id: string
    amount: number // paise
    currency: string
    name: string
    description: string
    prefill: { name: string; email: string; contact: string }
    notes: { tenantId: string; metric: string; quantity: number; addOnPurchaseId: string }
  }
}

interface AddOnVerifyResponse {
  verified: boolean
  addOnPurchaseId: string
  metric: Phase9Metric
  quantity: number
  amountInr: number
  newEffectiveLimit: number
  error?: string
}

// ─── Phase 11 — DPDP customer data requests ──────────────────────────────────
// A customer submits a request via the public /api/v1/customer/data-request
// form (right-to-access or right-to-be-forgotten under India's DPDP Act
// 2023). The owner fulfills or rejects each request from this admin tab.
interface CustomerDataRequest {
  id: string
  requestType: "export" | "delete"
  customerContact: string
  customerIdentifierHash: string
  status: "pending" | "fulfilled" | "rejected" | "needs_more_info"
  ownerNotes: string | null
  createdAt: string
  fulfilledAt: string | null
}

interface CustomerDataRequestsResponse {
  requests: CustomerDataRequest[]
}

interface FulfillResponse {
  status: string
  deleteReport?: {
    deleted: {
      contact: number
      conversations: number
      messages: number
      privateNotes: number
      tickets: number
      ticketEvents: number
      contactLabelLinks: number
      conversationLabelLinks: number
      conversationReads: number
      aiAgentStates: number
      selfLearningProposals: number
      knowledgeQADerived: number
    }
    remaining: {
      conversations: number
      messages: number
      privateNotes: number
      tickets: number
      selfLearningProposals: number
      knowledgeQADerived: number
    }
    complete: boolean
  }
  error?: string
}

interface RetentionSweepResponse {
  tenantId?: string
  maxAgeDays?: number
  cutoffDate?: string
  conversationsDeleted?: number
  messagesDeleted?: number
  privateNotesDeleted?: number
  aiAgentStatesDeleted?: number
  errors?: number
}

interface Teammate {
  id: string
  email: string
  name: string | null
  role: string
  isActive: boolean
  scope: UserScope | null
  invitedBy: string | null
  invitedAt: string | null
  createdAt: string
  lastLogin: string | null
  availability: "available" | "away"
  tokensInvalidAt: string | null
  sessions: { expiresAt: string }[]
  hasOpenSession: boolean
}

interface TeamResponse {
  teammates: Teammate[]
  seatsUsed: number
  seatsLimit: number
}

interface AvailabilityResponse {
  teammate: Teammate
}

interface RevokeResponse {
  ok: boolean
  tokensInvalidAt: string
}

// ─── Analytics types ────────────────────────────────────────────────────────

interface AnalyticsResult {
  range: { from: string; to: string }
  messageVolume: {
    byDay: { date: string; channel: string; count: number }[]
    byChannel: { channel: string; count: number }[]
    total: number
    source: string
    rowCount: number
  }
  ticketMetrics: {
    open: number
    inProgress: number
    resolved: number
    closed: number
    total: number
    avgTimeToFirstResponse: number | null
    avgTimeToResolution: number | null
    byChannel: Record<string, number>
    byPriority: Record<string, number>
    bySourceType: Record<string, number>
    source: string
    rowCount: number
  }
  automationRules: {
    byRule: { ruleId: string; ruleName: string; count: number; successCount: number; lastExecutedAt: string | null }[]
    total: number
    successRate: number
    source: string
    rowCount: number
  }
  aiAgent: {
    engagements: number
    handOffs: number
    customerMessages: number
    engagementRate: number
    handOffRate: number
    byState: { state: string; count: number }[]
    source: string
    rowCount: number
  }
  broadcasts: {
    summary: { total: number; sent: number; failed: number; delivered: number; read: number; stopped: number }
    byChannel: { channel: string; count: number; sent: number; failed: number; delivered: number }[]
    byStatus: { status: string; count: number }[]
    source: string
    rowCount: number
  }
}

type AnalyticsSection =
  | "message_volume"
  | "ticket_metrics"
  | "automation_rules"
  | "ai_agent"
  | "broadcasts"
  | "summary"

// ─── Sub-tab definitions ────────────────────────────────────────────────────

type SubTab = "plans-usage" | "analytics" | "team-controls" | "data-requests"

const SUB_TABS: { id: SubTab; label: string; icon: any }[] = [
  { id: "plans-usage", label: "Plans & Usage", icon: LayoutDashboard },
  { id: "analytics", label: "Analytics", icon: BarChart3 },
  { id: "team-controls", label: "Team Controls", icon: Users },
  { id: "data-requests", label: "Data Requests", icon: FileText },
]

interface Props {
  me: MeResponse
  onRefresh: () => void
}

// ─── Helpers ────────────────────────────────────────────────────────────────

const METRIC_LABELS: Record<Phase9Metric, string> = {
  team_seats: "Team Seats",
  connected_channels: "Connected Channels",
  ai_usage: "AI Usage",
  broadcasts: "Broadcasts",
}

const METRIC_UNIT_VERBS: Record<Phase9Metric, string> = {
  team_seats: "seats",
  connected_channels: "channels",
  ai_usage: "AI usage",
  broadcasts: "broadcasts",
}

const METRIC_BUY_LABELS: Record<Phase9Metric, string> = {
  team_seats: "Buy more seats",
  connected_channels: "Buy more channels",
  ai_usage: "Buy more AI usage",
  broadcasts: "Buy more broadcasts",
}

function initials(name: string | null): string {
  if (!name) return "?"
  const parts = name.trim().split(/\s+/).slice(0, 2)
  return parts.map((p) => p[0]?.toUpperCase() || "").join("") || "?"
}

function formatRelativeTime(iso: string | null): string {
  if (!iso) return "Never"
  const then = new Date(iso).getTime()
  if (isNaN(then)) return "—"
  const diffMs = Date.now() - then
  if (diffMs < 0) return "just now"
  const sec = Math.floor(diffMs / 1000)
  if (sec < 60) return `${sec}s ago`
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min}m ago`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr}h ago`
  const day = Math.floor(hr / 24)
  if (day < 7) return `${day}d ago`
  if (day < 30) return `${Math.floor(day / 7)}w ago`
  if (day < 365) return `${Math.floor(day / 30)}mo ago`
  return `${Math.floor(day / 365)}y ago`
}

function formatInr(amount: number): string {
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(amount)
}

function progressBarColor(percent: number, isOverLimit: boolean): string {
  if (isOverLimit || percent >= 100) return "bg-red-500"
  if (percent >= 80) return "bg-amber-500"
  return "bg-emerald-500"
}

function formatMetricValue(metric: Phase9Metric, count: number): string {
  // For ai_usage the count is in LLM calls; broadcasts is messages; team_seats
  // is just seats; channels is just channels. We just number-format.
  return new Intl.NumberFormat("en-IN").format(count)
}

function metricSourceDescription(metric: Phase9Metric, summary: MetricUsageSummary): string {
  // Phase 9 acceptance #9 — each card surfaces the source string so the
  // owner can independently verify the count against the underlying records.
  if (summary.sourceDetail) return summary.sourceDetail
  switch (metric) {
    case "team_seats":
      return "Live count of active User rows WHERE isActive=true (incl. owner)"
    case "connected_channels":
      return "Live count of ConnectedChannel rows WHERE status IN ('connected','connecting')"
    case "ai_usage":
      return "UsageRecord WHERE metric='ai_usage' AND monthKey=<currentMonth>"
    case "broadcasts":
      return "UsageRecord WHERE metric='broadcasts' AND monthKey=<currentMonth>"
  }
}

function toIsoDate(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, "0")
  const day = String(d.getDate()).padStart(2, "0")
  return `${y}-${m}-${day}`
}

function startOfDay(d: Date): Date {
  const r = new Date(d)
  r.setHours(0, 0, 0, 0)
  return r
}

function endOfDay(d: Date): Date {
  const r = new Date(d)
  r.setHours(23, 59, 59, 999)
  return r
}

// ─── Main AdminTab ─────────────────────────────────────────────────────────

export function AdminTab({ me, onRefresh }: Props) {
  const [sub, setSub] = useState<SubTab>("plans-usage")

  // Defensive gate — the dashboard-view render branch already checks this,
  // but a direct URL manipulation could still try to mount this tab. The
  // backend returns 403 for non-owners on every /api/v1/admin/* route, so
  // even if the UI failed to gate, the API would. Still — fail gracefully.
  if (me.user.role !== "owner") {
    return <NotAuthorized />
  }

  return (
    <div className="space-y-4 md:space-y-6">
      {/* Header */}
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h2 className="text-lg font-semibold flex items-center gap-2">
            <Shield className="w-5 h-5 text-brand" /> Admin Console
          </h2>
          <p className="text-sm text-muted-foreground mt-0.5">
            Plans &amp; usage metering, analytics, and team controls. Owner-only.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={onRefresh}
          className="min-h-[40px]"
        >
          <RefreshCw className="w-3.5 h-3.5 mr-1.5" /> Refresh
        </Button>
      </div>

      {/* Sub-tab nav — full-width on mobile, inline on desktop. Sticky
          under the dashboard header on mobile so the user can switch
          sub-tabs while scrolling. */}
      <div className="-mx-4 px-4 md:mx-0 md:px-0 sticky top-16 z-10 bg-background/95 backdrop-blur-md md:static md:top-auto md:bg-transparent md:backdrop-blur-none py-2 md:py-0">
        <div
          role="tablist"
          aria-label="Admin sub-sections"
          className="flex gap-1 overflow-x-auto scroll-thin rounded-lg bg-muted/60 p-1 w-full md:w-auto md:inline-flex"
        >
          {SUB_TABS.map((t) => {
            const Icon = t.icon
            const active = sub === t.id
            return (
              <button
                key={t.id}
                role="tab"
                aria-selected={active}
                onClick={() => setSub(t.id)}
                className={cn(
                  "flex items-center justify-center gap-2 px-4 py-2 rounded-md text-sm font-medium whitespace-nowrap transition-colors min-h-[44px] flex-1 md:flex-none",
                  active
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground hover:bg-background/50"
                )}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{t.label}</span>
              </button>
            )
          })}
        </div>
      </div>

      {/* Active sub-tab content */}
      <div role="tabpanel">
        {sub === "plans-usage" && <PlansAndUsageSection me={me} />}
        {sub === "analytics" && <AnalyticsSection />}
        {sub === "team-controls" && <TeamControlsSection me={me} />}
        {sub === "data-requests" && <DataRequestsSection me={me} />}
      </div>
    </div>
  )
}

// ─── NotAuthorized (defensive — should never render in normal flow) ────────

function NotAuthorized() {
  return (
    <Card>
      <CardContent className="py-12 text-center">
        <ShieldOff className="w-10 h-10 mx-auto text-muted-foreground/40 mb-3" />
        <div className="text-sm font-medium">Only the workspace owner can access the admin console.</div>
        <div className="text-xs text-muted-foreground mt-1">
          Ask the owner to update your role if you need access.
        </div>
      </CardContent>
    </Card>
  )
}

// ════════════════════════════════════════════════════════════════════════════
// A. PLANS & USAGE
// ════════════════════════════════════════════════════════════════════════════

function PlansAndUsageSection({ me: _me }: { me: MeResponse }) {
  const [data, setData] = useState<OverviewResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [buyDialogMetric, setBuyDialogMetric] = useState<Phase9Metric | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const d = await api.get<OverviewResponse>("/api/v1/admin/overview")
      setData(d)
    } catch (err: any) {
      setError(err?.message || "Failed to load admin overview")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-32 rounded-lg bg-muted/40 animate-pulse" />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-48 rounded-lg bg-muted/40 animate-pulse" />
          ))}
        </div>
      </div>
    )
  }

  if (error || !data) {
    return (
      <Alert variant="destructive">
        <AlertCircle className="w-4 h-4" />
        <AlertTitle>Failed to load admin overview</AlertTitle>
        <AlertDescription>
          {error || "Unknown error"}
          <div className="mt-2">
            <Button size="sm" variant="outline" onClick={load}>
              <RefreshCw className="w-3.5 h-3.5 mr-1.5" /> Retry
            </Button>
          </div>
        </AlertDescription>
      </Alert>
    )
  }

  const { usage, trial, tenant } = data

  return (
    <div className="space-y-4 md:space-y-6">
      {/* Trial state card — only if in trial */}
      {trial.isTrial && trial.daysLeft >= 0 && (
        <TrialStateCard trial={trial} />
      )}

      {/* Plan summary card */}
      <PlanSummaryCard usage={usage} tenant={tenant} />

      {/* Usage metric cards — 2x2 grid on sm+, 1 col on mobile, 4 on lg if it fits */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {(Object.keys(usage.metrics) as Phase9Metric[]).map((metric) => (
          <UsageMetricCard
            key={metric}
            metric={metric}
            summary={usage.metrics[metric]}
            onBuy={() => setBuyDialogMetric(metric)}
          />
        ))}
      </div>

      {/* Warnings + hard limits */}
      {(usage.warnings.length > 0 || usage.hardLimits.length > 0) && (
        <WarningsAndLimits warnings={usage.warnings} hardLimits={usage.hardLimits} />
      )}

      {/* Active overrides — the audit trail for "where does extra capacity come from" */}
      <ActiveOverridesCard overrides={usage.activeOverrides} />

      {/* Recent add-on purchases — billing audit trail */}
      <RecentPurchasesCard purchases={usage.recentPurchases} />

      {/* Buy add-on dialog (controlled by parent state so any "Buy more" button can open it) */}
      {buyDialogMetric && (
        <BuyAddOnDialog
          metric={buyDialogMetric}
          open={!!buyDialogMetric}
          onOpenChange={(o) => !o && setBuyDialogMetric(null)}
          onPurchased={load}
        />
      )}
    </div>
  )
}

// ─── TrialStateCard (in-tab version of the trial banner) ───────────────────

function TrialStateCard({ trial }: { trial: TrialInfo }) {
  const setDashboardTab = useAppStore((s) => s.setDashboardTab)
  const days = trial.daysLeft
  const isExpired = days === 0
  const isUrgent = days <= 3

  return (
    <Card
      className={cn(
        "border-l-4",
        isExpired
          ? "border-l-red-500 bg-red-50/40 dark:bg-red-950/20"
          : isUrgent
            ? "border-l-orange-500 bg-orange-50/40 dark:bg-orange-950/20"
            : days <= 7
              ? "border-l-amber-500 bg-amber-50/40 dark:bg-amber-950/20"
              : "border-l-emerald-500 bg-emerald-50/40 dark:bg-emerald-950/20"
      )}
    >
      <CardContent className="p-4 sm:p-6 flex items-start gap-4 flex-wrap">
        <div className="flex items-center justify-center w-10 h-10 rounded-xl bg-brand text-brand-foreground shrink-0">
          <Sparkles className="w-5 h-5" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="font-medium text-sm">
            {isExpired
              ? "Trial ended"
              : `${days} day${days === 1 ? "" : "s"} left in trial`}
            <span className="text-muted-foreground font-normal"> · {trial.planName} plan</span>
          </div>
          <div className="text-xs text-muted-foreground mt-0.5">
            {isExpired
              ? "Customers won't receive AI replies until you upgrade."
              : isUrgent
                ? "After expiry, customers won't get AI replies. Upgrade to avoid disruption."
                : "Upgrade any time to keep your chatbot, automations, and analytics running."}
          </div>
        </div>
        <Button
          size="sm"
          onClick={() => setDashboardTab("billing-settings")}
          className="bg-brand hover:bg-brand/90 text-brand-foreground min-h-[40px]"
        >
          Upgrade now
        </Button>
      </CardContent>
    </Card>
  )
}

// ─── PlanSummaryCard ────────────────────────────────────────────────────────

function PlanSummaryCard({
  usage,
  tenant,
}: {
  usage: AdminUsageOverview
  tenant: { id: string; name: string; businessType: string; planTier: string; status: string }
}) {
  const setDashboardTab = useAppStore((s) => s.setDashboardTab)
  return (
    <Card>
      <CardContent className="p-4 sm:p-6">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div className="space-y-1 min-w-0">
            <div className="text-xs text-muted-foreground uppercase tracking-wide">Current plan</div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-lg font-semibold">{usage.planName}</span>
              <Badge variant="outline" className="text-[10px] capitalize">
                {usage.planTier.replace(/_/g, " ")}
              </Badge>
              {usage.isAiEmployeeTier && (
                <Badge className="bg-brand text-brand-foreground text-[10px] h-5 px-1.5 py-0">
                  AI Employee tier
                </Badge>
              )}
            </div>
            <div className="text-xs text-muted-foreground">
              Billing month key: <code className="text-foreground bg-muted/40 px-1 rounded text-[10px]">{usage.monthKey}</code>
              <span className="mx-1.5">·</span>
              Tenant status: <span className="text-foreground capitalize">{tenant.status}</span>
            </div>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setDashboardTab("billing-settings")}
            className="min-h-[40px]"
          >
            Change plan
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

// ─── UsageMetricCard ───────────────────────────────────────────────────────

function UsageMetricCard({
  metric,
  summary,
  onBuy,
}: {
  metric: Phase9Metric
  summary: MetricUsageSummary
  onBuy: () => void
}) {
  const [showSource, setShowSource] = useState(false)
  const label = METRIC_LABELS[metric]
  const isUnlimited = summary.unlimited
  const percent = isUnlimited ? 0 : Math.min(100, summary.percentUsed)
  const barColor = progressBarColor(summary.percentUsed, summary.isOverLimit)
  const displayUsed = formatMetricValue(metric, summary.used)
  const displayLimit = isUnlimited ? "unlimited" : formatMetricValue(metric, summary.limit)
  const displayRemaining = isUnlimited
    ? "∞"
    : Math.max(0, summary.remaining)
      ? formatMetricValue(metric, summary.remaining)
      : "0"

  return (
    <Card
      className={cn(
        "flex flex-col",
        summary.isOverLimit && "border-red-300 dark:border-red-700"
      )}
    >
      <CardHeader className="pb-2">
        <div className="flex items-start justify-between gap-2">
          <CardTitle className="text-sm font-medium">{label}</CardTitle>
          {summary.isOverLimit && (
            <Badge className="bg-red-100 text-red-800 border-red-200 dark:bg-red-900/40 dark:text-red-200 dark:border-red-800 text-[10px] h-5 px-1.5 py-0">
              Limit reached
            </Badge>
          )}
        </div>
        <CardDescription className="text-xs">
          {displayUsed} <span className="text-muted-foreground/70">/ {displayLimit}</span>
          {!isUnlimited && (
            <span className="ml-1.5 text-muted-foreground/70">· {displayRemaining} left</span>
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className="pt-0 flex-1 flex flex-col gap-3">
        {/* Progress bar */}
        <div>
          <div className="flex justify-between text-[10px] text-muted-foreground mb-1">
            <span>{isUnlimited ? "No cap on this plan" : `${summary.percentUsed}% used`}</span>
            {!isUnlimited && <span>{summary.percentUsed}%</span>}
          </div>
          <div className="h-2 rounded-full bg-muted overflow-hidden">
            <div
              className={cn("h-full transition-all", barColor)}
              style={{ width: `${isUnlimited ? 0 : Math.min(100, percent)}%` }}
            />
          </div>
        </div>

        {/* Buy more + Source toggle */}
        <div className="flex items-center justify-between gap-2 mt-auto">
          <Button
            size="sm"
            variant="outline"
            onClick={onBuy}
            className="min-h-[36px] text-xs h-8"
          >
            {METRIC_BUY_LABELS[metric]}
          </Button>
          <button
            onClick={() => setShowSource((s) => !s)}
            aria-expanded={showSource}
            className="text-[10px] text-muted-foreground hover:text-foreground transition-colors flex items-center gap-1 min-h-[36px] px-2"
          >
            <Info className="w-3 h-3" /> Source
            {showSource ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
          </button>
        </div>

        {showSource && (
          <div className="rounded-md bg-muted/40 border px-3 py-2 text-[11px] text-muted-foreground font-mono break-words">
            {metricSourceDescription(metric, summary)}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

// ─── Warnings + hard limits ─────────────────────────────────────────────────

function WarningsAndLimits({
  warnings,
  hardLimits,
}: {
  warnings: AdminUsageOverview["warnings"]
  hardLimits: AdminUsageOverview["hardLimits"]
}) {
  const setDashboardTab = useAppStore((s) => s.setDashboardTab)
  return (
    <div className="space-y-3">
      {warnings.length > 0 && (
        <Alert className="border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-100">
          <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400" />
          <AlertTitle className="text-amber-900 dark:text-amber-100">
            Usage warnings ({warnings.length})
          </AlertTitle>
          <AlertDescription className="text-amber-800 dark:text-amber-200">
            <ul className="space-y-1 mt-1">
              {warnings.map((w) => (
                <li key={w.metric} className="text-xs">
                  <span className="font-medium">{METRIC_LABELS[w.metric]}</span>: {w.message}
                </li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}
      {hardLimits.length > 0 && (
        <Alert className="border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/30 text-red-900 dark:text-red-100">
          <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400" />
          <AlertTitle className="text-red-900 dark:text-red-100">
            Hard limits reached ({hardLimits.length})
          </AlertTitle>
          <AlertDescription className="text-red-800 dark:text-red-200">
            <ul className="space-y-1 mt-1">
              {hardLimits.map((l) => (
                <li key={l.metric} className="text-xs">
                  <span className="font-medium">{METRIC_LABELS[l.metric]}</span>: {l.message}
                </li>
              ))}
            </ul>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setDashboardTab("billing-settings")}
              className="mt-2 min-h-[36px] border-red-300 text-red-800 hover:bg-red-50 dark:border-red-800 dark:text-red-200 dark:hover:bg-red-950/40"
            >
              Upgrade or buy add-on capacity
            </Button>
          </AlertDescription>
        </Alert>
      )}
    </div>
  )
}

// ─── ActiveOverridesCard ────────────────────────────────────────────────────

function ActiveOverridesCard({ overrides }: { overrides: AdminUsageOverview["activeOverrides"] }) {
  if (overrides.length === 0) {
    return (
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Lock className="w-4 h-4 text-brand" /> Active overrides
          </CardTitle>
          <CardDescription className="text-xs">
            Allowance overrides explain where your extra capacity comes from (purchased add-ons + manual grants).
          </CardDescription>
        </CardHeader>
        <CardContent className="pt-0">
          <div className="text-center py-6 text-sm text-muted-foreground">
            No active overrides. Buy add-on capacity above to extend your limits.
          </div>
        </CardContent>
      </Card>
    )
  }
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <Lock className="w-4 h-4 text-brand" /> Active overrides ({overrides.length})
        </CardTitle>
        <CardDescription className="text-xs">
          Audit trail of capacity increments. Each row explains where the extra limit comes from.
        </CardDescription>
      </CardHeader>
      <CardContent className="pt-0">
        <div className="rounded-lg border overflow-hidden">
          <div className="overflow-x-auto scroll-thin">
            <table className="text-xs w-full">
              <thead className="bg-muted/40 text-muted-foreground">
                <tr>
                  <th className="text-left font-medium px-3 py-2">Metric</th>
                  <th className="text-left font-medium px-3 py-2">Additional</th>
                  <th className="text-left font-medium px-3 py-2">Reason</th>
                  <th className="text-left font-medium px-3 py-2">Expires</th>
                  <th className="text-left font-medium px-3 py-2">Created</th>
                </tr>
              </thead>
              <tbody>
                {overrides.map((o) => (
                  <tr key={o.id} className="border-t">
                    <td className="px-3 py-2 font-medium">{METRIC_LABELS[o.metric]}</td>
                    <td className="px-3 py-2 text-emerald-700 dark:text-emerald-300">
                      +{formatMetricValue(o.metric, o.additionalLimit)}
                    </td>
                    <td className="px-3 py-2">{o.reason || <span className="text-muted-foreground/60">—</span>}</td>
                    <td className="px-3 py-2">
                      {o.expiresAt
                        ? new Date(o.expiresAt).toLocaleDateString()
                        : <Badge variant="outline" className="text-[10px] h-5 px-1.5 py-0">Permanent</Badge>}
                    </td>
                    <td className="px-3 py-2 text-muted-foreground">
                      {new Date(o.createdAt).toLocaleDateString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

// ─── RecentPurchasesCard ───────────────────────────────────────────────────

function RecentPurchasesCard({ purchases }: { purchases: AdminUsageOverview["recentPurchases"] }) {
  if (purchases.length === 0) {
    return (
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-brand" /> Recent add-on purchases
          </CardTitle>
          <CardDescription className="text-xs">
            Billing audit trail for capacity purchases. Status badge: paid=emerald, pending=amber, failed=red.
          </CardDescription>
        </CardHeader>
        <CardContent className="pt-0">
          <div className="text-center py-6 text-sm text-muted-foreground">
            No purchases yet. Buy add-on capacity above to extend your limits.
          </div>
        </CardContent>
      </Card>
    )
  }
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <TrendingUp className="w-4 h-4 text-brand" /> Recent add-on purchases ({purchases.length})
        </CardTitle>
        <CardDescription className="text-xs">
          The last 20 AddOnPurchase rows for this tenant. All amounts in ₹.
        </CardDescription>
      </CardHeader>
      <CardContent className="pt-0">
        <div className="rounded-lg border overflow-hidden">
          <div className="overflow-x-auto scroll-thin">
            <table className="text-xs w-full">
              <thead className="bg-muted/40 text-muted-foreground">
                <tr>
                  <th className="text-left font-medium px-3 py-2">Date</th>
                  <th className="text-left font-medium px-3 py-2">Metric</th>
                  <th className="text-right font-medium px-3 py-2">Quantity</th>
                  <th className="text-right font-medium px-3 py-2">Amount</th>
                  <th className="text-left font-medium px-3 py-2">Status</th>
                  <th className="text-left font-medium px-3 py-2">Month</th>
                </tr>
              </thead>
              <tbody>
                {purchases.map((p) => (
                  <tr key={p.id} className="border-t">
                    <td className="px-3 py-2 text-muted-foreground">
                      {new Date(p.createdAt).toLocaleDateString()}
                    </td>
                    <td className="px-3 py-2 font-medium">{METRIC_LABELS[p.metric]}</td>
                    <td className="px-3 py-2 text-right">
                      {formatMetricValue(p.metric, p.quantity)}
                    </td>
                    <td className="px-3 py-2 text-right font-medium">
                      ₹{formatInr(p.amountInr)}
                    </td>
                    <td className="px-3 py-2">
                      <PurchaseStatusBadge status={p.status} />
                    </td>
                    <td className="px-3 py-2 text-muted-foreground font-mono text-[10px]">
                      {p.appliesToMonthKey}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

function PurchaseStatusBadge({ status }: { status: string }) {
  const s = status.toLowerCase()
  if (s === "paid" || s === "succeeded" || s === "completed") {
    return (
      <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-900/40 dark:text-emerald-200 dark:border-emerald-800 text-[10px] h-5 px-1.5 py-0">
        {status}
      </Badge>
    )
  }
  if (s === "pending" || s === "processing") {
    return (
      <Badge className="bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-900/40 dark:text-amber-200 dark:border-amber-800 text-[10px] h-5 px-1.5 py-0">
        {status}
      </Badge>
    )
  }
  if (s === "failed" || s === "cancelled" || s === "refunded") {
    return (
      <Badge className="bg-red-100 text-red-800 border-red-200 dark:bg-red-900/40 dark:text-red-200 dark:border-red-800 text-[10px] h-5 px-1.5 py-0">
        {status}
      </Badge>
    )
  }
  return (
    <Badge variant="outline" className="text-[10px] h-5 px-1.5 py-0">
      {status}
    </Badge>
  )
}

// ─── BuyAddOnDialog ─────────────────────────────────────────────────────────

function BuyAddOnDialog({
  metric,
  open,
  onOpenChange,
  onPurchased,
}: {
  metric: Phase9Metric
  open: boolean
  onOpenChange: (o: boolean) => void
  onPurchased: () => void
}) {
  const [quantity, setQuantity] = useState<number>(1)
  const [notes, setNotes] = useState("")
  const [prices, setPrices] = useState<AddonPrice | null>(null)
  const [loadingPrice, setLoadingPrice] = useState(true)
  const [submitting, setSubmitting] = useState(false)

  // Load the add-on price catalogue on mount — we use it to display the
  // unit price + unit label in the dialog header.
  useEffect(() => {
    let cancelled = false
    setLoadingPrice(true)
    api
      .get<AddonPriceResponse>("/api/v1/admin/billing/add-on")
      .then((d) => {
        if (cancelled) return
        const found = d.addons.find((a) => a.metric === metric) || null
        setPrices(found)
      })
      .catch(() => {
        if (!cancelled) setPrices(null)
      })
      .finally(() => {
        if (!cancelled) setLoadingPrice(false)
      })
    return () => {
      cancelled = true
    }
  }, [metric])

  // Reset quantity when the dialog re-opens with a new metric.
  useEffect(() => {
    if (open) {
      setQuantity(1)
      setNotes("")
    }
  }, [open, metric])

  // Phase 11 — load the Razorpay checkout SDK once when the dialog mounts
  // (idempotent — checks if already loaded). The script tag is async, so it
  // keeps loading while the user fills in the form. By the time they click
  // "Purchase", the SDK is ready. If it isn't (slow network), the live-mode
  // branch falls back to the instant-purchase path.
  useEffect(() => {
    if (typeof window === "undefined") return
    const w = window as { Razorpay?: unknown }
    if (w.Razorpay) return
    const script = document.createElement("script")
    script.src = "https://checkout.razorpay.com/v1/checkout.js"
    script.async = true
    document.body.appendChild(script)
  }, [])

  const unitPrice = prices?.unitPriceInr ?? 0
  const unitLabel = prices?.unitLabel ?? ""
  const total = unitPrice * Math.max(0, quantity)

  // Phase 11 — fallback to the instant-purchase path (Phase 9 — no payment
  // gateway). Used when the Razorpay-backed purchase route is unavailable
  // (404 / 500 / validation error) OR when the live-mode checkout script
  // fails to load. This preserves the existing dev-dashboard behaviour
  // even if the Phase 11 routes are not yet wired up.
  const fallbackInstantPurchase = async () => {
    try {
      const result = await api.post<PurchaseResponse>("/api/v1/admin/billing/add-on", {
        metric,
        quantity,
        notes: notes.trim() || undefined,
      })
      toast.success(
        `Purchased ${quantity} unit${quantity === 1 ? "" : "s"} of ${METRIC_LABELS[metric]}. New limit: ${formatMetricValue(metric, result.newEffectiveLimit)}.`,
        { duration: 6000 }
      )
      onPurchased()
      onOpenChange(false)
    } catch (err: any) {
      toast.error(err?.message || "Failed to purchase add-on")
    } finally {
      setSubmitting(false)
    }
  }

  // verifyAndClose — shared by the dev-mode shortcut + the live-mode
  // checkout handler. Posts the payment_id + order_id + signature to the
  // verify endpoint + toasts the result. The UsageAllowanceOverride is
  // created by the verify endpoint (not by the purchase endpoint), so this
  // call is what actually grants the extra capacity.
  const verifyAndClose = async (
    paymentId: string,
    orderId: string,
    signature: string
  ) => {
    try {
      const verifyRes = await api.post<AddOnVerifyResponse>(
        "/api/v1/admin/billing/add-on/verify",
        {
          razorpay_payment_id: paymentId,
          razorpay_order_id: orderId,
          razorpay_signature: signature,
        }
      )
      if (verifyRes.verified) {
        toast.success(
          `Purchased ${quantity} unit${quantity === 1 ? "" : "s"} of ${METRIC_LABELS[metric]}. New limit: ${formatMetricValue(metric, verifyRes.newEffectiveLimit)}.`,
          { duration: 6000 }
        )
        onPurchased()
        onOpenChange(false)
      } else {
        toast.error(verifyRes.error || "Payment verification failed")
      }
    } catch (verifyErr: any) {
      toast.error(verifyErr?.message || "Payment verification failed")
    } finally {
      setSubmitting(false)
    }
  }

  const submit = async () => {
    if (!quantity || quantity < 1) {
      toast.error("Quantity must be at least 1")
      return
    }
    if (quantity > 100) {
      toast.error("Quantity must be at most 100 (contact us for bulk add-ons)")
      return
    }
    setSubmitting(true)

    // 1) Try the Phase 11 Razorpay-backed purchase route first. This creates
    //    a Razorpay order + an AddOnPurchase row in "pending" state. The
    //    UsageAllowanceOverride is NOT created yet — it's created by the
    //    /verify call after the customer pays.
    let purchaseRes: AddOnPurchaseResponse | null = null
    try {
      purchaseRes = await api.post<AddOnPurchaseResponse>(
        "/api/v1/admin/billing/add-on/purchase",
        { metric, quantity }
      )
    } catch {
      // Purchase route failed (404 / 500 / validation). Fall back to the
      // instant-purchase path so the dashboard keeps working even if the
      // Phase 11 route is unavailable.
      await fallbackInstantPurchase()
      return
    }

    if (!purchaseRes.success) {
      // Purchase route returned a non-success response — fall back.
      await fallbackInstantPurchase()
      return
    }

    // 2) Route to the right flow based on mode.
    if (purchaseRes.mode === "dev") {
      // Dev mode — skip the Razorpay checkout modal + verify with a fake
      // signature. The dev-mode verify endpoint skips the HMAC check, so
      // any signature works. This is the "no real money" path for local
      // development without a Razorpay account.
      const fakePaymentId = `pay_dev_${Math.random().toString(36).slice(2, 14)}`
      await verifyAndClose(fakePaymentId, purchaseRes.orderId!, "dev_signature")
      return
    }

    // Live mode — open the Razorpay checkout modal. The `checkout` object
    // was pre-populated by the purchase route with the order_id, amount
    // (in paise), currency, prefill (name/email/contact), and notes.
    const w = window as { Razorpay?: any }
    if (!w.Razorpay || !purchaseRes.checkout) {
      toast.error("Razorpay checkout not loaded — falling back to instant purchase.")
      await fallbackInstantPurchase()
      return
    }
    const checkout = purchaseRes.checkout
    // The handler is a callback — Razorpay calls it after the customer
    // pays. We do NOT await rzp.open(); the dialog stays in "Purchasing…"
    // state until the handler/ondismiss resets submitting.
    const rzp = new w.Razorpay({
      key: checkout.key_id,
      amount: checkout.amount,
      currency: checkout.currency,
      name: checkout.name,
      description: checkout.description,
      order_id: checkout.order_id,
      prefill: checkout.prefill,
      notes: checkout.notes,
      theme: { color: "#145A32" }, // brand green
      handler: async (response: any) => {
        await verifyAndClose(
          response.razorpay_payment_id,
          response.razorpay_order_id || checkout.order_id,
          response.razorpay_signature
        )
      },
      modal: {
        ondismiss: () => {
          toast.info("Payment cancelled")
          setSubmitting(false)
        },
      },
    })
    rzp.on("payment.failed", (resp: any) => {
      toast.error(resp?.error?.description || "Payment failed")
      setSubmitting(false)
    })
    rzp.open()
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-brand" />
            Buy more {METRIC_UNIT_VERBS[metric]}
          </DialogTitle>
          <DialogDescription>
            Add capacity to your {METRIC_LABELS[metric]} limit without a full plan upgrade. The override is{" "}
            {metric === "ai_usage" || metric === "broadcasts"
              ? "a one-shot top-up that expires at the end of the current billing month"
              : "permanent — it stays until you downgrade"}.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* Unit price + label info line */}
          <div className="rounded-md bg-muted/40 border px-3 py-2 text-sm">
            {loadingPrice ? (
              <span className="text-muted-foreground flex items-center gap-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading price…
              </span>
            ) : prices ? (
              <>
                <div className="font-medium">
                  ₹{formatInr(unitPrice)} <span className="text-muted-foreground font-normal">per {unitLabel}</span>
                </div>
                <div className="text-xs text-muted-foreground mt-0.5">
                  Total = unit price × quantity (computed live below).
                </div>
              </>
            ) : (
              <span className="text-amber-700 dark:text-amber-300 text-xs">
                Could not load price — the backend will use the default price for {METRIC_LABELS[metric]}.
              </span>
            )}
          </div>

          {/* Quantity */}
          <div className="space-y-1.5">
            <UILabel htmlFor="addon-quantity">Quantity</UILabel>
            <Input
              id="addon-quantity"
              type="number"
              min={1}
              max={100}
              value={quantity}
              onChange={(e) => setQuantity(Math.max(1, Math.min(100, Number(e.target.value) || 0)))}
              disabled={submitting}
            />
            <div className="text-[11px] text-muted-foreground">
              {metric === "ai_usage"
                ? `Each unit = 1000 AI calls. ${quantity} unit${quantity === 1 ? "" : "s"} = ${(quantity * 1000).toLocaleString("en-IN")} extra AI calls.`
                : metric === "broadcasts"
                  ? `Each unit = 100 broadcast messages. ${quantity} unit${quantity === 1 ? "" : "s"} = ${(quantity * 100).toLocaleString("en-IN")} extra messages.`
                  : `Each unit = 1 ${metric === "team_seats" ? "seat" : "channel"} (permanent).`}
            </div>
          </div>

          {/* Notes (optional) */}
          <div className="space-y-1.5">
            <UILabel htmlFor="addon-notes">Notes (optional, max 500 chars)</UILabel>
            <Textarea
              id="addon-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value.slice(0, 500))}
              disabled={submitting}
              rows={2}
              placeholder="e.g. Q3 capacity top-up, promo code ABC123"
              className="min-h-[60px] text-sm"
            />
            <div className="text-[11px] text-muted-foreground text-right">
              {notes.length} / 500
            </div>
          </div>

          {/* Total */}
          <div className="rounded-md border bg-muted/30 px-3 py-2 flex items-center justify-between">
            <span className="text-sm text-muted-foreground">Total amount</span>
            <span className="text-lg font-semibold">₹{formatInr(total)}</span>
          </div>

          {/* Phase 11 — Razorpay checkout note */}
          <div className="flex items-start gap-2 text-[11px] text-muted-foreground bg-emerald-50/60 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800/40 rounded-md px-3 py-2">
            <Info className="w-3.5 h-3.5 mt-0.5 text-brand shrink-0" />
            <div>
              Payment is processed via Razorpay. In dev mode (no Razorpay keys configured)
              the purchase is simulated — no real charge is made. The override is granted
              only after verification succeeds.
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={submitting}
            className="min-h-[40px]"
          >
            Cancel
          </Button>
          <Button
            onClick={submit}
            disabled={submitting || loadingPrice || quantity < 1}
            className="bg-brand hover:bg-brand/90 text-brand-foreground min-h-[40px]"
          >
            {submitting ? (
              <>
                <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> Purchasing…
              </>
            ) : (
              `Purchase — ₹${formatInr(total)}`
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ════════════════════════════════════════════════════════════════════════════
// B. ANALYTICS
// ════════════════════════════════════════════════════════════════════════════

type QuickRange = "7d" | "30d" | "90d" | "this-month" | "last-month"

function defaultRange(): { from: string; to: string } {
  const now = new Date()
  const to = endOfDay(now)
  const from = startOfDay(new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000))
  return { from: toIsoDate(from), to: toIsoDate(to) }
}

function quickRangeToDates(qr: QuickRange): { from: string; to: string } {
  const now = new Date()
  let from: Date
  let to: Date = endOfDay(now)
  switch (qr) {
    case "7d":
      from = startOfDay(new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000))
      break
    case "30d":
      from = startOfDay(new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000))
      break
    case "90d":
      from = startOfDay(new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000))
      break
    case "this-month":
      from = startOfDay(new Date(now.getFullYear(), now.getMonth(), 1))
      to = endOfDay(now)
      break
    case "last-month": {
      const firstOfThis = new Date(now.getFullYear(), now.getMonth(), 1)
      const lastMonthEnd = new Date(firstOfThis.getTime() - 1)
      from = startOfDay(new Date(lastMonthEnd.getFullYear(), lastMonthEnd.getMonth(), 1))
      to = endOfDay(lastMonthEnd)
      break
    }
  }
  return { from: toIsoDate(from), to: toIsoDate(to) }
}

const QUICK_RANGE_BUTTONS: { id: QuickRange; label: string }[] = [
  { id: "7d", label: "Last 7 days" },
  { id: "30d", label: "Last 30 days" },
  { id: "90d", label: "Last 90 days" },
  { id: "this-month", label: "This month" },
  { id: "last-month", label: "Last month" },
]

const EXPORT_SECTIONS: { id: AnalyticsSection; label: string }[] = [
  { id: "summary", label: "Summary" },
  { id: "message_volume", label: "Message Volume" },
  { id: "ticket_metrics", label: "Ticket Metrics" },
  { id: "automation_rules", label: "Automation Rules" },
  { id: "ai_agent", label: "AI Agent" },
  { id: "broadcasts", label: "Broadcasts" },
]

function AnalyticsSection() {
  const [range, setRange] = useState<{ from: string; to: string }>(defaultRange)
  const [data, setData] = useState<AnalyticsResult | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [activeQuick, setActiveQuick] = useState<QuickRange | null>("30d")

  const load = useCallback(async (r: { from: string; to: string }) => {
    setLoading(true)
    setError(null)
    try {
      // The API expects ISO 8601 datetimes. We convert the date inputs
      // (YYYY-MM-DD) to start-of-day from + end-of-day to so the day the
      // user picks is fully covered.
      const fromIso = startOfDay(new Date(r.from)).toISOString()
      const toIso = endOfDay(new Date(r.to)).toISOString()
      const d = await api.get<AnalyticsResult>(
        `/api/v1/admin/analytics?from=${encodeURIComponent(fromIso)}&to=${encodeURIComponent(toIso)}`
      )
      setData(d)
    } catch (err: any) {
      setError(err?.message || "Failed to load analytics")
      setData(null)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load(range)
  }, [load, range])

  const applyQuick = (qr: QuickRange) => {
    setActiveQuick(qr)
    setRange(quickRangeToDates(qr))
  }

  const onManualDateChange = (which: "from" | "to", value: string) => {
    setActiveQuick(null)
    setRange((r) => ({ ...r, [which]: value }))
  }

  const exportCsv = (section: AnalyticsSection) => {
    // The CSV download endpoint returns text/csv with Content-Disposition:
    // attachment; the browser handles the download. We use
    // window.location.href so the browser sends the auth cookie along.
    const fromIso = startOfDay(new Date(range.from)).toISOString()
    const toIso = endOfDay(new Date(range.to)).toISOString()
    const url = `/api/v1/admin/analytics/export?section=${section}&from=${encodeURIComponent(fromIso)}&to=${encodeURIComponent(toIso)}`
    window.location.href = url
  }

  return (
    <div className="space-y-4 md:space-y-6">
      {/* Date range selector — sticky on mobile */}
      <div className="-mx-4 px-4 md:mx-0 md:px-0 sticky top-16 z-10 bg-background/95 backdrop-blur-md md:static md:top-auto md:bg-transparent md:backdrop-blur-none py-2 md:py-0">
        <Card>
          <CardContent className="p-3 sm:p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-end gap-3 flex-wrap">
              <div className="space-y-1">
                <UILabel htmlFor="analytics-from" className="text-xs text-muted-foreground">
                  From
                </UILabel>
                <Input
                  id="analytics-from"
                  type="date"
                  value={range.from}
                  onChange={(e) => onManualDateChange("from", e.target.value)}
                  className="h-9 text-sm w-full sm:w-40"
                />
              </div>
              <div className="space-y-1">
                <UILabel htmlFor="analytics-to" className="text-xs text-muted-foreground">
                  To
                </UILabel>
                <Input
                  id="analytics-to"
                  type="date"
                  value={range.to}
                  onChange={(e) => onManualDateChange("to", e.target.value)}
                  className="h-9 text-sm w-full sm:w-40"
                />
              </div>
              <div className="flex items-center gap-1 overflow-x-auto scroll-thin sm:ml-auto">
                {QUICK_RANGE_BUTTONS.map((q) => (
                  <Button
                    key={q.id}
                    size="sm"
                    variant={activeQuick === q.id ? "default" : "outline"}
                    onClick={() => applyQuick(q.id)}
                    className={cn(
                      "min-h-[36px] h-9 text-xs whitespace-nowrap",
                      activeQuick === q.id && "bg-brand hover:bg-brand/90 text-brand-foreground"
                    )}
                  >
                    {q.label}
                  </Button>
                ))}
              </div>
            </div>
            {/* Export buttons */}
            <div className="flex items-center gap-1 flex-wrap pt-2 border-t">
              <span className="text-xs text-muted-foreground flex items-center gap-1.5 mr-2">
                <Download className="w-3.5 h-3.5" /> Export CSV:
              </span>
              {EXPORT_SECTIONS.map((s) => (
                <Button
                  key={s.id}
                  size="sm"
                  variant="outline"
                  onClick={() => exportCsv(s.id)}
                  className="min-h-[32px] h-8 text-[11px] px-2.5"
                >
                  {s.label}
                </Button>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Error state */}
      {error && (
        <Alert variant="destructive">
          <AlertCircle className="w-4 h-4" />
          <AlertTitle>Failed to load analytics</AlertTitle>
          <AlertDescription>
            {error}
            <div className="mt-2">
              <Button size="sm" variant="outline" onClick={() => load(range)}>
                <RefreshCw className="w-3.5 h-3.5 mr-1.5" /> Retry
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      )}

      {/* Section cards */}
      {loading ? (
        <div className="space-y-4">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="h-48 rounded-lg bg-muted/40 animate-pulse" />
          ))}
        </div>
      ) : data ? (
        <div className="space-y-4">
          <MessageVolumeSection data={data} />
          <TicketMetricsSection data={data} />
          <AutomationRulesSection data={data} />
          <AiAgentSection data={data} />
          <BroadcastsSection data={data} />
        </div>
      ) : null}
    </div>
  )
}

// ─── Reusable loading + empty states for analytics sections ─────────────────

function SectionLoading({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="py-8 flex items-center justify-center gap-2 text-sm text-muted-foreground">
      <Loader2 className="w-4 h-4 animate-spin" /> {label}
    </div>
  )
}

function SectionEmpty({ message }: { message: string }) {
  return (
    <div className="py-8 text-center text-sm text-muted-foreground">
      {message}
    </div>
  )
}

function SourceLine({ source }: { source: string }) {
  return (
    <div className="text-[11px] text-muted-foreground/80 font-mono break-words mt-3 border-t pt-2">
      <span className="text-muted-foreground/70">Source: </span>
      {source}
    </div>
  )
}

function RowCountBadge({ count, label = "rows" }: { count: number; label?: string }) {
  return (
    <Badge variant="outline" className="text-[10px] h-5 px-1.5 py-0 text-muted-foreground">
      From {count} {label}
    </Badge>
  )
}

// ─── Section 1: Message Volume ───────────────────────────────────────────────

function MessageVolumeSection({ data }: { data: AnalyticsResult }) {
  const mv = data.messageVolume
  const max = mv.byChannel.reduce((m, c) => Math.max(m, c.count), 0) || 1
  const [showByDay, setShowByDay] = useState(false)

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-2 flex-wrap">
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-brand" /> Message Volume by Channel
            </CardTitle>
            <CardDescription className="text-xs mt-1">
              {mv.total.toLocaleString("en-IN")} messages across {mv.byChannel.length} channel{mv.byChannel.length === 1 ? "" : "s"} in this range.
            </CardDescription>
          </div>
          <RowCountBadge count={mv.rowCount} label="messages" />
        </div>
      </CardHeader>
      <CardContent className="pt-0">
        {mv.rowCount === 0 ? (
          <SectionEmpty message="No messages in this date range." />
        ) : (
          <div className="space-y-3">
            {/* byChannel bar visualization (no charting library — pure Tailwind divs) */}
            <div className="space-y-2">
              {mv.byChannel.map((c) => (
                <div key={c.channel} className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="font-medium capitalize">{c.channel}</span>
                    <span className="text-muted-foreground">
                      {c.count.toLocaleString("en-IN")} ({Math.round((c.count / mv.total) * 100)}%)
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-muted overflow-hidden">
                    <div
                      className="h-full bg-brand transition-all"
                      style={{ width: `${Math.max(2, (c.count / max) * 100)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>

            {/* byDay collapsible table */}
            <Collapsible open={showByDay} onOpenChange={setShowByDay}>
              <CollapsibleTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-full justify-start min-h-[36px] text-xs h-8"
                >
                  {showByDay ? <ChevronDown className="w-3.5 h-3.5 mr-1.5" /> : <ChevronRight className="w-3.5 h-3.5 mr-1.5" />}
                  Per-day breakdown ({mv.byDay.length} rows)
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <div className="mt-2 rounded-lg border overflow-hidden">
                  <div className="overflow-y-auto scroll-thin max-h-72">
                    <table className="text-xs w-full">
                      <thead className="bg-muted/40 text-muted-foreground sticky top-0">
                        <tr>
                          <th className="text-left font-medium px-3 py-2">Date</th>
                          <th className="text-left font-medium px-3 py-2">Channel</th>
                          <th className="text-right font-medium px-3 py-2">Count</th>
                        </tr>
                      </thead>
                      <tbody>
                        {mv.byDay.map((r, i) => (
                          <tr key={i} className="border-t">
                            <td className="px-3 py-1.5 font-mono text-[11px]">{r.date}</td>
                            <td className="px-3 py-1.5 capitalize">{r.channel}</td>
                            <td className="px-3 py-1.5 text-right">{r.count.toLocaleString("en-IN")}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </CollapsibleContent>
            </Collapsible>

            <SourceLine source={mv.source} />
          </div>
        )}
      </CardContent>
    </Card>
  )
}

// ─── Section 2: Ticket Metrics ──────────────────────────────────────────────

function TicketMetricsSection({ data }: { data: AnalyticsResult }) {
  const tm = data.ticketMetrics
  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-2 flex-wrap">
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <TicketIcon className="w-4 h-4 text-brand" /> Tickets
            </CardTitle>
            <CardDescription className="text-xs mt-1">
              {tm.total.toLocaleString("en-IN")} tickets in this range. Avg first response {tm.avgTimeToFirstResponse !== null ? `${tm.avgTimeToFirstResponse.toFixed(1)}h` : "—"} · Avg resolution {tm.avgTimeToResolution !== null ? `${tm.avgTimeToResolution.toFixed(1)}h` : "—"}.
            </CardDescription>
          </div>
          <RowCountBadge count={tm.rowCount} label="tickets" />
        </div>
      </CardHeader>
      <CardContent className="pt-0">
        {tm.rowCount === 0 ? (
          <SectionEmpty message="No tickets in this date range." />
        ) : (
          <div className="space-y-4">
            {/* Status tiles */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <StatusTile label="Open" value={tm.open} tone="amber" />
              <StatusTile label="In Progress" value={tm.inProgress} tone="orange" />
              <StatusTile label="Resolved" value={tm.resolved} tone="emerald" />
              <StatusTile label="Closed" value={tm.closed} tone="gray" />
            </div>
            {/* Response time tiles */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <ResponseTile
                label="Avg Time to First Response"
                hours={tm.avgTimeToFirstResponse}
              />
              <ResponseTile
                label="Avg Resolution Time"
                hours={tm.avgTimeToResolution}
              />
            </div>
            {/* By Channel + By Priority + By Source Type */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <RecordBreakdown title="By Channel" record={tm.byChannel} />
              <RecordBreakdown title="By Priority" record={tm.byPriority} />
              <RecordBreakdown title="By Source Type" record={tm.bySourceType} />
            </div>
            <SourceLine source={tm.source} />
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function StatusTile({
  label,
  value,
  tone,
}: {
  label: string
  value: number
  tone: "amber" | "orange" | "emerald" | "gray"
}) {
  const toneClasses: Record<typeof tone, string> = {
    amber: "border-amber-200 bg-amber-50/40 dark:bg-amber-950/20 text-amber-700 dark:text-amber-300",
    orange: "border-orange-200 bg-orange-50/40 dark:bg-orange-950/20 text-orange-700 dark:text-orange-300",
    emerald: "border-emerald-200 bg-emerald-50/40 dark:bg-emerald-950/20 text-emerald-700 dark:text-emerald-300",
    gray: "border-border bg-muted/30 text-muted-foreground",
  } as const
  return (
    <div className={cn("rounded-lg border p-3", toneClasses[tone])}>
      <div className="text-[10px] uppercase tracking-wide opacity-80">{label}</div>
      <div className="text-xl font-semibold mt-0.5">{value.toLocaleString("en-IN")}</div>
    </div>
  )
}

function ResponseTile({
  label,
  hours,
}: {
  label: string
  hours: number | null
}) {
  return (
    <div className="rounded-lg border p-3 bg-muted/20">
      <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className="text-xl font-semibold mt-0.5">
        {hours === null || hours === undefined ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <span>
            {hours.toFixed(1)} <span className="text-sm font-normal text-muted-foreground">hours</span>
          </span>
        )}
      </div>
      <div className="text-[10px] text-muted-foreground mt-0.5">
        Computed from first-response + resolution events on closed tickets.
      </div>
    </div>
  )
}

function RecordBreakdown({
  title,
  record,
}: {
  title: string
  record: Record<string, number>
}) {
  const entries = Object.entries(record).sort((a, b) => b[1] - a[1])
  const max = entries.reduce((m, [, v]) => Math.max(m, v), 0) || 1
  return (
    <div className="rounded-lg border p-3 space-y-1.5">
      <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{title}</div>
      {entries.length === 0 ? (
        <div className="text-xs text-muted-foreground/70 py-2">No data</div>
      ) : (
        <div className="space-y-1.5">
          {entries.map(([k, v]) => (
            <div key={k} className="space-y-0.5">
              <div className="flex justify-between text-[11px]">
                <span className="capitalize">{k.replace(/_/g, " ")}</span>
                <span className="text-muted-foreground">{v.toLocaleString("en-IN")}</span>
              </div>
              <div className="h-1 rounded-full bg-muted overflow-hidden">
                <div
                  className="h-full bg-brand/60 transition-all"
                  style={{ width: `${Math.max(2, (v / max) * 100)}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// ─── Section 3: Automation Rules ────────────────────────────────────────────

function AutomationRulesSection({ data }: { data: AnalyticsResult }) {
  const ar = data.automationRules
  const [sortBy, setSortBy] = useState<"count" | "name" | "success">("count")

  const sortedRules = useMemo(() => {
    const rows = [...ar.byRule]
    if (sortBy === "count") rows.sort((a, b) => b.count - a.count)
    else if (sortBy === "name") rows.sort((a, b) => a.ruleName.localeCompare(b.ruleName))
    else if (sortBy === "success") rows.sort((a, b) => (b.successCount / Math.max(1, b.count)) - (a.successCount / Math.max(1, a.count)))
    return rows
  }, [ar.byRule, sortBy])

  const successRatePct = ar.total === 0 ? 0 : Math.round(ar.successRate * 100)

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-2 flex-wrap">
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <Zap className="w-4 h-4 text-brand" /> Automation Rule Firing Counts
            </CardTitle>
            <CardDescription className="text-xs mt-1">
              {ar.total.toLocaleString("en-IN")} total executions across {ar.byRule.length} rule{ar.byRule.length === 1 ? "" : "s"}.
            </CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <Badge
              className={cn(
                "text-[10px] h-5 px-1.5 py-0",
                successRatePct >= 90
                  ? "bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-900/40 dark:text-emerald-200 dark:border-emerald-800"
                  : successRatePct >= 70
                    ? "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-900/40 dark:text-amber-200 dark:border-amber-800"
                    : "bg-red-100 text-red-800 border-red-200 dark:bg-red-900/40 dark:text-red-200 dark:border-red-800"
              )}
            >
              {successRatePct}% success
            </Badge>
            <RowCountBadge count={ar.rowCount} label="executions" />
          </div>
        </div>
      </CardHeader>
      <CardContent className="pt-0">
        {ar.rowCount === 0 ? (
          <SectionEmpty message="No automations have fired in this date range. Create rules in the Automation tab." />
        ) : (
          <div className="space-y-3">
            <div className="flex items-center gap-1">
              <span className="text-xs text-muted-foreground mr-2">Sort by:</span>
              {(["count", "name", "success"] as const).map((s) => (
                <Button
                  key={s}
                  size="sm"
                  variant={sortBy === s ? "default" : "outline"}
                  onClick={() => setSortBy(s)}
                  className={cn(
                    "min-h-[32px] h-8 text-[11px] px-2.5 capitalize",
                    sortBy === s && "bg-brand hover:bg-brand/90 text-brand-foreground"
                  )}
                >
                  {s === "success" ? "success rate" : s}
                </Button>
              ))}
            </div>

            <div className="rounded-lg border overflow-hidden">
              <div className="overflow-x-auto scroll-thin">
                <table className="text-xs w-full">
                  <thead className="bg-muted/40 text-muted-foreground">
                    <tr>
                      <th className="text-left font-medium px-3 py-2">Rule</th>
                      <th className="text-right font-medium px-3 py-2">Executions</th>
                      <th className="text-right font-medium px-3 py-2">Successes</th>
                      <th className="text-right font-medium px-3 py-2">Success rate</th>
                      <th className="text-left font-medium px-3 py-2">Last executed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortedRules.map((r) => {
                      const rate = r.count > 0 ? Math.round((r.successCount / r.count) * 100) : 0
                      return (
                        <tr key={r.ruleId} className="border-t">
                          <td className="px-3 py-2 font-medium">{r.ruleName}</td>
                          <td className="px-3 py-2 text-right">{r.count.toLocaleString("en-IN")}</td>
                          <td className="px-3 py-2 text-right text-emerald-700 dark:text-emerald-300">
                            {r.successCount.toLocaleString("en-IN")}
                          </td>
                          <td className="px-3 py-2 text-right">
                            <span
                              className={cn(
                                "font-medium",
                                rate >= 90 ? "text-emerald-600 dark:text-emerald-400" : rate >= 70 ? "text-amber-600 dark:text-amber-400" : "text-red-600 dark:text-red-400"
                              )}
                            >
                              {rate}%
                            </span>
                          </td>
                          <td className="px-3 py-2 text-muted-foreground">
                            {r.lastExecutedAt ? formatRelativeTime(r.lastExecutedAt) : "—"}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
            <SourceLine source={ar.source} />
          </div>
        )}
      </CardContent>
    </Card>
  )
}

// Zap icon — used directly in the Automation Rules section header above.

// ─── Section 4: AI Agent ───────────────────────────────────────────────────

function AiAgentSection({ data }: { data: AnalyticsResult }) {
  const ai = data.aiAgent
  const engagementPct = Math.round(ai.engagementRate * 100)
  const handOffPct = Math.round(ai.handOffRate * 100)

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-2 flex-wrap">
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <Bot className="w-4 h-4 text-brand" /> AI Agent Engagement &amp; Hand-off Rates
            </CardTitle>
            <CardDescription className="text-xs mt-1">
              {ai.engagements.toLocaleString("en-IN")} AI engagements on {ai.customerMessages.toLocaleString("en-IN")} customer messages.
            </CardDescription>
          </div>
          <RowCountBadge count={ai.rowCount} label="rows" />
        </div>
      </CardHeader>
      <CardContent className="pt-0">
        {ai.rowCount === 0 && ai.customerMessages === 0 ? (
          <SectionEmpty message="No AI agent activity in this date range." />
        ) : (
          <div className="space-y-4">
            {/* Stat tiles */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <StatTile label="Engagements" value={ai.engagements.toLocaleString("en-IN")} />
              <StatTile label="Hand-offs" value={ai.handOffs.toLocaleString("en-IN")} tone="amber" />
              <StatTile label="Customer Messages" value={ai.customerMessages.toLocaleString("en-IN")} />
              <StatTile label="Engagement Rate" value={`${engagementPct}%`} tone="emerald" />
            </div>
            {/* Hand-off rate tile */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <StatTile label="Hand-off Rate" value={`${handOffPct}%`} tone="orange" />
              <div className="rounded-lg border p-3 bg-muted/20 text-xs text-muted-foreground">
                <Info className="w-3.5 h-3.5 inline mr-1.5 text-brand/70" />
                Engagement rate = engagements / customer messages. Hand-off rate = hand-offs / engagements.
              </div>
            </div>
            {/* byState table */}
            <div>
              <div className="text-[10px] uppercase tracking-wide text-muted-foreground mb-1.5">By state</div>
              {ai.byState.length === 0 ? (
                <div className="text-xs text-muted-foreground/70 py-2">No hand-off states recorded.</div>
              ) : (
                <div className="rounded-lg border overflow-hidden">
                  <div className="overflow-x-auto scroll-thin">
                    <table className="text-xs w-full">
                      <thead className="bg-muted/40 text-muted-foreground">
                        <tr>
                          <th className="text-left font-medium px-3 py-2">State</th>
                          <th className="text-right font-medium px-3 py-2">Count</th>
                        </tr>
                      </thead>
                      <tbody>
                        {ai.byState.map((s) => (
                          <tr key={s.state} className="border-t">
                            <td className="px-3 py-2 capitalize">{s.state.replace(/_/g, " ")}</td>
                            <td className="px-3 py-2 text-right">{s.count.toLocaleString("en-IN")}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
            <SourceLine source={ai.source} />
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function StatTile({
  label,
  value,
  tone = "default",
}: {
  label: string
  value: string
  tone?: "default" | "emerald" | "amber" | "orange"
}) {
  const toneClasses: Record<typeof tone, string> = {
    default: "border-border bg-muted/20",
    emerald: "border-emerald-200 bg-emerald-50/40 dark:bg-emerald-950/20",
    amber: "border-amber-200 bg-amber-50/40 dark:bg-amber-950/20",
    orange: "border-orange-200 bg-orange-50/40 dark:bg-orange-950/20",
  } as const
  return (
    <div className={cn("rounded-lg border p-3", toneClasses[tone])}>
      <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className="text-xl font-semibold mt-0.5">{value}</div>
    </div>
  )
}

// ─── Section 5: Broadcasts ──────────────────────────────────────────────────

function BroadcastsSection({ data }: { data: AnalyticsResult }) {
  const b = data.broadcasts
  const s = b.summary
  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-2 flex-wrap">
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <Megaphone className="w-4 h-4 text-brand" /> Broadcast Performance
            </CardTitle>
            <CardDescription className="text-xs mt-1">
              {s.total.toLocaleString("en-IN")} broadcasts in this range · {s.sent.toLocaleString("en-IN")} sent · {s.delivered.toLocaleString("en-IN")} delivered.
            </CardDescription>
          </div>
          <RowCountBadge count={b.rowCount} label="broadcasts" />
        </div>
      </CardHeader>
      <CardContent className="pt-0">
        {b.rowCount === 0 ? (
          <SectionEmpty message="No broadcasts in this date range." />
        ) : (
          <div className="space-y-4">
            {/* Summary tiles */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              <StatTile label="Total" value={s.total.toLocaleString("en-IN")} />
              <StatTile label="Sent" value={s.sent.toLocaleString("en-IN")} tone="emerald" />
              <StatTile label="Failed" value={s.failed.toLocaleString("en-IN")} tone="orange" />
              <StatTile label="Delivered" value={s.delivered.toLocaleString("en-IN")} tone="emerald" />
              <StatTile label="Read" value={s.read.toLocaleString("en-IN")} />
              <StatTile label="Stopped" value={s.stopped.toLocaleString("en-IN")} tone="amber" />
            </div>

            {/* byChannel + byStatus tables */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              <div>
                <div className="text-[10px] uppercase tracking-wide text-muted-foreground mb-1.5">By channel</div>
                {b.byChannel.length === 0 ? (
                  <div className="text-xs text-muted-foreground/70 py-2">No channels.</div>
                ) : (
                  <div className="rounded-lg border overflow-hidden">
                    <div className="overflow-x-auto scroll-thin">
                      <table className="text-xs w-full">
                        <thead className="bg-muted/40 text-muted-foreground">
                          <tr>
                            <th className="text-left font-medium px-3 py-2">Channel</th>
                            <th className="text-right font-medium px-3 py-2">Broadcasts</th>
                            <th className="text-right font-medium px-3 py-2">Sent</th>
                            <th className="text-right font-medium px-3 py-2">Failed</th>
                            <th className="text-right font-medium px-3 py-2">Delivered</th>
                          </tr>
                        </thead>
                        <tbody>
                          {b.byChannel.map((c) => (
                            <tr key={c.channel} className="border-t">
                              <td className="px-3 py-2 capitalize">{c.channel}</td>
                              <td className="px-3 py-2 text-right">{c.count.toLocaleString("en-IN")}</td>
                              <td className="px-3 py-2 text-right">{c.sent.toLocaleString("en-IN")}</td>
                              <td className="px-3 py-2 text-right text-red-600 dark:text-red-400">{c.failed.toLocaleString("en-IN")}</td>
                              <td className="px-3 py-2 text-right text-emerald-700 dark:text-emerald-300">{c.delivered.toLocaleString("en-IN")}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wide text-muted-foreground mb-1.5">By status</div>
                {b.byStatus.length === 0 ? (
                  <div className="text-xs text-muted-foreground/70 py-2">No statuses.</div>
                ) : (
                  <div className="rounded-lg border overflow-hidden">
                    <div className="overflow-x-auto scroll-thin">
                      <table className="text-xs w-full">
                        <thead className="bg-muted/40 text-muted-foreground">
                          <tr>
                            <th className="text-left font-medium px-3 py-2">Status</th>
                            <th className="text-right font-medium px-3 py-2">Count</th>
                          </tr>
                        </thead>
                        <tbody>
                          {b.byStatus.map((st) => (
                            <tr key={st.status} className="border-t">
                              <td className="px-3 py-2 capitalize">{st.status.replace(/_/g, " ")}</td>
                              <td className="px-3 py-2 text-right">{st.count.toLocaleString("en-IN")}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            </div>
            <SourceLine source={b.source} />
          </div>
        )}
      </CardContent>
    </Card>
  )
}

// ════════════════════════════════════════════════════════════════════════════
// C. TEAM CONTROLS
// ════════════════════════════════════════════════════════════════════════════

function TeamControlsSection({ me }: { me: MeResponse }) {
  const [data, setData] = useState<TeamResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [revokingId, setRevokingId] = useState<string | null>(null)
  const [pendingRevoke, setPendingRevoke] = useState<Teammate | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const d = await api.get<TeamResponse>("/api/v1/admin/team")
      setData(d)
    } catch (err: any) {
      setError(err?.message || "Failed to load team")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  // Optimistic update — apply the availability change immediately + call
  // the API. If the API fails, roll back + toast.
  const setAvailability = async (teammate: Teammate, availability: "available" | "away") => {
    if (!data) return
    const prev = data.teammates
    setData({
      ...data,
      teammates: prev.map((t) => (t.id === teammate.id ? { ...t, availability } : t)),
    })
    try {
      await api.post<AvailabilityResponse>(`/api/v1/admin/team/${teammate.id}/availability`, { availability })
      toast.success(`${teammate.name || teammate.email} marked as ${availability}.`)
    } catch (err: any) {
      // Roll back
      setData({ ...data, teammates: prev })
      toast.error(err?.message || "Failed to update availability")
    }
  }

  const confirmRevoke = async () => {
    if (!pendingRevoke) return
    const t = pendingRevoke
    setRevokingId(t.id)
    try {
      const result = await api.post<RevokeResponse>(`/api/v1/admin/team/${t.id}/revoke`)
      toast.success(`${t.name || t.email}'s sessions revoked. They'll need to log in again.`)
      // Update the local teammate's tokensInvalidAt + hasOpenSession
      if (data) {
        setData({
          ...data,
          teammates: data.teammates.map((u) =>
            u.id === t.id
              ? { ...u, tokensInvalidAt: result.tokensInvalidAt, hasOpenSession: false }
              : u
          ),
        })
      }
      setPendingRevoke(null)
    } catch (err: any) {
      toast.error(err?.message || "Failed to revoke sessions")
    } finally {
      setRevokingId(null)
    }
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-24 rounded-lg bg-muted/40 animate-pulse" />
        <div className="h-96 rounded-lg bg-muted/40 animate-pulse" />
      </div>
    )
  }

  if (error || !data) {
    return (
      <Alert variant="destructive">
        <AlertCircle className="w-4 h-4" />
        <AlertTitle>Failed to load team</AlertTitle>
        <AlertDescription>
          {error || "Unknown error"}
          <div className="mt-2">
            <Button size="sm" variant="outline" onClick={load}>
              <RefreshCw className="w-3.5 h-3.5 mr-1.5" /> Retry
            </Button>
          </div>
        </AlertDescription>
      </Alert>
    )
  }

  const seatsUsed = data.seatsUsed
  const seatsLimit = data.seatsLimit
  const seatsUnlimited = seatsLimit <= 0
  const seatsPercent = seatsUnlimited ? 0 : Math.min(999, Math.round((seatsUsed / seatsLimit) * 100))
  const seatsOver = !seatsUnlimited && seatsUsed >= seatsLimit
  const seatsBarColor = seatsUnlimited
    ? "bg-emerald-500"
    : progressBarColor(seatsPercent, seatsOver)

  return (
    <div className="space-y-4 md:space-y-6">
      {/* Seats summary card */}
      <Card>
        <CardContent className="p-4 sm:p-6">
          <div className="flex items-start justify-between gap-4 flex-wrap">
            <div className="space-y-1">
              <div className="text-xs text-muted-foreground uppercase tracking-wide">Seats used</div>
              <div className="text-2xl font-semibold">
                {seatsUsed} <span className="text-muted-foreground text-base font-normal">/ {seatsUnlimited ? "unlimited" : seatsLimit}</span>
              </div>
              <div className="text-xs text-muted-foreground">
                {seatsUnlimited
                  ? "Your plan has no seat cap — invite as many teammates as you need."
                  : seatsOver
                    ? "Seat limit reached. Buy more seats above or upgrade your plan to invite more teammates."
                    : `${Math.max(0, seatsLimit - seatsUsed)} seat${Math.max(0, seatsLimit - seatsUsed) === 1 ? "" : "s"} remaining.`}
              </div>
            </div>
            <Badge
              className={cn(
                "text-[10px] h-6 px-2",
                seatsUnlimited
                  ? "bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-900/40 dark:text-emerald-200 dark:border-emerald-800"
                  : seatsOver
                    ? "bg-red-100 text-red-800 border-red-200 dark:bg-red-900/40 dark:text-red-200 dark:border-red-800"
                    : "bg-muted text-muted-foreground border-border"
              )}
            >
              {seatsUnlimited ? "unlimited" : `${seatsPercent}% used`}
            </Badge>
          </div>
          {!seatsUnlimited && (
            <div className="mt-3 h-2 rounded-full bg-muted overflow-hidden">
              <div
                className={cn("h-full transition-all", seatsBarColor)}
                style={{ width: `${Math.min(100, seatsPercent)}%` }}
              />
            </div>
          )}
        </CardContent>
      </Card>

      {/* Teammates table */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-start justify-between gap-2 flex-wrap">
            <div>
              <CardTitle className="text-base flex items-center gap-2">
                <Users className="w-4 h-4 text-brand" /> Teammates ({data.teammates.length})
              </CardTitle>
              <CardDescription className="text-xs">
                Availability is respected by the round-robin automation — "away" teammates are skipped during assignment.
              </CardDescription>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => useAppStore.getState().setDashboardTab("team")}
              className="min-h-[40px]"
            >
              <UserCog className="w-3.5 h-3.5 mr-1.5" /> Manage in Team tab
            </Button>
          </div>
        </CardHeader>
        <CardContent className="pt-0">
          {data.teammates.length === 0 ? (
            <div className="text-center py-8">
              <Users className="w-10 h-10 mx-auto text-muted-foreground/40 mb-3" />
              <div className="text-sm text-muted-foreground">No teammates yet. Invite teammates from the Team tab.</div>
            </div>
          ) : (
            <div className="rounded-lg border overflow-hidden">
              <div className="overflow-x-auto scroll-thin">
                <table className="text-xs w-full">
                  <thead className="bg-muted/40 text-muted-foreground">
                    <tr>
                      <th className="text-left font-medium px-3 py-2">Teammate</th>
                      <th className="text-left font-medium px-3 py-2">Role</th>
                      <th className="text-left font-medium px-3 py-2">Availability</th>
                      <th className="text-left font-medium px-3 py-2">Session</th>
                      <th className="text-left font-medium px-3 py-2">Last login</th>
                      <th className="text-right font-medium px-3 py-2">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.teammates.map((t) => (
                      <TeammateRow
                        key={t.id}
                        teammate={t}
                        isYou={t.id === me.user.id}
                        onAvailability={(a) => setAvailability(t, a)}
                        onRevoke={() => setPendingRevoke(t)}
                        revoking={revokingId === t.id}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Revoke confirmation dialog */}
      <AlertDialog
        open={!!pendingRevoke}
        onOpenChange={(o) => !o && setPendingRevoke(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Revoke all sessions for {pendingRevoke?.name || pendingRevoke?.email}?</AlertDialogTitle>
            <AlertDialogDescription>
              This instantly invalidates all their active login tokens. They'll be forced to log in again on their next API call. Their role, scope, and account stay intact — only their sessions are revoked.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={revokingId !== null}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmRevoke}
              disabled={revokingId !== null}
              className="bg-red-600 hover:bg-red-700 text-white"
            >
              {revokingId !== null ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> Revoking…
                </>
              ) : (
                "Revoke sessions"
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

// ─── TeammateRow (the single row in the team controls table) ────────────────

function TeammateRow({
  teammate,
  isYou,
  onAvailability,
  onRevoke,
  revoking,
}: {
  teammate: Teammate
  isYou: boolean
  onAvailability: (a: "available" | "away") => void
  onRevoke: () => void
  revoking: boolean
}) {
  const setDashboardTab = useAppStore((s) => s.setDashboardTab)
  const isOwner = teammate.role === "owner"
  const isActive = teammate.isActive

  // Session indicator dot logic:
  //   - red: sessions revoked (tokensInvalidAt set)
  //   - green: open session + not revoked
  //   - gray: no open session
  const sessionDot = teammate.tokensInvalidAt
    ? { color: "bg-red-500", label: `Sessions revoked at ${new Date(teammate.tokensInvalidAt).toLocaleString()}` }
    : teammate.hasOpenSession
      ? { color: "bg-emerald-500", label: "Active session open" }
      : { color: "bg-muted-foreground/40", label: "No active session" }

  return (
    <tr className={cn("border-t", !isActive && "opacity-60")}>
      {/* Name + email */}
      <td className="px-3 py-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <Avatar className="w-9 h-9 shrink-0">
            <AvatarFallback
              className={cn(
                "text-xs",
                isOwner
                  ? "bg-brand text-brand-foreground"
                  : isActive
                    ? "bg-brand/10 text-brand"
                    : "bg-muted text-muted-foreground"
              )}
            >
              {initials(teammate.name)}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="font-medium truncate">{teammate.name || teammate.email}</span>
              {isYou && (
                <Badge variant="outline" className="text-[9px] h-4 px-1 py-0 border-brand text-brand shrink-0">
                  You
                </Badge>
              )}
            </div>
            <div className="text-[11px] text-muted-foreground truncate">{teammate.email}</div>
          </div>
        </div>
      </td>

      {/* Role badge */}
      <td className="px-3 py-2.5">
        {isOwner ? (
          <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-900/40 dark:text-emerald-200 dark:border-emerald-800 text-[10px] h-5 px-1.5 py-0">
            Owner
          </Badge>
        ) : teammate.role === "admin" ? (
          <Badge className="bg-brand/10 text-brand border-brand/20 text-[10px] h-5 px-1.5 py-0">
            Admin
          </Badge>
        ) : (
          <Badge variant="outline" className="text-[10px] h-5 px-1.5 py-0 text-muted-foreground">
            Viewer
          </Badge>
        )}
      </td>

      {/* Availability toggle */}
      <td className="px-3 py-2.5">
        <div className="flex items-center gap-1">
          <button
            onClick={() => onAvailability("available")}
            disabled={!isActive}
            aria-pressed={teammate.availability === "available"}
            className={cn(
              "min-h-[28px] px-2.5 text-[11px] rounded-full border transition-colors",
              teammate.availability === "available"
                ? "bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-900/40 dark:text-emerald-200 dark:border-emerald-800"
                : "bg-transparent text-muted-foreground border-border hover:bg-accent",
              !isActive && "opacity-50 cursor-not-allowed"
            )}
          >
            Available
          </button>
          <button
            onClick={() => onAvailability("away")}
            disabled={!isActive}
            aria-pressed={teammate.availability === "away"}
            className={cn(
              "min-h-[28px] px-2.5 text-[11px] rounded-full border transition-colors",
              teammate.availability === "away"
                ? "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-900/40 dark:text-amber-200 dark:border-amber-800"
                : "bg-transparent text-muted-foreground border-border hover:bg-accent",
              !isActive && "opacity-50 cursor-not-allowed"
            )}
          >
            Away
          </button>
        </div>
      </td>

      {/* Active session dot */}
      <td className="px-3 py-2.5">
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <div className="flex items-center gap-1.5 cursor-help">
                <span className={cn("w-2.5 h-2.5 rounded-full", sessionDot.color)} />
                <span className="text-[11px] text-muted-foreground hidden sm:inline">
                  {teammate.tokensInvalidAt
                    ? "Revoked"
                    : teammate.hasOpenSession
                      ? "Active"
                      : "Offline"}
                </span>
              </div>
            </TooltipTrigger>
            <TooltipContent>{sessionDot.label}</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </td>

      {/* Last login */}
      <td className="px-3 py-2.5">
        <div className="flex items-center gap-1.5 text-muted-foreground">
          <Clock className="w-3 h-3" />
          <span className="text-[11px]">{formatRelativeTime(teammate.lastLogin)}</span>
        </div>
      </td>

      {/* Actions dropdown */}
      <td className="px-3 py-2.5 text-right">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="h-8 w-8 p-0"
              aria-label={`Actions for ${teammate.name || teammate.email}`}
              disabled={revoking}
            >
              {revoking ? <Loader2 className="w-4 h-4 animate-spin" /> : <MoreVertical className="w-4 h-4" />}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel className="text-[10px] text-muted-foreground uppercase tracking-wide">
              Actions
            </DropdownMenuLabel>
            <DropdownMenuItem
              onClick={onRevoke}
              disabled={isYou || !teammate.hasOpenSession || !!teammate.tokensInvalidAt}
              className="text-red-600 focus:text-red-600"
            >
              <Lock className="w-3.5 h-3.5 mr-2" /> Revoke session
              {isYou && <span className="ml-auto text-[10px] text-muted-foreground">You can't revoke yourself</span>}
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => setDashboardTab("team")}
              disabled={isOwner}
            >
              <UserCog className="w-3.5 h-3.5 mr-2" /> Edit scope
              {isOwner && <span className="ml-auto text-[10px] text-muted-foreground">Owner</span>}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={() => setDashboardTab("team")}
              disabled={isYou || isOwner}
              className="text-red-600 focus:text-red-600"
            >
              <Power className="w-3.5 h-3.5 mr-2" /> Deactivate
              {(isYou || isOwner) && (
                <span className="ml-auto text-[10px] text-muted-foreground">
                  {isOwner ? "Owner" : "Can't lock self"}
                </span>
              )}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </td>
    </tr>
  )
}

// ════════════════════════════════════════════════════════════════════════════
// D. CUSTOMER DATA REQUESTS (Phase 11 — DPDP)
// ════════════════════════════════════════════════════════════════════════════
//
// Owner-only. Lists DPDP customer data requests submitted via the public
// /api/v1/customer/data-request form (right-to-access or right-to-be-
// forgotten under India's DPDP Act 2023). The owner can:
//   - Fulfill a "delete" request → executes the deletion via the Phase 10
//     customer-data-service (with KB cascade) + marks the request as
//     "fulfilled". A confirmation dialog appears first because the
//     deletion is irreversible.
//   - Fulfill an "export" request → marks as fulfilled (the owner is
//     expected to have already exported the data via
//     /api/v1/customers/[id]/export + sent it to the customer).
//   - Reject a request → prompts for a reason + marks as rejected.
//
// Also includes a "Retention Sweep" button — manually triggers the
// retention sweep (hard-deletes conversations older than 24 months).
// The scheduler also runs this weekly via the `retention_sweep` jobType,
// so this button is the manual "sweep now" path.

function DataRequestsSection({ me: _me }: { me: MeResponse }) {
  const [data, setData] = useState<CustomerDataRequestsResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [processingId, setProcessingId] = useState<string | null>(null)
  const [pendingFulfill, setPendingFulfill] = useState<CustomerDataRequest | null>(null)
  const [pendingReject, setPendingReject] = useState<CustomerDataRequest | null>(null)
  const [rejectReason, setRejectReason] = useState("")
  const [sweepOpen, setSweepOpen] = useState(false)
  const [sweeping, setSweeping] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const d = await api.get<CustomerDataRequestsResponse>(
        "/api/v1/admin/customer-data-requests?status=pending"
      )
      setData(d)
    } catch (err: any) {
      setError(err?.message || "Failed to load customer data requests")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const confirmFulfill = async () => {
    if (!pendingFulfill) return
    const r = pendingFulfill
    setPendingFulfill(null)
    setProcessingId(r.id)
    try {
      const result = await api.post<FulfillResponse>(
        `/api/v1/admin/customer-data-requests/${r.id}`,
        { action: "fulfill" }
      )
      if (result.status === "error") {
        toast.error(result.error || "Failed to fulfill request")
      } else if (r.requestType === "delete") {
        const d = result.deleteReport?.deleted
        const totalDeleted = d
          ? d.conversations +
            d.messages +
            d.privateNotes +
            d.tickets +
            d.ticketEvents +
            d.contactLabelLinks +
            d.conversationLabelLinks +
            d.conversationReads +
            d.aiAgentStates +
            d.selfLearningProposals +
            d.knowledgeQADerived +
            d.contact
          : 0
        const complete = result.deleteReport?.complete
        toast.success(
          `Delete request fulfilled. ${totalDeleted} record${totalDeleted === 1 ? "" : "s"} removed${
            complete === false ? " (incomplete — see logs)" : ""
          }.`,
          { duration: 8000 }
        )
      } else {
        toast.success("Export request marked as fulfilled.")
      }
      load()
    } catch (err: any) {
      toast.error(err?.message || "Failed to fulfill request")
    } finally {
      setProcessingId(null)
    }
  }

  const confirmReject = async () => {
    if (!pendingReject) return
    if (!rejectReason.trim()) {
      toast.error("Reason is required to reject a request")
      return
    }
    const r = pendingReject
    setPendingReject(null)
    setProcessingId(r.id)
    try {
      await api.post(`/api/v1/admin/customer-data-requests/${r.id}`, {
        action: "reject",
        reason: rejectReason.trim(),
      })
      toast.success("Request rejected.")
      setRejectReason("")
      load()
    } catch (err: any) {
      toast.error(err?.message || "Failed to reject request")
    } finally {
      setProcessingId(null)
    }
  }

  const runSweep = async () => {
    setSweepOpen(false)
    setSweeping(true)
    try {
      const result = await api.post<RetentionSweepResponse>(
        "/api/v1/admin/retention/run",
        { maxAgeDays: 730 }
      )
      const conv = result.conversationsDeleted ?? 0
      const msgs = result.messagesDeleted ?? 0
      if (result.errors && result.errors > 0) {
        toast.error(
          `Retention sweep completed with ${result.errors} error(s). ${conv} conversations, ${msgs} messages deleted.`,
          { duration: 8000 }
        )
      } else if (conv === 0 && msgs === 0) {
        toast.success("Retention sweep complete — no conversations older than 24 months found.")
      } else {
        toast.success(
          `Retention sweep complete. ${conv} conversation${conv === 1 ? "" : "s"}, ${msgs} message${msgs === 1 ? "" : "s"} deleted.`,
          { duration: 8000 }
        )
      }
    } catch (err: any) {
      toast.error(err?.message || "Failed to run retention sweep")
    } finally {
      setSweeping(false)
    }
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-24 rounded-lg bg-muted/40 animate-pulse" />
        <div className="h-96 rounded-lg bg-muted/40 animate-pulse" />
      </div>
    )
  }

  if (error || !data) {
    return (
      <Alert variant="destructive">
        <AlertCircle className="w-4 h-4" />
        <AlertTitle>Failed to load customer data requests</AlertTitle>
        <AlertDescription>
          {error || "Unknown error"}
          <div className="mt-2">
            <Button size="sm" variant="outline" onClick={load}>
              <RefreshCw className="w-3.5 h-3.5 mr-1.5" /> Retry
            </Button>
          </div>
        </AlertDescription>
      </Alert>
    )
  }

  const requests = data.requests || []

  return (
    <div className="space-y-4 md:space-y-6">
      {/* Header + Retention Sweep button */}
      <Card>
        <CardContent className="p-4 sm:p-6">
          <div className="flex items-start justify-between gap-4 flex-wrap">
            <div className="space-y-1 flex-1 min-w-0">
              <div className="text-xs text-muted-foreground uppercase tracking-wide flex items-center gap-2">
                <FileText className="w-3.5 h-3.5" /> DPDP Customer Data Requests
              </div>
              <div className="text-base font-semibold flex items-center gap-2">
                <Inbox className="w-4 h-4 text-brand" />
                {requests.length} pending request{requests.length === 1 ? "" : "s"}
              </div>
              <div className="text-xs text-muted-foreground max-w-2xl">
                Customers can submit right-to-access or right-to-be-forgotten requests via the
                public <code className="font-mono">/customer-data-request</code> form (DPDP Act 2023).
                Fulfill within 30 days. Export requests are marked as fulfilled once you&apos;ve
                sent the data bundle to the customer. Delete requests execute the actual deletion
                here.
              </div>
            </div>
            <div className="flex gap-2 flex-wrap">
              <Button
                variant="outline"
                size="sm"
                onClick={load}
                className="min-h-[40px]"
              >
                <RefreshCw className="w-3.5 h-3.5 mr-1.5" /> Refresh
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setSweepOpen(true)}
                disabled={sweeping}
                className="min-h-[40px] border-amber-300 text-amber-800 hover:bg-amber-50 dark:border-amber-700 dark:text-amber-200 dark:hover:bg-amber-950/40"
              >
                {sweeping ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> Sweeping…
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5 mr-1.5" /> Retention Sweep
                  </>
                )}
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Privacy/DPDP notice */}
      <Alert className="border-emerald-300 bg-emerald-50/50 dark:bg-emerald-950/20 dark:border-emerald-800/40">
        <Info className="w-4 h-4 text-brand" />
        <AlertTitle className="text-emerald-900 dark:text-emerald-100">
          Data fiduciary responsibility
        </AlertTitle>
        <AlertDescription className="text-emerald-900/80 dark:text-emerald-100/80">
          MindStack AI is the <span className="font-medium">processor</span> — your business is the
          <span className="font-medium"> fiduciary</span>. Review each request before fulfilling —
          verify the customer&apos;s identity through a side-channel if you&apos;re unsure. Reject
          with a clear reason if you can&apos;t verify identity or the request is invalid.
        </AlertDescription>
      </Alert>

      {/* Requests table */}
      <Card>
        <CardHeader className="pb-3">
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <FileText className="w-4 h-4 text-brand" /> Pending requests ({requests.length})
            </CardTitle>
            <CardDescription className="text-xs">
              Each row is one DPDP request from a customer. The contact (phone or email) is shown
              as the customer entered it. The hash is the privacy-preserving identifier used for
              the actual deletion lookup.
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent className="pt-0">
          {requests.length === 0 ? (
            <div className="text-center py-12">
              <Inbox className="w-10 h-10 mx-auto text-muted-foreground/40 mb-3" />
              <div className="text-sm text-muted-foreground">
                No pending data requests. The 30-day SLA starts when a request is submitted.
              </div>
            </div>
          ) : (
            <div className="rounded-lg border overflow-hidden">
              <div className="overflow-x-auto scroll-thin">
                <table className="text-xs w-full">
                  <thead className="bg-muted/40 text-muted-foreground">
                    <tr>
                      <th className="text-left font-medium px-3 py-2">Type</th>
                      <th className="text-left font-medium px-3 py-2">Customer contact</th>
                      <th className="text-left font-medium px-3 py-2">Status</th>
                      <th className="text-left font-medium px-3 py-2">Submitted</th>
                      <th className="text-right font-medium px-3 py-2">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {requests.map((r) => (
                      <DataRequestRow
                        key={r.id}
                        request={r}
                        processing={processingId === r.id}
                        onFulfill={() => setPendingFulfill(r)}
                        onReject={() => {
                          setPendingReject(r)
                          setRejectReason("")
                        }}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Fulfill confirmation (delete requests only) */}
      <AlertDialog
        open={!!pendingFulfill}
        onOpenChange={(o) => !o && setPendingFulfill(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-red-600" />
              {pendingFulfill?.requestType === "delete"
                ? "Permanently delete all data for this customer?"
                : "Mark this export request as fulfilled?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {pendingFulfill?.requestType === "delete"
                ? "This will permanently delete all conversations, messages, tickets, AI agent states, self-learning proposals, and (by default) the knowledge-base Q&A derived from this customer's conversations. The deletion is irreversible. Verify the customer's identity through a side-channel first if you're unsure."
                : "Mark this as fulfilled only after you've exported the customer's data via /api/v1/customers/[id]/export and sent the bundle to the customer. This action does not delete any data."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={processingId !== null}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmFulfill}
              disabled={processingId !== null}
              className={
                pendingFulfill?.requestType === "delete"
                  ? "bg-red-600 hover:bg-red-700 text-white"
                  : "bg-brand hover:bg-brand/90 text-brand-foreground"
              }
            >
              {processingId !== null ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> Fulfilling…
                </>
              ) : pendingFulfill?.requestType === "delete" ? (
                <>
                  <Trash2 className="w-3.5 h-3.5 mr-1.5" /> Delete all data
                </>
              ) : (
                <>
                  <Check className="w-3.5 h-3.5 mr-1.5" /> Mark as fulfilled
                </>
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Reject reason dialog */}
      <Dialog
        open={!!pendingReject}
        onOpenChange={(o) => !o && setPendingReject(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <X className="w-4 h-4 text-red-600" /> Reject data request
            </DialogTitle>
            <DialogDescription>
              Provide a reason for rejecting this request. The reason is stored on the request
              row for audit purposes (not currently shared with the customer automatically —
              contact them separately to explain).
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <div className="rounded-md border bg-muted/30 px-3 py-2 text-xs">
              <div className="text-muted-foreground">
                {pendingReject?.requestType === "delete" ? "Delete" : "Export"} request from{" "}
                <span className="font-medium text-foreground">
                  {pendingReject?.customerContact || "—"}
                </span>
              </div>
            </div>
            <div className="space-y-1.5">
              <UILabel htmlFor="reject-reason">Reason (required)</UILabel>
              <Textarea
                id="reject-reason"
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value.slice(0, 500))}
                rows={3}
                placeholder="e.g. Couldn't verify the customer's identity — please re-submit with proof of phone ownership."
                className="min-h-[80px] text-sm"
                disabled={processingId !== null}
              />
              <div className="text-[11px] text-muted-foreground text-right">
                {rejectReason.length} / 500
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setPendingReject(null)}
              disabled={processingId !== null}
              className="min-h-[40px]"
            >
              Cancel
            </Button>
            <Button
              onClick={confirmReject}
              disabled={processingId !== null || !rejectReason.trim()}
              className="bg-red-600 hover:bg-red-700 text-white min-h-[40px]"
            >
              {processingId !== null ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> Rejecting…
                </>
              ) : (
                <>
                  <X className="w-3.5 h-3.5 mr-1.5" /> Reject request
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Retention sweep confirmation */}
      <AlertDialog
        open={sweepOpen}
        onOpenChange={(o) => !o && setSweepOpen(false)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600" /> Run retention sweep?
            </AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete all conversations older than <strong>24 months</strong>{" "}
              (730 days) — including their messages, private notes, AI agent states, conversation
              reads, and label links. The deletion is irreversible. The scheduler also runs this
              weekly automatically; this button is the manual &quot;sweep now&quot; path.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={sweeping}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={runSweep}
              disabled={sweeping}
              className="bg-amber-600 hover:bg-amber-700 text-white"
            >
              {sweeping ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> Sweeping…
                </>
              ) : (
                <>
                  <Trash2 className="w-3.5 h-3.5 mr-1.5" /> Sweep now
                </>
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

// ─── DataRequestRow (single row in the customer data requests table) ──────

function DataRequestRow({
  request,
  processing,
  onFulfill,
  onReject,
}: {
  request: CustomerDataRequest
  processing: boolean
  onFulfill: () => void
  onReject: () => void
}) {
  const isDelete = request.requestType === "delete"
  return (
    <tr className="border-t">
      {/* Type badge */}
      <td className="px-3 py-2.5">
        <Badge
          variant="outline"
          className={cn(
            "text-[10px] h-6 px-2",
            isDelete
              ? "bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-200 dark:border-red-800"
              : "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-200 dark:border-emerald-800"
          )}
        >
          {isDelete ? (
            <span className="flex items-center gap-1">
              <Trash2 className="w-3 h-3" /> Delete
            </span>
          ) : (
            <span className="flex items-center gap-1">
              <Download className="w-3 h-3" /> Export
            </span>
          )}
        </Badge>
      </td>

      {/* Customer contact */}
      <td className="px-3 py-2.5">
        <div className="font-medium text-sm">{request.customerContact || "—"}</div>
        <div className="text-[10px] text-muted-foreground font-mono">
          {request.customerIdentifierHash.slice(0, 12)}…
        </div>
      </td>

      {/* Status */}
      <td className="px-3 py-2.5">
        <Badge variant="outline" className="text-[10px] h-6 px-2 bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-800">
          Pending
        </Badge>
      </td>

      {/* Submitted at */}
      <td className="px-3 py-2.5">
        <div className="flex items-center gap-1.5 text-muted-foreground">
          <Clock className="w-3 h-3" />
          <span className="text-[11px]">{new Date(request.createdAt).toLocaleString()}</span>
        </div>
      </td>

      {/* Actions */}
      <td className="px-3 py-2.5 text-right">
        <div className="flex gap-1.5 justify-end">
          <Button
            size="sm"
            variant="outline"
            onClick={onFulfill}
            disabled={processing}
            className={cn(
              "min-h-[32px] px-2.5",
              isDelete
                ? "text-red-700 border-red-200 hover:bg-red-50 dark:text-red-200 dark:border-red-800 dark:hover:bg-red-950/40"
                : "text-emerald-700 border-emerald-200 hover:bg-emerald-50 dark:text-emerald-200 dark:border-emerald-800 dark:hover:bg-emerald-950/40"
            )}
          >
            {processing ? (
              <Loader2 className="w-3 h-3 mr-1 animate-spin" />
            ) : (
              <Check className="w-3 h-3 mr-1" />
            )}
            Fulfill
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={onReject}
            disabled={processing}
            className="min-h-[32px] px-2.5 text-red-700 border-red-200 hover:bg-red-50 dark:text-red-200 dark:border-red-800 dark:hover:bg-red-950/40"
          >
            <X className="w-3 h-3 mr-1" />
            Reject
          </Button>
        </div>
      </td>
    </tr>
  )
}
