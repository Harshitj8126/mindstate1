"use client"

import { useEffect, useState } from "react"
import {
  Sparkles, LayoutDashboard, FileText, Bot, Code2, Database, MessageSquare,
  BarChart3, CreditCard, Settings, LogOut, Bell, Menu, X, Building2, ChevronRight,
  Users, UtensilsCrossed, Pill, Smartphone, Scissors, GraduationCap, ShoppingBag,
  Car, Plane, Briefcase, Wrench, Zap, Shield,
  ClipboardList, Brain, Megaphone, Radio, UserCog, Ticket as TicketIcon, Plug,
  Store, Layers,
} from "lucide-react"
import dynamic from "next/dynamic"
import { Button } from "@/components/ui/button"
import { useAppStore, type DashboardTab } from "@/lib/store"
import { api, type MeResponse } from "@/lib/api-client"
import { cn } from "@/lib/utils"
// Phase E4 — Copilot realtime subscriber
import { useCopilotRealtime } from "@/hooks/use-copilot-realtime"

// ─── Lazy-loaded tab components ───────────────────────────────────────────
// CRITICAL: ALL 30+ tab components are lazy-loaded via next/dynamic so each
// tab compiles ONLY when the user navigates to it. Previously all tabs were
// eagerly imported at the top level, which caused webpack/turbopack to
// compile the ENTIRE component tree (100+ sub-components, 200+ services) in
// a single chunk → massive memory spike → OOM kill in the 4GB sandbox.
// With lazy loading, the initial dashboard load only compiles OverviewTab.
// Each other tab compiles on-demand when clicked, keeping memory flat.
const TabSkeleton = () => (
  <div className="flex items-center justify-center py-20 text-muted-foreground">
    <div className="animate-pulse">Loading…</div>
  </div>
)
const OverviewTab = dynamic(() => import("./tabs/overview-tab").then(m => ({ default: m.OverviewTab })), { loading: () => <TabSkeleton /> })
const KnowledgeBaseTab = dynamic(() => import("./tabs/knowledge-base-tab").then(m => ({ default: m.KnowledgeBaseTab })), { loading: () => <TabSkeleton /> })
const ChatbotConfigTab = dynamic(() => import("./tabs/chatbot-config-tab").then(m => ({ default: m.ChatbotConfigTab })), { loading: () => <TabSkeleton /> })
const AssetTab = dynamic(() => import("./tabs/asset-tab").then(m => ({ default: m.AssetTab })), { loading: () => <TabSkeleton /> })
const EmbedShareTab = dynamic(() => import("./tabs/embed-share-tab").then(m => ({ default: m.EmbedShareTab })), { loading: () => <TabSkeleton /> })
const ChannelsTab = dynamic(() => import("./tabs/channels-tab").then(m => ({ default: m.ChannelsTab })), { loading: () => <TabSkeleton /> })
const PosSyncTab = dynamic(() => import("./tabs/pos-sync-tab").then(m => ({ default: m.PosSyncTab })), { loading: () => <TabSkeleton /> })
const InboxTab = dynamic(() => import("./tabs/inbox-tab").then(m => ({ default: m.InboxTab })), { loading: () => <TabSkeleton /> })
const TeamTab = dynamic(() => import("./tabs/team-tab").then(m => ({ default: m.TeamTab })), { loading: () => <TabSkeleton /> })
const AnalyticsTab = dynamic(() => import("./tabs/analytics-tab").then(m => ({ default: m.AnalyticsTab })), { loading: () => <TabSkeleton /> })
const CrmTab = dynamic(() => import("./tabs/crm-tab").then(m => ({ default: m.CrmTab })), { loading: () => <TabSkeleton /> })
const RestaurantTab = dynamic(() => import("./tabs/restaurant-tab").then(m => ({ default: m.RestaurantTab })), { loading: () => <TabSkeleton /> })
const MedicalTab = dynamic(() => import("./tabs/medical-tab").then(m => ({ default: m.MedicalTab })), { loading: () => <TabSkeleton /> })
const ElectronicsTab = dynamic(() => import("./tabs/electronics-tab").then(m => ({ default: m.ElectronicsTab })), { loading: () => <TabSkeleton /> })
const TravelTab = dynamic(() => import("./tabs/travel-tab").then(m => ({ default: m.TravelTab })), { loading: () => <TabSkeleton /> })
const AutoTab = dynamic(() => import("./tabs/auto-tab").then(m => ({ default: m.AutoTab })), { loading: () => <TabSkeleton /> })
const SalonTab = dynamic(() => import("./tabs/salon-tab").then(m => ({ default: m.SalonTab })), { loading: () => <TabSkeleton /> })
const KiranaTab = dynamic(() => import("./tabs/kirana-tab").then(m => ({ default: m.KiranaTab })), { loading: () => <TabSkeleton /> })
const AgencyTab = dynamic(() => import("./tabs/agency-tab").then(m => ({ default: m.AgencyTab })), { loading: () => <TabSkeleton /> })
const DailyOpsTab = dynamic(() => import("./tabs/daily-ops-tab").then(m => ({ default: m.DailyOpsTab })), { loading: () => <TabSkeleton /> })
const MarketingTab = dynamic(() => import("./tabs/marketing-tab").then(m => ({ default: m.MarketingTab })), { loading: () => <TabSkeleton /> })
const AiCenterTab = dynamic(() => import("./tabs/ai-center-tab").then(m => ({ default: m.AiCenterTab })), { loading: () => <TabSkeleton /> })
const BillingSettingsTab = dynamic(() => import("./tabs/billing-settings-tab").then(m => ({ default: m.BillingSettingsTab })), { loading: () => <TabSkeleton /> })
const AutomationTab = dynamic(() => import("./tabs/automation-tab").then(m => ({ default: m.AutomationTab })), { loading: () => <TabSkeleton /> })
const AIAgentTab = dynamic(() => import("./tabs/ai-agent-tab").then(m => ({ default: m.AIAgentTab })), { loading: () => <TabSkeleton /> })
const TicketsTab = dynamic(() => import("./tabs/tickets-tab").then(m => ({ default: m.TicketsTab })), { loading: () => <TabSkeleton /> })
const IntegrationsTab = dynamic(() => import("./tabs/integrations-tab").then(m => ({ default: m.IntegrationsTab })), { loading: () => <TabSkeleton /> })
const AdminTab = dynamic(() => import("./tabs/admin-tab").then(m => ({ default: m.AdminTab })), { loading: () => <TabSkeleton /> })
// Services Vertical — home services (AC repair, plumbing, maid, etc.)
const ServicesTab = dynamic(() => import("./tabs/services-tab").then(m => ({ default: m.ServicesTab })), { loading: () => <TabSkeleton /> })
const MsmeTab = dynamic(() => import("./tabs/msme-tab").then(m => ({ default: m.MsmeTab })), { loading: () => <TabSkeleton /> })
// Phase 1 — Coaching ERP Academic Core
const CoachingTab = dynamic(() => import("./tabs/coaching-tab").then(m => ({ default: m.CoachingTab })), { loading: () => <TabSkeleton /> })
// Phase A — Unified Agent Orchestrator (AI Copilot). Inserted as the FIRST tab
// in COMMON_NAV below. All 21 existing tabs remain in their current order + render normally.
const AICopilotTab = dynamic(() => import("./tabs/ai-copilot-tab").then(m => ({ default: m.AICopilotTab })), { loading: () => <TabSkeleton /> })
// PRD 5-Tab Universal Sidebar Tabs
const AiCommandCenterTab = dynamic(() => import("./tabs/ai-command-center-tab").then(m => ({ default: m.AiCommandCenterTab })), { loading: () => <TabSkeleton /> })
const IndustryOpsTab = dynamic(() => import("./templates/industry-ops-tab").then(m => ({ default: m.IndustryOpsTab })), { loading: () => <TabSkeleton /> })
const FinanceGstTab = dynamic(() => import("./tabs/finance-gst-tab").then(m => ({ default: m.FinanceGstTab })), { loading: () => <TabSkeleton /> })
const AiEmployeeDetailPage = dynamic(() => import("./tabs/ai-employee-detail-page").then(m => ({ default: m.AiEmployeeDetailPage })), { loading: () => <TabSkeleton /> })
const CustomerLoyaltyTab = dynamic(() => import("./tabs/customer-loyalty-tab").then(m => ({ default: m.CustomerLoyaltyTab })), { loading: () => <TabSkeleton /> })
const OsDepartmentsTab = dynamic(() => import("./tabs/os-departments-tab").then(m => ({ default: m.OsDepartmentsTab })), { loading: () => <TabSkeleton /> })
const R7AssistantTab = dynamic(() => import("./tabs/r7-assistant-tab").then(m => ({ default: m.R7AssistantTab })), { loading: () => <TabSkeleton /> })
import { getErpTemplateForBusinessType } from "@/lib/plans"
import { getCategoryAiEmployees } from "@/lib/category-ai-employees"
import { TrialBanner } from "./trial-banner"
import { NotificationCenter } from "./notification-center"
import { GlobalCopilotShell } from "@/components/copilot/global-copilot-shell"

// ─── Tab nav config constants (MUST be defined before COMMON_NAV) ───────
// ASSET — consumer-facing storefront + listings management. Sits between
// "chatbot-config" and "embed-share" in the common nav. Visible for ALL
// business types — every tenant can publish a public storefront and import
// existing inventory (InventoryItem / RestMenuItem / MedDrug / ElecProduct /
// SalonService / SalonProduct / TravelItinerary) into AssetListings.
const ASSET_TAB = { id: "asset" as DashboardTab, label: "ASSET", icon: Store }

// Phase 2 — Team tab. Owner-only (filtered out of nav for non-owners).
const TEAM_TAB = { id: "team" as DashboardTab, label: "Team", icon: UserCog }

// Phase 3 — Automation Rules Engine tab. Sits between Team and Conversations
// in the nav (per spec — "after Team and before Conversations"). Visible for
// ALL business types — the automation engine has no businessType gate.
const AUTOMATION_TAB = { id: "automation" as DashboardTab, label: "Automation", icon: Zap }

// Base nav items common to ALL business types.
// Per Task 8-menu-mobile-redesign: keep Overview → Knowledge Base → Chatbot Config → Embed & Share,
// then Conversations + Analytics, then consolidated "Billing & Settings" tab.
// The industry-specific tab, Inventory Sync (POS), Daily Ops, Marketing, AI Center are
// inserted by getNavItems() in their proper positions for a mobile-first ~12-item menu.
const COMMON_NAV: { id: DashboardTab; label: string; icon: any }[] = [
  // Phase A — AI Copilot is INSERTED as the FIRST tab. All 21 existing tabs
  // below remain in their current order + render normally. AI Copilot is an
  // ADDITION, NOT a replacement — owners can still click any tab manually.
  { id: "ai_copilot", label: "AI Copilot", icon: Sparkles },
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "knowledge-base", label: "Knowledge Base", icon: FileText },
  { id: "chatbot-config", label: "Chatbot Config", icon: Bot },
  ASSET_TAB,
  { id: "embed-share", label: "Embed & Share", icon: Code2 },
  { id: "channels", label: "Channels", icon: Radio },
  { id: "conversations", label: "Inbox", icon: MessageSquare },
  { id: "analytics", label: "Analytics", icon: BarChart3 },
  { id: "billing-settings", label: "Billing & Settings", icon: Settings },
]

// Phase 9 — Admin Console tab. Sits between Team and Automation in the nav.
// Owner-only — gated at the API level (all /api/v1/admin/* routes return 403
// for non-owners) and at the nav level (filtered out for non-owners below).
// No businessType gate — every business type has the same admin console.
const ADMIN_TAB = { id: "admin" as DashboardTab, label: "Admin", icon: Shield }

// Daily Ops is kept as a standalone tab — it's a daily checklist, not a consolidated group.
const DAILY_OPS_TAB = { id: "daily-ops" as DashboardTab, label: "Daily Ops", icon: ClipboardList }

// Consolidated "Marketing" tab — replaces individual Broadcasts + Campaigns nav items.
const MARKETING_TAB = { id: "marketing" as DashboardTab, label: "Marketing", icon: Megaphone }

// Consolidated "AI Center" tab — replaces individual Smart Insights + Approvals + Owner Commands + AI Employee nav items.
const AI_CENTER_TAB = { id: "ai-center" as DashboardTab, label: "AI Center", icon: Brain }

// Phase 5: AI Agent + Internal Assistant
const AI_AGENT_TAB = { id: "ai-agent" as DashboardTab, label: "AI Agent", icon: Bot }

// Phase 6: Tickets & Helpdesk — sits after AI Agent, before Inbox.
// No businessType gate — visible to ALL tenants.
const TICKETS_TAB = { id: "tickets" as DashboardTab, label: "Tickets", icon: TicketIcon }

// Phase 8: Integrations & Developer API — sits after Tickets, before Inbox.
// Visible to ALL business types — webhooks, API keys, connectors, dev docs
// have no businessType gate.
const INTEGRATIONS_TAB = { id: "integrations" as DashboardTab, label: "Integrations", icon: Plug }

// Industry-specific module tab — inserted after "Embed & Share"
// POS Sync is only for businesses that manage inventory (retail, medical, restaurant, electronics, auto)
const POS_TAB = { id: "pos-sync" as DashboardTab, label: "Inventory Sync", icon: Database }

// Industry-specific tabs (supports both 8 Master Verticals + legacy business types)
const INDUSTRY_TABS: Record<string, { id: DashboardTab; label: string; icon: any }> = {
  // 8 Master Verticals
  d2c_brands: { id: "msme" as DashboardTab, label: "D2C & Mfg ERP", icon: Building2 },
  food_beverage: { id: "restaurant" as DashboardTab, label: "Restaurant ERP", icon: UtensilsCrossed },
  pharmacies_wellness: { id: "medical" as DashboardTab, label: "Pharmacy ERP", icon: Pill },
  supermarkets_kirana: { id: "kirana" as DashboardTab, label: "Kirana & Retail ERP", icon: ShoppingBag },
  health_diagnostics: { id: "medical" as DashboardTab, label: "Clinic & Diagnostics", icon: Pill },
  academies_fitness: { id: "coaching" as DashboardTab, label: "Academy ERP", icon: GraduationCap },
  salons_spas: { id: "salon" as DashboardTab, label: "Salon & Spa ERP", icon: Scissors },
  laundry_appliances: { id: "services" as DashboardTab, label: "Service Jobs ERP", icon: Wrench },
  // Legacy Business Types
  real_estate: { id: "crm" as DashboardTab, label: "CRM", icon: Users },
  restaurant: { id: "restaurant" as DashboardTab, label: "Restaurant Ops", icon: UtensilsCrossed },
  medical_store: { id: "medical" as DashboardTab, label: "Pharmacy Ops", icon: Pill },
  electronics: { id: "electronics" as DashboardTab, label: "After-Sales", icon: Smartphone },
  salon: { id: "salon" as DashboardTab, label: "Appointments", icon: Scissors },
  retail: { id: "kirana" as DashboardTab, label: "Kirana Ops", icon: ShoppingBag },
  auto_service: { id: "auto" as DashboardTab, label: "Service Ops", icon: Wrench },
  travel: { id: "travel" as DashboardTab, label: "Bookings", icon: Plane },
  agency: { id: "agency-clients" as DashboardTab, label: "Clients", icon: Briefcase },
  msme: { id: "msme" as DashboardTab, label: "MSME ERP", icon: Building2 },
  coaching: { id: "coaching" as DashboardTab, label: "Coaching Ops", icon: GraduationCap },
  services: { id: "services" as DashboardTab, label: "Service Jobs", icon: Wrench },
}

// Business types that use POS/Inventory sync
const POS_BUSINESS_TYPES = new Set([
  "restaurant", "food_beverage",
  "medical_store", "pharmacies_wellness",
  "retail", "supermarkets_kirana",
  "electronics", "d2c_brands",
  "auto_service", "msme",
])

function getNavItems(
  businessType: string | undefined,
  activeAiRoles?: Array<{ roleId: string; roleName: string; isActive: boolean; autonomyTier: number }>,
  osFullMode?: boolean,
  userRole?: string
): { id: DashboardTab; label: string; icon: any; sublabel?: string; isAiStaff?: boolean; isSectionHeader?: boolean }[] {
  const templateInfo = getErpTemplateForBusinessType(businessType)
  const categoryEmployees = getCategoryAiEmployees(businessType)
  const items: { id: DashboardTab; label: string; icon: any; sublabel?: string; isAiStaff?: boolean }[] = [
    {
      id: "ai_copilot",
      label: "AI Command Center",
      icon: Sparkles,
      sublabel: "Tab #1 • Copilot & AI Staff",
    },
    {
      id: "industry_ops",
      label: templateInfo.opsTabLabel,
      icon: Layers,
      sublabel: `Tab #2 • ${templateInfo.templateName.split(':')[0]}`,
    },
    {
      id: "asset",
      label: "ASSET Hub",
      icon: Store,
      sublabel: "Tab #3 • Storefront & Promos",
    },
    {
      id: "conversations",
      label: "Unified Inbox",
      icon: MessageSquare,
      sublabel: "Tab #4 • WhatsApp & ASSET",
    },
    {
      id: "finance_gst",
      label: "Finance & GST",
      icon: CreditCard,
      sublabel: "Tab #5 • Direct UPI & GSTR",
    },
    {
      id: "customers_loyalty",
      label: "Customers & Loyalty",
      icon: Users,
      sublabel: "VIPs, Order History & Points",
    },
    {
      id: "channels",
      label: "Channels & Leads",
      icon: Radio,
      sublabel: "WhatsApp, Web Widget & Leads",
    },
  ]

  if (osFullMode) {
    const deepIndustryTab = INDUSTRY_TABS[businessType || "retail"]
    items.push(
      { id: "os_departments", label: "Departments OS", icon: Building2, sublabel: "Warehouses, Mfg, CRM, HR, SLA" },
      ...(deepIndustryTab ? [{ ...deepIndustryTab, sublabel: "Full Vertical ERP" }] : []),
      ...(POS_BUSINESS_TYPES.has(businessType || "") ? [{ ...POS_TAB, sublabel: "Barcode & Stock Sync" }] : []),
      { id: "overview", label: "Overview", icon: LayoutDashboard, sublabel: "Business KPIs" },
      { ...DAILY_OPS_TAB, sublabel: "Checklists & Floor Ops" },
      { id: "knowledge-base", label: "Knowledge Base", icon: FileText, sublabel: "SOPs & RAG Docs" },
      { id: "chatbot-config", label: "Chatbot Config", icon: Bot, sublabel: "Persona & Rules" },
      { id: "embed-share", label: "Embed & Share", icon: Code2, sublabel: "Web Widget & QR" },
      { ...MARKETING_TAB, sublabel: "Campaigns & Broadcasts" },
      { ...TICKETS_TAB, sublabel: "Helpdesk & SLAs" },
      { ...AUTOMATION_TAB, sublabel: "Workflow Rules" },
      { ...AI_AGENT_TAB, sublabel: "Autonomous Agent" },
      { ...AI_CENTER_TAB, sublabel: "Approvals & Insights" },
      { id: "r7-assistant", label: "R7 Chief of Staff", icon: Briefcase, sublabel: "Executive Briefings" },
      { id: "analytics", label: "Analytics", icon: BarChart3, sublabel: "Revenue & Conversions" },
      { ...INTEGRATIONS_TAB, sublabel: "Webhooks & API Keys" },
      ...(userRole === "owner" ? [
        { ...TEAM_TAB, sublabel: "Staff & Permissions" },
        { ...ADMIN_TAB, sublabel: "Tenant Governance" },
      ] : []),
      { id: "billing-settings", label: "Billing & Settings", icon: Settings, sublabel: "Plans & UPI Setup" },
    )
  }

  if (activeAiRoles && activeAiRoles.length > 0) {
    for (const r of activeAiRoles) {
      if (!r.isActive) continue
      const cat = categoryEmployees.find((c) => c.roleId === r.roleId)
      if (!cat) continue
      items.push({
        id: `ai_employee_${r.roleId}` as DashboardTab,
        label: `${r.roleId}: ${cat?.title || r.roleName}`,
        icon: Bot,
        sublabel: `Tier ${r.autonomyTier ?? 0} • Active 24x7`,
        isAiStaff: true,
      })
    }
  }

  return items
}

export function DashboardView() {
  const { dashboardTab, setDashboardTab, clearAuth, user, setCopilotDrawerOpen, osFullMode, setOsFullMode } = useAppStore()
  const [me, setMe] = useState<MeResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [sidebarOpen, setSidebarOpen] = useState(false)

  const loadMe = async () => {
    try {
      const data = await api.get<MeResponse>("/api/v1/auth/me")
      setMe(data)
    } catch (err: any) {
      // ─── Enterprise session persistence ────────────────────────────────
      // Only clear auth on a REAL 401 (JWT invalid/expired/revoked).
      // 503 (DB down), 502 (server restarting), 504 (timeout), network errors
      // are TRANSIENT — the user's JWT is still valid for 7 days. We keep
      // them logged in and let the api-client retry automatically.
      //
      // The old code cleared auth on ANY error, which caused the "logged in
      // then immediately redirected to login" bug when the server OOM-restarted.
      if (err?.status === 401 || err?.status === 403) {
        console.warn("[dashboard] 401 — clearing auth (real auth failure)")
        clearAuth()
      } else {
        // Transient error (503/502/network). Keep the user logged in.
        // If we already have a `me` from a previous load, keep showing it.
        // If not, the `!me` branch below shows a "Connection issue" retry screen.
        console.warn("[dashboard] Transient error (status:", err?.status, ") — keeping session")
      }
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadMe()
  }, [dashboardTab])

  // ─── Auto-recovery poll ──────────────────────────────────────────────────
  // If the initial loadMe() failed (server was restarting), we poll every 10s
  // until it succeeds. This automatically recovers the dashboard context once
  // the watchdog restarts the server — the user doesn't need to click retry.
  useEffect(() => {
    if (me) return // already have context, no need to poll
    const interval = setInterval(() => {
      loadMe()
    }, 10_000)
    return () => clearInterval(interval)
  }, [me])

  // ─── Phase E4 — Copilot realtime subscriber ────────────────────────────
  // Listens for `copilot:navigate` events from the copilot-realtime mini-service
  // (port 3006). When the Copilot emits a `frontend.navigate` tool call, the
  // socket subscriber switches the dashboard tab + sets the pending sub-tab/
  // prefill so the target tab can pre-fill its form.
  const copilotPendingSubTab = useAppStore((s) => s.copilotPendingSubTab)
  useCopilotRealtime(me?.tenant?.id)

  const handleLogout = async () => {
    try { await api.post("/api/v1/auth/logout") } catch {}
    clearAuth()
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="animate-pulse-dot w-2 h-2 rounded-full bg-brand" />
      </div>
    )
  }

  if (!me) {
    // Don't call clearAuth here — that causes infinite re-renders.
    // If me is null after loading, show a retry screen instead.
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-4 p-4">
        <div className="flex items-center justify-center w-14 h-14 rounded-2xl bg-brand text-brand-foreground">
          <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-7 h-7"><path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/></svg>
        </div>
        <div className="text-center max-w-md">
          <h1 className="text-xl font-bold mb-2">Connection issue</h1>
          <p className="text-sm text-muted-foreground mb-4">
            The server is starting up. Please wait a moment and try again.
          </p>
          <button
            onClick={() => window.location.reload()}
            className="px-6 py-3 rounded-lg bg-brand text-brand-foreground font-medium hover:bg-brand/90 transition"
          >
            Try again
          </button>
        </div>
      </div>
    )
  }

  const navItems = getNavItems(me.tenant.businessType, me.activeAiRoles, osFullMode, me.user.role)
  const templateInfo = getErpTemplateForBusinessType(me.tenant.businessType)
  const planName = me.plan?.name || "Growth"
  const queryLimit = me.plan?.queryLimit || 3000
  const usagePercent = queryLimit > 0 ? Math.min(100, Math.round((me.tenant.queryCountMonth / queryLimit) * 100)) : 0

  // Helper — selecting a nav item should close the mobile drawer
  const selectNav = (id: DashboardTab) => {
    setDashboardTab(id)
    setSidebarOpen(false)
  }

  return (
    <div className="min-h-screen flex bg-background">
      {/* Dark overlay behind mobile drawer */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/50 backdrop-blur-sm md:hidden animate-in fade-in"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      <aside
        className={cn(
          "fixed md:sticky top-0 left-0 z-40 h-screen w-72 sm:w-64 bg-sidebar border-r flex flex-col transition-transform duration-300 ease-out",
          sidebarOpen ? "translate-x-0 shadow-2xl" : "-translate-x-full md:translate-x-0 md:shadow-none"
        )}
        aria-label="Sidebar navigation"
      >
        <div className="h-16 px-4 flex items-center justify-between border-b shrink-0">
          <button onClick={() => useAppStore.getState().goMarketing()} className="flex items-center gap-2 min-w-0">
            <div className="flex items-center justify-center w-8 h-8 rounded-lg bg-brand text-brand-foreground shrink-0">
              <Sparkles className="w-4 h-4" />
            </div>
            <span className="font-bold text-sm tracking-tight truncate">MindStack<span className="text-brand"> AI</span></span>
          </button>
          <button
            className="md:hidden p-2 -mr-2 rounded-md hover:bg-accent min-w-[44px] min-h-[44px] flex items-center justify-center"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close sidebar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-3 border-b shrink-0">
          <div className="rounded-lg bg-background p-3">
            <div className="flex items-center gap-2 mb-2">
              <div className="flex items-center justify-center w-8 h-8 rounded-md bg-brand/10 text-brand shrink-0">
                <Building2 className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-semibold truncate">{me.tenant.name}</div>
                <div className="text-[11px] text-brand font-medium">
                  Vertical #{templateInfo.verticalNumber}
                </div>
              </div>
            </div>
            <div className="text-[10px] text-muted-foreground bg-muted/60 p-1.5 rounded mb-2 font-medium truncate">
              {templateInfo.templateName}
            </div>
            <div className="space-y-1">
              <div className="flex justify-between text-[10px] text-muted-foreground">
                <span>Queries this month</span>
                <span>{me.tenant.queryCountMonth} / {queryLimit}</span>
              </div>
              <div className="h-1.5 rounded-full bg-secondary overflow-hidden">
                <div className={cn("h-full transition-all", usagePercent > 80 ? "bg-red-500" : "bg-brand")} style={{ width: `${usagePercent}%` }} />
              </div>
            </div>
            <div className="mt-2.5 pt-2 border-t flex items-center justify-between gap-1">
              <button
                type="button"
                onClick={() => setOsFullMode(false)}
                className={cn(
                  "flex-1 py-1 px-2 rounded text-[10px] font-semibold transition-colors",
                  !osFullMode ? "bg-brand text-brand-foreground" : "text-muted-foreground hover:bg-muted"
                )}
              >
                5-Tab Mode
              </button>
              <button
                type="button"
                onClick={() => setOsFullMode(true)}
                className={cn(
                  "flex-1 py-1 px-2 rounded text-[10px] font-semibold transition-colors",
                  osFullMode ? "bg-brand text-brand-foreground" : "text-muted-foreground hover:bg-muted"
                )}
              >
                Full OS Mode
              </button>
            </div>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto p-2 space-y-1 scroll-thin" aria-label="Main navigation">
          {navItems.map((item, index) => {
            const Icon = item.icon
            const active = dashboardTab === item.id
            const isFirstAiStaff = item.isAiStaff && !navItems[index - 1]?.isAiStaff
            return (
              <div key={item.id} className="space-y-1">
                {isFirstAiStaff && (
                  <div className="pt-3 pb-1 px-3">
                    <div className="text-[10px] font-bold tracking-wider uppercase text-muted-foreground flex items-center justify-between">
                      <span className="flex items-center gap-1.5">
                        <Bot className="w-3.5 h-3.5 text-brand" /> Active AI Workforce
                      </span>
                      <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                    </div>
                  </div>
                )}
                <button
                  onClick={() => selectNav(item.id)}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "relative flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors w-full min-h-[48px]",
                    active
                      ? "bg-brand text-brand-foreground shadow-sm"
                      : item.isAiStaff
                      ? "text-foreground bg-muted/30 hover:bg-muted/70 hover:text-foreground"
                      : "text-muted-foreground hover:text-foreground hover:bg-accent"
                  )}
                >
                  {/* Left active indicator bar */}
                  <span
                    className={cn(
                      "absolute left-0 top-1/2 -translate-y-1/2 w-1.5 h-7 rounded-r-full transition-opacity",
                      active ? "bg-brand-foreground opacity-100" : "opacity-0"
                    )}
                    aria-hidden="true"
                  />
                  <Icon className={cn("w-4 h-4 shrink-0", item.isAiStaff && !active && "text-brand")} />
                  <div className="flex-1 text-left min-w-0">
                    <div className="font-semibold text-xs truncate leading-tight">{item.label}</div>
                    {item.sublabel && (
                      <div className={cn("text-[10px] truncate leading-tight mt-0.5", active ? "text-brand-foreground/80" : "text-muted-foreground")}>
                        {item.sublabel}
                      </div>
                    )}
                  </div>
                  {active && <ChevronRight className="w-3.5 h-3.5 shrink-0" />}
                </button>
              </div>
            )
          })}
        </nav>

        <div className="p-3 border-t shrink-0">
          <Button variant="ghost" size="sm" className="w-full justify-start text-muted-foreground min-h-[44px]" onClick={handleLogout}>
            <LogOut className="w-4 h-4 mr-2" /> Log out
          </Button>
        </div>
      </aside>

      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-20 h-16 border-b bg-background/80 backdrop-blur-md flex items-center justify-between px-4 md:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              className="md:hidden p-2 -ml-2 rounded-md hover:bg-accent min-w-[44px] min-h-[44px] flex items-center justify-center"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open sidebar"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="text-base sm:text-lg font-semibold truncate">
              {navItems.find((n) => n.id === dashboardTab)?.label ||
                (dashboardTab.startsWith("ai_employee_")
                  ? `AI Staff: ${dashboardTab.replace("ai_employee_", "")}`
                  : "Dashboard")}
            </h1>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setCopilotDrawerOpen(true)}
              className="gap-1.5 border-brand/30 hover:border-brand/60 text-xs"
            >
              <Sparkles className="w-3.5 h-3.5 text-brand" />
              <span className="hidden sm:inline">Ask Copilot</span>
              <kbd className="hidden md:inline-flex items-center rounded bg-muted px-1.5 py-0.5 text-[10px] font-mono text-muted-foreground">
                ⌘K
              </kbd>
            </Button>
            <NotificationCenter />
            <div className="flex items-center gap-2">
              <div className="flex items-center justify-center w-8 h-8 rounded-full bg-brand text-brand-foreground text-xs font-medium">
                {user?.email?.[0]?.toUpperCase() || "U"}
              </div>
              <div className="hidden md:block text-sm">
                <div className="font-medium leading-none">{user?.name || "Owner"}</div>
                <div className="text-[11px] text-muted-foreground leading-none mt-0.5">{user?.email}</div>
              </div>
            </div>
          </div>
        </header>

        <main className="flex-1 p-4 md:p-6 overflow-x-hidden">
          {/* Phase 9 — Trial banner. Owner-only (the banner fetches
              /api/v1/admin/overview which 403s for non-owners; the
              component also returns null for non-owners). Sits above the
              tab content + is sticky at the top of the dashboard shell so
              the owner always sees the trial countdown. */}
          <TrialBanner me={me} />
          {/* Strict 5-Tab Universal Left Sidebar Pages (MindStack AI PRD) */}
          {dashboardTab === "ai_copilot" && <AiCommandCenterTab me={me} onRefresh={loadMe} />}
          {dashboardTab === "industry_ops" && <IndustryOpsTab me={me} onRefresh={loadMe} />}
          {dashboardTab === "asset" && <AssetTab me={me} onRefresh={loadMe} initialSubTab={copilotPendingSubTab} />}
          {dashboardTab === "conversations" && <InboxTab me={me} />}
          {dashboardTab === "customers_loyalty" && <CustomerLoyaltyTab me={me} onRefresh={loadMe} />}
          {dashboardTab === "channels" && <ChannelsTab me={me} onRefresh={loadMe} />}
          {dashboardTab === "finance_gst" && <FinanceGstTab me={me} onRefresh={loadMe} />}
          {dashboardTab === "os_departments" && <OsDepartmentsTab me={me} onRefresh={loadMe} />}

          {/* Dynamic Category AI Employee Dedicated Workspaces */}
          {dashboardTab.startsWith("ai_employee_") && (
            <AiEmployeeDetailPage
              roleId={dashboardTab.replace("ai_employee_", "")}
              me={me}
              onRefresh={loadMe}
            />
          )}

          {/* Deep Vertical ERP Pages & App Guide Sections (Full OS Mode / Direct Copilot Navigation) */}
          {!dashboardTab && <AiCommandCenterTab me={me} onRefresh={loadMe} />}
          {dashboardTab === "overview" && <OverviewTab me={me} onRefresh={loadMe} />}
          {dashboardTab === "restaurant" && <RestaurantTab me={me} onRefresh={loadMe} />}
          {dashboardTab === "medical" && <MedicalTab me={me} onRefresh={loadMe} />}
          {dashboardTab === "kirana" && <KiranaTab me={me} onRefresh={loadMe} />}
          {dashboardTab === "pos-sync" && <PosSyncTab me={me} onRefresh={loadMe} />}
          {dashboardTab === "salon" && <SalonTab me={me} onRefresh={loadMe} />}
          {dashboardTab === "coaching" && <CoachingTab me={me} onRefresh={loadMe} />}
          {dashboardTab === "services" && <ServicesTab me={me} onRefresh={loadMe} />}
          {dashboardTab === "auto" && <AutoTab me={me} onRefresh={loadMe} />}
          {dashboardTab === "crm" && <CrmTab me={me} onRefresh={loadMe} />}
          {dashboardTab === "electronics" && <ElectronicsTab me={me} onRefresh={loadMe} />}
          {dashboardTab === "travel" && <TravelTab me={me} onRefresh={loadMe} />}
          {dashboardTab === "msme" && <MsmeTab me={me} onRefresh={loadMe} />}
          {dashboardTab === "agency-clients" && <AgencyTab me={me} onRefresh={loadMe} />}
          {dashboardTab === "agency" && <AgencyTab me={me} onRefresh={loadMe} />}
          {dashboardTab === "daily-ops" && <DailyOpsTab me={me} onRefresh={loadMe} />}
          {dashboardTab === "marketing" && <MarketingTab me={me} onRefresh={loadMe} />}
          {dashboardTab === "tickets" && <TicketsTab me={me} />}
          {dashboardTab === "ai-agent" && <AIAgentTab me={me} onRefresh={loadMe} />}
          {dashboardTab === "ai-center" && <AiCenterTab me={me} onRefresh={loadMe} />}
          {dashboardTab === "r7-assistant" && <R7AssistantTab />}
          {dashboardTab === "integrations" && <IntegrationsTab me={me} onRefresh={loadMe} />}
          {dashboardTab === "knowledge-base" && <KnowledgeBaseTab me={me} onRefresh={loadMe} />}
          {dashboardTab === "chatbot-config" && <ChatbotConfigTab me={me} onRefresh={loadMe} />}
          {dashboardTab === "embed-share" && <EmbedShareTab me={me} />}
          {dashboardTab === "billing-settings" && <BillingSettingsTab me={me} onRefresh={loadMe} />}
          {dashboardTab === "admin" && me.user.role === "owner" && <AdminTab me={me} onRefresh={loadMe} />}
          {dashboardTab === "team" && me.user.role === "owner" && <TeamTab me={me} />}
          {dashboardTab === "automation" && <AutomationTab me={me} onRefresh={loadMe} />}
          {dashboardTab === "analytics" && <AnalyticsTab />}
          {(dashboardTab === "retail" || dashboardTab === "billing" || dashboardTab === "settings" || dashboardTab === "smart-insights" || dashboardTab === "broadcasts" || dashboardTab === "campaigns" || dashboardTab === "approvals") && (
            <IndustryOpsTab me={me} onRefresh={loadMe} />
          )}
        </main>
      </div>

      {/* Global Central AI Copilot Slide-Over Drawer + ⌘K Shortcut */}
      <GlobalCopilotShell me={me} onRefresh={loadMe} />

      {/* Floating mobile menu button (FAB) — quick reach when scrolled.
          Hidden when drawer is already open or on desktop. */}
      {!sidebarOpen && (
        <button
          className="md:hidden fixed bottom-5 right-5 z-20 h-12 w-12 rounded-full bg-brand text-brand-foreground shadow-lg flex items-center justify-center active:scale-95 transition-transform"
          onClick={() => setSidebarOpen(true)}
          aria-label="Open menu"
        >
          <Menu className="w-5 h-5" />
        </button>
      )}
    </div>
  )
}
