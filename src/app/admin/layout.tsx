"use client"

import { useEffect, useState } from "react"
import { useRouter, usePathname } from "next/navigation"
import { Loader2, LayoutDashboard, Users, Settings, ScrollText, Bell, Shield, LifeBuoy, CreditCard, GraduationCap, Brain, Wrench, Store, Flag, BarChart3, Plug, FileText, AlertTriangle, Building2, BookOpen, ClipboardList, Send, Key, RotateCcw, ShoppingCart, AlertCircle, ShieldCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter()
  const pathname = usePathname()
  const [loading, setLoading] = useState(true)
  const [adminUser, setAdminUser] = useState<any>(null)
  const [permissions, setPermissions] = useState<Record<string, string>>({})

  useEffect(() => {
    const token = typeof window !== "undefined" ? localStorage.getItem("admin_token") : null
    if (!token) {
      if (pathname !== "/admin/auth/login" && pathname !== "/admin/auth/2fa") {
        router.push("/admin/auth/login")
        return
      }
      setLoading(false)
      return
    }
    fetch("/api/v1/admin/auth/me", {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!data) {
          localStorage.removeItem("admin_token")
          router.push("/admin/auth/login")
          return
        }
        setAdminUser(data.adminUser)
        setPermissions(data.permissions)
        setLoading(false)
      })
      .catch(() => {
        localStorage.removeItem("admin_token")
        router.push("/admin/auth/login")
      })
  }, [router, pathname])

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Loader2 className="w-8 h-8 animate-spin" />
      </div>
    )
  }

  if (pathname === "/admin/auth/login" || pathname === "/admin/auth/2fa") {
    return <>{children}</>
  }

  const navItems = [
    { label: "Dashboard", href: "/admin", icon: LayoutDashboard, section: "dashboard" },
    { label: "Tenants", href: "/admin/tenants", icon: Users, section: "tenants" },
    { label: "Team", href: "/admin/team", icon: Settings, section: "team" },
    { label: "Support", href: "/admin/support", icon: LifeBuoy, section: "support" },
    { label: "Billing", href: "/admin/billing", icon: CreditCard, section: "billing" },
    { label: "Onboarding", href: "/admin/onboarding", icon: GraduationCap, section: "onboarding" },
    { label: "Compliance", href: "/admin/compliance", icon: Shield, section: "compliance" },
    { label: "AI Employees", href: "/admin/ai-employees", icon: Brain, section: "ai_employees" },
    { label: "Copilot Tools", href: "/admin/copilot-tools", icon: Wrench, section: "copilot_tools" },
    { label: "ASSET Promos", href: "/admin/asset-promos", icon: Store, section: "asset_promos" },
    { label: "Feature Flags", href: "/admin/feature-flags", icon: Flag, section: "feature_flags" },
    { label: "Analytics", href: "/admin/analytics", icon: BarChart3, section: "analytics" },
    { label: "Integrations", href: "/admin/integrations", icon: Plug, section: "integrations" },
    { label: "Reports", href: "/admin/reports", icon: FileText, section: "reports" },
    { label: "Incidents", href: "/admin/incidents", icon: AlertTriangle, section: "incidents" },
    { label: "White-Label", href: "/admin/white-label", icon: Building2, section: "white_label" },
    { label: "Knowledge Base", href: "/admin/kb", icon: BookOpen, section: "kb" },
    { label: "API Keys", href: "/admin/api-keys", icon: Key, section: "api_keys" },
    { label: "Refund Policies", href: "/admin/refund-policies", icon: RotateCcw, section: "refund_policies" },
    { label: "Marketplace Orders", href: "/admin/marketplace-orders", icon: ShoppingCart, section: "marketplace_orders" },
    { label: "Grievances", href: "/admin/grievances", icon: AlertCircle, section: "grievances" },
    { label: "Compliance", href: "/admin/compliance", icon: ShieldCheck, section: "compliance" },
    { label: "Audit Log", href: "/admin/audit-log", icon: ScrollText, section: "audit_log" },
  ]

  const visibleNavItems = navItems.filter((item) => permissions[item.section] && permissions[item.section] !== "none")

  return (
    <div className="min-h-screen flex bg-gray-50">
      <aside className="w-64 bg-white border-r border-gray-200 flex flex-col">
        <div className="p-4 border-b border-gray-200">
          <h1 className="text-lg font-bold text-gray-900">MindStack Admin</h1>
          {adminUser && <p className="text-xs text-gray-500 mt-1">{adminUser.name} ({adminUser.role})</p>}
        </div>
        <nav className="flex-1 p-2 space-y-1">
          {visibleNavItems.map((item) => (
            <Button
              key={item.href}
              variant={pathname === item.href ? "default" : "ghost"}
              className={cn("w-full justify-start", pathname === item.href && "bg-primary text-primary-foreground")}
              onClick={() => router.push(item.href)}
            >
              <item.icon className="w-4 h-4 mr-2" />
              {item.label}
            </Button>
          ))}
        </nav>
        <div className="p-2 border-t border-gray-200">
          <Button
            variant="ghost"
            className="w-full justify-start text-red-600"
            onClick={() => {
              localStorage.removeItem("admin_token")
              router.push("/admin/auth/login")
            }}
          >
            <Shield className="w-4 h-4 mr-2" />
            Logout
          </Button>
        </div>
      </aside>
      <main className="flex-1 overflow-auto p-6">{children}</main>
    </div>
  )
}
