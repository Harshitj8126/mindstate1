"use client"

// ─── Payment Gateway Settings ────────────────────────────────────────────────
//
// Lets the merchant connect their Razorpay account to the platform.
// Two modes:
//   1. OAuth (if RAZORPAY_OAUTH_CLIENT_ID is configured) — "Connect Razorpay"
//      button → redirects to Razorpay auth → callback → tokens persisted.
//   2. Manual key entry (fallback) — merchant pastes key_id + key_secret.
//
// Shows connection status, account ID, and "Disconnect" button.

import { useState, useEffect } from "react"
import { CreditCard, CheckCircle2, XCircle, ExternalLink, Loader2, Key } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { api } from "@/lib/api-client"
import { toast } from "sonner"

interface PaymentConfig {
  connected: boolean
  status: string
  gateway: string
  mode: string
  oauthEnabled: boolean
  publicToken: string | null
  razorpayAccountId: string | null
  oauthScope: string | null
  authorizedAt: string | null
  accessTokenExpiresAt: string | null
}

export function PaymentGatewaySettings() {
  const [config, setConfig] = useState<PaymentConfig | null>(null)
  const [loading, setLoading] = useState(true)
  const [showManualEntry, setShowManualEntry] = useState(false)
  const [keyId, setKeyId] = useState("")
  const [keySecret, setKeySecret] = useState("")
  const [mode, setMode] = useState<"test" | "live">("test")
  const [saving, setSaving] = useState(false)
  const [connecting, setConnecting] = useState(false)

  const loadConfig = async () => {
    setLoading(true)
    try {
      const res = await api.get<PaymentConfig>("/api/v1/billing/razorpay/oauth/status")
      setConfig(res)
    } catch (err: any) {
      console.error("Failed to load payment config:", err)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadConfig()
  }, [])

  const handleConnect = async () => {
    setConnecting(true)
    try {
      const res = await api.get<{ authorizeUrl: string }>("/api/v1/billing/razorpay/oauth/start")
      // Open the Razorpay auth URL in a new tab
      window.open(res.authorizeUrl, "_blank")
      toast.success("Opening Razorpay authorization page...")
    } catch (err: any) {
      toast.error(err?.message || "Failed to start OAuth flow")
    } finally {
      setConnecting(false)
    }
  }

  const handleDisconnect = async () => {
    try {
      await api.post("/api/v1/billing/razorpay/oauth/disconnect")
      toast.success("Razorpay account disconnected")
      loadConfig()
    } catch (err: any) {
      toast.error(err?.message || "Failed to disconnect")
    }
  }

  const handleSaveKeys = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    try {
      await api.post("/api/v1/billing/razorpay/keys", { keyId, keySecret, mode })
      toast.success("Razorpay keys saved. Payment gateway is now active.")
      setKeyId("")
      setKeySecret("")
      setShowManualEntry(false)
      loadConfig()
    } catch (err: any) {
      toast.error(err?.message || "Failed to save keys")
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <Card>
        <CardContent className="p-6">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading payment config...
          </div>
        </CardContent>
      </Card>
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg flex items-center gap-2">
          <CreditCard className="w-5 h-5" />
          Payment Gateway
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {config?.connected ? (
          // ─── Connected state ───
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5 text-green-500" />
              <span className="font-medium">Razorpay account connected</span>
              <Badge className="bg-green-100 text-green-700">{config.mode}</Badge>
            </div>

            {config.razorpayAccountId && (
              <div className="text-sm">
                <span className="text-muted-foreground">Account ID: </span>
                <code className="font-mono text-xs">{config.razorpayAccountId}</code>
              </div>
            )}

            {config.publicToken && (
              <div className="text-sm">
                <span className="text-muted-foreground">Public Key: </span>
                <code className="font-mono text-xs">{config.publicToken.slice(0, 20)}...</code>
              </div>
            )}

            {config.authorizedAt && (
              <div className="text-xs text-muted-foreground">
                Connected on {new Date(config.authorizedAt).toLocaleDateString("en-IN")}
              </div>
            )}

            <Button variant="outline" size="sm" onClick={handleDisconnect}>
              Disconnect
            </Button>
          </div>
        ) : (
          // ─── Not connected state ───
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <XCircle className="w-5 h-5 text-muted-foreground" />
              <span className="font-medium">No payment gateway connected</span>
            </div>

            <p className="text-sm text-muted-foreground">
              Connect your Razorpay account to accept payments from customers via UPI, cards, and net banking.
              Orders placed through your chatbot or ASSET storefront will be paid into your Razorpay account.
            </p>

            {config?.oauthEnabled ? (
              // OAuth flow
              <Button onClick={handleConnect} disabled={connecting} className="bg-brand hover:bg-brand/90">
                {connecting ? (
                  <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Connecting...</>
                ) : (
                  <><ExternalLink className="w-4 h-4 mr-2" /> Connect Razorpay Account</>
                )}
              </Button>
            ) : (
              // Manual key entry
              <div className="space-y-3">
                <div className="rounded-lg bg-secondary/30 p-3 text-sm">
                  <div className="font-medium mb-1">Manual Key Entry</div>
                  <div className="text-muted-foreground text-xs">
                    Get your API keys from <a href="https://dashboard.razorpay.com/app/keys" target="_blank" rel="noopener noreferrer" className="text-brand underline">Razorpay Dashboard → Settings → API Keys</a>.
                    Paste them below to connect.
                  </div>
                </div>

                {!showManualEntry ? (
                  <Button variant="outline" size="sm" onClick={() => setShowManualEntry(true)}>
                    <Key className="w-4 h-4 mr-2" /> Enter API Keys Manually
                  </Button>
                ) : (
                  <form onSubmit={handleSaveKeys} className="space-y-3">
                    <div className="space-y-1.5">
                      <Label htmlFor="keyId">Key ID</Label>
                      <Input
                        id="keyId"
                        required
                        value={keyId}
                        onChange={(e) => setKeyId(e.target.value)}
                        placeholder="rzp_test_XXXXXXXX"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="keySecret">Key Secret</Label>
                      <Input
                        id="keySecret"
                        type="password"
                        required
                        value={keySecret}
                        onChange={(e) => setKeySecret(e.target.value)}
                        placeholder="your secret key"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Mode</Label>
                      <div className="flex gap-2">
                        <Button
                          type="button"
                          variant={mode === "test" ? "default" : "outline"}
                          size="sm"
                          onClick={() => setMode("test")}
                        >
                          Test
                        </Button>
                        <Button
                          type="button"
                          variant={mode === "live" ? "default" : "outline"}
                          size="sm"
                          onClick={() => setMode("live")}
                        >
                          Live
                        </Button>
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <Button type="submit" disabled={saving} className="bg-brand hover:bg-brand/90">
                        {saving ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Saving...</> : "Save Keys"}
                      </Button>
                      <Button type="button" variant="outline" onClick={() => setShowManualEntry(false)}>
                        Cancel
                      </Button>
                    </div>
                  </form>
                )}
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
