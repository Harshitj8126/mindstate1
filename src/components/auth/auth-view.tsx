"use client"

import { useEffect, useState } from "react"
import {
  Sparkles, Loader2, Mail, Lock, Building2, MapPin, Sparkle,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useAppStore } from "@/lib/store"
import { api } from "@/lib/api-client"
import { BUSINESS_TYPES, PLANS, formatINR } from "@/lib/plans"
import { toast } from "sonner"

// ─── Signup/Login response types ─────────────────────────────────────────
// The backend returns the user object directly. We use it to enter the
// dashboard WITHOUT a second /me API call (avoids server-roundtrip failures).
interface SignupResponse {
  user: { id: string; email: string; name: string | null; role: string }
  tenantId: string
  needsBusinessSetup: boolean
}
interface LoginResponse {
  user: { id: string; email: string; name: string | null; role: string }
  tenantId: string
}

export function AuthView() {
  const { authMode, setAuthMode, goMarketing, setAuth, goDashboard } = useAppStore()
  const [loading, setLoading] = useState(false)

  const [form, setForm] = useState({
    businessName: "",
    businessType: "food_beverage",
    customSector: "",
    city: "",
    planTier: "growth",
    email: "",
    password: "",
  })

  const [loginForm, setLoginForm] = useState({ email: "", password: "" })

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    try {
      const payload = {
        ...form,
        customSector: undefined,
      }
      const res = await api.post<SignupResponse>("/api/v1/auth/signup", payload)
      toast.success("Account created! Welcome to your dashboard.")
      setAuth(res.user)
      goDashboard("overview")
    } catch (err: any) {
      toast.error(err.message || "Signup failed")
    } finally {
      setLoading(false)
    }
  }

  // ─── Login: email + password → dashboard ────────────────────────────────
  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    try {
      const res = await api.post<LoginResponse>("/api/v1/auth/login", loginForm)
      toast.success("Logged in! Welcome back.")
      setAuth(res.user)
      goDashboard("overview")
    } catch (err: any) {
      toast.error(err.message || "Login failed")
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <header className="border-b">
        <div className="max-w-7xl mx-auto px-4 h-16 flex items-center justify-between">
          <button onClick={() => goMarketing()} className="flex items-center gap-2">
            <div className="flex items-center justify-center w-9 h-9 rounded-xl bg-brand text-brand-foreground">
              <Sparkles className="w-5 h-5" />
            </div>
            <span className="font-bold tracking-tight">MindStack<span className="text-brand"> AI</span></span>
          </button>
        </div>
      </header>
      <main className="flex-1 flex items-center justify-center px-4 py-12">
        <div className="w-full max-w-md">
          {authMode === "signup" ? (
            <Card>
              <CardHeader className="text-center">
                <CardTitle className="text-2xl">Start your 14-day free trial</CardTitle>
                <p className="text-sm text-muted-foreground">No credit card required. Setup takes 15 minutes.</p>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleSignup} className="space-y-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="businessName">Business name *</Label>
                    <div className="relative">
                      <Building2 className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                      <Input id="businessName" required value={form.businessName} onChange={(e) => setForm({ ...form, businessName: e.target.value })} placeholder="e.g. Sharma Medical Store" className="pl-9" />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="space-y-1.5 md:col-span-2">
                      <Label htmlFor="businessType">Business Category (PRD 8 Master Verticals)</Label>
                      <Select value={form.businessType} onValueChange={(v) => setForm({ ...form, businessType: v })}>
                        <SelectTrigger className="w-full">
                          <SelectValue placeholder="Select business category" />
                        </SelectTrigger>
                        <SelectContent className="max-h-72">
                          {BUSINESS_TYPES.map((b) => (
                            <SelectItem key={b.id} value={b.id} className="py-2">
                              <div className="flex flex-col text-left">
                                <span className="font-semibold text-xs text-foreground">{b.label}</span>
                                <span className="text-[10px] text-muted-foreground line-clamp-1">{b.subBusinesses}</span>
                              </div>
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5 md:col-span-2">
                      <Label htmlFor="city">City</Label>
                      <div className="relative">
                        <MapPin className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                        <Input id="city" value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} placeholder="e.g. Mumbai, Bengaluru, Pune" className="pl-9" />
                      </div>
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="email">Email *</Label>
                    <div className="relative">
                      <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                      <Input id="email" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="owner@business.com" className="pl-9" />
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="password">Password *</Label>
                    <div className="relative">
                      <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                      <Input id="password" type="password" required minLength={6} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder="Min 6 characters" className="pl-9" />
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="planTier">Plan</Label>
                    <Select value={form.planTier} onValueChange={(v) => setForm({ ...form, planTier: v })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {Object.values(PLANS).map((p) => <SelectItem key={p.id} value={p.id}>{p.name} — {formatINR(p.monthly)}/mo</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <Button type="submit" disabled={loading} className="w-full bg-brand hover:bg-brand/90 text-brand-foreground h-11">
                    {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : "Create account & start trial"}
                  </Button>
                  <div className="text-center text-sm text-muted-foreground">
                    Already have an account?{" "}
                    <button type="button" onClick={() => setAuthMode("login")} className="text-brand hover:underline font-medium">Log in</button>
                  </div>
                </form>
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardHeader className="text-center">
                <CardTitle className="text-2xl">Welcome back</CardTitle>
                <p className="text-sm text-muted-foreground">Log in to your MindStack AI dashboard</p>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleLogin} className="space-y-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="loginEmail">Email</Label>
                    <div className="relative">
                      <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                      <Input id="loginEmail" type="email" required value={loginForm.email} onChange={(e) => setLoginForm({ ...loginForm, email: e.target.value })} placeholder="owner@business.com" className="pl-9" />
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="loginPassword">Password</Label>
                    <div className="relative">
                      <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                      <Input id="loginPassword" type="password" required value={loginForm.password} onChange={(e) => setLoginForm({ ...loginForm, password: e.target.value })} placeholder="Your password" className="pl-9" />
                    </div>
                  </div>
                  <Button type="submit" disabled={loading} className="w-full bg-brand hover:bg-brand/90 text-brand-foreground h-11">
                    {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : "Log in"}
                  </Button>
                  <div className="text-center text-sm text-muted-foreground">
                    Don't have an account?{" "}
                    <button type="button" onClick={() => setAuthMode("signup")} className="text-brand hover:underline font-medium">Start free trial</button>
                  </div>
                </form>
              </CardContent>
            </Card>
          )}
        </div>
      </main>
    </div>
  )
}
