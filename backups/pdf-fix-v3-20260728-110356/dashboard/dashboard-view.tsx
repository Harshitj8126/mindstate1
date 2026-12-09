"use client"

import { useEffect, useState } from "react"
import { Sparkles, LayoutDashboard, FileText, Bot, Code2, Database, MessageSquare, BarChart3, CreditCard, Settings, LogOut, Bell, Menu, X, Building2, ChevronRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useAppStore, type DashboardTab } from "@/lib/store"
import { api, type MeResponse } from "@/lib/api-client"
import { cn } from "@/lib/utils"
import { OverviewTab } from "./tabs/overview-tab"
import { KnowledgeBaseTab } from "./tabs/knowledge-base-tab"
import { ChatbotConfigTab } from "./tabs/chatbot-config-tab"
import { EmbedShareTab } from "./tabs/embed-share-tab"
import { PosSyncTab } from "./tabs/pos-sync-tab"
import { ConversationsTab } from "./tabs/conversations-tab"
import { AnalyticsTab } from "./tabs/analytics-tab"
import { BillingTab } from "./tabs/billing-tab"
import { SettingsTab } from "./tabs/settings-tab"

const NAV_ITEMS: { id: DashboardTab; label: string; icon: any }[] = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "knowledge-base", label: "Knowledge Base", icon: FileText },
  { id: "chatbot-config", label: "Chatbot Config", icon: Bot },
  { id: "embed-share", label: "Embed & Share", icon: Code2 },
  { id: "pos-sync", label: "Inventory Sync", icon: Database },
  { id: "conversations", label: "Conversations", icon: MessageSquare },
  { id: "analytics", label: "Analytics", icon: BarChart3 },
  { id: "billing", label: "Billing", icon: CreditCard },
  { id: "settings", label: "Settings", icon: Settings },
]

export function DashboardView() {
  const { dashboardTab, setDashboardTab, clearAuth, user } = useAppStore()
  const [me, setMe] = useState<MeResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [sidebarOpen, setSidebarOpen] = useState(false)

  const loadMe = async () => {
    try {
      const data = await api.get<MeResponse>("/api/v1/auth/me")
      setMe(data)
    } catch {
      clearAuth()
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadMe()
  }, [dashboardTab])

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
    clearAuth()
    return null
  }

  const planName = me.plan?.name || "Growth"
  const queryLimit = me.plan?.queryLimit || 3000
  const usagePercent = queryLimit > 0 ? Math.min(100, Math.round((me.tenant.queryCountMonth / queryLimit) * 100)) : 0

  return (
    <div className="min-h-screen flex bg-background">
      {sidebarOpen && <div className="fixed inset-0 z-30 bg-black/40 md:hidden" onClick={() => setSidebarOpen(false)} />}

      <aside className={cn(
        "fixed md:sticky top-0 left-0 z-40 h-screen w-64 bg-sidebar border-r flex flex-col transition-transform",
        sidebarOpen ? "translate-x-0" : "-translate-x-full md:translate-x-0"
      )}>
        <div className="h-16 px-4 flex items-center justify-between border-b">
          <button onClick={() => useAppStore.getState().goMarketing()} className="flex items-center gap-2">
            <div className="flex items-center justify-center w-8 h-8 rounded-lg bg-brand text-brand-foreground">
              <Sparkles className="w-4 h-4" />
            </div>
            <span className="font-bold text-sm tracking-tight">MindStack<span className="text-brand"> AI</span></span>
          </button>
          <button className="md:hidden" onClick={() => setSidebarOpen(false)}><X className="w-4 h-4" /></button>
        </div>

        <div className="p-3 border-b">
          <div className="rounded-lg bg-background p-3">
            <div className="flex items-center gap-2 mb-2">
              <div className="flex items-center justify-center w-8 h-8 rounded-md bg-brand/10 text-brand">
                <Building2 className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-medium truncate">{me.tenant.name}</div>
                <div className="text-[10px] text-muted-foreground">{planName} plan</div>
              </div>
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
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto p-2 space-y-0.5 scroll-thin">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon
            const active = dashboardTab === item.id
            return (
              <button
                key={item.id}
                onClick={() => { setDashboardTab(item.id); setSidebarOpen(false) }}
                className={cn(
                  "flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors w-full",
                  active ? "bg-brand text-brand-foreground" : "text-muted-foreground hover:text-foreground hover:bg-accent"
                )}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="flex-1 text-left">{item.label}</span>
                {active && <ChevronRight className="w-3 h-3" />}
              </button>
            )
          })}
        </nav>

        <div className="p-3 border-t">
          <Button variant="ghost" size="sm" className="w-full justify-start text-muted-foreground" onClick={handleLogout}>
            <LogOut className="w-4 h-4 mr-2" /> Log out
          </Button>
        </div>
      </aside>

      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-20 h-16 border-b bg-background/80 backdrop-blur-md flex items-center justify-between px-4 md:px-6">
          <div className="flex items-center gap-3">
            <button className="md:hidden" onClick={() => setSidebarOpen(true)}><Menu className="w-5 h-5" /></button>
            <h1 className="text-lg font-semibold">
              {NAV_ITEMS.find((n) => n.id === dashboardTab)?.label}
            </h1>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" className="relative">
              <Bell className="w-4 h-4" />
              <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-red-500" />
            </Button>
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
          {dashboardTab === "overview" && <OverviewTab me={me} onRefresh={loadMe} />}
          {dashboardTab === "knowledge-base" && <KnowledgeBaseTab me={me} onRefresh={loadMe} />}
          {dashboardTab === "chatbot-config" && <ChatbotConfigTab me={me} onRefresh={loadMe} />}
          {dashboardTab === "embed-share" && <EmbedShareTab me={me} />}
          {dashboardTab === "pos-sync" && <PosSyncTab me={me} onRefresh={loadMe} />}
          {dashboardTab === "conversations" && <ConversationsTab />}
          {dashboardTab === "analytics" && <AnalyticsTab />}
          {dashboardTab === "billing" && <BillingTab me={me} onRefresh={loadMe} />}
          {dashboardTab === "settings" && <SettingsTab me={me} onRefresh={loadMe} />}
        </main>
      </div>
    </div>
  )
}
