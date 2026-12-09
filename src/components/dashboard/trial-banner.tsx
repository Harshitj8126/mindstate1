"use client"

// ════════════════════════════════════════════════════════════════════════════
// PHASE 9 — TRIAL BANNER (dashboard shell)
//
// A sticky banner shown at the top of the dashboard shell (above the tab
// content) that surfaces the tenant's trial state. Owner-only — for
// non-owners the banner is hidden because they can't upgrade anyway.
//
// Behaviour:
//   - Calls GET /api/v1/admin/overview on mount when me.user.role === "owner".
//     Non-owners render nothing (the API would 403 anyway).
//   - If trial.isTrial is false OR trial.daysLeft < 0, render nothing.
//   - daysLeft > 7  → emerald banner: trial is comfortable.
//   - daysLeft 4-7  → amber banner: trial winding down, nag.
//   - daysLeft 1-3  → orange banner: trial almost expired.
//   - daysLeft 0    → red banner: trial expired, AI replies will stop.
//   - The "Upgrade now" button switches the dashboard to the
//     "billing-settings" tab via useAppStore.setDashboardTab.
//
// Dismissal: dismissible (X icon). Dismissal persists in localStorage for
// 24h under `mindstack.trial-banner.dismissed-until`, then re-shows so the
// owner sees the banner again the next day. The dismissal is per-browser
// (not per-tenant) — the owner dismissing on their laptop still sees it on
// their phone, which is the right call (a stolen dismiss shouldn't hide a
// trial-ending banner from the owner forever).
//
// The banner uses the standard shadcn Alert pattern (not the bare Alert
// component — we want custom Tailwind classes per color tier so the banner
// matches the rest of the dashboard's brand-neutral palette).
// ════════════════════════════════════════════════════════════════════════════

import { useEffect, useState } from "react"
import { X, ArrowRight, Sparkles, AlertTriangle, AlertCircle, Clock } from "lucide-react"
import { Button } from "@/components/ui/button"
import { api, type MeResponse } from "@/lib/api-client"
import { useAppStore } from "@/lib/store"
import { cn } from "@/lib/utils"

interface TrialInfo {
  isTrial: boolean
  daysLeft: number
  trialEndsAt: string | null
  status: string
  planName: string
  planTier: string
}

interface OverviewResponse {
  trial: TrialInfo
}

const DISMISS_KEY = "mindstack.trial-banner.dismissed-until"
const DISMISS_MS = 24 * 60 * 60 * 1000 // 24h

export function TrialBanner({ me }: { me: MeResponse }) {
  const isOwner = me.user.role === "owner"
  const [trial, setTrial] = useState<TrialInfo | null>(null)
  const [dismissedUntil, setDismissedUntil] = useState<number | null>(null)
  const setDashboardTab = useAppStore((s) => s.setDashboardTab)

  // Read the persisted dismissal timestamp on mount.
  useEffect(() => {
    if (typeof window === "undefined") return
    try {
      const raw = window.localStorage.getItem(DISMISS_KEY)
      if (raw) {
        const ts = parseInt(raw, 10)
        if (!isNaN(ts)) setDismissedUntil(ts)
      }
    } catch {
      // localStorage may be unavailable (private mode) — silently ignore.
    }
  }, [])

  // Fetch trial state on mount — only for owners. Non-owners get a 403 from
  // the API anyway, so we don't even try.
  useEffect(() => {
    if (!isOwner) return
    let cancelled = false
    api
      .get<OverviewResponse>("/api/v1/admin/overview")
      .then((d) => {
        if (!cancelled) setTrial(d.trial)
      })
      .catch(() => {
        // Silent — the banner is a non-critical surface. If the overview
        // call fails (e.g. tenant has no subscription yet) we just don't
        // show the banner.
      })
    return () => {
      cancelled = true
    }
  }, [isOwner])

  if (!isOwner) return null
  if (!trial) return null
  if (!trial.isTrial || trial.daysLeft < 0) return null

  // Respect the persisted dismissal window.
  const now = Date.now()
  if (dismissedUntil !== null && dismissedUntil > now) return null

  const days = trial.daysLeft
  let tier: {
    container: string
    icon: React.ReactNode
    title: string
    body: string
  }
  if (days > 7) {
    tier = {
      container:
        "bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200",
      icon: <Sparkles className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />,
      title: `Trial: ${days} days left on the ${trial.planName} plan.`,
      body: "You're all set — explore premium features while your trial lasts.",
    }
  } else if (days >= 4) {
    tier = {
      container:
        "bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200",
      icon: <Clock className="w-5 h-5 text-amber-600 dark:text-amber-400" />,
      title: `Your trial ends in ${days} days.`,
      body: "Upgrade to keep your chatbot, automations, and analytics running.",
    }
  } else if (days >= 1) {
    tier = {
      container:
        "bg-orange-50 dark:bg-orange-950/40 border-orange-200 dark:border-orange-800 text-orange-800 dark:text-orange-200",
      icon: <AlertTriangle className="w-5 h-5 text-orange-600 dark:text-orange-400" />,
      title: `Your trial expires in ${days} day${days === 1 ? "" : "s"}.`,
      body: "After expiry, customers won't get AI replies. Upgrade now to avoid disruption.",
    }
  } else {
    // daysLeft === 0 → expired
    tier = {
      container:
        "bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-800 dark:text-red-200",
      icon: <AlertCircle className="w-5 h-5 text-red-600 dark:text-red-400" />,
      title: "Your trial has ended.",
      body: "Customers won't receive AI replies until you upgrade.",
    }
  }

  const dismiss = () => {
    const until = now + DISMISS_MS
    setDismissedUntil(until)
    try {
      if (typeof window !== "undefined") {
        window.localStorage.setItem(DISMISS_KEY, String(until))
      }
    } catch {
      // Silently ignore — the dismissal just won't persist.
    }
  }

  const upgrade = () => {
    setDashboardTab("billing-settings")
  }

  return (
    <div
      role="status"
      className={cn(
        "sticky top-0 z-20 flex items-start gap-3 px-4 py-3 border-b backdrop-blur-md",
        tier.container
      )}
    >
      <div className="shrink-0 mt-0.5">{tier.icon}</div>
      <div className="flex-1 min-w-0">
        <div className="text-sm font-medium leading-tight">{tier.title}</div>
        <div className="text-xs sm:text-sm opacity-90 mt-0.5">{tier.body}</div>
      </div>
      <div className="flex items-center gap-1 shrink-0">
        <Button
          size="sm"
          variant="outline"
          onClick={upgrade}
          className={cn(
            "min-h-[36px] bg-transparent border-current/40 hover:bg-current/10",
            "text-inherit"
          )}
        >
          Upgrade now
          <ArrowRight className="w-3.5 h-3.5 ml-1.5" />
        </Button>
        <button
          onClick={dismiss}
          aria-label="Dismiss trial banner"
          className="ml-1 p-1.5 rounded-md hover:bg-current/10 transition-colors min-w-[36px] min-h-[36px] flex items-center justify-center"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  )
}
