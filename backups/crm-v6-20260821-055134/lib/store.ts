"use client"

import { create } from "zustand"

// ─── View state machine (single-page app, only `/` route visible) ────────────
export type MarketingSection =
  | "home"
  | "pricing"
  | "use-cases"
  | "use-case-restaurant"
  | "use-case-medical"
  | "use-case-retail"
  | "use-case-coaching"
  | "use-case-salon"
  | "use-case-real-estate"
  | "use-case-electronics"
  | "use-case-auto-service"
  | "product-ai"
  | "product-live"
  | "integrations"

export type DashboardTab =
  | "overview"
  | "knowledge-base"
  | "chatbot-config"
  | "embed-share"
  | "pos-sync"
  | "conversations"
  | "analytics"
  | "billing"
  | "settings"
  | "agency"
  | "crm"

export type AppView = "marketing" | "auth" | "onboarding" | "dashboard"
export type AuthMode = "login" | "signup"

interface AppState {
  view: AppView
  marketingSection: MarketingSection
  dashboardTab: DashboardTab
  authMode: AuthMode
  selectedPlan: string // plan id pre-selected from pricing CTA
  // demo widget open state (used on marketing home)
  demoOpen: boolean
  // hydrated from server session
  isAuthenticated: boolean
  user: { id: string; email: string; name: string | null; tenantId: string; role: string } | null

  setView: (v: AppView) => void
  setMarketingSection: (s: MarketingSection) => void
  setDashboardTab: (t: DashboardTab) => void
  setAuthMode: (m: AuthMode) => void
  setSelectedPlan: (p: string) => void
  setDemoOpen: (o: boolean) => void
  setAuth: (u: AppState["user"]) => void
  clearAuth: () => void

  // high-level navigation helpers
  goMarketing: (section?: MarketingSection) => void
  goAuth: (mode?: AuthMode) => void
  goDashboard: (tab?: DashboardTab) => void
  goOnboarding: () => void
}

export const useAppStore = create<AppState>((set) => ({
  view: "marketing",
  marketingSection: "home",
  dashboardTab: "overview",
  authMode: "signup",
  selectedPlan: "growth",
  demoOpen: false,
  isAuthenticated: false,
  user: null,

  setView: (view) => set({ view }),
  setMarketingSection: (marketingSection) => set({ marketingSection, view: "marketing" }),
  setDashboardTab: (dashboardTab) => set({ dashboardTab, view: "dashboard" }),
  setAuthMode: (authMode) => set({ authMode }),
  setSelectedPlan: (selectedPlan) => set({ selectedPlan }),
  setDemoOpen: (demoOpen) => set({ demoOpen }),
  setAuth: (user) => set({ user, isAuthenticated: true }),
  clearAuth: () => set({ user: null, isAuthenticated: false, view: "marketing", marketingSection: "home" }),

  goMarketing: (section) =>
    set({ view: "marketing", marketingSection: section || "home" }),
  goAuth: (mode) => set({ view: "auth", authMode: mode || "signup" }),
  goDashboard: (tab) => set({ view: "dashboard", dashboardTab: tab || "overview" }),
  goOnboarding: () => set({ view: "onboarding" }),
}))
