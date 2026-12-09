"use client"

// ════════════════════════════════════════════════════════════════════════════
// PHASE 3 — AUTOMATION RULES ENGINE — Frontend
//
// Single-tab dashboard component with three operational surfaces:
//   A. Rules List — card grid of all AutomationRule rows for the tenant.
//      Each card shows the family icon, name, plain-English summary, status
//      toggle (enabled/disabled), execution count + last-fired timestamp,
//      and edit / delete / view-log actions.
//   B. Rule Builder (manual form) — a dialog with a guided, contextual form:
//      family → triggerType → triggerConfig → conditions (optional) →
//      actions (≥1 required) → priority → save. Trigger + condition + action
//      inputs are dynamic per the backend's evaluateRules/evaluateCondition/
//      executeAction contracts. POST on create, PATCH on edit.
//   C. Rule-Building Assistant (conversational) — a chat-style dialog. The
//      owner types in plain English; we POST { text, conversationHistory } to
//      /api/v1/automation/assistant. If the response has needsMoreInfo we
//      show the question and keep the input open. If the response has a
//      `rule`, we show a "✅ Rule created: <name>" message + immediately
//      refresh the rules list so the owner sees the rule persisted (we never
//      just trust the chat transcript).
//   D. Execution Log — a dialog with a filterable table of
//      AutomationRuleExecution rows (per-rule or all-rules). Columns:
//      timestamp, rule name, trigger type, action type, success/failure,
//      error message. Filterable by date range + success/failure.
//
// Backend already built (Phase 3) — DO NOT modify these:
//   - src/lib/automation-engine.ts (evaluateRules, evaluateCondition,
//     executeAction, generateRuleSummary, normalizeText, isWithinBusinessHours)
//   - src/lib/rule-assistant-service.ts (buildRuleFromText)
//   - API routes:
//       /api/v1/automation/rules             GET / POST
//       /api/v1/automation/rules/[id]         GET / PATCH / DELETE
//       /api/v1/automation/rules/[id]/toggle  POST
//       /api/v1/automation/rules/[id]/log     GET
//       /api/v1/automation/log               GET
//       /api/v1/automation/assistant          POST
//
// Self-audit checks enforced below:
//   - Assistant-created rules trigger a real rules-list refresh (see
//     onAssistantRuleCreated → load()), not just a chat-message append.
//   - Keyword inputs show a "matching is case-insensitive + punctuation-
//     tolerant" hint (matches normalizeText in the engine).
//   - Business-hours UI uses me.chatbot.businessHoursStart/End from the
//     tenant's chatbot config — NOT a hardcoded example. The hours are
//     surfaced in the trigger-config header + in the time_of_day condition.
//   - All 6 families are independently creatable/editable/toggleable/
//     deletable via the same RuleBuilderDialog (no family is gated).
//   - No businessType gate — works for ALL tenant types.
// ════════════════════════════════════════════════════════════════════════════

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  Zap, Reply, Ticket, UserPlus, AlertTriangle, Flag, Bell, Plus, Sparkles,
  Pencil, Trash2, ListTree, Loader2, RefreshCw, Check, X, Clock,
  Send, AlertCircle, Info, ShieldCheck, Filter,
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { Switch } from "@/components/ui/switch"
import { Checkbox } from "@/components/ui/checkbox"
import { Label as UILabel } from "@/components/ui/label"
import { Separator } from "@/components/ui/separator"
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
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
import { api, ApiError, type MeResponse } from "@/lib/api-client"
import { toast } from "sonner"
import { cn } from "@/lib/utils"

// ─── Types ──────────────────────────────────────────────────────────────────

/** The serialized AutomationRule shape returned by /api/v1/automation/rules.
 *  The backend parses the JSON triggerConfig/conditions/actions fields for
 *  us — so these come over as objects, not strings. */
interface AutomationRule {
  id: string
  name: string
  description: string // backend guarantees either a stored description or a generateRuleSummary result
  family: AutomationFamily
  enabled: boolean
  priority: number
  triggerType: TriggerType
  triggerConfig: Record<string, unknown>
  conditions: AutomationCondition[]
  actions: AutomationAction[]
  executionCount: number
  lastExecutedAt: string | null
  createdAt: string
  updatedAt: string
}

type AutomationFamily =
  | "auto_reply" | "auto_ticket" | "auto_assign"
  | "auto_escalate" | "auto_flag" | "auto_notify"

type TriggerType =
  | "message_received" | "message_flagged" | "conversation_assigned"
  | "no_reply_within" | "business_hours" | "keyword_match"
  | "pattern_match" | "ai_escalation"

type ActionType =
  | "reply" | "create_ticket" | "assign" | "escalate"
  | "flag" | "notify" | "send_webhook" | "round_robin"

type ConditionType =
  | "keyword" | "channel" | "connected_channel" | "label"
  | "assigned_to" | "time_of_day" | "day_of_week"
  | "customer_has_label" | "message_is_flagged"

interface AutomationCondition {
  type: ConditionType
  value: string | string[]
}

interface AutomationAction {
  type: ActionType
  config: {
    text?: string
    ticketText?: string
    assigneeId?: string
    notifyUserId?: string
    message?: string
    url?: string
    payload?: unknown
    userIds?: string[]
  }
}

interface ExecutionEntry {
  id: string
  ruleId: string
  ruleName: string
  conversationId: string | null
  messageId: string | null
  triggerType: string
  triggerDetails: unknown
  actionType: string
  actionResult: unknown
  success: boolean
  errorMessage: string | null
  createdAt: string
}

interface ChannelMeta {
  id: string
  type: "whatsapp_qr" | "instagram" | "website"
  label: string | null
  phoneNumber: string | null
  accountUsername: string | null
}
interface TeammateMeta {
  id: string
  name: string | null
  email: string
  role: string
  isActive: boolean
}
interface LabelMeta { id: string; name: string; color: string }
interface ContactLabelMeta { id: string; name: string; color: string }

interface AssistantMessage {
  role: "user" | "assistant"
  content: string
  ruleId?: string // set when the assistant just created a rule
  ruleName?: string
  ruleDescription?: string
}

interface AssistantResponse {
  needsMoreInfo: boolean
  question?: string
  rule?: {
    id: string
    name: string
    description: string
    family: string
    triggerType: string
  }
}

// ─── Family metadata ────────────────────────────────────────────────────────

const FAMILY_META: Record<
  AutomationFamily,
  { label: string; icon: typeof Reply; description: string }
> = {
  auto_reply:    { label: "Auto Reply",    icon: Reply,         description: "Send a fixed reply to the customer" },
  auto_ticket:   { label: "Auto Ticket",   icon: Ticket,       description: "Create an internal ticket from a message" },
  auto_assign:   { label: "Auto Assign",   icon: UserPlus,     description: "Assign the conversation to a teammate (or round-robin)" },
  auto_escalate: { label: "Auto Escalate", icon: AlertTriangle, description: "Mark the conversation escalated + notify" },
  auto_flag:     { label: "Auto Flag",     icon: Flag,         description: "Flag the message for review" },
  auto_notify:   { label: "Auto Notify",   icon: Bell,         description: "Add an internal notification note (not sent to customer)" },
}

const FAMILY_ORDER: AutomationFamily[] = [
  "auto_reply", "auto_ticket", "auto_assign",
  "auto_escalate", "auto_flag", "auto_notify",
]

/** Per-family trigger options — the dropdown is contextual to the family
 *  picked. The full set of 8 trigger types is supported by the engine, but
 *  we surface only the sensible combinations per family so the owner doesn't
 *  build nonsense rules (e.g. an auto_reply on conversation_assigned). */
const FAMILY_TRIGGERS: Record<AutomationFamily, TriggerType[]> = {
  auto_reply:    ["keyword_match", "business_hours", "message_received", "message_flagged", "no_reply_within", "pattern_match"],
  auto_ticket:   ["keyword_match", "message_flagged", "message_received", "no_reply_within"],
  auto_assign:   ["message_received", "conversation_assigned", "keyword_match"],
  auto_escalate: ["no_reply_within", "ai_escalation", "message_flagged", "keyword_match"],
  auto_flag:     ["keyword_match", "pattern_match", "message_received", "message_flagged"],
  auto_notify:   ["keyword_match", "message_received", "message_flagged", "no_reply_within"],
}

/** Per-family default action — when the user picks a family, we pre-fill the
 *  first action's type with the family's natural action. The owner can add
 *  additional actions via "Add action". */
const FAMILY_DEFAULT_ACTION: Record<AutomationFamily, ActionType> = {
  auto_reply: "reply",
  auto_ticket: "create_ticket",
  auto_assign: "round_robin",
  auto_escalate: "escalate",
  auto_flag: "flag",
  auto_notify: "notify",
}

const TRIGGER_LABELS: Record<TriggerType, string> = {
  message_received: "Message received",
  message_flagged: "Message is flagged",
  conversation_assigned: "Conversation is assigned",
  no_reply_within: "No reply within N minutes",
  business_hours: "Business hours (inside/outside)",
  keyword_match: "Message contains keywords",
  pattern_match: "Message matches a regex pattern",
  ai_escalation: "AI escalates the conversation",
}

const ACTION_LABELS: Record<ActionType, string> = {
  reply: "Send a reply",
  create_ticket: "Create an internal ticket",
  assign: "Assign to a teammate",
  round_robin: "Round-robin assign",
  escalate: "Escalate the conversation",
  flag: "Flag the message",
  notify: "Add an internal notification",
  send_webhook: "Fire a webhook (Phase 8)",
}

const CONDITION_LABELS: Record<ConditionType, string> = {
  keyword: "Message contains keywords",
  channel: "From a specific channel",
  connected_channel: "From a specific connected channel",
  label: "Conversation has a label",
  assigned_to: "Conversation is assigned to",
  time_of_day: "Time of day (vs. business hours)",
  day_of_week: "Day of week",
  customer_has_label: "Customer has a contact label",
  message_is_flagged: "Message is flagged",
}

const DAY_NAMES = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
const DAY_SHORT: Record<string, string> = {
  monday: "Mon", tuesday: "Tue", wednesday: "Wed", thursday: "Thu",
  friday: "Fri", saturday: "Sat", sunday: "Sun",
}

/** Channels the engine's `channel` condition compares against — these are
 *  the values the event.channel field carries (set by the query route,
 *  whatsapp-service, channel-service). ConnectedChannel.type uses
 *  "whatsapp_qr" / "instagram" / "website", but the event channel for
 *  website traffic is "widget" — so we surface a friendly mapping. */
const CHANNEL_TYPE_OPTIONS: { value: string; label: string }[] = [
  { value: "whatsapp_qr", label: "WhatsApp (QR-linked)" },
  { value: "whatsapp",    label: "WhatsApp (legacy API)" },
  { value: "widget",      label: "Website widget" },
  { value: "instagram",   label: "Instagram" },
  { value: "demo",        label: "Demo / test" },
]

// ─── Helpers ─────────────────────────────────────────────────────────────────

function formatRelative(iso: string | null): string {
  if (!iso) return "never"
  const d = new Date(iso)
  const diff = Date.now() - d.getTime()
  if (diff < 60_000) return "just now"
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)}d ago`
  return d.toLocaleDateString()
}

function isApiError(e: unknown, status?: number): boolean {
  return e instanceof ApiError && (status === undefined || e.status === status)
}

// ─── Main AutomationTab ─────────────────────────────────────────────────────

type SubTab = "rules" | "log"

const SUB_TABS: { id: SubTab; label: string; icon: typeof Zap }[] = [
  { id: "rules", label: "Rules", icon: Zap },
  { id: "log", label: "Execution Log", icon: ListTree },
]

interface Props {
  me: MeResponse
  onRefresh: () => void
}

export function AutomationTab({ me, onRefresh }: Props) {
  const [sub, setSub] = useState<SubTab>("rules")

  // Pull tenant's configured business hours from the chatbot config in `me`
  // (already hydrated by /api/v1/auth/me — no extra fetch needed). Used in
  // the builder for the business_hours trigger config header + the
  // time_of_day condition header.
  const bhStart = me.chatbot?.businessHoursStart || "09:00"
  const bhEnd = me.chatbot?.businessHoursEnd || "21:00"

  return (
    <div className="space-y-4 md:space-y-6">
      {/* Header */}
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h2 className="text-lg font-semibold flex items-center gap-2">
            <Zap className="w-5 h-5 text-brand" /> Automation Rules
          </h2>
          <p className="text-sm text-muted-foreground mt-0.5">
            Build automation across all 6 families — auto-reply, auto-ticket, auto-assign, auto-escalate, auto-flag, auto-notify.
            {" "}Business hours: <span className="font-medium text-foreground">{bhStart}–{bhEnd} IST</span>.
          </p>
        </div>
      </div>

      {/* Sub-tab nav */}
      <div className="-mx-4 px-4 md:mx-0 md:px-0 sticky top-16 z-10 bg-background/95 backdrop-blur-md md:static md:top-auto md:bg-transparent md:backdrop-blur-none py-2 md:py-0">
        <div
          role="tablist"
          aria-label="Automation sub-sections"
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

      <div role="tabpanel">
        {sub === "rules" && <RulesList me={me} businessHoursStart={bhStart} businessHoursEnd={bhEnd} onRefresh={onRefresh} />}
        {sub === "log" && <FullExecutionLog me={me} />}
      </div>
    </div>
  )
}

// ─── Rules List ─────────────────────────────────────────────────────────────

function RulesList({
  me, businessHoursStart, businessHoursEnd, onRefresh,
}: {
  me: MeResponse
  businessHoursStart: string
  businessHoursEnd: string
  onRefresh: () => void
}) {
  const [rules, setRules] = useState<AutomationRule[]>([])
  const [loading, setLoading] = useState(true)
  const [familyFilter, setFamilyFilter] = useState<"all" | AutomationFamily>("all")

  // Dialogs
  const [builderOpen, setBuilderOpen] = useState(false)
  const [editingRule, setEditingRule] = useState<AutomationRule | null>(null)
  const [assistantOpen, setAssistantOpen] = useState(false)
  const [logRule, setLogRule] = useState<AutomationRule | null>(null)
  const [deletingRule, setDeletingRule] = useState<AutomationRule | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const d = await api.get<{ rules: AutomationRule[]; total: number }>("/api/v1/automation/rules")
      setRules(d.rules || [])
    } catch (err: any) {
      toast.error(err.message || "Failed to load automation rules")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const filtered = useMemo(() => {
    if (familyFilter === "all") return rules
    return rules.filter((r) => r.family === familyFilter)
  }, [rules, familyFilter])

  const handleToggle = async (rule: AutomationRule, nextEnabled: boolean) => {
    // Optimistic toggle for snappy UX.
    setRules((prev) => prev.map((r) => r.id === rule.id ? { ...r, enabled: nextEnabled } : r))
    try {
      await api.post(`/api/v1/automation/rules/${rule.id}/toggle`, { enabled: nextEnabled })
      toast.success(nextEnabled ? "Rule enabled" : "Rule disabled")
    } catch (err: any) {
      // Revert on error.
      setRules((prev) => prev.map((r) => r.id === rule.id ? { ...r, enabled: !nextEnabled } : r))
      toast.error(err.message || "Failed to toggle rule")
    }
  }

  const handleDelete = async (rule: AutomationRule) => {
    try {
      await api.delete(`/api/v1/automation/rules/${rule.id}`)
      toast.success(`Rule "${rule.name}" deleted`)
      setDeletingRule(null)
      load()
      onRefresh()
    } catch (err: any) {
      toast.error(err.message || "Failed to delete rule")
    }
  }

  return (
    <div className="space-y-4">
      {/* Action row */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2">
          <Filter className="w-4 h-4 text-muted-foreground" />
          <Select value={familyFilter} onValueChange={(v) => setFamilyFilter(v as "all" | AutomationFamily)}>
            <SelectTrigger className="w-[200px]" aria-label="Filter by family">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All families</SelectItem>
              {FAMILY_ORDER.map((f) => {
                const Meta = FAMILY_META[f]
                const Icon = Meta.icon
                return (
                  <SelectItem key={f} value={f}>
                    <span className="flex items-center gap-2">
                      <Icon className="w-3.5 h-3.5" />
                      {Meta.label}
                    </span>
                  </SelectItem>
                )
              })}
            </SelectContent>
          </Select>
          <span className="text-xs text-muted-foreground hidden sm:inline">
            {filtered.length} rule{filtered.length === 1 ? "" : "s"}
          </span>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setAssistantOpen(true)}
          >
            <Sparkles className="w-4 h-4 mr-1.5 text-brand" /> Assistant
          </Button>
          <Button
            size="sm"
            onClick={() => { setEditingRule(null); setBuilderOpen(true) }}
            className="bg-brand hover:bg-brand/90 text-brand-foreground"
          >
            <Plus className="w-4 h-4 mr-1.5" /> Create Rule
          </Button>
        </div>
      </div>

      {/* Cards grid */}
      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-44 rounded-lg bg-muted/40 animate-pulse" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center">
            <Zap className="w-10 h-10 mx-auto text-muted-foreground/40 mb-3" />
            <div className="text-sm font-medium">
              {familyFilter === "all" ? "No automation rules yet" : `No ${FAMILY_META[familyFilter].label} rules`}
            </div>
            <div className="text-xs text-muted-foreground mt-1 max-w-md mx-auto">
              Use the manual <strong>Create Rule</strong> builder or the <strong>Assistant</strong> to describe a rule in plain English.
              Keyword matching is case-insensitive and punctuation-tolerant.
            </div>
            <div className="flex items-center justify-center gap-2 mt-4">
              <Button size="sm" variant="outline" onClick={() => setAssistantOpen(true)}>
                <Sparkles className="w-4 h-4 mr-1.5 text-brand" /> Try the Assistant
              </Button>
              <Button size="sm" onClick={() => { setEditingRule(null); setBuilderOpen(true) }} className="bg-brand hover:bg-brand/90 text-brand-foreground">
                <Plus className="w-4 h-4 mr-1.5" /> Create manually
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((rule) => (
            <RuleCard
              key={rule.id}
              rule={rule}
              onToggle={(next) => handleToggle(rule, next)}
              onEdit={() => { setEditingRule(rule); setBuilderOpen(true) }}
              onDelete={() => setDeletingRule(rule)}
              onViewLog={() => setLogRule(rule)}
            />
          ))}
        </div>
      )}

      {/* Rule Builder Dialog (create + edit) */}
      {builderOpen && (
        <RuleBuilderDialog
          open={builderOpen}
          onOpenChange={(o) => { if (!o) { setBuilderOpen(false); setEditingRule(null) } }}
          me={me}
          businessHoursStart={businessHoursStart}
          businessHoursEnd={businessHoursEnd}
          editing={editingRule}
          onSaved={() => { load(); onRefresh() }}
        />
      )}

      {/* Assistant Dialog */}
      {assistantOpen && (
        <AssistantDialog
          open={assistantOpen}
          onOpenChange={setAssistantOpen}
          onRuleCreated={() => { load(); onRefresh() }}
        />
      )}

      {/* Per-rule Execution Log Dialog */}
      {logRule && (
        <ExecutionLogDialog
          open={!!logRule}
          onOpenChange={(o) => !o && setLogRule(null)}
          me={me}
          ruleId={logRule.id}
          ruleName={logRule.name}
        />
      )}

      {/* Delete confirmation */}
      <AlertDialog open={!!deletingRule} onOpenChange={(o) => !o && setDeletingRule(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete rule "{deletingRule?.name}"?</AlertDialogTitle>
            <AlertDialogDescription>
              The rule and its execution-log entries will be permanently removed. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 hover:bg-red-700 text-white"
              onClick={() => deletingRule && handleDelete(deletingRule)}
            >
              <Trash2 className="w-4 h-4 mr-1.5" /> Delete rule
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

// ─── RuleCard ────────────────────────────────────────────────────────────────

function RuleCard({
  rule, onToggle, onEdit, onDelete, onViewLog,
}: {
  rule: AutomationRule
  onToggle: (next: boolean) => void
  onEdit: () => void
  onDelete: () => void
  onViewLog: () => void
}) {
  const familyMeta = FAMILY_META[rule.family] || { label: rule.family, icon: Zap }
  const Icon = familyMeta.icon
  const familyLabel = familyMeta.label
  return (
    <Card className={cn("flex flex-col transition-shadow", rule.enabled ? "shadow-sm" : "opacity-70")}>
      <CardHeader className="pb-3 space-y-2">
        <div className="flex items-start gap-3">
          <div className={cn(
            "flex items-center justify-center w-10 h-10 rounded-lg shrink-0",
            rule.enabled ? "bg-brand/10 text-brand" : "bg-muted text-muted-foreground"
          )}>
            <Icon className="w-5 h-5" />
          </div>
          <div className="min-w-0 flex-1">
            <CardTitle className="text-sm font-semibold truncate flex items-center gap-2">
              {rule.name}
            </CardTitle>
            <div className="flex items-center gap-1 mt-0.5 flex-wrap">
              <Badge variant="outline" className="text-[10px] h-5 px-1.5 py-0 capitalize">{familyLabel}</Badge>
              <Badge variant="outline" className="text-[10px] h-5 px-1.5 py-0">P{rule.priority}</Badge>
              {rule.enabled ? (
                <Badge className="text-[10px] h-5 px-1.5 py-0 bg-brand text-brand-foreground">Active</Badge>
              ) : (
                <Badge variant="outline" className="text-[10px] h-5 px-1.5 py-0 text-muted-foreground">Paused</Badge>
              )}
            </div>
          </div>
          {/* Status toggle */}
          <div className="shrink-0">
            <Switch
              checked={rule.enabled}
              onCheckedChange={onToggle}
              aria-label={rule.enabled ? "Disable rule" : "Enable rule"}
            />
          </div>
        </div>
      </CardHeader>
      <CardContent className="flex-1 flex flex-col gap-3 pt-0">
        {/* Plain-English summary */}
        <p className="text-xs text-muted-foreground line-clamp-3 leading-relaxed">
          {rule.description}
        </p>

        {/* Trigger + action pills */}
        <div className="flex items-center gap-1 flex-wrap">
          <Badge variant="secondary" className="text-[10px] h-5 px-1.5 py-0 font-normal">
            {TRIGGER_LABELS[rule.triggerType] || rule.triggerType}
          </Badge>
          <span className="text-[10px] text-muted-foreground">→</span>
          {rule.actions.slice(0, 2).map((a, i) => (
            <Badge key={i} variant="secondary" className="text-[10px] h-5 px-1.5 py-0 font-normal">
              {ACTION_LABELS[a.type] || a.type}
            </Badge>
          ))}
          {rule.actions.length > 2 && (
            <Badge variant="outline" className="text-[10px] h-5 px-1.5 py-0">+{rule.actions.length - 2}</Badge>
          )}
        </div>

        {/* Execution stats */}
        <div className="flex items-center justify-between text-[11px] text-muted-foreground mt-auto pt-2 border-t">
          <span className="flex items-center gap-1">
            <Zap className="w-3 h-3" />
            {rule.executionCount} execution{rule.executionCount === 1 ? "" : "s"}
          </span>
          <span className="flex items-center gap-1">
            <Clock className="w-3 h-3" />
            {formatRelative(rule.lastExecutedAt)}
          </span>
        </div>

        {/* Action buttons */}
        <div className="flex items-center gap-1 mt-2">
          <Button variant="outline" size="sm" className="h-8 text-xs flex-1" onClick={onViewLog}>
            <ListTree className="w-3.5 h-3.5 mr-1" /> Log
          </Button>
          <Button variant="outline" size="sm" className="h-8 text-xs flex-1" onClick={onEdit}>
            <Pencil className="w-3.5 h-3.5 mr-1" /> Edit
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-8 w-8 p-0 text-red-600 hover:bg-red-50 hover:text-red-700"
            onClick={onDelete}
            aria-label={`Delete rule ${rule.name}`}
          >
            <Trash2 className="w-3.5 h-3.5" />
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

// ─── Rule Builder Dialog (manual create/edit) ───────────────────────────────

function RuleBuilderDialog({
  open, onOpenChange, me, businessHoursStart, businessHoursEnd, editing, onSaved,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  me: MeResponse
  businessHoursStart: string
  businessHoursEnd: string
  editing: AutomationRule | null
  onSaved: () => void
}) {
  // Lookup data
  const [channels, setChannels] = useState<ChannelMeta[]>([])
  const [teammates, setTeammates] = useState<TeammateMeta[]>([])
  const [labels, setLabels] = useState<LabelMeta[]>([])
  const [contactLabels, setContactLabels] = useState<ContactLabelMeta[]>([])

  // Form state
  const [name, setName] = useState("")
  const [family, setFamily] = useState<AutomationFamily>("auto_reply")
  const [triggerType, setTriggerType] = useState<TriggerType>("keyword_match")
  const [triggerConfig, setTriggerConfig] = useState<Record<string, unknown>>({})
  const [conditions, setConditions] = useState<AutomationCondition[]>([])
  const [actions, setActions] = useState<AutomationAction[]>([
    { type: "reply", config: { text: "" } },
  ])
  const [priority, setPriority] = useState(100)
  const [busy, setBusy] = useState(false)

  // Fetch lookup data on mount.
  useEffect(() => {
    if (!open) return
    api.get<{ channels: ChannelMeta[] }>("/api/v1/channels")
      .then((d) => setChannels(d.channels || []))
      .catch(() => {})
    api.get<{ teammates: TeammateMeta[] }>("/api/v1/team")
      .then((d) => setTeammates((d.teammates || []).filter((t) => t.isActive)))
      .catch(() => {})
    api.get<{ labels: LabelMeta[]; contactLabels: ContactLabelMeta[] }>("/api/v1/inbox/labels")
      .then((d) => { setLabels(d.labels || []); setContactLabels(d.contactLabels || []) })
      .catch(() => {})
  }, [open])

  // When `editing` changes, populate the form from the existing rule.
  useEffect(() => {
    if (!open) return
    if (editing) {
      setName(editing.name)
      setFamily(editing.family)
      setTriggerType(editing.triggerType)
      setTriggerConfig(editing.triggerConfig || {})
      setConditions(editing.conditions || [])
      setActions(editing.actions && editing.actions.length > 0 ? editing.actions : [{ type: "reply", config: { text: "" } }])
      setPriority(editing.priority)
    } else {
      setName("")
      setFamily("auto_reply")
      setTriggerType("keyword_match")
      setTriggerConfig({})
      setConditions([])
      setActions([{ type: "reply", config: { text: "" } }])
      setPriority(100)
    }
  }, [open, editing])

  // When the user changes the family, constrain the trigger type to the
  // family's allowed triggers + reset the triggerConfig + set the first
  // action's type to the family's natural action.
  const onFamilyChange = (next: AutomationFamily) => {
    setFamily(next)
    const allowed = FAMILY_TRIGGERS[next]
    if (!allowed.includes(triggerType)) {
      setTriggerType(allowed[0])
      setTriggerConfig({})
    }
    // Update the first action's type to the family's natural action when
    // creating a fresh rule (not while editing).
    if (!editing) {
      setActions((prev) => {
        if (prev.length === 0) return [{ type: FAMILY_DEFAULT_ACTION[next], config: {} }]
        return prev.map((a, i) => i === 0 ? { ...a, type: FAMILY_DEFAULT_ACTION[next] } : a)
      })
    }
  }

  const onTriggerTypeChange = (next: TriggerType) => {
    setTriggerType(next)
    setTriggerConfig({})
  }

  const addCondition = () => {
    setConditions([...conditions, { type: "channel", value: "widget" }])
  }
  const updateCondition = (idx: number, patch: Partial<AutomationCondition>) => {
    setConditions(conditions.map((c, i) => i === idx ? { ...c, ...patch } : c))
  }
  const removeCondition = (idx: number) => {
    setConditions(conditions.filter((_, i) => i !== idx))
  }

  const addAction = () => {
    setActions([...actions, { type: "notify", config: { message: "" } }])
  }
  const updateAction = (idx: number, patch: Partial<AutomationAction>) => {
    setActions(actions.map((a, i) => i === idx ? { ...a, ...patch } : a))
  }
  const removeAction = (idx: number) => {
    if (actions.length === 1) {
      toast.error("At least one action is required")
      return
    }
    setActions(actions.filter((_, i) => i !== idx))
  }

  // Build the POST/PATCH body — validates the triggerConfig + actions per
  // the backend's rules (matches the route's zod schema). Returns
  // { ok: true, body } on success or { ok: false, error } on validation
  // failure. The discriminated union narrows cleanly with `if (!body.ok)`.
  const buildBody = (): { ok: true; body: Record<string, unknown> } | { ok: false; error: string } => {
    if (!name.trim()) return { ok: false, error: "Rule name is required" }
    // TriggerConfig validation
    let tc: Record<string, unknown> = { ...triggerConfig }
    if (triggerType === "keyword_match") {
      const raw = (triggerConfig.keywords as string) || ""
      const kws = raw.split(",").map((k) => k.trim()).filter(Boolean)
      if (kws.length === 0) return { ok: false, error: "Keyword trigger requires at least one keyword" }
      tc = { keywords: kws }
    } else if (triggerType === "pattern_match") {
      const raw = (triggerConfig.patterns as string) || ""
      const pats = raw.split(",").map((p) => p.trim()).filter(Boolean)
      if (pats.length === 0) return { ok: false, error: "Pattern trigger requires at least one pattern" }
      tc = { patterns: pats }
    } else if (triggerType === "no_reply_within") {
      const minutes = Number(triggerConfig.minutes ?? 0)
      if (!minutes || minutes <= 0) return { ok: false, error: "No-reply trigger requires positive minutes" }
      tc = { minutes }
    } else if (triggerType === "business_hours") {
      const mode = (triggerConfig.mode as string) || "outside"
      if (mode !== "inside" && mode !== "outside") return { ok: false, error: "Business-hours trigger needs mode 'inside' or 'outside'" }
      tc = { mode }
    } else {
      tc = {}
    }
    // Actions validation
    const validatedActions = actions.map((a) => {
      const cfg: Record<string, unknown> = { ...a.config }
      if (a.type === "reply" && !String(cfg.text || "").trim()) {
        throw new Error("Reply action requires reply text")
      }
      if (a.type === "assign" && !String(cfg.assigneeId || "").trim()) {
        throw new Error("Assign action requires a teammate")
      }
      if (a.type === "notify" && !String(cfg.message || "").trim()) {
        throw new Error("Notify action requires a message")
      }
      if (a.type === "create_ticket" && !String(cfg.ticketText || "").trim()) {
        // Backend doesn't strictly require ticketText but a sensible default helps the summary
        cfg.ticketText = cfg.ticketText || "Review this message"
      }
      return { type: a.type, config: cfg }
    })
    if (validatedActions.length === 0) return { ok: false, error: "At least one action is required" }
    return {
      ok: true,
      body: {
        name: name.trim(),
        family,
        triggerType,
        triggerConfig: tc,
        conditions: conditions.length > 0 ? conditions : undefined,
        actions: validatedActions,
        priority,
        enabled: editing?.enabled ?? true,
      },
    }
  }

  const save = async () => {
    const body = buildBody()
    if (!body.ok) {
      toast.error(body.error)
      return
    }
    setBusy(true)
    try {
      if (editing) {
        await api.patch(`/api/v1/automation/rules/${editing.id}`, body.body)
        toast.success(`Rule "${name}" updated`)
      } else {
        await api.post(`/api/v1/automation/rules`, body.body)
        toast.success(`Rule "${name}" created`)
      }
      onSaved()
      onOpenChange(false)
    } catch (err: any) {
      toast.error(err.message || "Failed to save rule")
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Zap className="w-4 h-4 text-brand" />
            {editing ? "Edit automation rule" : "Create automation rule"}
          </DialogTitle>
          <DialogDescription>
            Build a rule manually. The automation engine evaluates rules in priority order (lower number = higher precedence).
            Keyword matching is case-insensitive and punctuation-tolerant.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5 py-2">
          {/* Family + Name */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <UILabel htmlFor="rule-family">Family</UILabel>
              <Select value={family} onValueChange={(v) => onFamilyChange(v as AutomationFamily)}>
                <SelectTrigger id="rule-family" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {FAMILY_ORDER.map((f) => {
                    const Meta = FAMILY_META[f]
                    const Icon = Meta.icon
                    return (
                      <SelectItem key={f} value={f}>
                        <span className="flex items-center gap-2">
                          <Icon className="w-3.5 h-3.5" />
                          <span>{Meta.label}</span>
                          <span className="text-[10px] text-muted-foreground">— {Meta.description}</span>
                        </span>
                      </SelectItem>
                    )
                  })}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <UILabel htmlFor="rule-name">Rule name</UILabel>
              <Input id="rule-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Auto-reply to complaints" />
            </div>
          </div>

          {/* Trigger type + config */}
          <div className="space-y-3 rounded-lg border p-3 bg-muted/30">
            <div className="flex items-center gap-2 text-xs font-medium">
              <span className="flex items-center gap-1.5 text-brand"><Zap className="w-3.5 h-3.5" /> When…</span>
            </div>
            <div className="space-y-1.5">
              <UILabel htmlFor="rule-trigger" className="text-xs">Trigger</UILabel>
              <Select value={triggerType} onValueChange={(v) => onTriggerTypeChange(v as TriggerType)}>
                <SelectTrigger id="rule-trigger" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {FAMILY_TRIGGERS[family].map((t) => (
                    <SelectItem key={t} value={t}>{TRIGGER_LABELS[t]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <TriggerConfigEditor
              triggerType={triggerType}
              config={triggerConfig}
              onChange={setTriggerConfig}
              businessHoursStart={businessHoursStart}
              businessHoursEnd={businessHoursEnd}
            />
          </div>

          {/* Conditions (optional) */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-medium">
                <span className="text-muted-foreground">Additional conditions (optional)</span>
                <span className="text-[10px] text-muted-foreground">— ALL must pass</span>
              </div>
              <Button variant="outline" size="sm" className="h-7 text-xs" onClick={addCondition}>
                <Plus className="w-3.5 h-3.5 mr-1" /> Add condition
              </Button>
            </div>
            {conditions.length === 0 ? (
              <div className="text-[11px] text-muted-foreground px-3 py-2 rounded-md bg-muted/30 border border-dashed text-center">
                No additional conditions. The rule will fire whenever the trigger matches.
              </div>
            ) : (
              <div className="space-y-2">
                {conditions.map((c, idx) => (
                  <ConditionEditor
                    key={idx}
                    condition={c}
                    onChange={(patch) => updateCondition(idx, patch)}
                    onRemove={() => removeCondition(idx)}
                    channels={channels}
                    teammates={teammates}
                    labels={labels}
                    contactLabels={contactLabels}
                    businessHoursStart={businessHoursStart}
                    businessHoursEnd={businessHoursEnd}
                  />
                ))}
              </div>
            )}
          </div>

          {/* Actions (≥1 required) */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-medium">
                <span className="text-brand">Then…</span>
                <span className="text-[10px] text-muted-foreground">— executed in order</span>
              </div>
              <Button variant="outline" size="sm" className="h-7 text-xs" onClick={addAction}>
                <Plus className="w-3.5 h-3.5 mr-1" /> Add action
              </Button>
            </div>
            <div className="space-y-2">
              {actions.map((a, idx) => (
                <ActionEditor
                  key={idx}
                  action={a}
                  onChange={(patch) => updateAction(idx, patch)}
                  onRemove={() => removeAction(idx)}
                  teammates={teammates}
                  canRemove={actions.length > 1}
                />
              ))}
            </div>
          </div>

          {/* Priority */}
          <div className="space-y-1.5">
            <UILabel htmlFor="rule-priority">Priority (lower = higher precedence)</UILabel>
            <Input
              id="rule-priority"
              type="number"
              min={1}
              max={9999}
              value={priority}
              onChange={(e) => setPriority(Number(e.target.value) || 100)}
            />
            <p className="text-[11px] text-muted-foreground">
              Assistant-created rules default to priority 50. Manual rules default to 100. Conflicting <code>reply</code>/<code>create_ticket</code> actions from higher-priority rules suppress lower ones.
            </p>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={save} disabled={busy} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {busy ? <Loader2 className="w-4 h-4 animate-spin mr-1.5" /> : <Check className="w-4 h-4 mr-1.5" />}
            {editing ? "Save changes" : "Create rule"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── TriggerConfigEditor ─────────────────────────────────────────────────────

function TriggerConfigEditor({
  triggerType, config, onChange, businessHoursStart, businessHoursEnd,
}: {
  triggerType: TriggerType
  config: Record<string, unknown>
  onChange: (next: Record<string, unknown>) => void
  businessHoursStart: string
  businessHoursEnd: string
}) {
  if (triggerType === "keyword_match") {
    return (
      <div className="space-y-1.5">
        <UILabel htmlFor="tc-keywords" className="text-xs">Keywords (comma-separated)</UILabel>
        <Input
          id="tc-keywords"
          value={(config.keywords as string) || ""}
          onChange={(e) => onChange({ ...config, keywords: e.target.value })}
          placeholder="complaint, issue, refund"
        />
        <p className="text-[11px] text-muted-foreground flex items-center gap-1">
          <Info className="w-3 h-3" />
          Matching is case-insensitive and punctuation-tolerant — "Refund!!!" matches "refund".
        </p>
      </div>
    )
  }
  if (triggerType === "pattern_match") {
    return (
      <div className="space-y-1.5">
        <UILabel htmlFor="tc-patterns" className="text-xs">Regex patterns (comma-separated)</UILabel>
        <Input
          id="tc-patterns"
          value={(config.patterns as string) || ""}
          onChange={(e) => onChange({ ...config, patterns: e.target.value })}
          placeholder="\brefun(d|ded)\b, ^where is my order"
        />
        <p className="text-[11px] text-muted-foreground flex items-center gap-1">
          <Info className="w-3 h-3" /> Patterns are case-insensitive regex tested against the raw message text.
        </p>
      </div>
    )
  }
  if (triggerType === "no_reply_within") {
    return (
      <div className="space-y-1.5">
        <UILabel htmlFor="tc-minutes" className="text-xs">Minutes without a reply</UILabel>
        <Input
          id="tc-minutes"
          type="number"
          min={1}
          value={Number(config.minutes ?? 5)}
          onChange={(e) => onChange({ ...config, minutes: Number(e.target.value) })}
        />
        <p className="text-[11px] text-muted-foreground">
          A scheduler sweeps every minute and fires when no reply has been sent within this many minutes of a customer message.
        </p>
      </div>
    )
  }
  if (triggerType === "business_hours") {
    return (
      <div className="space-y-2">
        <UILabel className="text-xs">Mode</UILabel>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-2 px-3 py-1.5 rounded-md border cursor-pointer text-sm has-[:checked]:bg-brand has-[:checked]:text-brand-foreground has-[:checked]:border-brand">
            <input
              type="radio"
              name="bh-mode"
              value="outside"
              checked={(config.mode as string) !== "inside"}
              onChange={() => onChange({ ...config, mode: "outside" })}
            />
            Outside hours
          </label>
          <label className="flex items-center gap-2 px-3 py-1.5 rounded-md border cursor-pointer text-sm has-[:checked]:bg-brand has-[:checked]:text-brand-foreground has-[:checked]:border-brand">
            <input
              type="radio"
              name="bh-mode"
              value="inside"
              checked={(config.mode as string) === "inside"}
              onChange={() => onChange({ ...config, mode: "inside" })}
            />
            During hours
          </label>
        </div>
        <p className="text-[11px] text-muted-foreground flex items-center gap-1">
          <Clock className="w-3 h-3" />
          Your business hours are <strong className="text-foreground mx-1">{businessHoursStart}–{businessHoursEnd} IST</strong> (configured in Chatbot Config).
        </p>
      </div>
    )
  }
  // message_received / message_flagged / conversation_assigned / ai_escalation → no config
  return (
    <div className="text-[11px] text-muted-foreground px-3 py-2 rounded-md bg-muted/30 border border-dashed">
      No additional configuration needed for this trigger.
    </div>
  )
}

// ─── ConditionEditor ────────────────────────────────────────────────────────

function ConditionEditor({
  condition, onChange, onRemove, channels, teammates, labels, contactLabels, businessHoursStart, businessHoursEnd,
}: {
  condition: AutomationCondition
  onChange: (patch: Partial<AutomationCondition>) => void
  onRemove: () => void
  channels: ChannelMeta[]
  teammates: TeammateMeta[]
  labels: LabelMeta[]
  contactLabels: ContactLabelMeta[]
  businessHoursStart: string
  businessHoursEnd: string
}) {
  const valueStr = typeof condition.value === "string" ? condition.value : ""
  const valueArr = Array.isArray(condition.value) ? condition.value : []

  const renderValue = () => {
    switch (condition.type) {
      case "channel":
        return (
          <Select value={valueStr || "widget"} onValueChange={(v) => onChange({ value: v })}>
            <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              {CHANNEL_TYPE_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )
      case "connected_channel":
        return (
          <Select value={valueStr} onValueChange={(v) => onChange({ value: v })}>
            <SelectTrigger className="w-full"><SelectValue placeholder="Select channel" /></SelectTrigger>
            <SelectContent>
              {channels.length === 0 && <SelectItem value="" disabled>No connected channels yet</SelectItem>}
              {channels.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.label || c.phoneNumber || c.accountUsername || c.type}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )
      case "label":
        return (
          <Select value={valueStr} onValueChange={(v) => onChange({ value: v })}>
            <SelectTrigger className="w-full"><SelectValue placeholder="Select label" /></SelectTrigger>
            <SelectContent>
              {labels.length === 0 && <SelectItem value="" disabled>No labels yet</SelectItem>}
              {labels.map((l) => (
                <SelectItem key={l.id} value={l.name}>
                  <span className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: l.color }} />
                    {l.name}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )
      case "customer_has_label":
        return (
          <Select value={valueStr} onValueChange={(v) => onChange({ value: v })}>
            <SelectTrigger className="w-full"><SelectValue placeholder="Select contact label" /></SelectTrigger>
            <SelectContent>
              {contactLabels.length === 0 && <SelectItem value="" disabled>No contact labels yet</SelectItem>}
              {contactLabels.map((l) => (
                <SelectItem key={l.id} value={l.name}>
                  <span className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: l.color }} />
                    {l.name}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )
      case "assigned_to":
        return (
          <Select value={valueStr || "unassigned"} onValueChange={(v) => onChange({ value: v })}>
            <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="unassigned">Unassigned</SelectItem>
              {teammates.map((t) => (
                <SelectItem key={t.id} value={t.id}>{t.name || t.email}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )
      case "time_of_day":
        return (
          <Select value={valueStr || "outside"} onValueChange={(v) => onChange({ value: v })}>
            <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="inside">During business hours ({businessHoursStart}–{businessHoursEnd} IST)</SelectItem>
              <SelectItem value="outside">Outside business hours</SelectItem>
            </SelectContent>
          </Select>
        )
      case "message_is_flagged":
        return (
          <Select value={valueStr || "true"} onValueChange={(v) => onChange({ value: v })}>
            <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="true">Flagged</SelectItem>
              <SelectItem value="false">Not flagged</SelectItem>
            </SelectContent>
          </Select>
        )
      case "day_of_week":
        return (
          <div className="flex items-center gap-1.5 flex-wrap">
            {DAY_NAMES.map((d) => {
              const checked = valueArr.includes(d)
              return (
                <label
                  key={d}
                  className={cn(
                    "flex items-center gap-1.5 px-2 py-1 rounded-md border cursor-pointer text-xs transition-colors",
                    checked ? "bg-brand/10 border-brand text-brand" : "hover:bg-accent"
                  )}
                >
                  <Checkbox
                    checked={checked}
                    onCheckedChange={() => {
                      const next = checked ? valueArr.filter((x) => x !== d) : [...valueArr, d]
                      onChange({ value: next })
                    }}
                  />
                  {DAY_SHORT[d]}
                </label>
              )
            })}
          </div>
        )
      case "keyword":
      default:
        return (
          <Input
            value={valueStr}
            onChange={(e) => onChange({ value: e.target.value })}
            placeholder="keyword1, keyword2"
          />
        )
    }
  }

  return (
    <div className="rounded-md border p-2.5 space-y-2 bg-background">
      <div className="flex items-center gap-2">
        <Select
          value={condition.type}
          onValueChange={(v) => {
            // Reset value when type changes — different types have different
            // value shapes (string vs string[]).
            const next: Partial<AutomationCondition> = { type: v as ConditionType }
            if (v === "day_of_week") next.value = []
            else if (v === "channel") next.value = "widget"
            else if (v === "time_of_day") next.value = "outside"
            else if (v === "message_is_flagged") next.value = "true"
            else if (v === "assigned_to") next.value = "unassigned"
            else next.value = ""
            onChange(next)
          }}
        >
          <SelectTrigger className="flex-1"><SelectValue /></SelectTrigger>
          <SelectContent>
            {Object.entries(CONDITION_LABELS).map(([k, v]) => (
              <SelectItem key={k} value={k}>{v}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button variant="ghost" size="sm" className="h-8 w-8 p-0 text-red-600 hover:bg-red-50" onClick={onRemove} aria-label="Remove condition">
          <X className="w-4 h-4" />
        </Button>
      </div>
      {renderValue()}
    </div>
  )
}

// ─── ActionEditor ───────────────────────────────────────────────────────────

function ActionEditor({
  action, onChange, onRemove, teammates, canRemove,
}: {
  action: AutomationAction
  onChange: (patch: Partial<AutomationAction>) => void
  onRemove: () => void
  teammates: TeammateMeta[]
  canRemove: boolean
}) {
  const cfg = action.config

  const renderConfig = () => {
    switch (action.type) {
      case "reply":
        return (
          <Textarea
            value={cfg.text || ""}
            onChange={(e) => onChange({ config: { ...cfg, text: e.target.value } })}
            placeholder="The reply text sent to the customer…"
            rows={3}
          />
        )
      case "create_ticket":
        return (
          <Input
            value={cfg.ticketText || ""}
            onChange={(e) => onChange({ config: { ...cfg, ticketText: e.target.value } })}
            placeholder="Ticket summary (e.g. Flagged message needs review)"
          />
        )
      case "assign":
        return (
          <Select value={cfg.assigneeId || ""} onValueChange={(v) => onChange({ config: { ...cfg, assigneeId: v } })}>
            <SelectTrigger className="w-full"><SelectValue placeholder="Select teammate" /></SelectTrigger>
            <SelectContent>
              {teammates.length === 0 && <SelectItem value="" disabled>No active teammates — invite one from the Team tab</SelectItem>}
              {teammates.map((t) => (
                <SelectItem key={t.id} value={t.id}>{t.name || t.email}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )
      case "round_robin":
        return (
          <div className="space-y-1.5">
            <p className="text-[11px] text-muted-foreground">
              Optional: restrict the rotation to specific teammates. Leave empty to round-robin across all active teammates.
            </p>
            <div className="flex items-center gap-1.5 flex-wrap rounded-md border p-2 max-h-32 overflow-y-auto scroll-thin">
              {teammates.length === 0 && <span className="text-[11px] text-muted-foreground p-1">No active teammates yet.</span>}
              {teammates.map((t) => {
                const checked = (cfg.userIds || []).includes(t.id)
                return (
                  <label key={t.id} className={cn(
                    "flex items-center gap-1.5 px-2 py-1 rounded border cursor-pointer text-xs",
                    checked ? "bg-brand/10 border-brand text-brand" : "hover:bg-accent"
                  )}>
                    <Checkbox
                      checked={checked}
                      onCheckedChange={() => {
                        const cur = cfg.userIds || []
                        const next = cur.includes(t.id) ? cur.filter((x) => x !== t.id) : [...cur, t.id]
                        onChange({ config: { ...cfg, userIds: next.length > 0 ? next : undefined } })
                      }}
                    />
                    {t.name || t.email}
                  </label>
                )
              })}
            </div>
          </div>
        )
      case "escalate":
        return (
          <div className="space-y-2">
            <Input
              value={cfg.message || ""}
              onChange={(e) => onChange({ config: { ...cfg, message: e.target.value } })}
              placeholder="Optional escalation note (defaults to a sensible message)"
            />
            <Select value={cfg.notifyUserId || ""} onValueChange={(v) => onChange({ config: { ...cfg, notifyUserId: v || undefined } })}>
              <SelectTrigger className="w-full"><SelectValue placeholder="Notify teammate (optional)" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="">No specific teammate</SelectItem>
                {teammates.map((t) => (
                  <SelectItem key={t.id} value={t.id}>{t.name || t.email}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )
      case "notify":
        return (
          <div className="space-y-2">
            <Textarea
              value={cfg.message || ""}
              onChange={(e) => onChange({ config: { ...cfg, message: e.target.value } })}
              placeholder="Internal notification message (not sent to the customer)"
              rows={2}
            />
            <Select value={cfg.notifyUserId || ""} onValueChange={(v) => onChange({ config: { ...cfg, notifyUserId: v || undefined } })}>
              <SelectTrigger className="w-full"><SelectValue placeholder="Notify specific teammate (optional)" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="">Whole team</SelectItem>
                {teammates.map((t) => (
                  <SelectItem key={t.id} value={t.id}>{t.name || t.email}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )
      case "send_webhook":
        return (
          <div className="space-y-2">
            <Input
              value={cfg.url || ""}
              onChange={(e) => onChange({ config: { ...cfg, url: e.target.value } })}
              placeholder="https://example.com/webhook"
            />
            <p className="text-[11px] text-muted-foreground flex items-center gap-1">
              <Info className="w-3 h-3" /> Phase 8 feature — the webhook URL is logged but not yet dispatched.
            </p>
          </div>
        )
      case "flag":
      default:
        return (
          <p className="text-[11px] text-muted-foreground px-3 py-2 rounded-md bg-muted/30 border border-dashed">
            No configuration needed — the message will be flagged + a "🚩 Flagged" label applied to the conversation.
          </p>
        )
    }
  }

  return (
    <div className="rounded-md border p-2.5 space-y-2 bg-background">
      <div className="flex items-center gap-2">
        <Select
          value={action.type}
          onValueChange={(v) => {
            const nextType = v as ActionType
            // Reset config when type changes — different actions need
            // different config keys.
            const nextConfig: AutomationAction["config"] = {}
            if (nextType === "reply") nextConfig.text = ""
            else if (nextType === "create_ticket") nextConfig.ticketText = ""
            else if (nextType === "assign") nextConfig.assigneeId = ""
            else if (nextType === "notify") nextConfig.message = ""
            else if (nextType === "escalate") nextConfig.message = ""
            else if (nextType === "send_webhook") nextConfig.url = ""
            onChange({ type: nextType, config: nextConfig })
          }}
        >
          <SelectTrigger className="flex-1"><SelectValue /></SelectTrigger>
          <SelectContent>
            {Object.entries(ACTION_LABELS).map(([k, v]) => (
              <SelectItem key={k} value={k}>{v}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          variant="ghost"
          size="sm"
          className="h-8 w-8 p-0 text-red-600 hover:bg-red-50"
          onClick={onRemove}
          disabled={!canRemove}
          aria-label="Remove action"
        >
          <X className="w-4 h-4" />
        </Button>
      </div>
      {renderConfig()}
    </div>
  )
}

// ─── AssistantDialog (chat-style rule builder) ───────────────────────────────

function AssistantDialog({
  open, onOpenChange, onRuleCreated,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  onRuleCreated: () => void
}) {
  const [messages, setMessages] = useState<AssistantMessage[]>([
    {
      role: "assistant",
      content:
        "Hi! I'm your automation assistant. Describe a rule in plain English and I'll build it for you. " +
        "Try things like:\n" +
        "• \"auto-reply when messages contain 'complaint' with text 'Sorry to hear that.'\"\n" +
        "• \"create a ticket whenever a message is flagged\"\n" +
        "• \"assign new chats round robin\"\n" +
        "• \"auto-reply outside business hours\"",
    },
  ])
  const [input, setInput] = useState("")
  const [sending, setSending] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)

  // Auto-scroll to bottom on new messages.
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight
    }
  }, [messages, sending])

  const send = async () => {
    const text = input.trim()
    if (!text || sending) return
    setInput("")
    const userMsg: AssistantMessage = { role: "user", content: text }
    setMessages((prev) => [...prev, userMsg])
    setSending(true)
    try {
      // Build the conversation history for the backend — only role+content,
      // the backend's zod schema requires exactly that shape.
      const history = messages
        .filter((m) => !m.ruleId) // omit our synthetic ✅ rule-created messages from the LLM context
        .map((m) => ({ role: m.role, content: m.content }))
      const res = await api.post<AssistantResponse>("/api/v1/automation/assistant", {
        text,
        conversationHistory: history,
      })
      if (res.needsMoreInfo) {
        setMessages((prev) => [...prev, { role: "assistant", content: res.question || "Could you provide more details?" }])
      } else if (res.rule) {
        // Show the success message in chat AND trigger a real rules-list refresh.
        setMessages((prev) => [...prev, {
          role: "assistant",
          content: `✅ Rule created: ${res.rule!.name}`,
          ruleId: res.rule!.id,
          ruleName: res.rule!.name,
          ruleDescription: res.rule!.description,
        }])
        toast.success(`Rule "${res.rule.name}" created`)
        onRuleCreated() // ← real refresh of the rules list, not just chat trust
      } else {
        setMessages((prev) => [...prev, { role: "assistant", content: "I couldn't build that rule — please rephrase your request." }])
      }
    } catch (err: any) {
      const msg = err?.message || "The assistant failed to respond. Please try again."
      setMessages((prev) => [...prev, { role: "assistant", content: `⚠️ ${msg}` }])
      toast.error(msg)
    } finally {
      setSending(false)
    }
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault()
      void send()
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-2xl flex flex-col p-0 gap-0">
        <DialogHeader className="p-4 border-b shrink-0">
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-brand" /> Rule-Building Assistant
          </DialogTitle>
          <DialogDescription>
            Describe a rule in plain English. The assistant can ask clarifying questions before creating the rule.
          </DialogDescription>
        </DialogHeader>

        {/* Chat history — scrollable */}
        <div
          ref={scrollRef}
          className="flex-1 overflow-y-auto scroll-thin p-4 space-y-3 min-h-[300px] max-h-[55vh]"
          role="log"
          aria-live="polite"
        >
          {messages.map((m, idx) => (
            <div
              key={idx}
              className={cn(
                "flex",
                m.role === "user" ? "justify-end" : "justify-start"
              )}
            >
              <div
                className={cn(
                  "rounded-lg px-3 py-2 max-w-[85%] text-sm whitespace-pre-wrap break-words",
                  m.role === "user"
                    ? "bg-background border text-foreground"
                    : "bg-brand/10 border border-brand/20 text-foreground"
                )}
              >
                {m.role === "assistant" && !m.ruleId && (
                  <div className="flex items-center gap-1.5 text-[10px] text-brand mb-1 font-medium">
                    <Sparkles className="w-3 h-3" /> Assistant
                  </div>
                )}
                {m.ruleId ? (
                  <div className="space-y-1">
                    <div className="flex items-center gap-1.5 font-medium text-brand">
                      <Check className="w-4 h-4" /> Rule created
                    </div>
                    <div className="font-medium">{m.ruleName}</div>
                    {m.ruleDescription && (
                      <div className="text-xs text-muted-foreground italic">{m.ruleDescription}</div>
                    )}
                    <div className="text-[10px] text-muted-foreground mt-1">
                      The rule is now live in your rules list (priority 50, enabled).
                    </div>
                  </div>
                ) : (
                  m.content
                )}
              </div>
            </div>
          ))}
          {sending && (
            <div className="flex justify-start">
              <div className="rounded-lg px-3 py-2 bg-brand/10 border border-brand/20 text-foreground text-sm flex items-center gap-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-brand" />
                <span className="text-xs">Assistant is thinking…</span>
              </div>
            </div>
          )}
        </div>

        {/* Input row */}
        <div className="p-3 border-t shrink-0 space-y-2">
          <Textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Describe a rule... (e.g. 'auto-reply when messages contain hello')"
            rows={2}
            className="resize-none"
            disabled={sending}
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] text-muted-foreground hidden sm:inline">Press Enter to send, Shift+Enter for newline</span>
            <Button
              size="sm"
              onClick={send}
              disabled={sending || !input.trim()}
              className="bg-brand hover:bg-brand/90 text-brand-foreground ml-auto"
            >
              {sending ? <Loader2 className="w-4 h-4 animate-spin mr-1.5" /> : <Send className="w-4 h-4 mr-1.5" />}
              Send
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ─── ExecutionLogDialog (per-rule) ──────────────────────────────────────────

function ExecutionLogDialog({
  open, onOpenChange, me, ruleId, ruleName,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  me: MeResponse
  ruleId: string
  ruleName: string
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ListTree className="w-4 h-4 text-brand" /> Execution log — {ruleName}
          </DialogTitle>
          <DialogDescription>Every time this rule fired. Filter by date range + success/failure.</DialogDescription>
        </DialogHeader>
        <ExecutionLogTable me={me} ruleId={ruleId} />
      </DialogContent>
    </Dialog>
  )
}

// ─── FullExecutionLog (sub-tab — all rules) ─────────────────────────────────

function FullExecutionLog({ me }: { me: MeResponse }) {
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <ListTree className="w-4 h-4 text-brand" /> All execution logs
        </CardTitle>
        <CardDescription className="text-xs">
          Every automation rule execution across all your rules. Filter by date range + success/failure.
        </CardDescription>
      </CardHeader>
      <CardContent className="pt-0">
        <ExecutionLogTable me={me} />
      </CardContent>
    </Card>
  )
}

// ─── ExecutionLogTable ───────────────────────────────────────────────────────

function ExecutionLogTable({ me, ruleId }: { me: MeResponse; ruleId?: string }) {
  const [entries, setEntries] = useState<ExecutionEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const pageSize = 50
  const [successFilter, setSuccessFilter] = useState<"all" | "true" | "false">("all")
  const [since, setSince] = useState("")
  const [until, setUntil] = useState("")

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      params.set("page", String(page))
      params.set("pageSize", String(pageSize))
      if (ruleId) params.set("ruleId", ruleId)
      if (successFilter !== "all") params.set("success", successFilter)
      if (since) params.set("since", new Date(since).toISOString())
      if (until) params.set("until", new Date(until + "T23:59:59").toISOString())
      const path = ruleId
        ? `/api/v1/automation/rules/${ruleId}/log?${params.toString()}`
        : `/api/v1/automation/log?${params.toString()}`
      const d = await api.get<{ executions: ExecutionEntry[]; total: number; totalPages: number }>(path)
      setEntries(d.executions || [])
      setTotal(d.total || 0)
    } catch (err: any) {
      toast.error(err.message || "Failed to load execution log")
    } finally {
      setLoading(false)
    }
  }, [page, ruleId, successFilter, since, until])

  useEffect(() => { load() }, [load])

  const totalPages = Math.max(1, Math.ceil(total / pageSize))

  return (
    <div className="space-y-3">
      {/* Filters */}
      <div className="flex items-end gap-2 flex-wrap">
        <div className="space-y-1">
          <UILabel className="text-[10px] text-muted-foreground">From</UILabel>
          <Input
            type="date"
            value={since}
            onChange={(e) => { setSince(e.target.value); setPage(1) }}
            className="h-8 text-xs w-[150px]"
          />
        </div>
        <div className="space-y-1">
          <UILabel className="text-[10px] text-muted-foreground">To</UILabel>
          <Input
            type="date"
            value={until}
            onChange={(e) => { setUntil(e.target.value); setPage(1) }}
            className="h-8 text-xs w-[150px]"
          />
        </div>
        <div className="space-y-1">
          <UILabel className="text-[10px] text-muted-foreground">Status</UILabel>
          <Select value={successFilter} onValueChange={(v) => { setSuccessFilter(v as "all" | "true" | "false"); setPage(1) }}>
            <SelectTrigger className="h-8 text-xs w-[120px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All</SelectItem>
              <SelectItem value="true">Success only</SelectItem>
              <SelectItem value="false">Failures only</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <Button variant="outline" size="sm" className="h-8 text-xs" onClick={load} disabled={loading}>
          <RefreshCw className={cn("w-3.5 h-3.5 mr-1", loading && "animate-spin")} /> Refresh
        </Button>
        <div className="ml-auto text-xs text-muted-foreground py-1">
          {total} entr{total === 1 ? "y" : "ies"}
        </div>
      </div>

      {/* Table */}
      {loading ? (
        <div className="space-y-2">
          {[0, 1, 2, 3].map((i) => <div key={i} className="h-12 rounded-md bg-muted/40 animate-pulse" />)}
        </div>
      ) : entries.length === 0 ? (
        <div className="text-center py-8">
          <ListTree className="w-10 h-10 mx-auto text-muted-foreground/40 mb-3" />
          <div className="text-sm text-muted-foreground">No execution entries match your filters.</div>
        </div>
      ) : (
        <div className="rounded-md border overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-muted/40">
              <tr className="text-left">
                <th className="px-3 py-2 font-medium">When</th>
                {!ruleId && <th className="px-3 py-2 font-medium">Rule</th>}
                <th className="px-3 py-2 font-medium">Trigger</th>
                <th className="px-3 py-2 font-medium">Action</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium">Details</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.id} className="border-t hover:bg-accent/30">
                  <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">
                    {new Date(e.createdAt).toLocaleString()}
                  </td>
                  {!ruleId && (
                    <td className="px-3 py-2 truncate max-w-[160px]" title={e.ruleName}>
                      {e.ruleName || <span className="text-muted-foreground">—</span>}
                    </td>
                  )}
                  <td className="px-3 py-2">
                    <Badge variant="outline" className="text-[10px] h-5 px-1.5 py-0 font-normal">
                      {TRIGGER_LABELS[e.triggerType as TriggerType] || e.triggerType}
                    </Badge>
                  </td>
                  <td className="px-3 py-2">
                    <Badge variant="secondary" className="text-[10px] h-5 px-1.5 py-0 font-normal">
                      {ACTION_LABELS[e.actionType as ActionType] || e.actionType}
                    </Badge>
                  </td>
                  <td className="px-3 py-2">
                    {e.success ? (
                      <span className="inline-flex items-center gap-1 text-emerald-600">
                        <ShieldCheck className="w-3.5 h-3.5" /> Success
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-red-600">
                        <AlertCircle className="w-3.5 h-3.5" /> Failed
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-muted-foreground max-w-[260px] truncate" title={e.errorMessage || ""}>
                    {e.errorMessage || <span className="text-muted-foreground/50">—</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="text-muted-foreground">
            Page {page} of {totalPages}
          </span>
          <div className="flex items-center gap-1">
            <Button variant="outline" size="sm" className="h-8" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}>
              Prev
            </Button>
            <Button variant="outline" size="sm" className="h-8" disabled={page >= totalPages || loading} onClick={() => setPage((p) => p + 1)}>
              Next
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
