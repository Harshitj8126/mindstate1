"use client"

import { useEffect, useState, useCallback } from "react"
import {
  Bot, Users, Sparkles, IndianRupee, ShieldCheck, Zap, Power, RefreshCw,
  ConciergeBell, Briefcase, Headphones, Megaphone, Settings, Calculator, Lightbulb,
  Activity, Clock, Eye,
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { api, type MeResponse } from "@/lib/api-client"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import { StatCard } from "./stat-card"
import { getCategoryAiEmployees } from "@/lib/category-ai-employees"
import { useAppStore } from "@/lib/store"

// ─── Types ──────────────────────────────────────────────────────────────────
interface AiRole {
  roleId: string
  roleName: string
  description: string
  capabilities: string[]
  monthlyFee: number
  isActive: boolean
  autonomyTier: number
  configId: string | null
}

interface ActivityEntry {
  at: string
  role: string
  action: string
  status: string
  detail: string
}

interface Summary {
  totalRoles: number
  activeRoles: number
  totalMonthlyFee: number
}

// ─── Constants ──────────────────────────────────────────────────────────────
const ROLE_ICONS: Record<string, any> = {
  R1: ConciergeBell,
  R2: Briefcase,
  R3: Headphones,
  R4: Megaphone,
  R5: Settings,
  R6: Calculator,
  R7: Lightbulb,
}

const AUTONOMY_TIERS = [
  { tier: 0, label: "Auto", desc: "Acts without asking" },
  { tier: 1, label: "Notify", desc: "Acts + notifies" },
  { tier: 2, label: "Approve", desc: "Needs your approval" },
  { tier: 3, label: "Must Act", desc: "You execute manually" },
]

const ACTIVITY_STATUS_COLOR: Record<string, string> = {
  pending: "bg-amber-100 text-amber-700",
  approved: "bg-blue-100 text-blue-700",
  executed: "bg-green-100 text-green-700",
  rejected: "bg-gray-200 text-gray-600",
  sent: "bg-green-100 text-green-700",
  sending: "bg-purple-100 text-purple-700",
  draft: "bg-gray-100 text-gray-700",
  failed: "bg-red-100 text-red-700",
}

// ─── Main Tab ──────────────────────────────────────────────────────────────────
export function AiEmployeeTab({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const { setDashboardTab } = useAppStore()
  const categoryEmployees = getCategoryAiEmployees(me?.tenant?.businessType)
  const [roles, setRoles] = useState<AiRole[]>([])
  const [activity, setActivity] = useState<ActivityEntry[]>([])
  const [summary, setSummary] = useState<Summary>({ totalRoles: 0, activeRoles: 0, totalMonthlyFee: 0 })
  const [loading, setLoading] = useState(true)
  const [busyRoleId, setBusyRoleId] = useState<string | null>(null)
  // Phase F4: per-role ROI data
  const [roiData, setRoiData] = useState<any>(null)
  // Phase F7: Audit Trail tab toggle
  const [showAuditTrail, setShowAuditTrail] = useState(false)
  const [auditLogs, setAuditLogs] = useState<any[]>([])
  const [auditLoading, setAuditLoading] = useState(false)

  const load = useCallback(() => {
    setLoading(true)
    api.get<{ roles: AiRole[]; activity: ActivityEntry[]; summary: Summary }>("/api/v1/ops/ai-employee").then((d) => {
      setRoles(d.roles || [])
      setActivity(d.activity || [])
      setSummary(d.summary || { totalRoles: 0, activeRoles: 0, totalMonthlyFee: 0 })
    }).catch(() => {}).finally(() => setLoading(false))
    // Phase F4: also fetch ROI data
    api.get<any>("/api/v1/ops/ai-employee/roi?days=30").then((d) => {
      setRoiData(d)
    }).catch(() => {})
  }, [])

  useEffect(() => { load() }, [load])

  // Phase F7: load audit trail
  const loadAuditTrail = useCallback(() => {
    setAuditLoading(true)
    api.get<any>("/api/v1/ops/ai-employee/roi?days=30").then((d) => {
      setAuditLogs(d.recentLogs || [])
    }).catch(() => {}).finally(() => setAuditLoading(false))
  }, [])
  useEffect(() => { if (showAuditTrail) loadAuditTrail() }, [showAuditTrail, loadAuditTrail])

  const handleToggle = async (role: AiRole) => {
    setBusyRoleId(role.roleId)
    try {
      await api.post("/api/v1/ops/ai-employee", { roleId: role.roleId, isActive: !role.isActive })
      toast.success(role.isActive ? `${role.roleName} deactivated` : `${role.roleName} activated`)
      load(); onRefresh()
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      setBusyRoleId(null)
    }
  }

  const handleAutonomyChange = async (role: AiRole, tier: number) => {
    setBusyRoleId(role.roleId)
    try {
      await api.post("/api/v1/ops/ai-employee", { roleId: role.roleId, autonomyTier: tier })
      toast.success(`${role.roleName} autonomy set to ${AUTONOMY_TIERS.find((a) => a.tier === tier)?.label}`)
      load()
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      setBusyRoleId(null)
    }
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-20 w-full" />
        <div className="grid lg:grid-cols-3 gap-4">
          <Skeleton className="h-32" />
          <Skeleton className="h-32" />
          <Skeleton className="h-32" />
        </div>
        <Skeleton className="h-64 w-full" />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <Card className="border-brand/30 bg-brand/5">
        <CardContent className="p-4 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3">
            <div className="flex items-center justify-center w-10 h-10 rounded-xl bg-brand text-brand-foreground">
              <Bot className="w-5 h-5" />
            </div>
            <div>
              <div className="font-medium">AI Employee Team</div>
              <div className="text-sm text-muted-foreground">7 specialised AI roles you can hire on monthly subscription. Toggle on, set autonomy, and they work 24x7 — like a real employee.</div>
            </div>
          </div>
          <Button onClick={load} variant="outline">
            <RefreshCw className="w-4 h-4 mr-2" />
            Refresh
          </Button>
          <Button onClick={() => setShowAuditTrail(!showAuditTrail)} variant="outline" aria-pressed={showAuditTrail}>
            <Eye className="w-4 h-4 mr-2" />
            Audit Trail
          </Button>
        </CardContent>
      </Card>

      {/* Phase F7: Audit Trail panel */}
      {showAuditTrail && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <Activity className="w-4 h-4" /> Audit Trail — AiActionLog (Last 30 Days)
            </CardTitle>
          </CardHeader>
          <CardContent>
            {auditLoading ? (
              <div className="text-sm text-muted-foreground text-center py-4">Loading...</div>
            ) : auditLogs.length === 0 ? (
              <div className="text-sm text-muted-foreground text-center py-4">
                No audit log entries yet. AI Employee ticks will appear here once they run.
              </div>
            ) : (
              <div className="space-y-1 max-h-96 overflow-y-auto scroll-thin">
                {auditLogs.map((log: any, i: number) => (
                  <div key={i} className="flex items-center gap-2 p-2 rounded-md bg-muted/30 text-xs">
                    <Badge variant="outline" className="text-[10px] shrink-0">{log.roleId || "system"}</Badge>
                    <span className="text-muted-foreground shrink-0 w-40 truncate">{log.actionType}</span>
                    <span className="text-muted-foreground/60 shrink-0">{log.behaviorMode}</span>
                    <span className="flex-1 truncate text-muted-foreground/80">{log.result}</span>
                    <span className="text-muted-foreground/50 shrink-0">{log.duration}ms</span>
                    <span className="text-muted-foreground/40 shrink-0">
                      {new Date(log.createdAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Summary cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard label="Active AI Employees" value={`${summary.activeRoles} / ${summary.totalRoles}`} icon={Power} accent />
        <StatCard label="Total Monthly Fee" value={`₹${summary.totalMonthlyFee.toLocaleString("en-IN")}`} icon={IndianRupee} />
        <StatCard label="Actions Today" value={activity.length} icon={Activity} />
      </div>

      {/* Active team banner */}
      {summary.activeRoles === 0 ? (
        <Card className="border-amber-200 bg-amber-50">
          <CardContent className="p-4 flex items-center gap-3">
            <Sparkles className="w-5 h-5 text-amber-600 shrink-0" />
            <div className="text-sm">
              <span className="font-medium text-amber-800">No AI employees active yet.</span>
              <span className="text-amber-700"> Activate at least one role below to start delegating work to your AI team. Recommended starter: R1 (Receptionist) + R4 (Marketing).</span>
            </div>
          </CardContent>
        </Card>
      ) : (
        <Card className="border-green-200 bg-green-50">
          <CardContent className="p-4 flex items-center gap-3">
            <ShieldCheck className="w-5 h-5 text-green-600 shrink-0" />
            <div className="text-sm">
              <span className="font-medium text-green-800">{summary.activeRoles} AI role{summary.activeRoles > 1 ? "s" : ""} active.</span>
              <span className="text-green-700"> Your AI team is working 24x7 — view today's actions below.</span>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Role cards */}
      <div className="grid lg:grid-cols-2 gap-4">
        {roles.filter((role) => categoryEmployees.some((c) => c.roleId === role.roleId)).map((role) => {
          const cat = categoryEmployees.find((c) => c.roleId === role.roleId)
          const displayTitle = cat?.title || role.roleName
          const displayTagline = cat?.tagline || ""
          const displayDesc = cat?.description || role.description
          const displayCaps = cat?.capabilities || role.capabilities
          const Icon = ROLE_ICONS[role.roleId] || Bot
          const isBusy = busyRoleId === role.roleId
          return (
            <Card
              key={role.roleId}
              className={cn(
                "transition-all",
                role.isActive && "border-brand/40 bg-brand/5 shadow-sm"
              )}
            >
              <CardContent className="p-4">
                <div className="flex items-start gap-3">
                  <div className={cn(
                    "flex items-center justify-center w-10 h-10 rounded-xl shrink-0",
                    role.isActive ? "bg-brand text-brand-foreground" : "bg-secondary text-muted-foreground"
                  )}>
                    <Icon className="w-5 h-5" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-2 mb-1">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold text-sm">{displayTitle}</span>
                          <Badge variant="outline" className="text-[10px] font-mono">{role.roleId}</Badge>
                          {cat && (
                            <Badge variant="secondary" className="text-[9px] bg-brand/10 text-brand border-none">
                              {cat.baseRole}
                            </Badge>
                          )}
                        </div>
                        {displayTagline && (
                          <div className="text-[11px] font-medium text-brand mt-0.5">
                            {displayTagline}
                          </div>
                        )}
                        <div className="text-xs text-muted-foreground mt-1 leading-relaxed">
                          {displayDesc}
                        </div>
                      </div>
                      <Switch
                        checked={role.isActive}
                        onCheckedChange={() => handleToggle(role)}
                        disabled={isBusy}
                      />
                    </div>

                    {/* Capabilities */}
                    <div className="flex flex-wrap gap-1 mt-2.5">
                      {displayCaps.slice(0, 4).map((c) => (
                        <Badge key={c} variant="secondary" className="text-[10px]">{c}</Badge>
                      ))}
                    </div>

                    {/* Footer row */}
                    <div className="flex items-center justify-between gap-3 mt-3 pt-3 border-t">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold">₹{role.monthlyFee.toLocaleString("en-IN")}</span>
                        <span className="text-[10px] text-muted-foreground">/month</span>
                      </div>
                      <div className="flex items-center gap-2">
                        {role.isActive && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setDashboardTab(`ai_employee_${role.roleId}` as any)}
                            className="h-7 text-[11px] bg-brand text-brand-foreground hover:bg-brand/90 hover:text-brand-foreground px-2.5 font-medium border-none shadow-xs"
                          >
                            Open Workspace →
                          </Button>
                        )}
                        <span className="text-[10px] text-muted-foreground">Autonomy:</span>
                        <Select
                          value={String(role.autonomyTier)}
                          onValueChange={(v) => handleAutonomyChange(role, Number(v))}
                          disabled={isBusy || !role.isActive}
                        >
                          <SelectTrigger className="h-7 w-28 text-[11px]"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {AUTONOMY_TIERS.map((a) => (
                              <SelectItem key={a.tier} value={String(a.tier)}>
                                {a.label} · T{a.tier}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                    {!role.isActive && (
                      <div className="text-[10px] text-muted-foreground mt-1 flex items-center gap-1">
                        <Power className="w-3 h-3" /> Activate to enable this role.
                      </div>
                    )}
                    {role.isActive && (
                      <div className="text-[10px] text-green-700 mt-1 flex items-center gap-1">
                        <Zap className="w-3 h-3" /> Active — {AUTONOMY_TIERS.find((a) => a.tier === role.autonomyTier)?.desc}
                      </div>
                    )}
                    {/* Phase F4: per-role ROI strip */}
                    {role.isActive && roiData?.roles && (() => {
                      const r = roiData.roles.find((r: any) => r.roleId === role.roleId)
                      if (!r || r.totalProposals === 0) return null
                      return (
                        <div className="mt-2 p-2 rounded-md bg-muted/50 text-[10px] space-y-0.5">
                          <div className="font-semibold text-muted-foreground">This Month (30 days)</div>
                          <div className="flex justify-between">
                            <span>Actions: {r.totalProposals} ({r.executed} executed)</span>
                            <span>Approval: {(r.approvalRate * 100).toFixed(0)}%</span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-green-700">Value: ₹{r.totalValueInr}</span>
                            <span className="text-red-600">Cost: ₹{r.totalCostInr}</span>
                          </div>
                          <div className="flex justify-between font-semibold">
                            <span>Net: ₹{r.netValueInr}</span>
                          </div>
                        </div>
                      )
                    })()}
                  </div>
                </div>
              </CardContent>
            </Card>
          )
        })}
      </div>

      {/* Activity log */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Activity className="w-4 h-4" /> AI Activity Log — Today
          </CardTitle>
        </CardHeader>
        <CardContent>
          {/* Phase F4: show AiActionLog entries from the ROI endpoint */}
          {roiData?.recentLogs && roiData.recentLogs.length > 0 && (
            <div className="mb-4 space-y-1.5">
              <div className="text-[10px] font-semibold text-muted-foreground mb-1">Recent AI Employee Ticks (AiActionLog)</div>
              {roiData.recentLogs.slice(0, 10).map((log: any, i: number) => (
                <div key={i} className="flex items-start gap-2 p-1.5 rounded-md bg-muted/30 text-[10px]">
                  <Badge variant="outline" className="text-[10px] shrink-0">{log.roleId || "system"}</Badge>
                  <span className="text-muted-foreground shrink-0">{log.actionType}</span>
                  <span className="flex-1 truncate text-muted-foreground/80">{log.result}</span>
                  <span className="text-muted-foreground/60 shrink-0">{log.duration}ms</span>
                </div>
              ))}
            </div>
          )}
          {activity.length === 0 && (!roiData?.recentLogs || roiData.recentLogs.length === 0) ? (
            <div className="text-sm text-muted-foreground text-center py-8">
              <Bot className="w-8 h-8 mx-auto mb-2 opacity-50" />
              No AI actions today yet. Run the proactive cycle (Daily Ops tab) to dispatch reminders, generate insights, and send broadcasts.
            </div>
          ) : (
            <div className="space-y-1.5 max-h-96 overflow-y-auto scroll-thin">
              {activity.map((entry, i) => {
                const role = roles.find((r) => r.roleId === entry.role)
                const Icon = role ? (ROLE_ICONS[entry.role] || Bot) : Bot
                const statusColor = ACTIVITY_STATUS_COLOR[entry.status] || "bg-gray-100 text-gray-700"
                return (
                  <div key={i} className="flex items-start gap-3 p-2 rounded-lg hover:bg-accent/50 transition-colors">
                    <div className={cn("flex items-center justify-center w-7 h-7 rounded-md shrink-0", statusColor)}>
                      <Icon className="w-3.5 h-3.5" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm">{entry.action}</div>
                      <div className="text-[10px] text-muted-foreground flex items-center gap-1.5 mt-0.5">
                        <Badge className={cn("text-[10px]", statusColor)}>{entry.status}</Badge>
                        <span className="flex items-center gap-1"><Clock className="w-3 h-3" />{new Date(entry.at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
                        {role && <span className="text-muted-foreground/70">· {role.roleName}</span>}
                      </div>
                      {entry.detail && (
                        <div className="text-[10px] text-muted-foreground mt-1 line-clamp-2">{entry.detail}</div>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
