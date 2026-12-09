"use client"

import { useState } from "react"
import { CreditCard, Settings, Wallet } from "lucide-react"
import { cn } from "@/lib/utils"
import type { MeResponse } from "@/lib/api-client"
import { BillingTab } from "./billing-tab"
import { SettingsTab } from "./settings-tab"
import { PaymentGatewaySettings } from "./payment-gateway-settings"

type SubTab = "billing" | "settings" | "payments"

const SUB_TABS: { id: SubTab; label: string; icon: any }[] = [
  { id: "billing", label: "Billing", icon: CreditCard },
  { id: "payments", label: "Payment Gateway", icon: Wallet },
  { id: "settings", label: "Settings", icon: Settings },
]

interface Props {
  me: MeResponse
  onRefresh: () => void
}

/**
 * Billing & Settings consolidated tab.
 * Internal sub-tabs: Billing + Payment Gateway + Settings.
 * Mobile-first: sub-tab nav is full-width on small screens.
 */
export function BillingSettingsTab({ me, onRefresh }: Props) {
  const [sub, setSub] = useState<SubTab>("billing")

  return (
    <div className="space-y-4 md:space-y-6">
      {/* Sub-tab nav — full-width on mobile, inline on desktop */}
      <div className="-mx-4 px-4 md:mx-0 md:px-0 sticky top-16 z-10 bg-background/95 backdrop-blur-md md:static md:top-auto md:bg-transparent md:backdrop-blur-none py-2 md:py-0">
        <div
          role="tablist"
          aria-label="Billing & Settings sub-sections"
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
        {sub === "billing" && <BillingTab me={me} onRefresh={onRefresh} />}
        {sub === "payments" && <PaymentGatewaySettings />}
        {sub === "settings" && <SettingsTab me={me} onRefresh={onRefresh} />}
      </div>
    </div>
  )
}
