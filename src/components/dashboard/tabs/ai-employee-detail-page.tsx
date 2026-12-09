"use client"

import { useEffect, useState, useCallback } from "react"
import {
  Bot, Sparkles, ShieldCheck, Zap, Power, RefreshCw, Send, CheckCircle2,
  Clock, ArrowLeft, AlertCircle, TrendingUp, Cpu, Sliders, MessageSquare, Terminal
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { api, type MeResponse } from "@/lib/api-client"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import { getCategoryAiEmployees, type CategoryAiEmployee } from "@/lib/category-ai-employees"
import { useAppStore } from "@/lib/store"

const AUTONOMY_TIERS = [
  { tier: 0, label: "Tier 0: Full Autonomous", desc: "Acts instantly 24x7 without waiting for approval" },
  { tier: 1, label: "Tier 1: Notify on Action", desc: "Acts immediately and sends summary notification" },
  { tier: 2, label: "Tier 2: Require Approval", desc: "Stages proposal in AI Command Center for your 1-tap sign-off" },
  { tier: 3, label: "Tier 3: Advisory Only", desc: "Drafts recommendations; manual execution required" },
]

interface AiEmployeeDetailPageProps {
  roleId: string
  me: MeResponse
  onRefresh: () => void
}

export function AiEmployeeDetailPage({ roleId, me, onRefresh }: AiEmployeeDetailPageProps) {
  const { setDashboardTab } = useAppStore()
  const [autonomyTier, setAutonomyTier] = useState<number>(0)
  const [isDeactivating, setIsDeactivating] = useState(false)
  const [isSavingTier, setIsSavingTier] = useState(false)
  const [directiveInput, setDirectiveInput] = useState("")
  const [directives, setDirectives] = useState<Array<{ id: string; directive: string; category?: string }>>([])
  const [isSubmittingDirective, setIsSubmittingDirective] = useState(false)

  // Get category archetype
  const categoryEmployees = getCategoryAiEmployees(me?.tenant?.businessType)
  const employeeProfile = categoryEmployees.find((e) => e.roleId === roleId) || {
    roleId: roleId as any,
    baseRole: "AI Specialist",
    title: `AI Employee ${roleId}`,
    tagline: "Autonomous vertical workforce agent",
    monthlyFee: 999,
    description: "Configured for specialized operations.",
    capabilities: ["Automated processing", "Real-time updates", "Multi-channel sync"],
    dutiesToday: ["Active operations running in background"],
    metrics: [
      { label: "Status", value: "Active 24x7" },
      { label: "Efficiency", value: "99.4%" },
      { label: "Response SLA", value: "< 2s" },
    ],
  }

  // Load current autonomy tier + persisted owner directives from DB
  const loadConfig = useCallback(async () => {
    try {
      const [rolesRes, dirRes] = await Promise.all([
        api.get<{ roles: Array<{ roleId: string; autonomyTier: number; isActive: boolean }> }>("/api/v1/ops/ai-employee"),
        api.get<{ directives: Array<{ id: string; directive: string; category?: string }> }>("/api/v1/ai-copilot/directives").catch(() => ({ directives: [] })),
      ])
      const found = rolesRes.roles?.find((r) => r.roleId === roleId)
      if (found) {
        setAutonomyTier(found.autonomyTier ?? 0)
      }
      setDirectives(dirRes.directives || [])
    } catch {
      // ignore
    }
  }, [roleId])

  useEffect(() => {
    loadConfig()
  }, [loadConfig])

  // Handle Autonomy Tier Update
  const handleTierChange = async (newTier: string) => {
    const tierNum = parseInt(newTier, 10)
    setIsSavingTier(true)
    try {
      await api.post("/api/v1/ops/ai-employee", {
        roleId,
        autonomyTier: tierNum,
        isActive: true,
      })
      setAutonomyTier(tierNum)
      toast.success(`Autonomy updated to Tier ${tierNum}`)
      onRefresh()
    } catch (err: any) {
      toast.error(err.message || "Failed to update autonomy tier")
    } finally {
      setIsSavingTier(false)
    }
  }

  // Handle Deactivation
  const handleDeactivate = async () => {
    setIsDeactivating(true)
    try {
      await api.post("/api/v1/ops/ai-employee", {
        roleId,
        isActive: false,
      })
      toast.success(`${employeeProfile.title} deactivated`)
      onRefresh()
      setDashboardTab("ai_copilot")
    } catch (err: any) {
      toast.error(err.message || "Failed to deactivate employee")
      setIsDeactivating(false)
    }
  }

  // Handle Sending Directives (persisted to /api/v1/ai-copilot/directives)
  const handleSendDirective = async (e: React.FormEvent) => {
    e.preventDefault()
    const text = directiveInput.trim()
    if (!text) return
    setIsSubmittingDirective(true)
    try {
      const res = await api.post<{ directive: { id: string; directive: string; category?: string } }>("/api/v1/ai-copilot/directives", {
        directive: `[${roleId}] ${text}`,
        category: "persona",
        rule: { roleId },
      })
      setDirectives((prev) => [res.directive, ...prev])
      toast.success(`Directive persisted for ${employeeProfile.title}`)
      setDirectiveInput("")
    } catch (err: any) {
      toast.error(err?.message || "Failed to save directive")
    } finally {
      setIsSubmittingDirective(false)
    }
  }

  return (
    <div className="space-y-6 max-w-6xl mx-auto pb-12">
      {/* Back button & Role Header Card */}
      <div className="flex items-center gap-2 mb-2">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setDashboardTab("ai_copilot")}
          className="gap-1.5 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Back to AI Command Center
        </Button>
      </div>

      <div className="rounded-2xl border bg-gradient-to-r from-card via-card/90 to-card p-6 shadow-sm relative overflow-hidden">
        <div className="absolute right-0 top-0 w-96 h-96 bg-brand/5 rounded-full blur-3xl pointer-events-none" />

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6 relative z-10">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge className="bg-brand text-brand-foreground font-mono font-bold text-xs px-2.5 py-0.5">
                {employeeProfile.roleId}
              </Badge>
              <Badge variant="outline" className="border-brand/40 text-brand bg-brand/10 text-xs font-semibold">
                {employeeProfile.baseRole}
              </Badge>
              <Badge variant="secondary" className="text-xs bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 font-medium">
                ● Active 24x7
              </Badge>
              <span className="text-xs text-muted-foreground ml-1">
                Vertical: <span className="font-medium text-foreground capitalize">{me?.tenant?.businessType?.replace(/_/g, " ")}</span>
              </span>
            </div>

            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground">
              {employeeProfile.title}
            </h1>
            <p className="text-sm text-muted-foreground max-w-2xl leading-relaxed">
              {employeeProfile.description}
            </p>
          </div>

          {/* Quick Actions (Autonomy & Deactivate) */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 shrink-0">
            <div className="bg-muted/70 p-2 rounded-xl border">
              <div className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1 px-1">
                Autonomy Level
              </div>
              <Select
                value={String(autonomyTier)}
                onValueChange={handleTierChange}
                disabled={isSavingTier}
              >
                <SelectTrigger className="w-[180px] h-8 text-xs bg-background">
                  <SelectValue placeholder="Select Autonomy" />
                </SelectTrigger>
                <SelectContent>
                  {AUTONOMY_TIERS.map((t) => (
                    <SelectItem key={t.tier} value={String(t.tier)} className="text-xs">
                      <div>
                        <div className="font-medium">{t.label}</div>
                        <div className="text-[10px] text-muted-foreground">{t.desc}</div>
                      </div>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <Button
              variant="outline"
              size="sm"
              onClick={handleDeactivate}
              disabled={isDeactivating}
              className="text-red-600 hover:text-red-700 hover:bg-red-50 border-red-200 h-14 sm:h-auto px-4 self-center"
            >
              <Power className="w-3.5 h-3.5 mr-1.5" />
              {isDeactivating ? "Deactivating..." : "Turn Off"}
            </Button>
          </div>
        </div>
      </div>

      {/* Real-time Category Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {employeeProfile.metrics.map((metric, idx) => (
          <Card key={idx} className="border bg-card/80 backdrop-blur">
            <CardContent className="p-4 flex items-center justify-between">
              <div>
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
                  {metric.label}
                </p>
                <p className="text-2xl font-bold tracking-tight text-foreground mt-1">
                  {metric.value}
                </p>
              </div>
              <div className="w-10 h-10 rounded-xl bg-brand/10 text-brand flex items-center justify-center shrink-0">
                {idx === 0 ? <Zap className="w-5 h-5" /> : idx === 1 ? <Clock className="w-5 h-5" /> : <TrendingUp className="w-5 h-5" />}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Main Grid: Duties & Directives */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left Column: Duties & Core Capabilities (2 cols) */}
        <div className="lg:col-span-2 space-y-6">
          {/* Today's Operational Execution Log */}
          <Card className="border shadow-sm">
            <CardHeader className="pb-3 border-b bg-muted/20">
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-base flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                    Today's Automated Operational Duties
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Live operational actions autonomously handled for {me?.tenant?.name}
                  </CardDescription>
                </div>
                <Badge variant="outline" className="text-[11px] font-mono">
                  Live Feed
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="p-4 space-y-3">
              {employeeProfile.dutiesToday.map((duty, idx) => (
                <div
                  key={idx}
                  className="flex items-start gap-3 p-3 rounded-lg border bg-muted/30 text-xs text-foreground"
                >
                  <span className="w-2 h-2 rounded-full bg-emerald-500 mt-1.5 shrink-0 animate-pulse" />
                  <div className="flex-1">
                    <p className="font-medium text-foreground">{duty}</p>
                    <p className="text-[10px] text-muted-foreground mt-0.5">
                      Executed autonomously in compliance with Vertical #{employeeProfile.roleId} policy
                    </p>
                  </div>
                  <Badge variant="secondary" className="text-[10px] shrink-0">
                    Just now
                  </Badge>
                </div>
              ))}
            </CardContent>
          </Card>

          {/* Capabilities Architecture */}
          <Card className="border shadow-sm">
            <CardHeader className="pb-3 border-b bg-muted/20">
              <CardTitle className="text-base flex items-center gap-2">
                <Cpu className="w-4 h-4 text-brand" />
                Active Skillsets & Capabilities
              </CardTitle>
              <CardDescription className="text-xs">
                Fine-tuned models, knowledge graphs and workflows powering {employeeProfile.title}
              </CardDescription>
            </CardHeader>
            <CardContent className="p-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {employeeProfile.capabilities.map((cap, idx) => (
                  <div
                    key={idx}
                    className="flex items-center gap-2.5 p-2.5 rounded-lg border bg-card text-xs"
                  >
                    <div className="w-5 h-5 rounded-md bg-brand/10 text-brand flex items-center justify-center shrink-0">
                      ✓
                    </div>
                    <span className="font-medium text-foreground">{cap}</span>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Right Column: Directives & Owner Controls (1 col) */}
        <div className="space-y-6">
          {/* Direct Boss Directive Box */}
          <Card className="border shadow-sm">
            <CardHeader className="pb-3 border-b bg-muted/20">
              <CardTitle className="text-base flex items-center gap-2">
                <Terminal className="w-4 h-4 text-brand" />
                Owner Directives
              </CardTitle>
              <CardDescription className="text-xs">
                Instruct this AI employee in natural Hinglish or English.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-4 space-y-4">
              <form onSubmit={handleSendDirective} className="space-y-3">
                <Textarea
                  value={directiveInput}
                  onChange={(e) => setDirectiveInput(e.target.value)}
                  placeholder={`E.g. "Aaj shaam ko koi discount mat dena" or "Prioritize dispatch for high-value regular customers"`}
                  className="text-xs resize-none min-h-[90px]"
                />
                <Button
                  type="submit"
                  size="sm"
                  disabled={!directiveInput.trim() || isSubmittingDirective}
                  className="w-full bg-brand text-brand-foreground text-xs gap-1.5"
                >
                  <Send className="w-3.5 h-3.5" />
                  {isSubmittingDirective ? "Assigning Directive..." : "Assign Directive"}
                </Button>
              </form>

              {directives.length > 0 && (
                <div className="space-y-2 pt-2 border-t">
                  <div className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
                    Recent Directives
                  </div>
                  {directives.map((dir) => (
                    <div key={dir.id} className="p-2.5 rounded-md bg-brand/5 border border-brand/20 text-xs">
                      <p className="font-medium text-foreground italic">"{dir.directive}"</p>
                      <span className="text-[10px] text-muted-foreground mt-1 inline-block">
                        Active Directive • Adhered 24x7
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Autonomy & Safety Guardrails */}
          <Card className="border shadow-sm bg-muted/10">
            <CardHeader className="pb-2">
              <CardTitle className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-brand" />
                Operational Guardrails
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs space-y-2.5 text-muted-foreground">
              <div className="flex items-start gap-2">
                <span className="text-brand font-bold">•</span>
                <span>Actions exceeding ₹5,000 automatically trigger 1-tap owner approval.</span>
              </div>
              <div className="flex items-start gap-2">
                <span className="text-brand font-bold">•</span>
                <span>Unrecognized customer disputes are escalated to Unified Inbox immediately.</span>
              </div>
              <div className="flex items-start gap-2">
                <span className="text-brand font-bold">•</span>
                <span>Full audit trail maintained for 365 days.</span>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}
