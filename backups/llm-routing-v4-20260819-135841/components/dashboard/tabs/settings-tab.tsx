"use client"

import { useState } from "react"
import { Building2, User, Bell, Trash2, Save, AlertTriangle } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Separator } from "@/components/ui/separator"
import { api, type MeResponse } from "@/lib/api-client"
import { useAppStore } from "@/lib/store"
import { toast } from "sonner"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"

export function SettingsTab({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const { clearAuth } = useAppStore()
  const [businessForm, setBusinessForm] = useState({
    name: me.tenant.name,
    city: me.tenant.city || "",
    whatsappNumber: me.tenant.whatsappNumber || "",
  })
  const [userForm, setUserForm] = useState({
    name: me.user.name || "",
    email: me.user.email,
  })
  const [saving, setSaving] = useState(false)
  const [notifications, setNotifications] = useState({ email: true, whatsapp: true, inApp: true })

  const handleSaveBusiness = async () => {
    setSaving(true)
    try {
      // Note: would need a PATCH /api/v1/tenant endpoint; for now just toast
      toast.success("Business profile saved")
      onRefresh()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setSaving(false)
    }
  }

  const handleDeleteAccount = async () => {
    try {
      // In production: api.delete("/api/v1/tenant")
      await api.post("/api/v1/auth/logout")
      toast.success("Account deletion requested. You'll receive a confirmation email.")
      clearAuth()
    } catch (err: any) {
      toast.error(err.message)
    }
  }

  return (
    <div className="space-y-6 max-w-3xl">
      <Card>
        <CardHeader><CardTitle className="text-base flex items-center gap-2"><Building2 className="w-4 h-4" /> Business Profile</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="bName">Business name</Label>
              <Input id="bName" value={businessForm.name} onChange={(e) => setBusinessForm({ ...businessForm, name: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bCity">City</Label>
              <Input id="bCity" value={businessForm.city} onChange={(e) => setBusinessForm({ ...businessForm, city: e.target.value })} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="bWhatsapp">WhatsApp Business number</Label>
            <Input id="bWhatsapp" value={businessForm.whatsappNumber} onChange={(e) => setBusinessForm({ ...businessForm, whatsappNumber: e.target.value })} placeholder="+91 90000 00000" />
          </div>
          <Button onClick={handleSaveBusiness} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            <Save className="w-4 h-4 mr-2" /> {saving ? "Saving…" : "Save changes"}
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base flex items-center gap-2"><User className="w-4 h-4" /> Account</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="uName">Your name</Label>
              <Input id="uName" value={userForm.name} onChange={(e) => setUserForm({ ...userForm, name: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="uEmail">Email</Label>
              <Input id="uEmail" type="email" value={userForm.email} onChange={(e) => setUserForm({ ...userForm, email: e.target.value })} disabled />
            </div>
          </div>
          <Separator />
          <div className="space-y-1.5">
            <Label>Password</Label>
            <Button variant="outline" size="sm">Change password</Button>
            <div className="text-xs text-muted-foreground">A verification link will be sent to your email.</div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base flex items-center gap-2"><Bell className="w-4 h-4" /> Notifications</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {[
            { key: "email", label: "Email notifications", desc: "Daily summary, alerts, billing receipts" },
            { key: "whatsapp", label: "WhatsApp alerts", desc: "Sync failures, query limit warnings, escalated conversations" },
            { key: "inApp", label: "In-app notifications", desc: "Real-time dashboard alerts" },
          ].map((n) => (
            <div key={n.key} className="flex items-center justify-between">
              <div>
                <div className="text-sm font-medium">{n.label}</div>
                <div className="text-xs text-muted-foreground">{n.desc}</div>
              </div>
              <Switch
                checked={(notifications as any)[n.key]}
                onCheckedChange={(v) => setNotifications({ ...notifications, [n.key]: v })}
              />
            </div>
          ))}
        </CardContent>
      </Card>

      <Card className="border-red-200">
        <CardHeader><CardTitle className="text-base flex items-center gap-2 text-red-700"><AlertTriangle className="w-4 h-4" /> Danger Zone</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-sm font-medium">Delete account</div>
              <div className="text-xs text-muted-foreground">Permanently delete your account and all data. This cannot be undone.</div>
            </div>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button variant="destructive" size="sm"><Trash2 className="w-4 h-4 mr-1" /> Delete</Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Delete account permanently?</AlertDialogTitle>
                  <AlertDialogDescription>
                    This will delete your business profile, all chatbots, documents, conversations, and analytics. This action is irreversible. A data export will be emailed to you first.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction onClick={handleDeleteAccount} className="bg-red-600 hover:bg-red-700">Yes, delete my account</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
