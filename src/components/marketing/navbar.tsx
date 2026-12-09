"use client"

import { useState, useEffect } from "react"
import { Sparkles, Menu, X, LayoutDashboard } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useAppStore, type MarketingSection } from "@/lib/store"
import { api } from "@/lib/api-client"

const NAV_ITEMS: { label: string; section: MarketingSection }[] = [
  { label: "Product", section: "product-ai" },
  { label: "Pricing", section: "pricing" },
  { label: "Use Cases", section: "use-case-restaurant" },
  { label: "Integrations", section: "integrations" },
]

export function Navbar({ onNavSelect, onSignUp }: { onNavSelect: (s: MarketingSection) => void; onSignUp: () => void }) {
  const { goAuth, setMarketingSection, goDashboard, isAuthenticated } = useAppStore()
  const [scrolled, setScrolled] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [authChecked, setAuthChecked] = useState(false)

  // Lightweight auth probe — only used to decide whether to render
  // "Dashboard" vs "Log in" in the navbar. Doesn't redirect anywhere.
  useEffect(() => {
    let mounted = true
    api
      .get<{ user: any }>("/api/v1/auth/me")
      .then((res) => {
        if (mounted && res.user) {
          // setAuth is already called by page.tsx's useEffect; we just need
          // the isAuthenticated flag here so the navbar shows the right button.
          // We rely on the store being updated by page.tsx — if not yet, we
          // can fall back to a local check (avoiding duplicate setAuth).
        }
      })
      .catch(() => {})
      .finally(() => {
        if (mounted) setAuthChecked(true)
      })
    return () => {
      mounted = false
    }
  }, [])

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8)
    window.addEventListener("scroll", onScroll)
    return () => window.removeEventListener("scroll", onScroll)
  }, [])

  const handleNav = (section: MarketingSection) => {
    onNavSelect(section)
    setMobileOpen(false)
  }

  // If authenticated, show "Dashboard" + "Go to Dashboard"; otherwise "Log in" + "Start Free Trial"
  const showDashboardCTA = isAuthenticated && authChecked

  return (
    <header className={`sticky top-0 z-40 w-full border-b transition-colors ${scrolled ? "bg-background/80 backdrop-blur-md border-border" : "bg-background border-transparent"}`}>
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
        <button onClick={() => handleNav("home")} className="flex items-center gap-2 group">
          <div className="flex items-center justify-center w-9 h-9 rounded-xl bg-brand text-brand-foreground group-hover:scale-105 transition-transform">
            <Sparkles className="w-5 h-5" />
          </div>
          <div className="flex flex-col items-start leading-none">
            <span className="font-bold text-base tracking-tight">MindStack<span className="text-brand"> AI</span></span>
            <span className="text-[10px] text-muted-foreground hidden sm:block">Powering India's Small Businesses</span>
          </div>
        </button>

        <nav className="hidden md:flex items-center gap-1">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.section}
              onClick={() => handleNav(item.section)}
              className="px-3 py-2 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors rounded-lg hover:bg-accent"
            >
              {item.label}
            </button>
          ))}
        </nav>

        <div className="hidden md:flex items-center gap-2">
          {showDashboardCTA ? (
            <>
              <Button size="sm" className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => goDashboard("overview")}>
                <LayoutDashboard className="w-4 h-4 mr-1.5" /> Go to Dashboard
              </Button>
            </>
          ) : (
            <>
              <Button variant="ghost" size="sm" onClick={() => goAuth("login")}>Log in</Button>
              <Button size="sm" className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={onSignUp}>
                Start Free Trial
              </Button>
            </>
          )}
        </div>

        <button className="md:hidden p-2" onClick={() => setMobileOpen(!mobileOpen)} aria-label="Menu">
          {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
        </button>
      </div>

      {mobileOpen && (
        <div className="md:hidden border-t bg-background px-4 py-4 space-y-1">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.section}
              onClick={() => handleNav(item.section)}
              className="block w-full text-left px-3 py-2.5 text-sm font-medium text-foreground hover:bg-accent rounded-lg"
            >
              {item.label}
            </button>
          ))}
          <div className="pt-2 flex flex-col gap-2">
            {showDashboardCTA ? (
              <Button size="sm" className="bg-brand hover:bg-brand/90 text-brand-foreground w-full" onClick={() => { setMobileOpen(false); goDashboard("overview") }}>
                <LayoutDashboard className="w-4 h-4 mr-1.5" /> Go to Dashboard
              </Button>
            ) : (
              <>
                <Button variant="outline" size="sm" onClick={() => { setMobileOpen(false); goAuth("login") }}>Log in</Button>
                <Button size="sm" className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => { setMobileOpen(false); onSignUp() }}>Start Free Trial</Button>
              </>
            )}
          </div>
        </div>
      )}
    </header>
  )
}

