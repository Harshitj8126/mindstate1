"use client"

// src/app/admin/auth/accept-invite/page.tsx
//
// Admin invite magic-link landing page. No auth required (invitee hasn't
// signed up yet). Flow:
//   Stage 1: validate token via GET /api/v1/admin/team/invite/[token]
//   Stage 2: set password (enforcePasswordPolicy) + 2FA setup (mandatory)
//   Stage 3: submit POST /api/v1/admin/team/invite/accept → store JWT → /admin

import { useEffect, useState, Suspense } from "react"
import { useParams, useRouter, useSearchParams } from "next/navigation"
import { Loader2, AlertCircle, CheckCircle, Shield, Key, Eye, EyeOff } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { toast } from "sonner"
import { adminScopeSummary } from "@/lib/scope-helpers"
import type { AdminScope } from "@/components/admin/admin-scope-editor"

type InviteState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "valid"; invite: {
      id: string
      email: string
      role: string
      scope: AdminScope | null
      expiresAt: string
      inviterName: string
      inviterEmail: string | null
    } }

function AcceptInviteContent() {
  const params = useParams()
  const router = useRouter()
  const searchParams = useSearchParams()
  const token = searchParams.get("token") || (params.token as string) || ""

  const [state, setState] = useState<InviteState>({ status: "loading" })
  const [name, setName] = useState("")
  const [password, setPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [twoFactorSecret, setTwoFactorSecret] = useState("")
  const [twoFactorQrUrl, setTwoFactorQrUrl] = useState("")
  const [twoFactorCode, setTwoFactorCode] = useState("")
  const [submitting, setSubmitting] = useState(false)

  // Stage 1: validate token on mount
  useEffect(() => {
    if (!token) {
      setState({ status: "error", message: "No invite token provided. Check your invite link." })
      return
    }
    fetch(`/api/v1/admin/team/invite/${token}`)
      .then(async (r) => {
        const data = await r.json()
        if (!r.ok) {
          setState({ status: "error", message: data.error || "Invalid invite token" })
          return
        }
        setState({ status: "valid", invite: data.invite })
        // Pre-fill name from email username
        setName(data.invite.email.split("@")[0])
      })
      .catch(() => setState({ status: "error", message: "Failed to validate invite" }))
  }, [token])

  // Generate 2FA secret as soon as the invite is valid
  useEffect(() => {
    if (state.status !== "valid") return
    fetch("/api/v1/admin/auth/2fa/generate", { method: "POST" })
      .then((r) => r.json())
      .then((data) => {
        if (data.secret) {
          setTwoFactorSecret(data.secret)
          setTwoFactorQrUrl(data.qrCodeUrl)
        }
      })
      .catch(() => toast.error("Failed to generate 2FA secret"))
  }, [state.status])

  // Password policy validation (mirrors enforcePasswordPolicy server-side)
  const passwordErrors: string[] = []
  if (password.length < 12) passwordErrors.push("at least 12 characters")
  if (!/[A-Z]/.test(password)) passwordErrors.push("1 uppercase letter")
  if (!/[a-z]/.test(password)) passwordErrors.push("1 lowercase letter")
  if (!/[0-9]/.test(password)) passwordErrors.push("1 number")
  if (!/[!@#$%^&*()_+\-=[\]{};':\"\\|,.<>/?]/.test(password)) passwordErrors.push("1 symbol")
  const passwordValid = passwordErrors.length === 0
  const passwordsMatch = password && confirmPassword && password === confirmPassword
  const twoFactorValid = twoFactorCode.length === 6 && /^\d{6}$/.test(twoFactorCode)
  const canSubmit = passwordValid && passwordsMatch && twoFactorValid && !submitting

  const submit = async () => {
    setSubmitting(true)
    try {
      const res = await fetch("/api/v1/admin/team/invite/accept", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          inviteToken: token,
          password,
          twoFactorSecret,
          twoFactorToken: twoFactorCode,
        }),
      })
      const data = await res.json()
      if (!res.ok) { toast.error(data.error || "Failed to accept invite"); return }
      // Store JWT + redirect to /admin
      if (data.jwt) {
        localStorage.setItem("admin_token", data.jwt)
        toast.success("Welcome to MindStack Admin!")
        router.push("/admin")
      } else {
        toast.error("No JWT returned")
      }
    } catch (e: any) {
      toast.error(e.message || "Failed to accept invite")
    } finally {
      setSubmitting(false)
    }
  }

  // ─── Loading ───────────────────────────────────────────────────────────
  if (state.status === "loading") {
    return (
      <Wrapper>
        <Card>
          <CardContent className="p-8 text-center">
            <Loader2 className="w-8 h-8 animate-spin mx-auto mb-3" />
            <p className="text-sm text-muted-foreground">Validating your invite...</p>
          </CardContent>
        </Card>
      </Wrapper>
    )
  }

  // ─── Error ─────────────────────────────────────────────────────────────
  if (state.status === "error") {
    return (
      <Wrapper>
        <Card className="border-red-200 bg-red-50">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-red-700">
              <AlertCircle className="w-5 h-5" /> Invite Invalid
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-red-700 mb-4">{state.message}</p>
            <p className="text-xs text-red-600">Contact the MindStack admin who invited you and ask them to resend the invite.</p>
          </CardContent>
        </Card>
      </Wrapper>
    )
  }

  // ─── Valid → show the form ──────────────────────────────────────────────
  const invite = state.invite
  const expiresIn = new Date(invite.expiresAt).getTime() - Date.now()
  const expiresWithin24h = expiresIn < 24 * 60 * 60 * 1000

  return (
    <Wrapper>
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Shield className="w-5 h-5" /> Accept Your Invite
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Invite summary */}
          <div className="bg-muted/30 rounded-lg p-3 space-y-1 text-sm">
            <p>You've been invited to join <strong>MindStack Admin</strong> as:</p>
            <div className="flex items-center gap-2 flex-wrap">
              <Badge variant="default" className="capitalize">{invite.role.replace("_", " ")}</Badge>
              {invite.inviterName && <span className="text-xs text-muted-foreground">by {invite.inviterName}</span>}
            </div>
            <p className="text-xs text-muted-foreground mt-1">{adminScopeSummary(invite.scope, invite.role)}</p>
            <p className={`text-xs ${expiresWithin24h ? "text-red-600 font-medium" : "text-muted-foreground"}`}>
              Expires {new Date(invite.expiresAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
            </p>
          </div>

          {/* Password */}
          <div>
            <Label htmlFor="ai-name">Name</Label>
            <Input id="ai-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" />
          </div>
          <div>
            <Label htmlFor="ai-pw">Password *</Label>
            <div className="relative">
              <Input
                id="ai-pw"
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Min 12 chars, 1 upper, 1 lower, 1 digit, 1 symbol"
                className="pr-9"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            {password && !passwordValid && (
              <p className="text-xs text-red-600 mt-1">Need: {passwordErrors.join(", ")}</p>
            )}
          </div>
          <div>
            <Label htmlFor="ai-pw2">Confirm Password *</Label>
            <Input
              id="ai-pw2"
              type={showPassword ? "text" : "password"}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter password"
            />
            {confirmPassword && !passwordsMatch && (
              <p className="text-xs text-red-600 mt-1">Passwords do not match</p>
            )}
          </div>

          {/* 2FA setup */}
          <div className="border-t pt-3 space-y-2">
            <Label className="flex items-center gap-2 text-sm font-medium">
              <Key className="w-4 h-4" /> Two-Factor Authentication (required)
            </Label>
            <p className="text-xs text-muted-foreground">
              Scan the QR code below with Google Authenticator (or Authy, 1Password, etc.), then enter the 6-digit code.
            </p>
            {twoFactorQrUrl ? (
              <div className="bg-white border rounded p-4 text-center">
                {/* Render QR code via Google Charts API */}
                <img
                  src={`https://chart.googleapis.com/chart?cht=qr&chs=200x200&chl=${encodeURIComponent(twoFactorQrUrl)}`}
                  alt="2FA QR Code"
                  width={200}
                  height={200}
                  className="mx-auto"
                />
                <p className="text-xs text-muted-foreground mt-2">Or enter this secret manually:</p>
                <Input readOnly value={twoFactorSecret} className="font-mono text-xs mt-1 text-center" />
              </div>
            ) : (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="w-4 h-4 animate-spin" /> Generating 2FA secret...
              </div>
            )}
            <div>
              <Label htmlFor="ai-2fa">6-digit verification code *</Label>
              <Input
                id="ai-2fa"
                value={twoFactorCode}
                onChange={(e) => setTwoFactorCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="000000"
                className="font-mono text-lg tracking-widest text-center"
                inputMode="numeric"
                maxLength={6}
              />
            </div>
          </div>

          <Button onClick={submit} disabled={!canSubmit} className="w-full">
            {submitting && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
            Accept Invite & Sign In
          </Button>
        </CardContent>
      </Card>
    </Wrapper>
  )
}

function Wrapper({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 p-4">
      {children}
    </div>
  )
}

export default function AdminAcceptInvitePage() {
  return (
    <Suspense fallback={<Wrapper><Loader2 className="w-8 h-8 animate-spin" /></Wrapper>}>
      <AcceptInviteContent />
    </Suspense>
  )
}
