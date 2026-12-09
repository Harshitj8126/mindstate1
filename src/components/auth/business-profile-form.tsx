"use client"

// ════════════════════════════════════════════════════════════════════════════
// BUSINESS PROFILE FORM — Phase 11 step 2 (after Firebase/email signup)
// ════════════════════════════════════════════════════════════════════════════
//
// Shown when the user is authenticated but hasn't completed their business
// profile (needsBusinessSetup=true). Collects: business name, type, city,
// WhatsApp number, plan tier. On submit, calls completeProfile() which
// starts the 14-day free trial.

import { useState } from "react"
import { useAuth } from "@/lib/auth-context"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Loader2, Sparkles, Building2 } from "lucide-react"
import { toast } from "sonner"
import { BUSINESS_TYPES } from "@/lib/plans"

export function BusinessProfileForm() {
  const { completeProfile, user } = useAuth()
  const [submitting, setSubmitting] = useState(false)
  const [form, setForm] = useState({
    businessName: "",
    businessType: "food_beverage",
    city: "",
    whatsappNumber: "",
    planTier: "ai_employee",
  })

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (submitting) return

    if (!form.businessName.trim() || form.businessName.trim().length < 2) {
      toast.error("Please enter your business name (at least 2 characters)")
      return
    }

    setSubmitting(true)
    try {
      const result = await completeProfile({
        businessName: form.businessName.trim(),
        businessType: form.businessType,
        city: form.city.trim() || undefined,
        whatsappNumber: form.whatsappNumber.trim() || undefined,
        planTier: form.planTier,
      })
      if (result.success) {
        toast.success("Business profile created! Your 14-day free trial has started.")
      } else {
        toast.error(result.error || "Failed to save business profile")
      }
    } catch (err: any) {
      console.error("[BusinessProfileForm] error:", err)
      toast.error(err.message || "An unexpected error occurred")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <header className="border-b">
        <div className="max-w-7xl mx-auto px-4 h-16 flex items-center gap-2">
          <div className="flex items-center justify-center w-9 h-9 rounded-xl bg-brand text-brand-foreground">
            <Sparkles className="w-5 h-5" />
          </div>
          <span className="font-bold tracking-tight">MindStack<span className="text-brand"> AI</span></span>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-12">
        <div className="w-full max-w-md">
          <Card>
            <CardHeader className="text-center">
              <CardTitle className="text-2xl">Complete your business profile</CardTitle>
              <p className="text-sm text-muted-foreground">
                Tell us about your business to start your 14-day free trial.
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
                  <Label htmlFor="city">City</Label>
                  <Input
                    id="city"
                    value={form.city}
                    onChange={(e) => setForm({ ...form, city: e.target.value })}
                    placeholder="Mumbai"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="whatsapp">WhatsApp number</Label>
                  <Input
                    id="whatsapp"
                    type="tel"
                    value={form.whatsappNumber}
                    onChange={(e) => setForm({ ...form, whatsappNumber: e.target.value })}
                    placeholder="+91 98765 43210"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="planTier">Plan</Label>
                  <Select
                    value={form.planTier}
                    onValueChange={(v) => setForm({ ...form, planTier: v })}
                  >
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ai_chatbot">AI Chatbot — ₹999/mo</SelectItem>
                      <SelectItem value="ai_assistant">AI Assistant — ₹1,999/mo</SelectItem>
                      <SelectItem value="ai_employee">AI Employee — ₹3,999/mo</SelectItem>
                      <SelectItem value="ai_workforce">AI Workforce — ₹7,999/mo</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <Button
                  type="submit"
                  disabled={submitting}
                  className="w-full bg-brand hover:bg-brand/90 text-brand-foreground h-11"
                >
                  {submitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    "Start 14-day free trial"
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
