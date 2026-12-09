"use client"

// ════════════════════════════════════════════════════════════════════════════
// DIRECT ACCESS — no login, no signup, just create a business profile and go
// ════════════════════════════════════════════════════════════════════════════
//
// This replaces the entire auth flow. The user:
//   1. Enters business name + business type + email + password
//   2. An account is created (or existing account loaded if email matches)
//   3. They go straight to the dashboard
//
// No Firebase, no Google/Apple/Phone, no 2-step flow, no ProtectedRoute.
// Just a simple form → signup API → dashboard.

import { useState, useEffect } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Loader2, Sparkles, Building2, Mail, Lock } from "lucide-react"
import { toast } from "sonner"
import { BUSINESS_TYPES } from "@/lib/plans"
import { useAppStore } from "@/lib/store"

export function DirectAccess() {
  const { goDashboard } = useAppStore()
  const [submitting, setSubmitting] = useState(false)
  const [form, setForm] = useState({
    businessName: "",
    businessType: "food_beverage",
    email: "",
    password: "",
    planTier: "ai_employee",
  })

  // Check if already logged in (existing cookie) — skip the form
  const [checking, setChecking] = useState(true)
  const [loggedIn, setLoggedIn] = useState(false)

  useEffect(() => {
    let mounted = true
    fetch("/api/v1/auth/me", { credentials: "include" })
      .then((res) => res.json())
      .then((data) => {
        if (mounted && data.user) {
          setLoggedIn(true)
        }
      })
      .catch(() => {
        // not logged in — show the form
      })
      .finally(() => {
        if (mounted) setChecking(false)
      })
    return () => { mounted = false }
  }, [])

  // If already logged in, go straight to dashboard
  useEffect(() => {
    if (loggedIn) {
      goDashboard("overview")
    }
  }, [loggedIn, goDashboard])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (submitting) return

    // Validation
    if (!form.businessName.trim() || form.businessName.trim().length < 2) {
      toast.error("Please enter your business name (at least 2 characters)")
      return
    }
    if (!form.email || !form.email.includes("@")) {
      toast.error("Please enter a valid email")
      return
    }
    if (!form.password || form.password.length < 6) {
      toast.error("Password must be at least 6 characters")
      return
    }

    setSubmitting(true)
    try {
      // Try signup first (creates a new account with business details)
      const res = await fetch("/api/v1/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          businessName: form.businessName.trim(),
          businessType: form.businessType,
          email: form.email,
          password: form.password,
          planTier: form.planTier,
        }),
      })
      const data = await res.json()

      if (res.ok && data.user) {
        toast.success("Account created! Welcome to MindStack AI.")
        goDashboard("overview")
        return
      }

      // If email already exists, try login instead
      if (data.error && data.error.includes("already exists")) {
        const loginRes = await fetch("/api/v1/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ email: form.email, password: form.password }),
        })
        const loginData = await loginRes.json()
        if (loginRes.ok && loginData.user) {
          toast.success("Welcome back!")
          goDashboard("overview")
          return
        }
        toast.error("This email is already registered with a different password. Please use the correct password.")
        return
      }

      // Other errors
      toast.error(data.error || "Failed to create account")
    } catch (err: any) {
      console.error("[DirectAccess] error:", err)
      toast.error(err.message || "An error occurred. Please try again.")
    } finally {
      setSubmitting(false)
    }
  }

  // Loading state — checking if already logged in
  if (checking) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="animate-pulse-dot w-2 h-2 rounded-full bg-brand" />
      </div>
    )
  }

  return (
    <div className="min-h-screen flex flex-col bg-background">
      {/* Header */}
      <header className="border-b">
        <div className="max-w-7xl mx-auto px-4 h-16 flex items-center gap-2">
          <div className="flex items-center justify-center w-9 h-9 rounded-xl bg-brand text-brand-foreground">
            <Sparkles className="w-5 h-5" />
          </div>
          <span className="font-bold tracking-tight">MindStack<span className="text-brand"> AI</span></span>
        </div>
      </header>

      {/* Form */}
      <main className="flex-1 flex items-center justify-center px-4 py-12">
        <div className="w-full max-w-md">
          <Card>
            <CardHeader className="text-center">
              <CardTitle className="text-2xl">Get started in 30 seconds</CardTitle>
              <p className="text-sm text-muted-foreground">
                Enter your business details below to access the dashboard.
              </p>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="businessName">Business name *</Label>
                  <div className="relative">
                    <Building2 className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                    <Input
                      id="businessName"
                      required
                      minLength={2}
                      value={form.businessName}
                      onChange={(e) => setForm({ ...form, businessName: e.target.value })}
                      placeholder="e.g. Sharma Medical Store"
                      className="pl-9"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="businessType">Business Category (PRD 8 Master Verticals)</Label>
                  <Select
                    value={form.businessType}
                    onValueChange={(v) => setForm({ ...form, businessType: v })}
                  >
                    <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent className="max-h-72">
                      {BUSINESS_TYPES.map((b) => (
                        <SelectItem key={b.id} value={b.id} className="py-2">
                          <div className="flex flex-col text-left">
                            <span className="font-semibold text-xs">{b.label}</span>
                            <span className="text-[10px] text-muted-foreground line-clamp-1">{b.subBusinesses}</span>
                          </div>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="email">Email *</Label>
                  <div className="relative">
                    <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                    <Input
                      id="email"
                      type="email"
                      required
                      value={form.email}
                      onChange={(e) => setForm({ ...form, email: e.target.value })}
                      placeholder="owner@business.com"
                      className="pl-9"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="password">Password *</Label>
                  <div className="relative">
                    <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                    <Input
                      id="password"
                      type="password"
                      required
                      minLength={6}
                      value={form.password}
                      onChange={(e) => setForm({ ...form, password: e.target.value })}
                      placeholder="Min 6 characters"
                      className="pl-9"
                    />
                  </div>
                </div>

                <Button
                  type="submit"
                  disabled={submitting}
                  className="w-full bg-brand hover:bg-brand/90 text-brand-foreground h-11"
                >
                  {submitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    "Access Dashboard →"
                  )}
                </Button>
              </form>
            </CardContent>
          </Card>
        </div>
      </main>
    </div>
  )
}
