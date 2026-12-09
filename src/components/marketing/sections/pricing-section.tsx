"use client"

import { useState } from "react"
import { Check, Sparkles, Zap } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { PLANS, BUNDLES, PLAN_LIST, formatINR } from "@/lib/plans"
import { cn } from "@/lib/utils"

export function PricingSection({ onCTA, fullPage = false }: { onCTA: (plan?: string) => void; fullPage?: boolean }) {
  const [billingCycle, setBillingCycle] = useState<"monthly" | "annual">("monthly")
  const [tab, setTab] = useState<"ai" | "live" | "bundle">("bundle")

  return (
    <section id="pricing" className={fullPage ? "py-12 md:py-16" : "py-16 md:py-24"}>
      <div className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="text-center max-w-3xl mx-auto mb-10">
          <div className="text-xs font-semibold uppercase tracking-wider text-brand mb-3">Pricing</div>
          <h2 className="text-3xl md:text-4xl font-bold tracking-tight mb-4">Simple pricing. No setup fees. Cancel anytime.</h2>
          <p className="text-lg text-muted-foreground">14-day free trial. No credit card required. GST-compliant invoices. UPI AutoPay.</p>
        </div>

        {/* Billing cycle toggle */}
        <div className="flex items-center justify-center gap-3 mb-8">
          <span className={cn("text-sm", billingCycle === "monthly" ? "font-semibold" : "text-muted-foreground")}>Monthly</span>
          <button
            onClick={() => setBillingCycle((c) => (c === "monthly" ? "annual" : "monthly"))}
            className="relative w-12 h-6 rounded-full bg-brand/30 transition-colors data-[on=true]:bg-brand"
            data-on={billingCycle === "annual"}
          >
            <span className={cn("absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform", billingCycle === "annual" && "translate-x-6")} />
          </button>
          <span className={cn("text-sm", billingCycle === "annual" ? "font-semibold" : "text-muted-foreground")}>
            Annual <span className="text-brand text-xs">(2 months free)</span>
          </span>
        </div>

        {/* Tab switch */}
        <div className="flex justify-center mb-8">
          <div className="inline-flex flex-wrap justify-center p-1 bg-secondary rounded-lg gap-0.5">
            {[
              { id: "bundle", label: "MindStack Complete (Bundles)" },
              { id: "ai", label: "AI Chatbot only" },
              { id: "live", label: "Inventory Sync only" },
            ].map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id as any)}
                className={cn(
                  "px-3 sm:px-4 py-2 text-xs sm:text-sm font-medium rounded-md transition-colors whitespace-nowrap",
                  tab === t.id ? "bg-background shadow-sm" : "text-muted-foreground"
                )}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {/* Bundle pricing (default) */}
        {tab === "bundle" && (
          <div className="grid md:grid-cols-3 gap-6 max-w-5xl mx-auto">
            {BUNDLES.map((bundle) => (
              <Card key={bundle.id} className={cn("relative flex flex-col", bundle.popular ? "border-brand border-2 shadow-lg" : "")}>
                {bundle.popular && (
                  <div className="absolute -top-3 left-1/2 -translate-x-1/2 px-3 py-0.5 bg-brand text-brand-foreground text-xs font-medium rounded-full">
                    Most Popular
                  </div>
                )}
                <CardHeader>
                  <CardTitle className="text-lg">{bundle.name}</CardTitle>
                  <div className="text-xs text-muted-foreground">{bundle.includes}</div>
                </CardHeader>
                <CardContent className="flex-1 flex flex-col">
                  <div className="mb-4">
                    <div className="flex items-baseline gap-1">
                      <span className="text-3xl font-bold">{formatINR(bundle.monthly)}</span>
                      <span className="text-sm text-muted-foreground">/month</span>
                    </div>
                    {billingCycle === "annual" && (
                      <div className="text-xs text-muted-foreground mt-1">
                        {formatINR(bundle.annual)}/year · Save {formatINR(bundle.savings * 12)}/year
                      </div>
                    )}
                  </div>
                  <ul className="space-y-2 text-sm mb-6 flex-1">
                    {bundle.features.map((f, i) => (
                      <li key={i} className="flex items-start gap-2">
                        <Check className="w-4 h-4 text-brand shrink-0 mt-0.5" /> {f}
                      </li>
                    ))}
                  </ul>
                  <Button
                    className={bundle.popular ? "bg-brand hover:bg-brand/90 text-brand-foreground" : ""}
                    variant={bundle.popular ? "default" : "outline"}
                    onClick={() => onCTA(bundle.id === "starter-bundle" ? "starter" : bundle.id === "growth-bundle" ? "growth" : "professional")}
                  >
                    Start Free Trial
                  </Button>
                </CardContent>
              </Card>
            ))}
          </div>
        )}

        {/* AI chatbot plans */}
        {tab === "ai" && (
          <div className="grid md:grid-cols-2 lg:grid-cols-5 gap-4">
            {PLAN_LIST.map((plan) => (
              <Card key={plan.id} className={cn("relative flex flex-col", plan.popular ? "border-brand border-2 shadow-lg" : "")}>
                {plan.popular && (
                  <div className="absolute -top-3 left-1/2 -translate-x-1/2 px-3 py-0.5 bg-brand text-brand-foreground text-xs font-medium rounded-full whitespace-nowrap">
                    Most Popular
                  </div>
                )}
                <CardHeader className="pb-2">
                  <CardTitle className="text-base">{plan.name}</CardTitle>
                  <div className="text-xs text-muted-foreground line-clamp-2 h-8">{plan.tagline}</div>
                </CardHeader>
                <CardContent className="flex-1 flex flex-col">
                  <div className="mb-4">
                    <div className="flex items-baseline gap-1">
                      <span className="text-2xl font-bold">{formatINR(plan.monthly)}</span>
                      <span className="text-xs text-muted-foreground">/mo</span>
                    </div>
                    {billingCycle === "annual" && plan.annual > 0 && (
                      <div className="text-[11px] text-muted-foreground mt-0.5">{formatINR(plan.annual)}/yr</div>
                    )}
                  </div>
                  <ul className="space-y-1.5 text-xs mb-4 flex-1">
                    {plan.features.slice(0, 5).map((f, i) => (
                      <li key={i} className="flex items-start gap-1.5">
                        <Check className="w-3 h-3 text-brand shrink-0 mt-0.5" /> {f}
                      </li>
                    ))}
                  </ul>
                  <Button
                    size="sm"
                    className={plan.popular ? "bg-brand hover:bg-brand/90 text-brand-foreground" : ""}
                    variant={plan.popular ? "default" : "outline"}
                    onClick={() => onCTA(plan.id)}
                    disabled={plan.id === "student"}
                  >
                    {plan.id === "student" ? "Free for Students" : "Start Free Trial"}
                  </Button>
                </CardContent>
              </Card>
            ))}
          </div>
        )}

        {/* Inventory sync plans */}
        {tab === "live" && (
          <div className="grid md:grid-cols-3 gap-6 max-w-4xl mx-auto">
            {[
              { id: "basic", name: "Basic Sync", monthly: 299, annual: 2999, features: ["1 POS connection", "Sync every 30 min", "WhatsApp catalogue", "Up to 200 SKUs"], target: "Small kirana, single-outlet food stall" },
              { id: "standard", name: "Standard Sync", monthly: 699, annual: 6999, popular: true, features: ["1 POS connection", "Sync every 5 min", "WhatsApp + website widget", "Up to 1,000 SKUs", "Stock alert notifications", "Out-of-stock flagging"], target: "Restaurant, medical store, electronics shop" },
              { id: "pro", name: "Pro Sync", monthly: 1499, annual: 14999, features: ["2 POS connections", "Near real-time sync", "WhatsApp + website + custom URL", "Unlimited SKUs", "Multi-branch support", "Low-stock auto-alerts"], target: "Multi-outlet restaurant, wholesale distributor" },
            ].map((plan) => (
              <Card key={plan.id} className={cn("relative flex flex-col", plan.popular ? "border-brand border-2 shadow-lg" : "")}>
                {plan.popular && (
                  <div className="absolute -top-3 left-1/2 -translate-x-1/2 px-3 py-0.5 bg-brand text-brand-foreground text-xs font-medium rounded-full">
                    Most Popular
                  </div>
                )}
                <CardHeader>
                  <CardTitle className="text-lg">{plan.name}</CardTitle>
                  <div className="text-xs text-muted-foreground">{plan.target}</div>
                </CardHeader>
                <CardContent className="flex-1 flex flex-col">
                  <div className="mb-4">
                    <div className="flex items-baseline gap-1">
                      <span className="text-3xl font-bold">{formatINR(plan.monthly)}</span>
                      <span className="text-sm text-muted-foreground">/month</span>
                    </div>
                    {billingCycle === "annual" && (
                      <div className="text-xs text-muted-foreground mt-1">{formatINR(plan.annual)}/year</div>
                    )}
                  </div>
                  <ul className="space-y-2 text-sm mb-6 flex-1">
                    {plan.features.map((f, i) => (
                      <li key={i} className="flex items-start gap-2"><Check className="w-4 h-4 text-brand shrink-0 mt-0.5" /> {f}</li>
                    ))}
                  </ul>
                  <Button
                    className={plan.popular ? "bg-brand hover:bg-brand/90 text-brand-foreground" : ""}
                    variant={plan.popular ? "default" : "outline"}
                    onClick={() => onCTA("professional")}
                  >
                    Start Free Trial
                  </Button>
                </CardContent>
              </Card>
            ))}
          </div>
        )}

        {/* Pricing FAQ */}
        <div className="mt-16 max-w-3xl mx-auto">
          <h3 className="text-xl font-semibold mb-6 text-center">Pricing questions</h3>
          <div className="space-y-4">
            {[
              { q: "What happens if I exceed my query limit?", a: "Additional queries return your fallback message instead of an error — so customers are never left hanging. Upgrade anytime for more queries." },
              { q: "Do you offer annual discounts?", a: "Yes — 2 months free (16.7% discount) on all annual plans. Annual billing is shown on each plan card when you toggle the switch." },
              { q: "Is there a setup fee?", a: "No. Free 14-day trial, no credit card required. After trial, pay monthly via UPI AutoPay. Cancel anytime." },
              { q: "Can I switch plans?", a: "Yes, anytime. Upgrades take effect immediately. Downgrades take effect at the next billing cycle. 7-day refund window for new subscriptions." },
              { q: "How does billing work with UPI AutoPay?", a: "Set up once at signup. Monthly payment auto-debited on your billing date. GST-compliant invoice (HSN 998314) emailed and available in dashboard." },
            ].map((item, i) => (
              <div key={i} className="border rounded-lg p-4">
                <div className="font-medium text-sm mb-1">{item.q}</div>
                <div className="text-sm text-muted-foreground">{item.a}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}
