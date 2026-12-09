"use client"

// src/components/auth/accept-invite-card.tsx
//
// STEP 4 of TEAM-INVITATION-PROMPT — the tenant-side accept-invite UI.
// Renders when the URL has `?invite=<token>` (parsed by page.tsx + stored
// in useAppStore). Validates the token, shows the invite details, then
// collects the invitee's name + password and POSTs to
// /api/v1/team/invite/[token] to accept + sign in.

import { useEffect, useState } from "react"
import { Loader2, AlertCircle, Users, Eye, EyeOff, ShieldCheck } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { toast } from "sonner"
import { api } from "@/lib/api-client"
import { scopeSummary } from "@/lib/scope-helpers"
import type { UserScope } from "@/lib/api-helpers"

type ValidateState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | {
      status: "valid"
      invite: {
        id: string
        email: string
        role: string
        scope: UserScope | null
        expiresAt: string
        tenantId: string
        tenantName: string
        tenantBusinessType: string
        invitedBy: string
        inviterName: string
      }
    }

export function AcceptInviteCard({ inviteToken, onDone }: { inviteToken: string; onDone: () => void }) {
  const [state, setState] = useState<ValidateState>({ status: "loading" })
  const [name, setName] = useState("")
  const [password, setPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  // Stage 1: validate token on mount
  useEffect(() => {
    if (!inviteToken) {
      setState({ status: "error", message: "No invite token provided." })
      return
    }
    fetch(`/api/v1/team/invite/${inviteToken}`)
      .then(async (r) => {
        const data = await r.json()
        if (!r.ok) {
          setState({ status: "error", message: data.error || "Invalid invite" })
          return
        }
        setState({ status: "valid", invite: data.invite })
      })
      .catch(() => setState({ status: "error", message: "Failed to validate invite" }))
  }, [inviteToken])

  const passwordValid = password.length >= 6
  const passwordsMatch = password && confirmPassword && password === confirmPassword
  const canSubmit = state.status === "valid" && name.trim() && passwordValid && passwordsMatch && !submitting

  const submit = async () => {
    setSubmitting(true)
    try {
      const res = await fetch(`/api/v1/team/invite/${inviteToken}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), password }),
      })
      const data = await res.json()
      if (!res.ok) { toast.error(data.error || "Failed to accept invite"); return }
      // Backend sets the auth cookie; the user is now logged in
      toast.success(`Welcome to ${state.status === "valid" ? state.invite.tenantName : "the team"}!`)
      onDone()
    } catch (e: any) {
      toast.error(e.message || "Failed to accept invite")
    } finally {
      setSubmitting(false)
    }
  }

  // ─── Loading ────────────────────────────────────────────────────────────
  if (state.status === "loading") {
    return (
      <Card className="w-full max-w-md">
        <CardContent className="p-8 text-center">
          <Loader2 className="w-8 h-8 animate-spin mx-auto mb-3" />
          <p className="text-sm text-muted-foreground">Validating your invitation...</p>
        </CardContent>
      </Card>
    )
  }

  // ─── Error ──────────────────────────────────────────────────────────────
  if (state.status === "error") {
    return (
      <Card className="w-full max-w-md border-red-200 bg-red-50">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-red-700">
            <AlertCircle className="w-5 h-5" /> Invitation Invalid
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-red-700 mb-4">{state.message}</p>
          <p className="text-xs text-red-600">Contact the workspace owner and ask them to resend the invite.</p>
          <Button variant="outline" size="sm" className="mt-4" onClick={onDone}>
            Back to login
          </Button>
        </CardContent>
      </Card>
    )
  }

  // ─── Valid → show form ─────────────────────────────────────────────────
  const invite = state.invite
  const expiresIn = new Date(invite.expiresAt).getTime() - Date.now()
  const expiresWithin24h = expiresIn < 24 * 60 * 60 * 1000

  return (
    <Card className="w-full max-w-md">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Users className="w-5 h-5" /> Accept Your Invitation
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Invite summary */}
        <div className="bg-muted/30 rounded-lg p-3 space-y-1 text-sm">
          <p>You've been invited by <strong>{invite.inviterName}</strong> to join:</p>
          <p className="text-base font-semibold">{invite.tenantName}</p>
          <p className="text-xs text-muted-foreground capitalize">{invite.tenantBusinessType.replace("_", " ")}</p>
          <div className="flex items-center gap-2 mt-2 flex-wrap">
            <Badge variant="outline" className="capitalize">{invite.role}</Badge>
            <Badge variant="secondary" className="text-[10px] flex items-center gap-1">
              <ShieldCheck className="w-3 h-3" /> {invite.email}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground mt-2">{scopeSummary(invite.scope)}</p>
          <p className={`text-xs ${expiresWithin24h ? "text-red-600 font-medium" : "text-muted-foreground"}`}>
            Expires {new Date(invite.expiresAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
          </p>
        </div>

        {/* Name */}
        <div>
          <Label htmlFor="ai-name-t">Your name *</Label>
          <Input id="ai-name-t" value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name" />
        </div>

        {/* Password */}
        <div>
          <Label htmlFor="ai-pw-t">Password *</Label>
          <div className="relative">
            <Input
              id="ai-pw-t"
              type={showPassword ? "text" : "password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Min 6 characters"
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
        </div>

        {/* Confirm password */}
        <div>
          <Label htmlFor="ai-pw2-t">Confirm password *</Label>
          <Input
            id="ai-pw2-t"
            type={showPassword ? "text" : "password"}
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="Re-enter password"
          />
          {confirmPassword && !passwordsMatch && (
            <p className="text-xs text-red-600 mt-1">Passwords do not match</p>
          )}
        </div>

        <Button onClick={submit} disabled={!canSubmit} className="w-full">
          {submitting && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
          Join the team
        </Button>

        <p className="text-center text-xs text-muted-foreground">
          Already have an account?{" "}
          <button
            type="button"
            onClick={onDone}
            className="text-primary hover:underline font-medium"
          >
            Log in
          </button>
        </p>
      </CardContent>
    </Card>
  )
}
