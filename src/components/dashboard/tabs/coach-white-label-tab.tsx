"use client"

// src/components/dashboard/tabs/coach-white-label-tab.tsx
//
// Phase 4 — Coaching ERP Moat + Scale
// White-label branding form: app name, logo URL, color pickers, custom domain
// (with Verify Domain button + verified badge), favicon, email from name +
// address, WhatsApp display name, parent portal subdomain. "Save" → PATCH
// /api/v1/coaching/white-label.

import { useEffect, useState } from "react"
import { Loader2, Palette, Globe, Mail, MessageSquare, CheckCircle2, Save } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { api } from "@/lib/api-client"
import { toast } from "sonner"

const DEFAULT_COLORS = {
  primaryColor: "#145A32",
  secondaryColor: "#0F4226",
  accentColor: "#F59E0B",
}

export function CoachWhiteLabelTab() {
  const [wl, setWl] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [verifying, setVerifying] = useState(false)
  const [form, setForm] = useState<any>({
    appName: "",
    logoUrl: "",
    primaryColor: DEFAULT_COLORS.primaryColor,
    secondaryColor: DEFAULT_COLORS.secondaryColor,
    accentColor: DEFAULT_COLORS.accentColor,
    customDomain: "",
    faviconUrl: "",
    emailFromName: "",
    emailFromAddress: "",
    whatsappBusinessDisplayName: "",
    parentPortalSubdomain: "",
  })

  const load = () => {
    setLoading(true)
    api.get<{ whiteLabel: any }>("/api/v1/coaching/white-label")
      .then((r) => {
        setWl(r.whiteLabel)
        if (r.whiteLabel) {
          setForm({
            appName: r.whiteLabel.appName || "",
            logoUrl: r.whiteLabel.logoUrl || "",
            primaryColor: r.whiteLabel.primaryColor || DEFAULT_COLORS.primaryColor,
            secondaryColor: r.whiteLabel.secondaryColor || DEFAULT_COLORS.secondaryColor,
            accentColor: r.whiteLabel.accentColor || DEFAULT_COLORS.accentColor,
            customDomain: r.whiteLabel.customDomain || "",
            faviconUrl: r.whiteLabel.faviconUrl || "",
            emailFromName: r.whiteLabel.emailFromName || "",
            emailFromAddress: r.whiteLabel.emailFromAddress || "",
            whatsappBusinessDisplayName: r.whiteLabel.whatsappBusinessDisplayName || "",
            parentPortalSubdomain: r.whiteLabel.parentPortalSubdomain || "",
          })
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false))
  }
  useEffect(() => { load() }, [])

  const handleSave = async () => {
    if (!form.appName.trim()) { toast.error("App name is required (especially when creating new white-label settings)"); return }
    setSaving(true)
    try {
      await api.patch("/api/v1/coaching/white-label", form)
      toast.success("White-label settings saved")
      load()
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      setSaving(false)
    }
  }

  const handleVerifyDomain = async () => {
    if (!form.customDomain.trim()) { toast.error("Enter a custom domain first"); return }
    setVerifying(true)
    try {
      const r = await api.post<{ verified: boolean; cnameTarget?: string; error?: string }>(
        "/api/v1/coaching/white-label/verify-domain",
        { customDomain: form.customDomain },
      )
      if (r.verified) {
        toast.success(`Domain verified — CNAME → ${r.cnameTarget}`)
        load()
      } else {
        toast.error(`Domain not verified: ${r.error || "Unknown reason"}`)
      }
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      setVerifying(false)
    }
  }

  if (loading) {
    return <div className="flex justify-center p-8"><Loader2 className="w-6 h-6 animate-spin" /></div>
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h3 className="text-lg font-semibold">White-Label Branding</h3>
          <p className="text-sm text-muted-foreground">
            Brand the coaching dashboard, parent portal, PDFs, emails, and WhatsApp messages under your own name.
          </p>
        </div>
        <Button onClick={handleSave} disabled={saving}>
          {saving ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Saving...</> : <><Save className="w-4 h-4 mr-2" /> Save</>}
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2"><Palette className="w-4 h-4" /> Brand Identity</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="md:col-span-2">
            <Label>App Name *</Label>
            <Input
              value={form.appName}
              onChange={(e) => setForm({ ...form, appName: e.target.value })}
              placeholder="e.g. BrightMinds Academy"
            />
          </div>
          <div>
            <Label>Logo URL</Label>
            <Input
              value={form.logoUrl}
              onChange={(e) => setForm({ ...form, logoUrl: e.target.value })}
              placeholder="https://..."
            />
            <p className="text-xs text-muted-foreground mt-1">For Phase 4, paste a URL. Upload-to-CDN will be added in production.</p>
          </div>
          <div>
            <Label>Favicon URL</Label>
            <Input
              value={form.faviconUrl}
              onChange={(e) => setForm({ ...form, faviconUrl: e.target.value })}
              placeholder="https://..."
            />
          </div>
          <div>
            <Label>Primary Color</Label>
            <div className="flex items-center gap-2">
              <input
                type="color"
                value={form.primaryColor}
                onChange={(e) => setForm({ ...form, primaryColor: e.target.value })}
                className="w-12 h-10 rounded border cursor-pointer"
              />
              <Input
                value={form.primaryColor}
                onChange={(e) => setForm({ ...form, primaryColor: e.target.value })}
                className="font-mono"
              />
            </div>
          </div>
          <div>
            <Label>Secondary Color</Label>
            <div className="flex items-center gap-2">
              <input
                type="color"
                value={form.secondaryColor}
                onChange={(e) => setForm({ ...form, secondaryColor: e.target.value })}
                className="w-12 h-10 rounded border cursor-pointer"
              />
              <Input
                value={form.secondaryColor}
                onChange={(e) => setForm({ ...form, secondaryColor: e.target.value })}
                className="font-mono"
              />
            </div>
          </div>
          <div>
            <Label>Accent Color</Label>
            <div className="flex items-center gap-2">
              <input
                type="color"
                value={form.accentColor}
                onChange={(e) => setForm({ ...form, accentColor: e.target.value })}
                className="w-12 h-10 rounded border cursor-pointer"
              />
              <Input
                value={form.accentColor}
                onChange={(e) => setForm({ ...form, accentColor: e.target.value })}
                className="font-mono"
              />
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2"><Globe className="w-4 h-4" /> Custom Domain</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div>
            <Label>Custom Domain</Label>
            <div className="flex gap-2">
              <Input
                value={form.customDomain}
                onChange={(e) => setForm({ ...form, customDomain: e.target.value })}
                placeholder="academy.example.com"
              />
              <Button variant="outline" onClick={handleVerifyDomain} disabled={verifying}>
                {verifying ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <CheckCircle2 className="w-4 h-4 mr-2" />}
                Verify
              </Button>
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              Set a CNAME record pointing to <code>coaching-erp.mindstack.ai</code> then click Verify.
            </p>
            {wl?.domainVerifiedAt && (
              <Badge className="bg-emerald-100 text-emerald-700 mt-2">
                <CheckCircle2 className="w-3 h-3 mr-1" /> Verified on {new Date(wl.domainVerifiedAt).toLocaleDateString("en-IN")}
              </Badge>
            )}
          </div>
          <div>
            <Label>Parent Portal Subdomain</Label>
            <Input
              value={form.parentPortalSubdomain}
              onChange={(e) => setForm({ ...form, parentPortalSubdomain: e.target.value })}
              placeholder="parents"
            />
            <p className="text-xs text-muted-foreground mt-1">e.g. "parents" → parents.academy.example.com</p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2"><Mail className="w-4 h-4" /> Email Sender Identity</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <Label>From Name</Label>
            <Input
              value={form.emailFromName}
              onChange={(e) => setForm({ ...form, emailFromName: e.target.value })}
              placeholder="BrightMinds Academy"
            />
          </div>
          <div>
            <Label>From Address</Label>
            <Input
              type="email"
              value={form.emailFromAddress}
              onChange={(e) => setForm({ ...form, emailFromAddress: e.target.value })}
              placeholder="noreply@academy.example.com"
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2"><MessageSquare className="w-4 h-4" /> WhatsApp Display Name</CardTitle>
        </CardHeader>
        <CardContent>
          <Label>Business Display Name</Label>
          <Input
            value={form.whatsappBusinessDisplayName}
            onChange={(e) => setForm({ ...form, whatsappBusinessDisplayName: e.target.value })}
            placeholder="BrightMinds Academy"
          />
          <p className="text-xs text-muted-foreground mt-1">
            Appended to outgoing WhatsApp messages as the signature line ("— BrightMinds Academy" instead of "— MindStack AI").
          </p>
        </CardContent>
      </Card>

      <div className="flex justify-end">
        <Button onClick={handleSave} disabled={saving}>
          {saving ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Saving...</> : <><Save className="w-4 h-4 mr-2" /> Save Settings</>}
        </Button>
      </div>
    </div>
  )
}
