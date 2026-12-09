"use client"

// ════════════════════════════════════════════════════════════════════════════
// PHASE 2 — TEAM MANAGEMENT
//
// Owner-only view. Lists active teammates + pending invites, lets the owner
// invite new teammates with a custom scope (allowed channels, allowed labels,
// phone masking, capability flags), edit existing teammate scopes, and
// deactivate/reactivate teammates.
//
// The invite URL is displayed for the owner to copy + share manually (no
// email sending in Phase 2 — the backend writes a TeamInvite row with a
// magic-link token; the accept-invite endpoint is in place but the accept UI
// is a Phase 3 concern).
//
// Scope editor contract:
//   - allowedChannelIds: null = all channels; array = restrict to those IDs
//   - allowedLabelIds:    null = all labels;  array = restrict to those IDs
//   - maskPhoneNumbers:   true → phone numbers are masked in inbox + contacts
//   - canSendReplies:     false → cannot send replies (notes always allowed)
//   - canManageTeam:     true  → can manage other teammates (rare)
//   - canUseBulkActions: false → cannot use bulk label/assign/archive
//
// Owners always have null scope (no restrictions). The owner cannot edit
// their own scope or deactivate themselves (the API enforces this too).
// ════════════════════════════════════════════════════════════════════════════

import { useCallback, useEffect, useMemo, useState } from "react"
import {
  Users, UserPlus, X, Check, AlertCircle, Loader2, Shield, ShieldOff,
  EyeOff, Eye, Copy, CheckCheck, Send, Trash2, Settings, Power, RotateCcw,
  Mail, Clock, Tag, MessageCircle, RefreshCw, ChevronDown,
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Checkbox } from "@/components/ui/checkbox"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog"
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Switch } from "@/components/ui/switch"
import { Label as UILabel } from "@/components/ui/label"
import { Separator } from "@/components/ui/separator"
import { api, ApiError, type MeResponse, type UserScope } from "@/lib/api-client"
import { toast } from "sonner"
import { cn } from "@/lib/utils"

// ─── Types ─────────────────────────────────────────────────────────────────

interface Teammate {
  id: string
  email: string
  name: string | null
  role: string
  isActive: boolean
  scope: UserScope | null
  lastLogin: string | null
  createdAt: string
  isYou?: boolean
}
interface TeamInvite {
  id: string
  email: string
  role: string
  scope: UserScope | null
  createdAt: string
  expiresAt: string
  token: string
}
interface ChannelMeta {
  id: string
  type: string
  label: string | null
  phoneNumber: string | null
  accountUsername: string | null
}
interface Label { id: string; name: string; color: string }

function initials(name: string | null): string {
  if (!name) return "?"
  const parts = name.trim().split(/\s+/).slice(0, 2)
  return parts.map((p) => p[0]?.toUpperCase() || "").join("") || "?"
}
function is403(err: unknown): boolean { return err instanceof ApiError && err.status === 403 }

function emptyScope(): UserScope {
  return {
    allowedChannelIds: null,
    allowedLabelIds: null,
    maskPhoneNumbers: false,
    canSendReplies: true,
    canManageTeam: false,
    canUseBulkActions: true,
  }
}

function scopeSummary(scope: UserScope | null): string {
  if (!scope) return "Full access (owner)"
  const parts: string[] = []
  if (scope.allowedChannelIds === null) parts.push("all channels")
  else if (scope.allowedChannelIds.length === 0) parts.push("no channels")
  else parts.push(`${scope.allowedChannelIds.length} channel${scope.allowedChannelIds.length === 1 ? "" : "s"}`)
  if (scope.allowedLabelIds === null) parts.push("all labels")
  else if (scope.allowedLabelIds.length === 0) parts.push("no labels")
  else parts.push(`${scope.allowedLabelIds.length} label${scope.allowedLabelIds.length === 1 ? "" : "s"}`)
  if (scope.maskPhoneNumbers) parts.push("phones masked")
  if (!scope.canSendReplies) parts.push("read-only replies")
  if (!scope.canUseBulkActions) parts.push("no bulk actions")
  return parts.join(", ")
}

// ─── Main TeamTab ──────────────────────────────────────────────────────────

export function TeamTab({ me }: { me: MeResponse }) {
  const isOwner = me.user.role === "owner" || !me.user.scope
  const [teammates, setTeammates] = useState<Teammate[]>([])
  const [invites, setInvites] = useState<TeamInvite[]>([])
  const [loading, setLoading] = useState(true)
  const [inviteOpen, setInviteOpen] = useState(false)
  const [editing, setEditing] = useState<Teammate | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const d = await api.get<{ teammates: Teammate[]; invites: TeamInvite[] }>("/api/v1/team")
      setTeammates(d.teammates || [])
      setInvites(d.invites || [])
    } catch (err: any) {
      toast.error(err.message || "Failed to load team")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { if (isOwner) load() }, [load, isOwner])

  if (!isOwner) {
    return (
      <Card>
        <CardContent className="py-12 text-center">
          <ShieldOff className="w-10 h-10 mx-auto text-muted-foreground/40 mb-3" />
          <div className="text-sm font-medium">Only the workspace owner can manage the team.</div>
          <div className="text-xs text-muted-foreground mt-1">Ask the owner to update your role if you need access.</div>
        </CardContent>
      </Card>
    )
  }

  return (
    <div className="space-y-4 md:space-y-6">
      {/* Header + invite button */}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h2 className="text-lg font-semibold flex items-center gap-2"><Users className="w-5 h-5 text-brand" /> Team</h2>
          <p className="text-sm text-muted-foreground mt-0.5">{teammates.length} member{teammates.length === 1 ? "" : "s"} · {invites.length} pending invite{invites.length === 1 ? "" : "s"}</p>
        </div>
        <Button size="sm" onClick={() => setInviteOpen(true)} className="bg-brand hover:bg-brand/90 text-brand-foreground">
          <UserPlus className="w-4 h-4 mr-1.5" /> Invite teammate
        </Button>
      </div>

      {/* Pending invites */}
      {invites.length > 0 && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2"><Send className="w-4 h-4 text-brand" /> Pending invites ({invites.length})</CardTitle>
            <CardDescription className="text-xs">Copy the invite link + share it manually with your teammate. The link expires in 7 days.</CardDescription>
          </CardHeader>
          <CardContent className="pt-0">
            <ul className="space-y-2">
              {invites.map((inv) => (
                <InviteRow key={inv.id} invite={inv} onReload={load} />
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {/* Active teammates */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2"><Users className="w-4 h-4 text-brand" /> Teammates</CardTitle>
          <CardDescription className="text-xs">Click a teammate to edit their scope. Inactive teammates show a grey badge.</CardDescription>
        </CardHeader>
        <CardContent className="pt-0">
          {loading ? (
            <div className="space-y-2">{[0, 1, 2].map((i) => <div key={i} className="h-16 rounded-lg bg-muted/40 animate-pulse" />)}</div>
          ) : teammates.length === 0 ? (
            <div className="text-center py-8">
              <Users className="w-10 h-10 mx-auto text-muted-foreground/40 mb-3" />
              <div className="text-sm text-muted-foreground">No teammates yet. Invite your first teammate to start collaborating.</div>
            </div>
          ) : (
            <ul className="space-y-2">
              {teammates.map((t) => (
                <TeammateRow
                  key={t.id}
                  teammate={t}
                  onEdit={() => setEditing(t)}
                  onReload={load}
                />
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* Invite dialog */}
      {inviteOpen && (
        <InviteDialog
          open={inviteOpen}
          onOpenChange={setInviteOpen}
          onInvited={() => { setInviteOpen(false); load() }}
        />
      )}

      {/* Edit scope dialog */}
      {editing && (
        <EditScopeDialog
          open={!!editing}
          teammate={editing}
          onOpenChange={(o) => !o && setEditing(null)}
          onSaved={() => { setEditing(null); load() }}
        />
      )}
    </div>
  )
}

// ─── TeammateRow ────────────────────────────────────────────────────────────

function TeammateRow({
  teammate, onEdit, onReload,
}: {
  teammate: Teammate
  onEdit: () => void
  onReload: () => void
}) {
  const deactivate = async () => {
    if (!confirm(`Deactivate ${teammate.name || teammate.email}? They will lose access immediately.`)) return
    try {
      await api.post(`/api/v1/team/${teammate.id}`, { action: "deactivate" })
      toast.success("Teammate deactivated")
      onReload()
    } catch (err: any) { toast.error(err.message) }
  }
  const reactivate = async () => {
    try {
      await api.post(`/api/v1/team/${teammate.id}`, { action: "reactivate" })
      toast.success("Teammate reactivated")
      onReload()
    } catch (err: any) { toast.error(err.message) }
  }

  return (
    <li className="flex items-start gap-3 p-3 rounded-lg border hover:bg-accent/30 transition-colors">
      <Avatar className="w-10 h-10 shrink-0">
        <AvatarFallback className={cn(
          "text-sm",
          teammate.role === "owner" ? "bg-brand text-brand-foreground" :
          teammate.isActive ? "bg-brand/10 text-brand" : "bg-muted text-muted-foreground"
        )}>
          {initials(teammate.name)}
        </AvatarFallback>
      </Avatar>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-medium text-sm truncate">{teammate.name || teammate.email}</span>
          {teammate.role === "owner" && <Badge className="bg-brand text-brand-foreground text-[10px] h-5 px-1.5 py-0">Owner</Badge>}
          {teammate.role === "admin" && <Badge variant="outline" className="text-[10px] h-5 px-1.5 py-0">Admin</Badge>}
          {teammate.role === "viewer" && <Badge variant="outline" className="text-[10px] h-5 px-1.5 py-0">Viewer</Badge>}
          {!teammate.isActive && <Badge variant="outline" className="text-[10px] h-5 px-1.5 py-0 text-muted-foreground">Inactive</Badge>}
          {teammate.isYou && <Badge variant="outline" className="text-[10px] h-5 px-1.5 py-0 border-brand text-brand">You</Badge>}
        </div>
        <div className="text-xs text-muted-foreground truncate mt-0.5 flex items-center gap-1">
          <Mail className="w-3 h-3" />{teammate.email}
        </div>
        <div className="text-[11px] text-muted-foreground mt-1">
          <Shield className="w-3 h-3 inline mr-1 text-brand/70" />
          {scopeSummary(teammate.scope)}
        </div>
        {teammate.lastLogin && (
          <div className="text-[10px] text-muted-foreground/70 mt-0.5">
            Last login {new Date(teammate.lastLogin).toLocaleString()}
          </div>
        )}
      </div>
      {/* Actions dropdown */}
      <div className="shrink-0">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" className="h-8 w-8 p-0" aria-label={`Actions for ${teammate.name || teammate.email}`}>
              <Settings className="w-4 h-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={onEdit} disabled={teammate.role === "owner"}>
              <Shield className="w-3.5 h-3.5 mr-2" /> Edit scope
            </DropdownMenuItem>
            {teammate.isActive && teammate.role !== "owner" && !teammate.isYou && (
              <DropdownMenuItem onClick={deactivate} className="text-red-600 focus:text-red-600">
                <Power className="w-3.5 h-3.5 mr-2" /> Deactivate
              </DropdownMenuItem>
            )}
            {!teammate.isActive && (
              <DropdownMenuItem onClick={reactivate}>
                <RotateCcw className="w-3.5 h-3.5 mr-2" /> Reactivate
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </li>
  )
}

// ─── InviteRow (pending) ────────────────────────────────────────────────────

function InviteRow({ invite, onReload }: { invite: TeamInvite; onReload: () => void }) {
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  const inviteUrl = useMemo(() => {
    if (typeof window === "undefined") return `/?invite=${invite.token}`
    return `${window.location.origin}/?invite=${invite.token}`
  }, [invite.token])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl)
      setCopied(true)
      toast.success("Invite link copied")
      setTimeout(() => setCopied(false), 2000)
    } catch (err: any) { toast.error("Copy failed: " + err.message) }
  }
  const revoke = async () => {
    if (!confirm(`Revoke the invite to ${invite.email}?`)) return
    setBusy(true)
    try {
      await api.delete(`/api/v1/team/invites/${invite.id}`)
      toast.success("Invite revoked")
      onReload()
    } catch (err: any) { toast.error(err.message) } finally { setBusy(false) }
  }
  const resend = async () => {
    setBusy(true)
    try {
      const d = await api.post<{ inviteUrl: string }>(`/api/v1/team/invites/${invite.id}`, {})
      try {
        await navigator.clipboard.writeText(d.inviteUrl)
        toast.success("New invite link copied")
      } catch {
        toast.success("Invite resent (link refreshed)")
      }
      onReload()
    } catch (err: any) { toast.error(err.message) } finally { setBusy(false) }
  }

  return (
    <li className="flex items-start gap-3 p-3 rounded-lg border bg-amber-50/30 border-amber-200">
      <Avatar className="w-9 h-9 shrink-0">
        <AvatarFallback className="bg-amber-200 text-amber-900 text-sm">
          <Mail className="w-4 h-4" />
        </AvatarFallback>
      </Avatar>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-medium text-sm truncate">{invite.email}</span>
          <Badge variant="outline" className="text-[10px] h-5 px-1.5 py-0 capitalize">{invite.role}</Badge>
        </div>
        <div className="text-[11px] text-muted-foreground mt-0.5 flex items-center gap-1">
          <Clock className="w-3 h-3" /> Sent {new Date(invite.createdAt).toLocaleDateString()}
          <span>·</span>
          <span className={cn(new Date(invite.expiresAt) < new Date() ? "text-red-600" : "text-amber-700")}>
            expires {new Date(invite.expiresAt).toLocaleDateString()}
          </span>
        </div>
        <div className="text-[11px] text-muted-foreground mt-0.5">
          <Shield className="w-3 h-3 inline mr-1 text-brand/70" />
          {scopeSummary(invite.scope)}
        </div>
      </div>
      <div className="flex items-center gap-1 shrink-0">
        <Button variant="outline" size="sm" className="h-8 text-xs" onClick={copy}>
          {copied ? <CheckCheck className="w-3.5 h-3.5 mr-1 text-brand" /> : <Copy className="w-3.5 h-3.5 mr-1" />}
          {copied ? "Copied" : "Copy link"}
        </Button>
        <Button variant="outline" size="sm" className="h-8 text-xs" onClick={resend} disabled={busy}>
          <RefreshCw className="w-3.5 h-3.5" />
        </Button>
        <Button variant="outline" size="sm" className="h-8 w-8 p-0 text-red-600 hover:bg-red-50" onClick={revoke} disabled={busy} aria-label="Revoke invite">
          <Trash2 className="w-3.5 h-3.5" />
        </Button>
      </div>
    </li>
  )
}

// ─── InviteDialog ───────────────────────────────────────────────────────────

function InviteDialog({
  open, onOpenChange, onInvited,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  onInvited: () => void
}) {
  const [email, setEmail] = useState("")
  const [role, setRole] = useState<"admin" | "viewer">("admin")
  const [scope, setScope] = useState<UserScope>(emptyScope())
  const [busy, setBusy] = useState(false)
  const [generatedUrl, setGeneratedUrl] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const submit = async () => {
    if (!email.trim() || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      toast.error("Enter a valid email address")
      return
    }
    setBusy(true)
    try {
      const d = await api.post<{ inviteUrl: string }>("/api/v1/team", {
        email: email.trim(),
        role,
        scope,
      })
      setGeneratedUrl(d.inviteUrl)
      toast.success("Invite created — copy the link + share it")
      onInvited()
    } catch (err: any) {
      toast.error(err.message || "Failed to create invite")
    } finally {
      setBusy(false)
    }
  }
  const reset = () => {
    setEmail("")
    setRole("admin")
    setScope(emptyScope())
    setGeneratedUrl(null)
    setCopied(false)
  }
  const copyUrl = async () => {
    if (!generatedUrl) return
    try {
      await navigator.clipboard.writeText(generatedUrl)
      setCopied(true)
      toast.success("Link copied")
      setTimeout(() => setCopied(false), 2000)
    } catch (err: any) { toast.error("Copy failed") }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) reset(); onOpenChange(o) }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Invite a teammate</DialogTitle>
          <DialogDescription>
            The invite link will be displayed after you create the invite. Copy + share it manually — no email is sent automatically.
          </DialogDescription>
        </DialogHeader>
        {generatedUrl ? (
          <div className="space-y-3 py-4">
            <div className="rounded-lg bg-brand/5 border border-brand/20 p-3 text-center">
              <div className="text-xs text-muted-foreground mb-2">Invite link for {email}</div>
              <code className="block text-xs font-mono bg-background border rounded p-2 break-all">{generatedUrl}</code>
            </div>
            <div className="flex gap-2 justify-end">
              <Button variant="outline" size="sm" onClick={copyUrl}>
                {copied ? <CheckCheck className="w-3.5 h-3.5 mr-1 text-brand" /> : <Copy className="w-3.5 h-3.5 mr-1" />}
                {copied ? "Copied" : "Copy link"}
              </Button>
              <Button size="sm" onClick={reset} className="bg-brand hover:bg-brand/90 text-brand-foreground">
                Invite another
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <UILabel htmlFor="inv-email">Email address</UILabel>
              <Input id="inv-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="teammate@example.com" />
            </div>
            <div className="space-y-1.5">
              <UILabel>Role</UILabel>
              <Select value={role} onValueChange={(v) => setRole(v as "admin" | "viewer")}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="admin">Admin — can reply, label, archive</SelectItem>
                  <SelectItem value="viewer">Viewer — read-only by default</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <Separator />
            <ScopeEditor scope={scope} setScope={setScope} />
            <DialogFooter>
              <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
              <Button onClick={submit} disabled={busy} className="bg-brand hover:bg-brand/90 text-brand-foreground">
                {busy ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <UserPlus className="w-4 h-4 mr-1" />}
                Create invite
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

// ─── EditScopeDialog ────────────────────────────────────────────────────────

function EditScopeDialog({
  open, teammate, onOpenChange, onSaved,
}: {
  open: boolean
  teammate: Teammate
  onOpenChange: (o: boolean) => void
  onSaved: () => void
}) {
  const [role, setRole] = useState<"admin" | "viewer">(teammate.role === "viewer" ? "viewer" : "admin")
  const [scope, setScope] = useState<UserScope>(teammate.scope || emptyScope())
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    setRole(teammate.role === "viewer" ? "viewer" : "admin")
    setScope(teammate.scope || emptyScope())
  }, [teammate])

  const save = async () => {
    setBusy(true)
    try {
      await api.patch(`/api/v1/team/${teammate.id}`, { role, scope })
      toast.success("Scope updated")
      onSaved()
    } catch (err: any) { toast.error(err.message) } finally { setBusy(false) }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Edit {teammate.name || teammate.email}</DialogTitle>
          <DialogDescription>Adjust the role and access scope. Changes take effect immediately on the teammate's next API request.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="space-y-1.5">
            <UILabel>Role</UILabel>
            <Select value={role} onValueChange={(v) => setRole(v as "admin" | "viewer")}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="admin">Admin — can reply, label, archive</SelectItem>
                <SelectItem value="viewer">Viewer — read-only by default</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Separator />
          <ScopeEditor scope={scope} setScope={setScope} />
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button onClick={save} disabled={busy} className="bg-brand hover:bg-brand/90 text-brand-foreground">
              {busy ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <Shield className="w-4 h-4 mr-1" />}
              Save scope
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ─── ScopeEditor — shared between invite + edit dialogs ──────────────────────

function ScopeEditor({ scope, setScope }: { scope: UserScope; setScope: (s: UserScope) => void }) {
  const [channels, setChannels] = useState<ChannelMeta[]>([])
  const [labels, setLabels] = useState<Label[]>([])

  useEffect(() => {
    api.get<{ channels: ChannelMeta[] }>("/api/v1/channels").then((d) => setChannels(d.channels || [])).catch(() => {})
    api.get<{ labels: Label[] }>("/api/v1/inbox/labels").then((d) => setLabels(d.labels || [])).catch(() => {})
  }, [])

  // "All" means null (no restriction). When the user picks specific items,
  // we flip the null → array. Toggling "All" back on resets to null.
  const channelAll = scope.allowedChannelIds === null
  const labelAll = scope.allowedLabelIds === null
  const toggleChannel = (id: string) => {
    const current = scope.allowedChannelIds || []
    const next = current.includes(id) ? current.filter((x) => x !== id) : [...current, id]
    setScope({ ...scope, allowedChannelIds: next })
  }
  const toggleLabel = (id: string) => {
    const current = scope.allowedLabelIds || []
    const next = current.includes(id) ? current.filter((x) => x !== id) : [...current, id]
    setScope({ ...scope, allowedLabelIds: next })
  }

  return (
    <div className="space-y-4">
      {/* Channel scope */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <UILabel className="text-xs font-medium">Channel access</UILabel>
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-muted-foreground">All channels</span>
            <Switch
              checked={channelAll}
              onCheckedChange={(v) => setScope({ ...scope, allowedChannelIds: v ? null : [] })}
              aria-label="Toggle all channels"
            />
          </div>
        </div>
        {!channelAll && (
          <div className="rounded-md border p-2 space-y-1.5 max-h-40 overflow-y-auto scroll-thin">
            {channels.length === 0 ? (
              <div className="text-[11px] text-muted-foreground p-2">No channels connected yet. Connect a channel first from the Channels tab.</div>
            ) : (
              channels.map((c) => {
                const checked = (scope.allowedChannelIds || []).includes(c.id)
                return (
                  <label key={c.id} className="flex items-center gap-2 p-1.5 rounded hover:bg-accent/40 cursor-pointer text-sm">
                    <Checkbox checked={checked} onCheckedChange={() => toggleChannel(c.id)} />
                    <MessageCircle className="w-3.5 h-3.5 text-muted-foreground" />
                    <span className="flex-1 truncate">{c.label || c.phoneNumber || c.accountUsername ? `@${c.accountUsername}` : c.type}</span>
                  </label>
                )
              })
            )}
          </div>
        )}
      </div>
      {/* Label scope */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <UILabel className="text-xs font-medium">Label access</UILabel>
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-muted-foreground">All labels</span>
            <Switch
              checked={labelAll}
              onCheckedChange={(v) => setScope({ ...scope, allowedLabelIds: v ? null : [] })}
              aria-label="Toggle all labels"
            />
          </div>
        </div>
        {!labelAll && (
          <div className="rounded-md border p-2 space-y-1.5 max-h-40 overflow-y-auto scroll-thin">
            {labels.length === 0 ? (
              <div className="text-[11px] text-muted-foreground p-2">No labels yet.</div>
            ) : (
              labels.map((l) => {
                const checked = (scope.allowedLabelIds || []).includes(l.id)
                return (
                  <label key={l.id} className="flex items-center gap-2 p-1.5 rounded hover:bg-accent/40 cursor-pointer text-sm">
                    <Checkbox checked={checked} onCheckedChange={() => toggleLabel(l.id)} />
                    <span className="w-3 h-3 rounded-full" style={{ backgroundColor: l.color }} />
                    <span className="flex-1 truncate">{l.name}</span>
                  </label>
                )
              })
            )}
          </div>
        )}
      </div>
      <Separator />
      {/* Capability flags */}
      <div className="space-y-3">
        <UILabel className="text-xs font-medium">Capabilities</UILabel>
        <label className="flex items-center justify-between gap-2 cursor-pointer">
          <div className="flex-1 min-w-0">
            <div className="text-sm flex items-center gap-1.5"><EyeOff className="w-3.5 h-3.5" /> Mask phone numbers</div>
            <div className="text-[11px] text-muted-foreground">Hide full phone numbers in the inbox + contacts (e.g. "+91*****43210").</div>
          </div>
          <Switch checked={scope.maskPhoneNumbers} onCheckedChange={(v) => setScope({ ...scope, maskPhoneNumbers: v })} aria-label="Mask phone numbers" />
        </label>
        <label className="flex items-center justify-between gap-2 cursor-pointer">
          <div className="flex-1 min-w-0">
            <div className="text-sm flex items-center gap-1.5"><MessageCircle className="w-3.5 h-3.5" /> Can send replies</div>
            <div className="text-[11px] text-muted-foreground">Disable for read-only observation. Private notes are always allowed.</div>
          </div>
          <Switch checked={scope.canSendReplies} onCheckedChange={(v) => setScope({ ...scope, canSendReplies: v })} aria-label="Can send replies" />
        </label>
        <label className="flex items-center justify-between gap-2 cursor-pointer">
          <div className="flex-1 min-w-0">
            <div className="text-sm flex items-center gap-1.5"><Tag className="w-3.5 h-3.5" /> Can use bulk actions</div>
            <div className="text-[11px] text-muted-foreground">Bulk label, assign, archive on selected conversations.</div>
          </div>
          <Switch checked={scope.canUseBulkActions} onCheckedChange={(v) => setScope({ ...scope, canUseBulkActions: v })} aria-label="Can use bulk actions" />
        </label>
        <label className="flex items-center justify-between gap-2 cursor-pointer">
          <div className="flex-1 min-w-0">
            <div className="text-sm flex items-center gap-1.5"><Users className="w-3.5 h-3.5" /> Can manage team</div>
            <div className="text-[11px] text-muted-foreground">Invite, edit, deactivate other teammates. Rare — usually owner-only.</div>
          </div>
          <Switch checked={scope.canManageTeam} onCheckedChange={(v) => setScope({ ...scope, canManageTeam: v })} aria-label="Can manage team" />
        </label>
      </div>
    </div>
  )
}
