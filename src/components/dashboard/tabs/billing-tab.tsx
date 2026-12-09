"use client"

import { useEffect, useState } from "react"
import {
  CreditCard, Download, Check, Zap, Crown, Rocket, ShieldCheck, Loader2,
  Bot, Brain, Megaphone, Users2, Sparkles, TrendingUp, AlertTriangle,
  MessageSquare, Database,
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Progress } from "@/components/ui/progress"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { api, type MeResponse } from "@/lib/api-client"
import {
  PLANS,
  AI_EMPLOYEE_TIER_LIST,
  formatINR,
  type AiEmployeeTier,
} from "@/lib/plans"
import { toast } from "sonner"
import { cn } from "@/lib/utils"

// ─── Razorpay checkout script loader (idempotent) ─────────────────────────
declare global {
  interface Window {
    Razorpay?: new (options: any) => {
      on: (event: string, cb: (resp: any) => void) => void
      open: () => void
    }
  }
}
function loadRazorpayScript(): Promise<void> {
  return new Promise((resolve, reject) => {
    if (typeof window === "undefined" || window.Razorpay) return resolve()
    const s = document.createElement("script")
    s.src = "https://checkout.razorpay.com/v1/checkout.js"
    s.async = true
    s.onload = () => resolve()
    s.onerror = () => reject(new Error("Failed to load Razorpay checkout script"))
    document.body.appendChild(s)
  })
}

interface RazorpayCreateResponse {
  success: boolean
  mode: "dev" | "live"
  subscriptionId?: string
  shortUrl?: string
  amount?: number
  currency?: string
  plan: string
  billingCycle: "monthly" | "annual"
  keyId?: string
  checkout?: {
    name: string
    description: string
    subscription_id: string
    amount: number
    currency: string
    prefill: { name: string; email: string; contact: string }
    notes: Record<string, string>
  }
  error?: string
}

interface RazorpayVerifyResponse {
  success: boolean
  verified: boolean
  plan: string
  billingCycle: "monthly" | "annual"
  amount: number
  currentPeriodEnd: string
  invoice: { invoiceNumber: string; amount: number }
  message: string
}

// ─── Types from /api/v1/billing/usage ────────────────────────────────────────
interface UsageMetricResponse {
  metric: string
  used: number
  limit: number
  remaining: number
  overage: number
  overageCost: number
  unlimited: boolean
  percentUsed: number
  addon: {
    id: string
    name: string
    description: string
    unit: string
    pricePerUnit: number
    metric: string
  } | null
}

interface UsageSummaryResponse {
  tenantId: string
  monthKey: string
  tier: string
  isAiEmployeeTier: boolean
  aiTier: AiEmployeeTier | null
  metrics: UsageMetricResponse[]
  cost: {
    basePlan: number
    extraRoles: number
    usageOverages: number
    total: number
  }
  activeRoles: {
    roleId: string
    roleName: string
    monthlyFee: number
    includedInTier: boolean
  }[]
  addons: Array<{
    id: string
    name: string
    description: string
    unit: string
    pricePerUnit: number
    metric: string
  }>
  aiTiers: AiEmployeeTier[]
}

const METRIC_LABELS: Record<string, { label: string; icon: any; suffix: string }> = {
  queries: { label: "Customer Queries", icon: MessageSquare, suffix: "queries" },
  broadcasts: { label: "Broadcast Messages", icon: Megaphone, suffix: "messages" },
  content_generation: { label: "AI Content Generations", icon: Sparkles, suffix: "generations" },
  voice_queries: { label: "Voice Queries (future)", icon: Zap, suffix: "queries" },
  storage_mb: { label: "Document Storage", icon: Database, suffix: "MB" },
}

export function BillingTab({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const [data, setData] = useState<any>(null)
  const [usage, setUsage] = useState<UsageSummaryResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [upgrading, setUpgrading] = useState<string | null>(null)
  const [checkoutBusy, setCheckoutBusy] = useState<string | null>(null)

  const load = () => {
    Promise.all([
      api.get<any>("/api/v1/billing/subscription").catch(() => null),
      api.get<UsageSummaryResponse>("/api/v1/billing/usage").catch(() => null),
    ]).then(([sub, usageRes]) => {
      if (sub) setData(sub)
      if (usageRes) setUsage(usageRes)
    }).finally(() => setLoading(false))
  }

  useEffect(() => { load() }, [])

  // ─── Upgrade flow: handles BOTH legacy plan ids AND AI Employee tier ids ──
  const handleUpgrade = async (plan: string, billingCycle: "monthly" | "annual") => {
    setUpgrading(plan)
    try {
      const res = await api.post<{ message: string }>("/api/v1/billing/subscription", { plan, billingCycle })
      toast.success(res.message)
      load()
      onRefresh()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setUpgrading(null)
    }
  }

  // ─── Razorpay checkout flow ─────────────────────────────────────────────
  const handleRazorpayCheckout = async (plan: string, billingCycle: "monthly" | "annual") => {
    const key = `${plan}:${billingCycle}`
    setCheckoutBusy(key)
    try {
      const createRes = await api.post<RazorpayCreateResponse>("/api/v1/billing/razorpay/create", { plan, billingCycle })
      if (!createRes.success || !createRes.subscriptionId) {
        throw new Error(createRes.error || "Could not create Razorpay subscription")
      }

      let paymentId = ""
      let signature = ""
      let subscriptionId = createRes.subscriptionId

      if (createRes.mode === "dev") {
        paymentId = `pay_dev_${Math.random().toString(36).slice(2, 14)}`
        signature = `sig_dev_${Math.random().toString(36).slice(2, 24)}`
      } else {
        if (!createRes.checkout) throw new Error("Missing checkout config")
        try {
          await loadRazorpayScript()
        } catch (e: any) {
          throw new Error("Could not load Razorpay checkout. Check your network.")
        }
        if (!window.Razorpay) throw new Error("Razorpay SDK not loaded")

        const checkoutResult = await new Promise<{ paymentId: string; signature: string; subscriptionId: string }>((resolve, reject) => {
          const rzp = new window.Razorpay!({
            key: createRes.keyId,
            subscription_id: createRes.checkout!.subscription_id,
            name: createRes.checkout!.name,
            description: createRes.checkout!.description,
            amount: createRes.checkout!.amount,
            currency: createRes.checkout!.currency,
            prefill: createRes.checkout!.prefill,
            notes: createRes.checkout!.notes,
            theme: { color: "#145A32" },
            handler: (resp: any) => {
              resolve({
                paymentId: resp.razorpay_payment_id || "",
                signature: resp.razorpay_signature || "",
                subscriptionId: resp.razorpay_subscription_id || createRes.subscriptionId || "",
              })
            },
            modal: {
              ondismiss: () => reject(new Error("Checkout dismissed by user")),
            },
          })
          rzp.on("payment.failed", (resp: any) => {
            reject(new Error(resp?.error?.description || "Payment failed"))
          })
          rzp.open()
        })
        paymentId = checkoutResult.paymentId
        signature = checkoutResult.signature
        subscriptionId = checkoutResult.subscriptionId || createRes.subscriptionId || ""
      }

      const verifyRes = await api.post<RazorpayVerifyResponse>("/api/v1/billing/razorpay/verify", {
        razorpay_payment_id: paymentId,
        razorpay_subscription_id: subscriptionId,
        razorpay_signature: signature,
        plan,
        billingCycle,
      })

      toast.success(verifyRes.message)
      load()
      onRefresh()
    } catch (err: any) {
      toast.error(err.message || "Razorpay checkout failed")
    } finally {
      setCheckoutBusy(null)
    }
  }

  if (loading) return <div className="text-sm text-muted-foreground animate-pulse">Loading billing…</div>

  const sub = data?.subscription
  const usageData = data?.usage
  const invoices = data?.invoices || []

  const isAiTier = sub?.isAiEmployeeTier ?? false
  const currentAiTier = sub?.aiTierConfig ?? usage?.aiTier ?? null

  return (
    <div className="space-y-6">
      {/* ─── AI Employee Tier Cards (P08) ───────────────────────────────────── */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Users2 className="w-4 h-4" /> AI Employee Plans
          </CardTitle>
          <p className="text-sm text-muted-foreground">
            Hire your AI workforce — from a basic chatbot to a full team of 7 AI employees.
            Includes roles, proactive features, and usage limits.
          </p>
        </CardHeader>
        <CardContent>
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {AI_EMPLOYEE_TIER_LIST.map((tier) => {
              const isCurrent = sub?.plan === tier.id
              const icon = tier.id === "ai_chatbot" ? Bot
                : tier.id === "ai_assistant" ? Brain
                : tier.id === "ai_employee" ? Users2
                : Crown
              const Icon = icon
              return (
                <Card
                  key={tier.id}
                  className={cn(
                    "relative flex flex-col",
                    tier.popular && "border-brand border-2",
                    isCurrent && "ring-2 ring-brand",
                  )}
                >
                  {tier.popular && (
                    <div className="absolute -top-3 left-1/2 -translate-x-1/2 px-3 py-0.5 bg-brand text-brand-foreground text-xs font-medium rounded-full">
                      Popular
                    </div>
                  )}
                  <CardContent className="p-4 flex-1 flex flex-col">
                    <div className="flex items-center gap-2 mb-1">
                      <Icon className="w-4 h-4 text-brand" />
                      <span className="font-semibold">{tier.name}</span>
                    </div>
                    <div className="text-2xl font-bold mb-1">
                      {formatINR(tier.monthly)}
                      <span className="text-sm font-normal text-muted-foreground">/mo</span>
                    </div>
                    <div className="text-xs text-muted-foreground mb-3">{tier.tagline}</div>
                    <ul className="space-y-1 text-xs mb-3 flex-1">
                      {tier.features.map((f, i) => (
                        <li key={i} className="flex gap-1.5">
                          <Check className="w-3 h-3 text-brand mt-0.5 shrink-0" />
                          <span>{f}</span>
                        </li>
                      ))}
                    </ul>
                    <Button
                      size="sm"
                      className={cn("w-full", !isCurrent && "bg-brand hover:bg-brand/90 text-brand-foreground")}
                      variant={isCurrent ? "outline" : "default"}
                      disabled={isCurrent || upgrading === tier.id}
                      onClick={() => handleUpgrade(tier.id, "monthly")}
                    >
                      {isCurrent ? "Current plan" : upgrading === tier.id ? (
                        <><Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> Upgrading…</>
                      ) : (
                        <>Upgrade to {tier.name}</>
                      )}
                    </Button>
                    {!isCurrent && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="w-full mt-1 text-xs"
                        disabled={upgrading === tier.id}
                        onClick={() => handleUpgrade(tier.id, "annual")}
                      >
                        {upgrading === tier.id ? "Processing…" : `Annual — ${formatINR(tier.annual)}/yr (2 months free)`}
                      </Button>
                    )}
                  </CardContent>
                </Card>
              )
            })}
          </div>
        </CardContent>
      </Card>

      {/* ─── Current Plan ─────────────────────────────────────────────────────── */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <CreditCard className="w-4 h-4" /> Current Plan
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid md:grid-cols-2 gap-6">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <span className="text-2xl font-bold">
                  {currentAiTier?.name || sub?.planConfig?.name || "Growth"}
                </span>
                <Badge className={cn(
                  sub?.status === "trialing" ? "bg-amber-100 text-amber-700 hover:bg-amber-100" : "bg-green-100 text-green-700 hover:bg-green-100",
                  "capitalize",
                )}>
                  {sub?.status || "trialing"}
                </Badge>
                {isAiTier && (
                  <Badge className="bg-brand text-brand-foreground hover:bg-brand">
                    AI Employee Tier
                  </Badge>
                )}
              </div>
              <div className="text-sm text-muted-foreground mb-3">
                {currentAiTier?.tagline || sub?.planConfig?.tagline}
              </div>
              <div className="space-y-1 text-sm">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Amount</span>
                  <span className="font-medium">{formatINR(sub?.amount || 0)}/month</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Current period</span>
                  <span className="font-medium">
                    {sub?.currentPeriodEnd ? new Date(sub.currentPeriodEnd).toLocaleDateString() : "—"}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Billing</span>
                  <span className="font-medium">UPI AutoPay</span>
                </div>
              </div>
            </div>
            <div>
              <div className="text-sm font-medium mb-2">Usage this month</div>
              <div className="space-y-3">
                <div>
                  <div className="flex justify-between text-sm mb-1">
                    <span className="text-muted-foreground">Queries</span>
                    <span>{usageData?.queriesUsed || 0} / {usageData?.queryLimit || 0}</span>
                  </div>
                  <Progress value={usageData?.usagePercent || 0} className="h-2" />
                </div>
                <div className="text-xs text-muted-foreground">
                  {usageData?.usagePercent || 0}% of monthly limit used
                </div>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* ─── Monthly Usage Breakdown (P08) ──────────────────────────────────── */}
      {usage && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <TrendingUp className="w-4 h-4" /> Monthly Usage Breakdown
            </CardTitle>
            <p className="text-sm text-muted-foreground">
              Current month ({usage.monthKey}) usage vs your plan limits. Overages are billed per-unit on the next invoice.
            </p>
          </CardHeader>
          <CardContent>
            <div className="space-y-4">
              {usage.metrics.map((m) => {
                const meta = METRIC_LABELS[m.metric] || { label: m.metric, icon: TrendingUp, suffix: "" }
                const Icon = meta.icon
                const overLimit = m.percentUsed >= 100
                return (
                  <div key={m.metric}>
                    <div className="flex justify-between text-sm mb-1.5">
                      <span className="text-muted-foreground flex items-center gap-1.5">
                        <Icon className="w-3.5 h-3.5" /> {meta.label}
                      </span>
                      <span className={cn("font-medium", overLimit && "text-amber-600")}>
                        {m.used.toLocaleString("en-IN")} / {m.unlimited ? "Unlimited" : m.limit.toLocaleString("en-IN")} {meta.suffix}
                      </span>
                    </div>
                    <Progress
                      value={Math.min(100, m.percentUsed)}
                      className={cn("h-2", overLimit && "[&>div]:bg-amber-500")}
                    />
                    <div className="flex justify-between text-xs mt-1">
                      <span className={cn("text-muted-foreground", overLimit && "text-amber-600 font-medium")}>
                        {m.unlimited ? "Unlimited tier" : `${m.percentUsed}% used`}
                        {overLimit && " — over limit!"}
                      </span>
                      {m.overageCost > 0 ? (
                        <span className="text-amber-600 font-medium">
                          Projected overage: {formatINR(m.overageCost)}
                          {m.addon && ` (${formatINR(m.addon.pricePerUnit)}/${m.addon.unit})`}
                        </span>
                      ) : m.addon ? (
                        <span className="text-muted-foreground">
                          {formatINR(m.addon.pricePerUnit)}/{m.addon.unit} for overages
                        </span>
                      ) : null}
                    </div>
                  </div>
                )
              })}
            </div>
          </CardContent>
        </Card>
      )}

      {/* ─── Total Monthly Cost Breakdown (P08) ────────────────────────────── */}
      {usage && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <CreditCard className="w-4 h-4" /> Monthly Cost Breakdown
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Base {usage.isAiEmployeeTier ? "AI Employee tier" : "plan"}</span>
                <span className="font-medium">{formatINR(usage.cost.basePlan)}/mo</span>
              </div>
              {usage.cost.extraRoles > 0 && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Extra role add-ons</span>
                  <span className="font-medium">{formatINR(usage.cost.extraRoles)}/mo</span>
                </div>
              )}
              {usage.cost.usageOverages > 0 && (
                <div className="flex justify-between text-amber-700">
                  <span className="flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5" /> Projected usage overages
                  </span>
                  <span className="font-medium">{formatINR(usage.cost.usageOverages)}/mo</span>
                </div>
              )}
              <div className="border-t pt-2 flex justify-between text-base font-semibold">
                <span>Total monthly cost</span>
                <span>{formatINR(usage.cost.total)}/mo</span>
              </div>
            </div>
            <div className="mt-3 text-xs text-muted-foreground">
              GST (18% — HSN 998314, CGST @9% + SGST @9%) applied on the next invoice.
              Overages are calculated from your current-month usage and may change.
            </div>
          </CardContent>
        </Card>
      )}

      {/* ─── Active AI Employee Roles + Add-ons (P08) ──────────────────────── */}
      {usage && usage.activeRoles.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Users2 className="w-4 h-4" /> Active AI Employee Roles
            </CardTitle>
            <p className="text-sm text-muted-foreground">
              Roles included in your tier are free. Add-on roles are billed at their monthly fee on top of the tier price.
            </p>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-xs">Role</TableHead>
                  <TableHead className="text-xs">Status</TableHead>
                  <TableHead className="text-xs text-right">Monthly Fee</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {usage.activeRoles.map((r) => (
                  <TableRow key={r.roleId}>
                    <TableCell className="text-sm font-medium">
                      {r.roleId} — {r.roleName}
                    </TableCell>
                    <TableCell>
                      <Badge variant={r.includedInTier ? "secondary" : "default"} className="text-[10px]">
                        {r.includedInTier ? "Included in tier" : "Add-on"}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-sm text-right font-medium">
                      {r.includedInTier ? "Free" : formatINR(r.monthlyFee)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* ─── Upgrade to AI Employee CTA ─────────────────────────────────────── */}
      {!isAiTier && (
        <Card className="bg-gradient-to-br from-brand/10 to-brand/5 border-brand/30">
          <CardContent className="p-6 flex flex-col md:flex-row items-start md:items-center gap-4">
            <div className="w-12 h-12 rounded-full bg-brand/20 flex items-center justify-center shrink-0">
              <Sparkles className="w-6 h-6 text-brand" />
            </div>
            <div className="flex-1">
              <h3 className="font-semibold text-base mb-1">Upgrade to an AI Employee plan</h3>
              <p className="text-sm text-muted-foreground">
                Get proactive AI employees that handle customer chats, send reminders, run campaigns, generate insights — 24x7.
                Plans start at {formatINR(999)}/mo with the AI Chatbot tier.
              </p>
            </div>
            <Button
              className="bg-brand hover:bg-brand/90 text-brand-foreground shrink-0"
              onClick={() => handleUpgrade("ai_assistant", "monthly")}
              disabled={upgrading === "ai_assistant"}
            >
              {upgrading === "ai_assistant" ? (
                <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Upgrading…</>
              ) : (
                <>Upgrade to AI Assistant — {formatINR(1999)}/mo</>
              )}
            </Button>
          </CardContent>
        </Card>
      )}

      {/* ─── Usage Add-on Pricing (P08) ──────────────────────────────────────── */}
      {usage && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Zap className="w-4 h-4" /> Usage-Based Add-ons
            </CardTitle>
            <p className="text-sm text-muted-foreground">
              Per-unit pricing for usage beyond your plan limits. Billed on the next invoice cycle.
            </p>
          </CardHeader>
          <CardContent>
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {usage.addons.map((addon) => (
                <div key={addon.id} className="rounded-lg border p-3 space-y-1">
                  <div className="font-medium text-sm">{addon.name}</div>
                  <div className="text-lg font-bold">{formatINR(addon.pricePerUnit)}<span className="text-xs font-normal text-muted-foreground">/{addon.unit}</span></div>
                  <div className="text-xs text-muted-foreground">{addon.description}</div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* ─── Legacy Chatbot Plans ───────────────────────────────────────────── */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Chatbot-Only Plans</CardTitle>
          <p className="text-sm text-muted-foreground">
            Basic chatbot tiers without proactive AI features. Upgrade to an AI Employee plan above for full proactive capabilities.
          </p>
        </CardHeader>
        <CardContent>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {Object.values(PLANS).filter((p) => p.id !== "student").map((plan) => {
              const isCurrent = sub?.plan === plan.id
              return (
                <Card key={plan.id} className={cn("relative", plan.popular && "border-brand border-2", isCurrent && "ring-2 ring-brand")}>
                  {plan.popular && <div className="absolute -top-3 left-1/2 -translate-x-1/2 px-3 py-0.5 bg-brand text-brand-foreground text-xs font-medium rounded-full">Popular</div>}
                  <CardContent className="p-4">
                    <div className="flex items-center gap-2 mb-1">
                      {plan.id === "starter" && <Zap className="w-4 h-4 text-brand" />}
                      {plan.id === "growth" && <Rocket className="w-4 h-4 text-brand" />}
                      {(plan.id === "professional" || plan.id === "business") && <Crown className="w-4 h-4 text-brand" />}
                      <span className="font-semibold">{plan.name}</span>
                    </div>
                    <div className="text-2xl font-bold mb-1">{formatINR(plan.monthly)}<span className="text-sm font-normal text-muted-foreground">/mo</span></div>
                    <div className="text-xs text-muted-foreground mb-3">{plan.tagline}</div>
                    <ul className="space-y-1 text-xs mb-3">
                      <li>✓ {plan.queryLimit.toLocaleString()} queries/month</li>
                      <li>✓ {plan.maxChatbots === 0 ? "Unlimited" : plan.maxChatbots} chatbot{plan.maxChatbots === 1 ? "" : "s"}</li>
                      <li>✓ {plan.maxDocPages === 0 ? "Unlimited" : `${plan.maxDocPages} pages`} documents</li>
                      <li>✓ {plan.whatsapp ? "WhatsApp + Website" : "Website widget only"}</li>
                      {plan.maxPosConnections > 0 && <li>✓ {plan.maxPosConnections} POS connection{plan.maxPosConnections > 1 ? "s" : ""}</li>}
                    </ul>
                    <Button
                      size="sm"
                      className={cn("w-full", !isCurrent && "bg-brand hover:bg-brand/90 text-brand-foreground")}
                      variant={isCurrent ? "outline" : "default"}
                      disabled={isCurrent || checkoutBusy === `${plan.id}:monthly`}
                      onClick={() => handleRazorpayCheckout(plan.id, "monthly")}
                    >
                      {isCurrent ? "Current plan" : checkoutBusy === `${plan.id}:monthly` ? (
                        <><Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> Creating checkout…</>
                      ) : (
                        <><ShieldCheck className="w-3.5 h-3.5 mr-1.5" /> Pay with Razorpay</>
                      )}
                    </Button>
                    {!isCurrent && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="w-full mt-1 text-xs"
                        disabled={checkoutBusy === `${plan.id}:annual`}
                        onClick={() => handleRazorpayCheckout(plan.id, "annual")}
                      >
                        {checkoutBusy === `${plan.id}:annual` ? "Processing annual…" : `Annual — ${formatINR(plan.annual)}/yr (2 months free) via Razorpay`}
                      </Button>
                    )}
                  </CardContent>
                </Card>
              )
            })}
          </div>
        </CardContent>
      </Card>

      {/* ─── Invoices ────────────────────────────────────────────────────────── */}
      <Card>
        <CardHeader><CardTitle className="text-base">Invoice History</CardTitle></CardHeader>
        <CardContent>
          {invoices.length === 0 ? (
            <div className="text-sm text-muted-foreground text-center py-6">
              No invoices yet. Your first invoice will be generated when your trial ends.
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-xs">Invoice #</TableHead>
                  <TableHead className="text-xs">Period</TableHead>
                  <TableHead className="text-xs text-right">Amount</TableHead>
                  <TableHead className="text-xs">Status</TableHead>
                  <TableHead className="text-xs"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {invoices.map((inv: any) => (
                  <TableRow key={inv.id}>
                    <TableCell className="text-xs font-mono">{inv.invoiceNumber || inv.id}</TableCell>
                    <TableCell className="text-xs">
                      {new Date(inv.periodStart).toLocaleDateString()} - {new Date(inv.periodEnd).toLocaleDateString()}
                    </TableCell>
                    <TableCell className="text-sm text-right font-medium">₹{inv.amount}</TableCell>
                    <TableCell><Badge variant="secondary" className="text-[10px] capitalize">{inv.status}</Badge></TableCell>
                    <TableCell><Button variant="ghost" size="sm"><Download className="w-3.5 h-3.5" /></Button></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          <div className="mt-3 text-xs text-muted-foreground">
            All invoices are GST-compliant (HSN 998314). CGST/SGST breakdown included. Sent to your registered email.
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
