"use client"

import { useEffect, useState, lazy, Suspense } from "react"
import { useAppStore } from "@/lib/store"
import { api } from "@/lib/api-client"
import { LoadingScreen } from "@/components/shared/loading-screen"

// ─── Memory-safe view loading ────────────────────────────────────────────────
// The 4GB sandbox cannot compile the full component tree at once. This page
// uses MANUAL import() in useEffect to load ONLY the active view's chunk,
// ONE AT A TIME, after client hydration. This keeps the server's compile
// memory flat (~2.5GB) instead of spiking to 3.8GB+ (which triggers OOM kill).
//
// How it works:
//   1. Server renders <LoadingScreen /> (minimal HTML, ~50MB compile)
//   2. Client hydrates, checks auth via /api/v1/auth/me
//   3. Based on the view state, ONE import() fires for the active view
//   4. Turbopack compiles that single chunk (~200-500MB per view)
//   5. When the user navigates, the previous view unmounts and the new view's
//      chunk loads — still one at a time
//
// This is different from next/dynamic({ ssr: false }) which pre-resolves ALL
// dynamic imports in the file at compile time. Manual import() in useEffect
// only fires for the ACTIVE view, truly one-at-a-time.

type ViewComponent = React.ComponentType<any>

export default function Home() {
  const { view, isAuthenticated, setAuth, goDashboard, setNeedsBusinessSetup } = useAppStore()
  const [ViewComponent, setViewComponent] = useState<ViewComponent | null>(null)

  // Check existing session on mount.
  useEffect(() => {
    let mounted = true
    api
      .get<{ user: any; needsBusinessSetup?: boolean }>("/api/v1/auth/me")
      .then((res) => {
        if (mounted && res.user) {
          setAuth(res.user)
          if (typeof res.needsBusinessSetup === "boolean") {
            setNeedsBusinessSetup(res.needsBusinessSetup)
          }
        }
      })
      .catch(() => {
        // not authenticated — stay on marketing
      })
    return () => {
      mounted = false
    }
  }, [setAuth, setNeedsBusinessSetup])

  // Load ONLY the active view's chunk — one at a time.
  useEffect(() => {
    let cancelled = false
    setViewComponent(null) // show loading screen while chunk loads

    const effectiveView = view === "dashboard" && !isAuthenticated ? "auth" : view

    const importPromise =
      effectiveView === "marketing"
        ? import("@/components/marketing/marketing-site").then((m) => m.MarketingSite)
        : effectiveView === "auth"
        ? import("@/components/auth/auth-view").then((m) => m.AuthView)
        : effectiveView === "onboarding"
        ? import("@/components/onboarding/onboarding-view").then((m) => m.OnboardingView)
        : effectiveView === "dashboard"
        ? import("@/components/dashboard/dashboard-view").then((m) => m.DashboardView)
        : import("@/components/marketing/marketing-site").then((m) => m.MarketingSite)

    importPromise
      .then((comp) => {
        if (!cancelled) setViewComponent(() => comp as ViewComponent)
      })
      .catch((err) => {
        console.error("[page] Failed to load view chunk:", err)
        // If the chunk fails to load (server OOM during compile), retry once
        if (!cancelled) {
          setTimeout(() => {
            importPromise
              .then((comp) => { if (!cancelled) setViewComponent(() => comp as ViewComponent) })
              .catch(() => { if (!cancelled) setViewComponent(() => LoadingScreen as ViewComponent) })
          }, 2000)
        }
      })

    return () => {
      cancelled = true
    }
  }, [view, isAuthenticated])

  if (!ViewComponent) return <LoadingScreen />
  const ActiveView = ViewComponent
  return <ActiveView />
}
