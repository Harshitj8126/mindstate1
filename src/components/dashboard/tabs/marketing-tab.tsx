"use client"

import { useState } from "react"
import { Megaphone, Send, Sparkles, Package } from "lucide-react"
import { cn } from "@/lib/utils"
import type { MeResponse } from "@/lib/api-client"
import { BroadcastsTab } from "./broadcasts-tab"
import { CampaignsTab } from "./campaigns-tab"
import { R5MarketingSubTab } from "./r5-marketing-sub-tab"
import { R4InventorySubTab } from "./r4-inventory-sub-tab"

type SubTab = "ai-marketing" | "ai-inventory" | "broadcasts" | "campaigns"

const SUB_TABS: { id: SubTab; label: string; icon: any }[] = [
  { id: "ai-marketing", label: "AI Marketing", icon: Sparkles },
  { id: "ai-inventory", label: "AI Inventory", icon: Package },
  { id: "broadcasts", label: "Broadcasts", icon: Megaphone },
  { id: "campaigns", label: "Campaigns", icon: Send },
]

interface Props {
  me: MeResponse
  onRefresh: () => void
}

/**
 * Marketing consolidated tab.
 * Internal sub-tabs:
 *   - AI Marketing (R5): proposals, active campaigns, segments, A/B tests, ROI
 *   - Broadcasts: manual broadcast composition + delivery tracking
 *   - Campaigns: manual multi-step campaign creation + enrollment
 *
 * Mobile-first: sub-tab nav is full-width + horizontally scrollable on small screens.
 */
export function MarketingTab({ me, onRefresh }: Props) {
  const [sub, setSub] = useState<SubTab>("ai-marketing")

  return (
    <div className="space-y-4 md:space-y-6">
      {/* Sub-tab nav — full-width on mobile, inline on desktop */}
      <div className="-mx-4 px-4 md:mx-0 md:px-0 sticky top-16 z-10 bg-background/95 backdrop-blur-md md:static md:top-auto md:bg-transparent md:backdrop-blur-none py-2 md:py-0">
        <div
          role="tablist"
          aria-label="Marketing sub-sections"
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
                    : "text-muted-foreground hover:text-foreground hover:bg-background/50",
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
        {sub === "ai-marketing" && <R5MarketingSubTab me={me} onRefresh={onRefresh} />}
        {sub === "ai-inventory" && <R4InventorySubTab me={me} onRefresh={onRefresh} />}
        {sub === "broadcasts" && <BroadcastsTab me={me} onRefresh={onRefresh} />}
        {sub === "campaigns" && <CampaignsTab me={me} onRefresh={onRefresh} />}
      </div>
    </div>
  )
}
