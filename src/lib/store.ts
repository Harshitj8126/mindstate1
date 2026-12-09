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
  | "use-case-salon"
  | "use-case-real-estate"
  | "use-case-electronics"
  | "use-case-auto-service"
  | "use-case-travel"
  | "use-case-agency"
  | "use-case-msme"
  | "use-case-other"
  | "product-ai"
  | "product-live"
  | "integrations"

export type DashboardTab =
  // Strict 5-Tab Universal Left Sidebar (MindStack AI PRD)
  | "ai_copilot"          // Tab #1: AI Command Center
  | "industry_ops"        // Tab #2: [Dynamic Industry Ops Tab] (Templates 1 to 4)
  | "asset"               // Tab #3: ASSET Hub
  | "conversations"       // Tab #4: Unified Inbox
  | "finance_gst"         // Tab #5: Finance & Automated GST
  | "customers_loyalty"   // Universal Customer CRM, Top Spenders, Order History & Loyalty Points
  | "os_departments"      // Cross-Department OS: Warehouses, Manufacturing, CRM Deals, HR, Projects/SLAs
  // Dynamic AI Employee Workspaces (Appears when toggled ON)
  | `ai_employee_${string}`
  // Extended / Legacy tabs
  | "overview"
  | "knowledge-base"
  | "chatbot-config"
  // ASSET — consumer-facing storefront + listings management. Sits between
  // "chatbot-config" and "embed-share" in the common nav (see dashboard-view.tsx
  // COMMON_NAV). Visible for ALL business types — every tenant can publish a
  // public storefront and import existing inventory into AssetListings.
  | "asset"
  | "embed-share"
  | "channels"
  | "pos-sync"
  | "conversations"
  | "analytics"
  // Consolidated tab — replaces individual billing + settings nav entries
  | "billing-settings"
  // Consolidated tab — replaces individual broadcasts + campaigns nav entries
  | "marketing"
  // Consolidated tab — replaces individual smart-insights + approvals + owner-commands + ai-employee nav entries
  | "ai-center"
  | "agency"
  | "crm"
  | "restaurant"
  | "medical"
  | "electronics"
  | "salon"
  | "retail"
  | "kirana"
  | "auto"
  | "travel"
  | "agency-clients"
  | "msme"
  | "coaching"
  | "daily-ops"
  | "team"
  // Phase 3 — Automation Rules Engine tab. Sits between Team and
  // Conversations in the nav (see dashboard-view.tsx getNavItems). Visible
  // for ALL business types — the engine has no businessType gate.
  | "automation"
  // Phase 5 — AI Agent + Internal Assistant tab.
  | "ai-agent"
  // Phase 6 — Tickets & Helpdesk tab. Sits after AI Agent and before
  // Inbox (Conversations) in the nav (see dashboard-view.tsx getNavItems).
  // Visible for ALL business types — no businessType gate.
  | "tickets"
  // Phase 8 — Integrations & Developer API tab. Sits after Tickets in the
  // common nav (see dashboard-view.tsx getNavItems). Visible for ALL
  // business types — the integrations surface (webhooks, API keys,
  // connectors, developer docs) has no businessType gate.
  | "integrations"
  // Phase 9 — Admin Console tab. Sits between Team and Automation in the
  // nav (see dashboard-view.tsx getNavItems). Owner-only — the admin
  // surface (plans & usage metering, analytics, team controls) is gated
  // to the workspace owner at the API level (all /api/v1/admin/* routes
  // return 403 for non-owners) and at the nav level (filtered out for
  // non-owners in getNavItems). No businessType gate — every business
  // type has the same admin console.
  | "admin"
  // Phase 6 deep validation — R7 Personal Assistant tab. Visible for ALL
  // business types (R7 works for all 12 verticals). No businessType gate.
  | "r7-assistant"
  // Services Vertical — home services (AC repair, plumbing, maid, etc.)
  | "services"
  // Legacy tab IDs retained for backwards compatibility — no longer in the nav,
  // but render branches in tab components may still route to them.
  | "billing"
  | "settings"
  | "smart-insights"
  | "broadcasts"
  | "campaigns"
  | "approvals"
  | "owner-commands"
  | "ai-employee"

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
  // Phase 11 — 2-step auth: true when the user has authenticated (Step 1)
  // but NOT yet completed the business profile form (Step 2). The AuthView
  // renders the BusinessProfileForm instead of routing to the dashboard
  // when this is true. Cleared when /complete-profile returns success.
  needsBusinessSetup: boolean
  // Phase E4 — AI Copilot frontend bridge. When the Copilot emits a
  // `frontend.navigate` tool call, the socket subscriber sets these fields:
  //   - copilotPendingSubTab: the sub-tab to open inside the tab (e.g. "promote")
  //   - copilotPendingPrefill: optional prefill values for the tab's form
  // The dashboard tab component reads these + clears them after applying.
  copilotPendingSubTab: string | null
  copilotPendingPrefill: any
  // Global Central Copilot Drawer & Context Awareness
  osFullMode: boolean
  setOsFullMode: (v: boolean) => void
  copilotDrawerOpen: boolean
  copilotDraftPrompt: string | null
  copilotContext: {
    workspace?: string
    vertical?: string
    module?: string
    recordId?: string
    recordType?: string
  } | null
  user: {
    id: string
    email: string
    name: string | null
    tenantId: string
    role: string
    // Phase 2 — Team collaboration
    isActive?: boolean
    scope?: {
      allowedChannelIds: string[] | null
      allowedLabelIds: string[] | null
      maskPhoneNumbers: boolean
      canSendReplies: boolean
      canManageTeam: boolean
      canUseBulkActions: boolean
    } | null
  } | null

  setView: (v: AppView) => void
  setMarketingSection: (s: MarketingSection) => void
  setDashboardTab: (t: DashboardTab) => void
  setAuthMode: (m: AuthMode) => void
  setSelectedPlan: (p: string) => void
  setDemoOpen: (o: boolean) => void
  setAuth: (u: AppState["user"]) => void
  setNeedsBusinessSetup: (v: boolean) => void
  clearAuth: () => void

  // Phase E4 — Copilot frontend bridge setters
  setCopilotPendingSubTab: (subTab: string | null) => void
  setCopilotPendingPrefill: (prefill: any) => void
  clearCopilotPending: () => void

  // Global Central Copilot Drawer setters
  setCopilotDrawerOpen: (open: boolean) => void
  openCopilotWithPrompt: (
    prompt?: string,
    context?: AppState["copilotContext"]
  ) => void
  setCopilotContext: (context: AppState["copilotContext"]) => void
  clearCopilotDraft: () => void

  // high-level navigation helpers
  goMarketing: (section?: MarketingSection) => void
  goAuth: (mode?: AuthMode) => void
  goDashboard: (tab?: DashboardTab) => void
  goOnboarding: () => void
}

// ─── localStorage persistence (enterprise session survival) ─────────────────
// The isAuthenticated flag + user object are persisted to localStorage so
// the user stays logged in across:
//   - Page refreshes (Zustand state is in-memory, lost on refresh)
//   - Server restarts (the JWT cookie is still valid for 7 days)
//   - Tab navigation (React unmounts/remounts components)
//
// clearAuth() removes the localStorage entry. setAuth() writes it.
// On store creation, we hydrate from localStorage so a returning user is
// immediately recognized as authenticated (before /me confirms it).
const AUTH_STORAGE_KEY = "ms_auth_state"

function loadPersistedAuth(): { user: AppState["user"]; view: AppView; dashboardTab: DashboardTab } | null {
  if (typeof window === "undefined") return null // SSR guard
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (parsed?.user?.id && parsed?.user?.email) {
      return {
        user: parsed.user,
        view: parsed.view || "dashboard",
        dashboardTab: parsed.dashboardTab || "overview",
      }
    }
  } catch {
    // Corrupted localStorage — ignore, treat as logged out
  }
  return null
}

function persistAuth(user: AppState["user"], view: AppView, dashboardTab: DashboardTab) {
  if (typeof window === "undefined") return
  try {
    localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify({ user, view, dashboardTab, ts: Date.now() }))
  } catch {
    // localStorage might be full or disabled — non-critical
  }
}

function clearPersistedAuth() {
  if (typeof window === "undefined") return
  try {
    localStorage.removeItem(AUTH_STORAGE_KEY)
  } catch {
    // non-critical
  }
}

// Hydrate from localStorage on store creation (client-side only)
const persistedAuth = loadPersistedAuth()

export const useAppStore = create<AppState>((set) => ({
  view: persistedAuth?.view || "marketing",
  marketingSection: "home",
  // Phase A — default to AI Copilot (the new FIRST tab) for fresh logins.
  // Returning users with a persisted tab preference (e.g. "overview") keep
  // their preference — this only affects first-time logins.
  dashboardTab: persistedAuth?.dashboardTab || "ai_copilot",
  authMode: "signup",
  selectedPlan: "growth",
  demoOpen: false,
  isAuthenticated: !!persistedAuth?.user,
  needsBusinessSetup: false,
  // Phase E4 — Copilot frontend bridge
  copilotPendingSubTab: null,
  copilotPendingPrefill: null,
  osFullMode: false,
  setOsFullMode: (osFullMode) => set({ osFullMode }),
  // Global Central Copilot Drawer
  copilotDrawerOpen: false,
  copilotDraftPrompt: null,
  copilotContext: null,
  user: persistedAuth?.user || null,

  setView: (view) => set({ view }),
  setMarketingSection: (marketingSection) => set({ marketingSection, view: "marketing" }),
  setDashboardTab: (dashboardTab) => set({ dashboardTab, view: "dashboard" }),
  setAuthMode: (authMode) => set({ authMode }),
  setSelectedPlan: (selectedPlan) => set({ selectedPlan }),
  setDemoOpen: (demoOpen) => set({ demoOpen }),
  setAuth: (user) => {
    persistAuth(user, "dashboard", useAppStore.getState().dashboardTab)
    set({ user, isAuthenticated: true, view: "dashboard" })
  },
  setNeedsBusinessSetup: (needsBusinessSetup) => set({ needsBusinessSetup }),
  clearAuth: () => {
    clearPersistedAuth()
    set({ user: null, isAuthenticated: false, needsBusinessSetup: false, view: "marketing", marketingSection: "home" })
  },

  // Phase E4 — Copilot frontend bridge setters
  setCopilotPendingSubTab: (subTab) => set({ copilotPendingSubTab: subTab }),
  setCopilotPendingPrefill: (prefill) => set({ copilotPendingPrefill: prefill }),
  clearCopilotPending: () => set({ copilotPendingSubTab: null, copilotPendingPrefill: null }),

  // Global Central Copilot Drawer setters
  setCopilotDrawerOpen: (open) => set({ copilotDrawerOpen: open }),
  openCopilotWithPrompt: (prompt, context) =>
    set((state) => ({
      copilotDrawerOpen: true,
      copilotDraftPrompt: prompt ?? state.copilotDraftPrompt,
      copilotContext: context ?? state.copilotContext,
    })),
  setCopilotContext: (context) => set({ copilotContext: context }),
  clearCopilotDraft: () => set({ copilotDraftPrompt: null }),

  goMarketing: (section) => {
    clearPersistedAuth()
    set({ view: "marketing", marketingSection: section || "home" })
  },
  goAuth: (mode) => set({ view: "auth", authMode: mode || "signup" }),
  goDashboard: (tab) => {
    const user = useAppStore.getState().user
    if (user) persistAuth(user, "dashboard", tab || "overview")
    set({ view: "dashboard", dashboardTab: tab || "overview" })
  },
  goOnboarding: () => set({ view: "onboarding" }),
}))
