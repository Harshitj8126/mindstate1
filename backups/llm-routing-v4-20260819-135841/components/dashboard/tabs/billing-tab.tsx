"use client"

import { useEffect, useState } from "react"
import { CreditCard, Download, Check, Zap, Crown, Rocket } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Progress } from "@/components/ui/progress"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { api, type MeResponse } from "@/lib/api-client"
import { PLANS, formatINR } from "@/lib/plans"
import { toast } from "sonner"
import { cn } from "@/lib/utils"

export function BillingTab({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const [data, setData] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [upgrading, setUpgrading] = useState<string | null>(null)

  const load = () => {
    api.get("/api/v1/billing/subscription").then(setData).catch(() => {}).finally(() => setLoading(false))
  }

  useEffect(() => { load() }, [])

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

  if (loading) return <div className="text-sm text-muted-foreground animate-pulse">Loading billing…</div>

  const sub = data?.subscription
  const usage = data?.usage
  const invoices = data?.invoices || []

  return (
    <div className="space-y-6">
      {/* Current plan */}
      <Card>
        <CardHeader><CardTitle className="text-base flex items-center gap-2"><CreditCard className="w-4 h-4" /> Current Plan</CardTitle></CardHeader>
        <CardContent>
          <div className="grid md:grid-cols-2 gap-6">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <span className="text-2xl font-bold">{sub?.planConfig?.name || "Growth"}</span>
                <Badge className={cn(sub?.status === "trialing" ? "bg-amber-100 text-amber-700 hover:bg-amber-100" : "bg-green-100 text-green-700 hover:bg-green-100", "capitalize")}>
                  {sub?.status || "trialing"}
                </Badge>
              </div>
              <div className="text-sm text-muted-foreground mb-3">{sub?.planConfig?.tagline}</div>
              <div className="space-y-1 text-sm">
                <div className="flex justify-between"><span className="text-muted-foreground">Amount</span><span className="font-medium">{formatINR(sub?.amount || 0)}/month</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">Current period</span><span className="font-medium">{sub?.currentPeriodEnd ? new Date(sub.currentPeriodEnd).toLocaleDateString() : "—"}</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">Billing</span><span className="font-medium">UPI AutoPay</span></div>
              </div>
            </div>
            <div>
              <div className="text-sm font-medium mb-2">Usage this month</div>
              <div className="space-y-3">
                <div>
                  <div className="flex justify-between text-sm mb-1">
                    <span className="text-muted-foreground">Queries</span>
                    <span>{usage?.queriesUsed || 0} / {usage?.queryLimit || 0}</span>
                  </div>
                  <Progress value={usage?.usagePercent || 0} className="h-2" />
                </div>
                <div className="text-xs text-muted-foreground">{usage?.usagePercent || 0}% of monthly limit used</div>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Upgrade plans */}
      <Card>
        <CardHeader><CardTitle className="text-base">Change Plan</CardTitle></CardHeader>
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
                      disabled={isCurrent || upgrading === plan.id}
                      onClick={() => handleUpgrade(plan.id, "monthly")}
                    >
                      {isCurrent ? "Current plan" : upgrading === plan.id ? "Upgrading…" : "Switch to this plan"}
                    </Button>
                    {!isCurrent && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="w-full mt-1 text-xs"
                        disabled={upgrading === plan.id}
                        onClick={() => handleUpgrade(plan.id, "annual")}
                      >
                        Annual — {formatINR(plan.annual)}/yr (2 months free)
                      </Button>
                    )}
                  </CardContent>
                </Card>
              )
            })}
          </div>
        </CardContent>
      </Card>

      {/* Invoices */}
      <Card>
        <CardHeader><CardTitle className="text-base">Invoice History</CardTitle></CardHeader>
        <CardContent>
          {invoices.length === 0 ? (
            <div className="text-sm text-muted-foreground text-center py-6">No invoices yet. Your first invoice will be generated when your trial ends.</div>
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
                    <TableCell className="text-xs">{new Date(inv.periodStart).toLocaleDateString()} - {new Date(inv.periodEnd).toLocaleDateString()}</TableCell>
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
