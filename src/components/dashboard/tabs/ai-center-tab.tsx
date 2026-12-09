"use client"

import { useState, lazy, Suspense } from "react"
import { Brain, ShieldCheck, Command, Users2, Sparkles } from "lucide-react"
import { cn } from "@/lib/utils"
import type { MeResponse } from "@/lib/api-client"
import { SmartInsightsTab } from "./smart-insights-tab"
import { ApprovalsTab } from "./approvals-tab"
import { OwnerCommandsTab } from "./owner-commands-tab"
import { AiEmployeeTab } from "./ai-employee-tab"

// R7 Assistant is lazy-loaded from the AI Center (not a standalone nav item)
const R7AssistantTab = lazy(() => import("./r7-assistant-tab").then(m => ({ default: m.R7AssistantTab })))

type SubTab = "insights" | "approvals" | "commands" | "ai-employees" | "r7-assistant"

const SUB_TABS: { id: SubTab; label: string; icon: any }[] = [
  { id: "insights", label: "Insights", icon: Brain },
  { id: "approvals", label: "Approvals", icon: ShieldCheck },
  { id: "commands", label: "Commands", icon: Command },
  { id: "ai-employees", label: "AI Employees", icon: Users2 },
  { id: "r7-assistant", label: "R7 Assistant", icon: Sparkles },
]

interface Props {
  me: MeResponse
  onRefresh: () => void
}

/**
 * AI Center consolidated tab.
 * Internal sub-tabs: Insights + Approvals + Commands + AI Employees.
 * Mobile-first: 4 sub-tab buttons scroll horizontally on small screens.
 */
export function AiCenterTab({ me, onRefresh }: Props) {
  const [sub, setSub] = useState<SubTab>("insights")

  return (
    <div className="space-y-4 md:space-y-6">
      {/* Sub-tab nav — full-width + horizontal scroll on mobile */}
      <div className="-mx-4 px-4 md:mx-0 md:px-0 sticky top-16 z-10 bg-background/95 backdrop-blur-md md:static md:top-auto md:bg-transparent md:backdrop-blur-none py-2 md:py-0">
        <div
          role="tablist"
          aria-label="AI Center sub-sections"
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
        {sub === "insights" && <SmartInsightsTab me={me} onRefresh={onRefresh} />}
        {sub === "approvals" && <ApprovalsTab me={me} onRefresh={onRefresh} />}
        {sub === "commands" && <OwnerCommandsTab me={me} onRefresh={onRefresh} />}
        {sub === "ai-employees" && <AiEmployeeTab me={me} onRefresh={onRefresh} />}
        {sub === "r7-assistant" && (
          <Suspense fallback={<div className="text-sm text-muted-foreground">Loading R7...</div>}>
            <R7AssistantTab />
          </Suspense>
        )}
      </div>
    </div>
  )
}
