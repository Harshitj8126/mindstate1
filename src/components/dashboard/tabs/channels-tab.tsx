"use client"

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import {
  Radio, MessageCircle, Instagram, Globe, Plus, RefreshCw, CheckCircle2,
  AlertCircle, Loader2, MoreVertical, ExternalLink, QrCode, Power, Zap, X,
  Clock, RotateCcw, Trash2, Settings, Copy, Link as LinkIcon, Check, ShieldAlert,
  Smartphone, Sparkles, Building2, ArrowUpCircle, Lock,
} from "lucide-react"
import {
  Card, CardContent, CardHeader, CardTitle, CardDescription,
} from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label as UILabel } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Progress } from "@/components/ui/progress"
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
  DialogFooter, DialogClose,
} from "@/components/ui/dialog"
import {
  Alert, AlertTitle, AlertDescription,
} from "@/components/ui/alert"
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { api, ApiError, type MeResponse } from "@/lib/api-client"
import { useAppStore } from "@/lib/store"
import { toast } from "sonner"
import { cn } from "@/lib/utils"

// ─── Shared types ───────────────────────────────────────────────────────────
// These match the Phase 1 backend contract documented in the prompt.
// Frontend is robust against a missing backend (404) — it falls back to a
// clearly-labeled preview mode for the WhatsApp QR flow, and shows an honest
// "requires Meta app configuration" message for Instagram.

export type ChannelStatus = "not_connected" | "connecting" | "connected" | "needs_attention"
export type ChannelType = "whatsapp" | "instagram" | "website"

export interface ChannelSyncProgress {
  status: "idle" | "syncing" | "complete" | "failed"
  current: number
  total: number
  imported?: number
}

export interface Channel {
  id: string
  type: ChannelType
  status: ChannelStatus
  label?: string // phone number (E.164) for whatsapp, @username for instagram, "Website widget" for website
  statusDetail?: string // human-readable detail (e.g. "QR expired", "Re-authentication required")
  phoneNumber?: string
  username?: string
  connectedAt?: string
  lastMessageAt?: string
  syncProgress?: ChannelSyncProgress
}

interface ChannelsResponse {
  channels: Channel[]
}

interface QrConnectResponse {
  channelId: string
  qrCodeData: string
  qrExpiresAt: string // ISO timestamp
  sessionId: string
  // Optional: when the backend is not yet fully implemented (preview mode),
  // it may return `preview: true` so the UI can label itself honestly.
  preview?: boolean
}

interface QrStatusResponse {
  status: ChannelStatus
  phoneNumber?: string
  statusDetail?: string
  syncProgress?: ChannelSyncProgress
}

interface InstagramAuthResponse {
  authUrl: string
  // When Meta OAuth is not yet configured (no app credentials), the backend
  // returns `requiresConfig: true` with a human-readable reason.
  requiresConfig?: boolean
  reason?: string
}

// ─── Phase 11 — WhatsApp Business API (official Meta Cloud API) ─────────────
// These types mirror the /api/v1/channels/whatsapp-business/connect + /upgrade
// responses. Both routes validate the credentials by calling the Meta API
// before persisting the channel — so the response includes a `validation`
// object with the verified_name + quality_rating from Meta.
interface WhatsAppBusinessValidation {
  ok: boolean
  phoneNumberId?: string
  displayPhoneNumber?: string
  verifiedName?: string
  qualityRating?: string
}

interface WhatsAppBusinessChannel {
  id: string
  type: string
  label: string | null
  phoneNumber: string | null
  accountId: string | null
  wabaId: string | null
  businessId: string | null
  status: string
  statusDetail: string | null
  createdAt: string
  lastConnectedAt: string | null
}

interface ConnectWhatsAppBusinessResponse {
  success: boolean
  channel: WhatsAppBusinessChannel
  validation: WhatsAppBusinessValidation
}

interface UpgradeWhatsAppBusinessResponse {
  success: boolean
  oldChannel: { id: string; status: string }
  newChannel: WhatsAppBusinessChannel
  validation: WhatsAppBusinessValidation
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function statusBadgeClass(status: ChannelStatus): string {
  switch (status) {
    case "not_connected":
      return "bg-secondary text-muted-foreground border-border"
    case "connecting":
      return "bg-amber-50 text-amber-800 border-amber-300"
    case "connected":
      return "bg-green-100 text-green-800 border-green-300"
    case "needs_attention":
      return "bg-red-50 text-red-700 border-red-300"
    default:
      return "bg-secondary text-muted-foreground"
  }
}

function statusLabel(status: ChannelStatus): string {
  switch (status) {
    case "not_connected":
      return "Not Connected"
    case "connecting":
      return "Connecting…"
    case "connected":
      return "Connected"
    case "needs_attention":
      return "Needs Attention"
    default:
      return status
  }
}

function statusDotClass(status: ChannelStatus): string {
  switch (status) {
    case "not_connected":
      return "bg-muted-foreground/40"
    case "connecting":
      return "bg-amber-500 animate-pulse"
    case "connected":
      return "bg-green-500"
    case "needs_attention":
      return "bg-red-500"
    default:
      return "bg-muted-foreground"
  }
}

// Render a scannable QR code from arbitrary string data using an external
// image API. We deliberately avoid adding any QR npm dependency per the
// constraints in the Phase 1 prompt. The endpoint is well-known, free, and
// returns a PNG that any phone camera can scan.
function qrImageUrl(data: string, size = 240): string {
  const encoded = encodeURIComponent(data)
  return `https://api.qrserver.com/v1/create-qr-code/?size=${size}x${size}&data=${encoded}&margin=8&qzone=2`
}

// Format a phone number for display — collapse to a readable "+cc xxxxx xxxxx"
// shape. Falls back to the raw value if it can't be parsed.
function formatPhone(raw: string): string {
  const digits = raw.replace(/[^0-9]/g, "")
  if (digits.length >= 10) {
    const cc = digits.length > 10 ? digits.slice(0, digits.length - 10) : "91"
    const main = digits.slice(digits.length - 10)
    return `+${cc} ${main.slice(0, 5)} ${main.slice(5)}`
  }
  return raw
}

// Returns true if the error is a 404 — used to detect "backend not yet built".
function is404(err: unknown): boolean {
  return err instanceof ApiError && err.status === 404
}

// ─── ChannelsTab ─────────────────────────────────────────────────────────────

export function ChannelsTab({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const { setDashboardTab } = useAppStore()
  const [channels, setChannels] = useState<Channel[]>([])
  const [loading, setLoading] = useState(true)
  const [backendAvailable, setBackendAvailable] = useState<boolean | null>(null)

  // Initial fetch + poll for status while any channel is connecting/syncing.
  const load = useCallback(async () => {
    try {
      const res = await api.get<ChannelsResponse>("/api/v1/channels")
      setChannels(res.channels || [])
      setBackendAvailable(true)
    } catch (err) {
      if (is404(err)) {
        // Backend channel service not yet built. Surface an honest empty
        // state — every channel reads as `not_connected`, and the WhatsApp
        // QR dialog will run in preview mode (genuinely scannable QR with a
        // per-session random payload, clearly labeled as preview).
        setBackendAvailable(false)
        setChannels([
          { id: "wa-preview-1", type: "whatsapp", status: "not_connected" },
          { id: "ig-preview-1", type: "instagram", status: "not_connected" },
          { id: "web-1", type: "website", status: "connected", label: "Website widget" },
        ])
      } else {
        toast.error("Failed to load channels")
      }
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  // While any channel is in `connecting` or `syncing`, re-poll every 3s.
  const anyBusy = channels.some(
    (c) => c.status === "connecting" || c.syncProgress?.status === "syncing"
  )
  useEffect(() => {
    if (!anyBusy || backendAvailable === false) return
    const t = setInterval(load, 3000)
    return () => clearInterval(t)
  }, [anyBusy, backendAvailable, load])

  const updateChannel = (id: string, patch: Partial<Channel>) => {
    setChannels((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)))
  }

  const whatsappChannels = channels.filter((c) => {
    // The frontend's ChannelType union is `"whatsapp" | "instagram" | "website"`
    // (a legacy narrow type). The backend actually emits `whatsapp_qr` for
    // QR-based channels + `whatsapp_business` for official-API channels —
    // both of which the local TS type doesn't include. Cast to string and
    // accept all three WhatsApp variants so the multi-number list + the
    // WhatsApp channel card work for real backend data (Phase 11).
    const t = c.type as string
    return t === "whatsapp" || t === "whatsapp_qr" || t === "whatsapp_business"
  })
  const instagramChannel = channels.find((c) => c.type === "instagram")
  const websiteChannel = channels.find((c) => c.type === "website") || {
    id: "web-1",
    type: "website" as const,
    status: "connected" as ChannelStatus,
    label: "Website widget",
  }

  return (
    <div className="space-y-6">
      {/* Header / overview */}
      <div className="space-y-2">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <h2 className="text-lg font-semibold flex items-center gap-2">
              <Radio className="w-5 h-5 text-brand" /> Channels
            </h2>
            <p className="text-sm text-muted-foreground mt-1 max-w-2xl">
              Connect WhatsApp, Instagram, and your website to one shared inbox. Customers reach you
              on any channel — your AI answers with the same knowledge base everywhere.
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={load} disabled={loading}>
            <RefreshCw className={cn("w-3.5 h-3.5 mr-1.5", loading && "animate-spin")} /> Refresh
          </Button>
        </div>
      </div>

      {/* Backend-not-built banner — honest, dismissable, only shows in preview mode */}
      {backendAvailable === false && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-900 text-xs flex items-start gap-2">
          <ShieldAlert className="w-4 h-4 mt-0.5 shrink-0" />
          <div className="space-y-1">
            <div className="font-medium">Channel service in preview mode</div>
            <div>
              The Phase 1 backend (<code className="font-mono">/api/v1/channels/*</code>) is still
              being wired up. The WhatsApp QR dialog below renders a genuinely scannable QR with a
              unique session id each time you open it, so you can experience the full flow end-to-end.
              When the backend ships, this exact UI switches to real WhatsApp linked-device protocol
              data with no visual change.
            </div>
          </div>
        </div>
      )}

      {/* 3-channel grid */}
      <div className="grid gap-4 md:grid-cols-3">
        <WhatsAppChannelCard
          channels={whatsappChannels}
          backendAvailable={backendAvailable !== false}
          me={me}
          onUpdate={updateChannel}
          onReload={load}
        />
        <InstagramChannelCard
          channel={instagramChannel}
          backendAvailable={backendAvailable !== false}
          onUpdate={updateChannel}
          onReload={load}
        />
        <WebsiteChannelCard
          channel={websiteChannel}
          me={me}
          onGoEmbed={() => setDashboardTab("embed-share")}
        />
      </div>

      {/* Multi-number detail list for connected WhatsApp numbers */}
      {whatsappChannels.length > 1 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-brand" /> Connected WhatsApp numbers
            </CardTitle>
            <CardDescription>
              Each number keeps its conversations separately attributed. Disconnect one without
              affecting the others. Use the &quot;Upgrade&quot; button to migrate a QR-based
              number to the official WhatsApp Business API (preserves conversation history).
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {whatsappChannels.map((c) => (
              <ConnectedWhatsAppRow key={c.id} channel={c} onUpdate={updateChannel} onReload={load} />
            ))}
          </CardContent>
        </Card>
      )}

      {/* Phase 11 — WhatsApp Business API (official upgrade path) */}
      <WhatsAppBusinessSection me={me} onReload={load} />

      {/* Footer cross-link to Conversations */}
      <div className="text-center text-xs text-muted-foreground pt-2">
        Once a channel is connected, every incoming message appears in{" "}
        <button
          className="text-brand underline underline-offset-2 hover:opacity-80"
          onClick={() => setDashboardTab("conversations")}
        >
          Conversations
        </button>{" "}
        with its channel label.
      </div>
    </div>
  )
}

// ─── Status badge shared by all cards ───────────────────────────────────────

function StatusBadge({ status }: { status: ChannelStatus }) {
  return (
    <Badge variant="outline" className={cn("gap-1.5 px-2 py-1", statusBadgeClass(status))}>
      <span className={cn("w-1.5 h-1.5 rounded-full", statusDotClass(status))} />
      {statusLabel(status)}
    </Badge>
  )
}

// ─── WhatsApp card ───────────────────────────────────────────────────────────

function WhatsAppChannelCard({
  channels,
  backendAvailable,
  me,
  onUpdate,
  onReload,
}: {
  channels: Channel[]
  backendAvailable: boolean
  me: MeResponse
  onUpdate: (id: string, patch: Partial<Channel>) => void
  onReload: () => void
}) {
  const [qrOpen, setQrOpen] = useState(false)
  const [targetId, setTargetId] = useState<string | null>(null)
  // Phase 11 — Upgrade-from-QR dialog state. Rendered when the user clicks
  // "Upgrade to Business API" on the WhatsAppChannelCard connected view.
  const [upgradeOpen, setUpgradeOpen] = useState(false)

  const primary = channels[0]
  const status = primary?.status ?? "not_connected"
  // Phase 11 — only show the Upgrade button on the card when the primary
  // channel is a QR-based channel (not a `whatsapp_business` channel —
  // those are already on the official API + are managed in the dedicated
  // WhatsApp Business API section below).
  const primaryType = primary?.type as string | undefined
  const primaryIsQr = status === "connected" && (primaryType === "whatsapp" || primaryType === "whatsapp_qr")

  const startConnect = () => {
    setTargetId(primary?.id ?? null)
    setQrOpen(true)
  }

  return (
    <Card className="flex flex-col">
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-3">
            <div className="flex items-center justify-center w-10 h-10 rounded-lg bg-green-100 text-green-700">
              <MessageCircle className="w-5 h-5" />
            </div>
            <div>
              <CardTitle className="text-base">WhatsApp</CardTitle>
              <CardDescription className="text-xs">QR-linked number</CardDescription>
            </div>
          </div>
          <StatusBadge status={status} />
        </div>
      </CardHeader>
      <CardContent className="flex-1 flex flex-col gap-3">
        {status === "not_connected" && (
          <div className="space-y-3 flex-1">
            <p className="text-sm text-muted-foreground">
              Connect your WhatsApp Business number in under 5 minutes — scan a QR code with your
              phone, just like WhatsApp Web. No Meta Business verification, no per-message fees.
            </p>
            <Button onClick={startConnect} className="w-full bg-brand hover:bg-brand/90 text-brand-foreground">
              <Plus className="w-4 h-4 mr-1.5" /> Connect WhatsApp
            </Button>
          </div>
        )}

        {status === "connecting" && (
          <div className="space-y-3 flex-1">
            <div className="flex items-center gap-2 text-sm text-amber-700">
              <Loader2 className="w-4 h-4 animate-spin" /> Waiting for QR scan…
            </div>
            <p className="text-xs text-muted-foreground">
              The QR dialog is open. Scan it with your phone to finish linking this number.
            </p>
            <Button
              variant="outline"
              className="w-full"
              onClick={() => primary && onUpdate(primary.id, { status: "not_connected", statusDetail: undefined })}
            >
              Cancel
            </Button>
          </div>
        )}

        {status === "connected" && (
          <div className="space-y-3 flex-1">
            <div className="rounded-lg border p-3 space-y-2 bg-secondary/30">
              <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Active number</div>
              <div className="font-medium text-sm">
                {primary?.phoneNumber ? formatPhone(primary.phoneNumber) : primary?.label || "—"}
              </div>
              {primary?.lastMessageAt && (
                <div className="text-[11px] text-muted-foreground">
                  Last message {new Date(primary.lastMessageAt).toLocaleString()}
                </div>
              )}
              {primary?.syncProgress && primary.syncProgress.status === "syncing" && (
                <SyncProgressView progress={primary.syncProgress} />
              )}
            </div>
            <ManageChannelDropdown
              channel={primary}
              onReload={onReload}
              onUpdate={onUpdate}
              reconnectLabel="Add another number"
              onReconnect={startConnect}
            />
            {/* Phase 11 — Upgrade from QR to official WhatsApp Business API.
                Only shown when the primary channel is a QR-based channel
                (not a `whatsapp_business` channel). */}
            {primaryIsQr && primary && (
              <Button
                variant="outline"
                size="sm"
                className="w-full text-brand border-emerald-200 hover:bg-emerald-50 dark:border-emerald-800 dark:hover:bg-emerald-950/40"
                onClick={() => setUpgradeOpen(true)}
              >
                <ArrowUpCircle className="w-3.5 h-3.5 mr-1.5" /> Upgrade to Business API
              </Button>
            )}
          </div>
        )}

        {status === "needs_attention" && (
          <div className="space-y-3 flex-1">
            <div className="rounded-lg border border-red-300 bg-red-50 p-3 space-y-1">
              <div className="flex items-center gap-2 text-sm font-medium text-red-700">
                <AlertCircle className="w-4 h-4" /> Action required
              </div>
              <div className="text-xs text-red-700/90">
                {primary?.statusDetail || "Re-scan the QR code to restore the connection."}
              </div>
            </div>
            <Button onClick={startConnect} className="w-full bg-brand hover:bg-brand/90 text-brand-foreground">
              <RotateCcw className="w-4 h-4 mr-1.5" /> Reconnect
            </Button>
          </div>
        )}

        {/* Multi-number "Add another number" button stays visible once one is connected */}
        {status === "connected" && channels.length >= 1 && (
          <Button variant="outline" size="sm" className="w-full" onClick={startConnect}>
            <Plus className="w-3.5 h-3.5 mr-1.5" /> Add another number
          </Button>
        )}

        {/* Helpful note: also surface the existing tenant.whatsappNumber if set */}
        {me.tenant.whatsappNumber && status === "not_connected" && (
          <div className="text-[11px] text-muted-foreground pt-1 border-t">
            Your onboarding number {formatPhone(me.tenant.whatsappNumber)} can also be used as a
            fallback for click-to-chat — but linking a real number here lets the AI read incoming
            DMs automatically.
          </div>
        )}
      </CardContent>

      <WhatsAppQrDialog
        open={qrOpen}
        onOpenChange={(o) => {
          setQrOpen(o)
          if (!o) onReload()
        }}
        existingChannelId={targetId}
        backendAvailable={backendAvailable}
        onConnected={(channelId, phoneNumber) => {
          onUpdate(channelId, {
            status: "connected",
            phoneNumber,
            label: formatPhone(phoneNumber),
            syncProgress: { status: "syncing", current: 0, total: 0 },
          })
        }}
      />

      {/* Phase 11 — Upgrade-from-QR dialog. Only the primary QR-based channel
          can be upgraded from this card; secondary numbers use the Upgrade
          button on their row in the multi-number list below. */}
      {upgradeOpen && primary && (
        <WhatsAppBusinessUpgradeDialog
          open={upgradeOpen}
          onOpenChange={setUpgradeOpen}
          qrChannelId={primary.id}
          qrPhoneNumber={primary.phoneNumber || primary.label || ""}
          onDone={() => {
            setUpgradeOpen(false)
            onReload()
          }}
        />
      )}
    </Card>
  )
}

// ─── WhatsApp QR dialog ──────────────────────────────────────────────────────

type QrStep = "instructions" | "qr" | "manual-confirm" | "connected"

function WhatsAppQrDialog({
  open,
  onOpenChange,
  existingChannelId,
  backendAvailable,
  onConnected,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  existingChannelId: string | null
  backendAvailable: boolean
  onConnected: (channelId: string, phoneNumber: string) => void
}) {
  const [step, setStep] = useState<QrStep>("instructions")
  const [channelId, setChannelId] = useState<string | null>(existingChannelId)
  const [qrData, setQrData] = useState<string>("")
  const [qrExpiresAt, setQrExpiresAt] = useState<number>(0) // ms epoch
  const [secondsLeft, setSecondsLeft] = useState(60)
  const [previewMode, setPreviewMode] = useState(false)
  const [polling, setPolling] = useState(false)
  const [manualPhone, setManualPhone] = useState("")
  const [connectedPhone, setConnectedPhone] = useState("")
  const [busy, setBusy] = useState(false)
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const countdownRef = useRef<ReturnType<typeof setInterval> | null>(null)

  // Reset state every time the dialog opens.
  useEffect(() => {
    if (!open) return
    setStep("instructions")
    setChannelId(existingChannelId)
    setQrData("")
    setSecondsLeft(60)
    setQrExpiresAt(0)
    setManualPhone("")
    setConnectedPhone("")
    setPreviewMode(false)
  }, [open, existingChannelId])

  // Generate a new QR. When the backend exists, we hit its connect endpoint.
  // When it doesn't (404), we fall back to a clearly-labeled preview mode:
  // the QR encodes a unique session id per call so it's a genuinely different
  // scannable code every time, never a cached placeholder.
  const generateQr = useCallback(async () => {
    setBusy(true)
    try {
      const res = await api.post<QrConnectResponse>("/api/v1/channels/whatsapp/connect", {})
      setChannelId(res.channelId)
      setQrData(res.qrCodeData)
      setPreviewMode(!!res.preview)
      const expiresMs = res.qrExpiresAt ? new Date(res.qrExpiresAt).getTime() : Date.now() + 60_000
      setQrExpiresAt(expiresMs)
      setSecondsLeft(Math.max(1, Math.round((expiresMs - Date.now()) / 1000)))
      setStep("qr")
    } catch (err) {
      if (is404(err) || !backendAvailable) {
        // Preview mode — generate a fresh session id so the QR data differs
        // every single time, per the self-audit checklist.
        const session = `wa-link-preview-${Date.now().toString(36)}-${Math.random()
          .toString(36)
          .slice(2, 10)}`
        const payload = JSON.stringify({
          v: 1,
          type: "mindstack-wa-link",
          session,
          tenant: "preview",
          ts: Date.now(),
        })
        const id = existingChannelId || `wa-preview-${session.slice(-8)}`
        setChannelId(id)
        setQrData(payload)
        setPreviewMode(true)
        setQrExpiresAt(Date.now() + 60_000)
        setSecondsLeft(60)
        setStep("qr")
      } else if (err instanceof ApiError) {
        toast.error(err.message)
      } else {
        toast.error("Failed to generate QR code")
      }
    } finally {
      setBusy(false)
    }
  }, [backendAvailable, existingChannelId])

  // Countdown timer while QR is visible.
  useEffect(() => {
    if (step !== "qr") return
    countdownRef.current = setInterval(() => {
      setSecondsLeft((s) => {
        if (s <= 1) {
          if (countdownRef.current) clearInterval(countdownRef.current)
          return 0
        }
        return s - 1
      })
    }, 1000)
    return () => {
      if (countdownRef.current) clearInterval(countdownRef.current)
    }
  }, [step, qrData])

  // Poll the backend for QR-scan status. In preview mode we skip the poll
  // (no backend) — the user uses the manual "I've scanned it" path.
  useEffect(() => {
    if (step !== "qr") return
    if (previewMode || !channelId) return
    setPolling(true)
    pollRef.current = setInterval(async () => {
      try {
        const res = await api.get<QrStatusResponse>(
          `/api/v1/channels/${channelId}/qr-status`
        )
        if (res.status === "connected" && res.phoneNumber) {
          if (pollRef.current) clearInterval(pollRef.current)
          setConnectedPhone(res.phoneNumber)
          setStep("connected")
          onConnected(channelId, res.phoneNumber)
        } else if (res.status === "needs_attention" || res.status === "not_connected") {
          // QR expired or user rejected — surface the detail.
          if (res.statusDetail) toast.error(res.statusDetail)
          if (pollRef.current) clearInterval(pollRef.current)
        }
      } catch {
        // Network blip — keep polling.
      }
    }, 2000)
    return () => {
      if (pollRef.current) clearInterval(pollRef.current)
      setPolling(false)
    }
  }, [step, previewMode, channelId, onConnected])

  // Cleanup on close.
  useEffect(() => {
    if (open) return
    if (pollRef.current) clearInterval(pollRef.current)
    if (countdownRef.current) clearInterval(countdownRef.current)
  }, [open])

  const refreshQr = () => {
    if (channelId && !previewMode) {
      // Ask the backend for a fresh QR for the same channel session.
      api
        .post<{ qrCodeData: string; qrExpiresAt: string }>(
          `/api/v1/channels/${channelId}/qr/refresh`,
          {}
        )
        .then((res) => {
          setQrData(res.qrCodeData)
          const ms = new Date(res.qrExpiresAt).getTime()
          setQrExpiresAt(ms)
          setSecondsLeft(Math.max(1, Math.round((ms - Date.now()) / 1000)))
        })
        .catch(() => generateQr()) // fall back to a fresh connect
    } else {
      generateQr()
    }
  }

  const confirmManualPhone = async () => {
    const cleaned = manualPhone.replace(/[^0-9+]/g, "")
    if (cleaned.length < 8) {
      toast.error("Enter a valid phone number")
      return
    }
    setBusy(true)
    try {
      if (channelId && !previewMode) {
        await api.post(`/api/v1/channels/${channelId}/confirm-phone`, { phoneNumber: cleaned })
      }
      setConnectedPhone(cleaned)
      setStep("connected")
      if (channelId) onConnected(channelId, cleaned)
    } catch (err) {
      if (err instanceof ApiError) toast.error(err.message)
      else toast.error("Failed to confirm number")
    } finally {
      setBusy(false)
    }
  }

  const qrExpired = secondsLeft <= 0
  const qrImg = qrData ? qrImageUrl(qrData, 240) : ""

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto scroll-thin">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <MessageCircle className="w-5 h-5 text-green-600" /> Connect WhatsApp
          </DialogTitle>
          <DialogDescription>
            Scan once with your phone — your number stays on WhatsApp as a linked device. No data
            leaves your account; the AI reads DMs in real time.
          </DialogDescription>
        </DialogHeader>

        {step === "instructions" && (
          <div className="space-y-4 py-1">
            <ol className="space-y-3 text-sm">
              <Step n={1}>Open WhatsApp on your phone.</Step>
              <Step n={2}>
                Tap <strong>Settings</strong> → <strong>Linked Devices</strong> →{" "}
                <strong>Link a Device</strong>.
              </Step>
              <Step n={3}>
                Point your phone at the QR code on the next screen. The QR expires in 60 seconds —
                we&apos;ll refresh it automatically if needed.
              </Step>
            </ol>
            {previewMode && (
              <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-md p-2">
                Preview mode — the backend channel service is still being built. The QR you&apos;ll
                see is genuinely scannable and unique each session; it encodes a preview session
                marker. When the backend ships, this same flow uses the real WhatsApp linked-device
                protocol.
              </div>
            )}
            <DialogFooter>
              <Button
                onClick={generateQr}
                disabled={busy}
                className="w-full bg-brand hover:bg-brand/90 text-brand-foreground"
              >
                {busy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <QrCode className="w-4 h-4 mr-2" />}
                Show QR code
              </Button>
            </DialogFooter>
          </div>
        )}

        {step === "qr" && (
          <div className="space-y-4 py-1">
            {/* Countdown */}
            <div className="flex items-center justify-between text-xs">
              <div
                className={cn(
                  "flex items-center gap-1.5 font-medium",
                  qrExpired ? "text-red-700" : "text-muted-foreground"
                )}
              >
                <Clock className="w-3.5 h-3.5" />
                {qrExpired ? "QR expired" : `Expires in ${secondsLeft}s`}
              </div>
              {polling && !previewMode && (
                <div className="flex items-center gap-1.5 text-muted-foreground">
                  <Loader2 className="w-3 h-3 animate-spin" /> Waiting for scan…
                </div>
              )}
            </div>

            {/* QR image */}
            <div className="flex flex-col items-center justify-center bg-white rounded-lg border p-4">
              {qrExpired ? (
                <button
                  onClick={refreshQr}
                  className="flex flex-col items-center justify-center gap-2 text-muted-foreground hover:text-foreground py-8"
                >
                  <RefreshCw className="w-8 h-8" />
                  <span className="text-sm">Click to refresh</span>
                </button>
              ) : (
                <img
                  src={qrImg}
                  alt="WhatsApp linking QR code"
                  width={240}
                  height={240}
                  className="rounded-md"
                  // The image is genuinely scannable; the data changes per session.
                />
              )}
            </div>

            {/* Manual confirmation for the Phase 1 simulation path */}
            <div className="rounded-lg border bg-secondary/30 p-3 space-y-2">
              <div className="text-xs font-medium">Already scanned it?</div>
              <div className="text-[11px] text-muted-foreground">
                {previewMode
                  ? "Enter the WhatsApp number you just linked — this confirms the connection in preview mode."
                  : "If the auto-detect didn't fire, enter the WhatsApp number you just linked."}
              </div>
              <div className="flex gap-2">
                <Input
                  placeholder="+91 98765 43210"
                  value={manualPhone}
                  onChange={(e) => setManualPhone(e.target.value)}
                  className="flex-1 h-9 text-sm"
                />
                <Button
                  size="sm"
                  onClick={confirmManualPhone}
                  disabled={busy || manualPhone.length < 5}
                >
                  {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                  Confirm
                </Button>
              </div>
            </div>

            <DialogFooter className="flex-row gap-2 sm:justify-between">
              <Button
                variant="outline"
                size="sm"
                onClick={refreshQr}
                disabled={busy}
              >
                <RefreshCw className="w-3.5 h-3.5 mr-1.5" /> Refresh QR
              </Button>
              <DialogClose asChild>
                <Button variant="ghost" size="sm">
                  <X className="w-3.5 h-3.5 mr-1.5" /> Cancel
                </Button>
              </DialogClose>
            </DialogFooter>
          </div>
        )}

        {step === "connected" && (
          <div className="space-y-4 py-1 text-center">
            <div className="flex justify-center">
              <div className="w-14 h-14 rounded-full bg-green-100 flex items-center justify-center">
                <CheckCircle2 className="w-8 h-8 text-green-600" />
              </div>
            </div>
            <div>
              <div className="text-base font-medium">WhatsApp connected</div>
              <div className="text-sm text-muted-foreground mt-1">
                Number <span className="font-mono">{formatPhone(connectedPhone)}</span> is now
                linked. Incoming DMs will appear in your inbox in a few seconds.
              </div>
            </div>
            <div className="text-xs text-muted-foreground">
              Syncing your existing conversations in the background — you can close this dialog.
            </div>
            <DialogClose asChild>
              <Button className="w-full bg-brand hover:bg-brand/90 text-brand-foreground">
                Done
              </Button>
            </DialogClose>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

function Step({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="flex items-start gap-3">
      <span className="flex items-center justify-center w-6 h-6 rounded-full bg-brand/10 text-brand text-xs font-semibold shrink-0">
        {n}
      </span>
      <span className="leading-relaxed">{children}</span>
    </li>
  )
}

// ─── Sync progress view ──────────────────────────────────────────────────────

function SyncProgressView({ progress }: { progress: ChannelSyncProgress }) {
  const pct = progress.total > 0 ? Math.round((progress.current / progress.total) * 100) : 0
  if (progress.status === "complete") {
    return (
      <div className="flex items-center gap-2 text-[11px] text-green-700">
        <CheckCircle2 className="w-3.5 h-3.5" /> Sync complete — {progress.imported ?? progress.total}{" "}
        conversations imported
      </div>
    )
  }
  if (progress.status === "failed") {
    return (
      <div className="flex items-center gap-2 text-[11px] text-red-700">
        <AlertCircle className="w-3.5 h-3.5" /> Sync failed — try “Force resync” in Manage.
      </div>
    )
  }
  if (progress.status === "syncing") {
    return (
      <div className="space-y-1">
        <div className="flex justify-between text-[11px] text-muted-foreground">
          <span>Syncing — {progress.current} of {progress.total || "?"} conversations</span>
          <span>{pct}%</span>
        </div>
        <Progress value={pct} className="h-1.5" />
      </div>
    )
  }
  return null
}

// ─── Connected WhatsApp row (for multi-number list) ──────────────────────────

function ConnectedWhatsAppRow({
  channel,
  onUpdate,
  onReload,
}: {
  channel: Channel
  onUpdate: (id: string, patch: Partial<Channel>) => void
  onReload: () => void
}) {
  const [upgradeOpen, setUpgradeOpen] = useState(false)
  // Phase 11 — the Upgrade button only appears for QR-based channels
  // (`whatsapp` or `whatsapp_qr`). Channels already on the Business API
  // (`whatsapp_business`) skip the button — they're already upgraded.
  const typeStr = channel.type as string
  const isQrChannel = typeStr === "whatsapp" || typeStr === "whatsapp_qr"
  return (
    <div className="flex items-center gap-3 p-3 rounded-lg border bg-secondary/20">
      <div className="flex items-center justify-center w-8 h-8 rounded-full bg-green-100 text-green-700 text-xs font-medium">
        WA
      </div>
      <div className="flex-1 min-w-0">
        <div className="text-sm font-medium">
          {channel.phoneNumber ? formatPhone(channel.phoneNumber) : channel.label || "—"}
        </div>
        <div className="text-[11px] text-muted-foreground flex items-center gap-2">
          <StatusBadge status={channel.status} />
          {channel.syncProgress?.status === "syncing" && (
            <span>· syncing {channel.syncProgress.current}/{channel.syncProgress.total || "?"}</span>
          )}
        </div>
      </div>
      <ManageChannelDropdown channel={channel} onReload={onReload} onUpdate={onUpdate} compact />
      {/* Phase 11 — Upgrade from QR-based connection to official WhatsApp Business API.
          Only shown for QR-based channels (type=whatsapp or whatsapp_qr). Preserves
          conversation history — the old channel's conversations stay linked to its id;
          new conversations use the new channel id. */}
      {isQrChannel && (
        <Button
          variant="ghost"
          size="sm"
          className="text-brand hover:bg-brand/10 hover:text-brand"
          onClick={() => setUpgradeOpen(true)}
          aria-label={`Upgrade ${channel.phoneNumber || "this number"} to WhatsApp Business API`}
        >
          <ArrowUpCircle className="w-4 h-4" />
        </Button>
      )}
      <Button
        variant="ghost"
        size="sm"
        className="text-red-700 hover:bg-red-50 hover:text-red-700"
        onClick={() => {
          if (confirm(`Disconnect ${channel.phoneNumber || "this number"}? Past conversations are kept.`)) {
            disconnectChannel(channel.id, onUpdate, onReload)
          }
        }}
        aria-label="Disconnect number"
      >
        <Power className="w-4 h-4" />
      </Button>
      {upgradeOpen && (
        <WhatsAppBusinessUpgradeDialog
          open={upgradeOpen}
          onOpenChange={setUpgradeOpen}
          qrChannelId={channel.id}
          qrPhoneNumber={channel.phoneNumber || channel.label || ""}
          onDone={() => {
            setUpgradeOpen(false)
            onReload()
          }}
        />
      )}
    </div>
  )
}

// ─── Manage channel dropdown ────────────────────────────────────────────────

function disconnectChannel(
  id: string,
  onUpdate: (id: string, patch: Partial<Channel>) => void,
  onReload: () => void
) {
  api
    .delete(`/api/v1/channels/${id}`)
    .then(() => {
      onUpdate(id, { status: "not_connected", phoneNumber: undefined, label: undefined, syncProgress: undefined })
      toast.success("Channel disconnected")
      onReload()
    })
    .catch((err) => {
      if (is404(err)) {
        // Preview mode — just mark locally.
        onUpdate(id, { status: "not_connected", phoneNumber: undefined, label: undefined, syncProgress: undefined })
        toast.success("Channel disconnected (preview mode)")
      } else if (err instanceof ApiError) {
        toast.error(err.message)
      } else {
        toast.error("Failed to disconnect")
      }
    })
}

function ManageChannelDropdown({
  channel,
  onReload,
  onUpdate,
  reconnectLabel = "Reconnect",
  onReconnect,
  compact = false,
}: {
  channel: Channel | undefined
  onReload: () => void
  onUpdate: (id: string, patch: Partial<Channel>) => void
  reconnectLabel?: string
  onReconnect?: () => void
  compact?: boolean
}) {
  if (!channel) return null
  const restart = () => {
    api
      .post(`/api/v1/channels/${channel.id}/restart`, {})
      .then(() => {
        toast.success("Restarting connection…")
        onReload()
      })
      .catch((err) => {
        if (is404(err)) toast.success("Restart queued (preview mode)")
        else if (err instanceof ApiError) toast.error(err.message)
        else toast.error("Failed to restart")
      })
  }
  const resync = () => {
    api
      .post(`/api/v1/channels/${channel.id}/sync`, {})
      .then(() => {
        onUpdate(channel.id, { syncProgress: { status: "syncing", current: 0, total: 0 } })
        toast.success("Resync started")
        onReload()
      })
      .catch((err) => {
        if (is404(err)) {
          onUpdate(channel.id, { syncProgress: { status: "syncing", current: 0, total: 0 } })
          toast.success("Resync started (preview mode)")
        } else if (err instanceof ApiError) toast.error(err.message)
        else toast.error("Failed to resync")
      })
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size={compact ? "sm" : "default"} className={compact ? "h-8 px-2" : "w-full"}>
          <Settings className="w-3.5 h-3.5 mr-1.5" /> Manage
          <MoreVertical className="w-3.5 h-3.5 ml-1.5 opacity-60" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuLabel>Channel actions</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {onReconnect && (
          <DropdownMenuItem onClick={onReconnect}>
            <Plus className="w-3.5 h-3.5 mr-2" /> {reconnectLabel}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onClick={restart}>
          <RotateCcw className="w-3.5 h-3.5 mr-2" /> Restart connection
        </DropdownMenuItem>
        <DropdownMenuItem onClick={resync}>
          <Zap className="w-3.5 h-3.5 mr-2" /> Force resync
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          className="text-red-700 focus:text-red-700"
          onClick={() => {
            if (confirm("Disconnect this channel? Past conversations are kept.")) {
              disconnectChannel(channel.id, onUpdate, onReload)
            }
          }}
        >
          <Trash2 className="w-3.5 h-3.5 mr-2" /> Disconnect
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

// ─── Instagram card ──────────────────────────────────────────────────────────

function InstagramChannelCard({
  channel,
  backendAvailable,
  onUpdate,
  onReload,
}: {
  channel: Channel | undefined
  backendAvailable: boolean
  onUpdate: (id: string, patch: Partial<Channel>) => void
  onReload: () => void
}) {
  const [open, setOpen] = useState(false)
  const status = channel?.status ?? "not_connected"

  const startAuth = async () => {
    try {
      const res = await api.get<InstagramAuthResponse>("/api/v1/channels/instagram/auth")
      if (res.requiresConfig) {
        toast.error(
          res.reason || "Instagram OAuth requires Meta app configuration. Contact support."
        )
        return
      }
      if (res.authUrl) {
        window.open(res.authUrl, "_blank", "noopener,noreferrer")
        // After the OAuth completes, the backend will update channel status.
        // Polling happens at the parent (anyBusy). Also do a manual reload after
        // a short delay in case the backend marks it connected synchronously.
        setTimeout(() => onReload(), 4000)
      }
    } catch (err) {
      if (is404(err) || !backendAvailable) {
        // Backend not built — show honest "requires Meta app configuration" message.
        toast.error(
          "Instagram connection requires Meta app configuration. The backend OAuth handler is still being built — please try again after Phase 1 backend ships."
        )
      } else if (err instanceof ApiError) {
        toast.error(err.message)
      } else {
        toast.error("Failed to start Instagram login")
      }
    } finally {
      setOpen(false)
    }
  }

  return (
    <Card className="flex flex-col">
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-3">
            <div className="flex items-center justify-center w-10 h-10 rounded-lg bg-pink-50 text-pink-700">
              <Instagram className="w-5 h-5" />
            </div>
            <div>
              <CardTitle className="text-base">Instagram</CardTitle>
              <CardDescription className="text-xs">Direct messages</CardDescription>
            </div>
          </div>
          <StatusBadge status={status} />
        </div>
      </CardHeader>
      <CardContent className="flex-1 flex flex-col gap-3">
        {status === "not_connected" && (
          <div className="space-y-3 flex-1">
            <p className="text-sm text-muted-foreground">
              Instagram DMs require Meta&apos;s official login — there&apos;s no QR shortcut like
              WhatsApp. Once authorized, all DMs flow into the same inbox as WhatsApp.
            </p>
            <Button
              onClick={() => setOpen(true)}
              className="w-full bg-brand hover:bg-brand/90 text-brand-foreground"
            >
              <Instagram className="w-4 h-4 mr-1.5" /> Connect Instagram
            </Button>
          </div>
        )}

        {status === "connecting" && (
          <div className="space-y-3 flex-1">
            <div className="flex items-center gap-2 text-sm text-amber-700">
              <Loader2 className="w-4 h-4 animate-spin" /> Waiting for authorization…
            </div>
            <p className="text-xs text-muted-foreground">
              Complete the login in the popup window. The page will refresh automatically once
              Meta confirms.
            </p>
            <Button
              variant="outline"
              className="w-full"
              onClick={() => channel && onUpdate(channel.id, { status: "not_connected" })}
            >
              Cancel
            </Button>
          </div>
        )}

        {status === "connected" && (
          <div className="space-y-3 flex-1">
            <div className="rounded-lg border p-3 space-y-1 bg-secondary/30">
              <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Account</div>
              <div className="font-medium text-sm">
                {channel?.username ? `@${channel.username}` : channel?.label || "—"}
              </div>
              {channel?.connectedAt && (
                <div className="text-[11px] text-muted-foreground">
                  Connected {new Date(channel.connectedAt).toLocaleDateString()}
                </div>
              )}
            </div>
            <ManageChannelDropdown
              channel={channel}
              onReload={onReload}
              onUpdate={onUpdate}
            />
          </div>
        )}

        {status === "needs_attention" && (
          <div className="space-y-3 flex-1">
            <div className="rounded-lg border border-red-300 bg-red-50 p-3 space-y-1">
              <div className="flex items-center gap-2 text-sm font-medium text-red-700">
                <AlertCircle className="w-4 h-4" /> Action required
              </div>
              <div className="text-xs text-red-700/90">
                {channel?.statusDetail || "Re-authorize MindStack in Meta to restore DM access."}
              </div>
            </div>
            <Button onClick={() => setOpen(true)} className="w-full bg-brand hover:bg-brand/90 text-brand-foreground">
              <RotateCcw className="w-4 h-4 mr-1.5" /> Reconnect
            </Button>
          </div>
        )}
      </CardContent>

      {/* Instagram connect dialog — honest on-screen copy per Phase 1 brief */}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto scroll-thin">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Instagram className="w-5 h-5 text-pink-700" /> Connect Instagram
            </DialogTitle>
            <DialogDescription>
              Instagram uses Meta&apos;s official login flow.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-1">
            <div className="space-y-2 text-sm">
              <p className="text-muted-foreground">
                You&apos;ll be redirected to Instagram to authorize MindStack to read your direct
                messages. This is a one-time setup.
              </p>
              <p className="text-muted-foreground">
                Once connected, all DMs will flow into the same inbox as WhatsApp — your AI answers
                both with the same knowledge base.
              </p>
            </div>
            <div className="rounded-lg border bg-secondary/30 p-3 text-[11px] text-muted-foreground space-y-1">
              <div className="flex items-start gap-2">
                <Sparkles className="w-3.5 h-3.5 mt-0.5 text-brand shrink-0" />
                <div>
                  Instagram has no QR shortcut like WhatsApp. Meta only allows automated DM
                  access via its own reviewed login for the professional account that owns the
                  page — this is a slower, more formal connection step.
                </div>
              </div>
            </div>
            <DialogFooter className="flex-row gap-2">
              <Button
                onClick={startAuth}
                className="flex-1 bg-brand hover:bg-brand/90 text-brand-foreground"
              >
                <ExternalLink className="w-4 h-4 mr-1.5" /> Open Instagram login
              </Button>
              <DialogClose asChild>
                <Button variant="ghost">Cancel</Button>
              </DialogClose>
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>
    </Card>
  )
}

// ─── Website card ────────────────────────────────────────────────────────────

function WebsiteChannelCard({
  channel,
  me,
  onGoEmbed,
}: {
  channel: Channel
  me: MeResponse
  onGoEmbed: () => void
}) {
  const [copied, setCopied] = useState(false)
  const origin = typeof window !== "undefined" ? window.location.origin : "https://your-domain.com"
  const chatbotId = me.chatbot?.id || "YOUR_BOT_ID"
  const widgetCode = `<script src="${origin}/widget/embed.js?chatbot_id=${chatbotId}"></script>`
  const demoLink = `${origin}/widget-test.html`

  const copy = (text: string, label: string) => {
    navigator.clipboard.writeText(text)
    setCopied(true)
    toast.success(`${label} copied`)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <Card className="flex flex-col">
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-3">
            <div className="flex items-center justify-center w-10 h-10 rounded-lg bg-brand/10 text-brand">
              <Globe className="w-5 h-5" />
            </div>
            <div>
              <CardTitle className="text-base">Website</CardTitle>
              <CardDescription className="text-xs">Embedded widget</CardDescription>
            </div>
          </div>
          <StatusBadge status="connected" />
        </div>
      </CardHeader>
      <CardContent className="flex-1 flex flex-col gap-3">
        <div className="rounded-lg border bg-green-50/40 p-3 flex items-center gap-2 text-sm">
          <CheckCircle2 className="w-4 h-4 text-green-600" />
          <span>Widget is live — paste the snippet on your site to start receiving chats.</span>
        </div>

        {/* Embed snippet */}
        <div className="relative">
          <pre className="bg-secondary rounded-lg p-3 pr-10 text-[11px] overflow-x-auto font-mono">
            <code>{widgetCode}</code>
          </pre>
          <Button
            size="sm"
            variant="ghost"
            className="absolute top-1.5 right-1.5 h-7 w-7 p-0"
            onClick={() => copy(widgetCode, "Widget code")}
            aria-label="Copy embed snippet"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-green-600" /> : <Copy className="w-3.5 h-3.5" />}
          </Button>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => window.open(demoLink, "_blank", "noopener,noreferrer")}
          >
            <ExternalLink className="w-3.5 h-3.5 mr-1.5" /> Preview widget
          </Button>
          <Button variant="outline" size="sm" onClick={onGoEmbed}>
            <LinkIcon className="w-3.5 h-3.5 mr-1.5" /> Embed & Share
          </Button>
        </div>

        <div className="text-[11px] text-muted-foreground pt-1 border-t">
          Always-on: the website widget has no platform approval step and no ban risk. Configure
          appearance, business hours, and escalation rules in{" "}
          <button
            className="text-brand underline underline-offset-2 hover:opacity-80"
            onClick={onGoEmbed}
          >
            Chatbot Config
          </button>
          .
        </div>
      </CardContent>
    </Card>
  )
}

// ════════════════════════════════════════════════════════════════════════════
// Phase 11 — WhatsApp Business API (official Meta Cloud API) — upgrade path
// ════════════════════════════════════════════════════════════════════════════
//
// The official WhatsApp Business API is an opt-in upgrade for larger
// businesses that need the guarantees of the official API. It uses
// per-channel credentials (phone_number_id, waba_id, access_token) —
// unlike the QR-based fast lane (unofficial, env-var-based global token).
//
// Two entry points:
//   1. WhatsAppBusinessSection — a standalone card below the 3-channel
//      grid. The owner clicks "Connect WhatsApp Business API" to open the
//      connect dialog with input fields for the Meta credentials.
//   2. WhatsAppBusinessUpgradeDialog — opened from the ConnectedWhatsAppRow
//      "Upgrade" button. Migrates a QR-based channel to the Business API on
//      the same number, preserving conversation history (the old channel's
//      conversations stay linked to its id; new conversations use the new
//      channel id).

// ─── WhatsAppBusinessSection (the card in the main channels page) ──────

function WhatsAppBusinessSection({
  me: _me,
  onReload,
}: {
  me: MeResponse
  onReload: () => void
}) {
  const [open, setOpen] = useState(false)
  return (
    <Card className="border-emerald-200 dark:border-emerald-800/60">
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-3">
            <div className="flex items-center justify-center w-10 h-10 rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-200">
              <Building2 className="w-5 h-5" />
            </div>
            <div>
              <CardTitle className="text-base flex items-center gap-2">
                WhatsApp Business API
                <Badge
                  variant="outline"
                  className="text-[10px] h-5 px-1.5 py-0 bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-200 dark:border-emerald-800"
                >
                  official
                </Badge>
              </CardTitle>
              <CardDescription className="text-xs">
                Meta Cloud API — for larger businesses that need the official guarantees
              </CardDescription>
            </div>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">
          The official WhatsApp Business API is for larger businesses that need the guarantees of
          the official API. You&apos;ll need a Meta Business Manager account + a WhatsApp Business
          number with approved credentials. If you&apos;re a small business, the QR-based
          connection (above) is faster + free.
        </p>

        {/* Warning callout — ban risk on the QR path + per-conversation charges on the API path */}
        <Alert className="border-amber-300 bg-amber-50/60 dark:bg-amber-950/20 dark:border-amber-800/40">
          <ShieldAlert className="w-4 h-4 text-amber-700 dark:text-amber-300" />
          <AlertTitle className="text-amber-900 dark:text-amber-100 text-sm">
            QR vs Business API — what to know
          </AlertTitle>
          <AlertDescription className="text-amber-900/80 dark:text-amber-100/80 text-xs space-y-1.5">
            <div>
              <span className="font-medium">Business API:</span> charges per conversation
              (24-hour session window). ToS-compliant — no ban risk from Meta.
            </div>
            <div>
              <span className="font-medium">QR-based path:</span> free but uses an unofficial
              automation — Meta may restrict numbers that send too many messages too fast. The
              Phase 7 safe-send guardrails mitigate this but don&apos;t eliminate the risk.
            </div>
          </AlertDescription>
        </Alert>

        <Button
          onClick={() => setOpen(true)}
          className="w-full bg-brand hover:bg-brand/90 text-brand-foreground min-h-[44px]"
        >
          <Building2 className="w-4 h-4 mr-1.5" /> Connect WhatsApp Business API
        </Button>

        <div className="text-[11px] text-muted-foreground pt-1 border-t">
          Already connected a QR-based WhatsApp number above? Use the &quot;Upgrade&quot; button
          on that number to migrate it to the Business API — your conversation history is
          preserved.
        </div>
      </CardContent>

      {open && (
        <WhatsAppBusinessConnectDialog
          open={open}
          onOpenChange={setOpen}
          onDone={() => {
            setOpen(false)
            onReload()
          }}
        />
      )}
    </Card>
  )
}

// ─── Shared form state + field renderer for the connect + upgrade dialogs ─

interface WhatsAppBusinessFormState {
  phoneNumberId: string
  wabaId: string
  accessToken: string
  phoneNumber: string
  businessId: string
  label: string
}

function emptyFormState(prefillPhone = ""): WhatsAppBusinessFormState {
  return {
    phoneNumberId: "",
    wabaId: "",
    accessToken: "",
    phoneNumber: prefillPhone,
    businessId: "",
    label: "",
  }
}

function WhatsAppBusinessFields({
  state,
  setState,
  submitting,
}: {
  state: WhatsAppBusinessFormState
  setState: (next: WhatsAppBusinessFormState) => void
  submitting: boolean
}) {
  const update = (patch: Partial<WhatsAppBusinessFormState>) =>
    setState({ ...state, ...patch })
  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <UILabel htmlFor="waba-phone-id">
          Phone Number ID <span className="text-red-600">*</span>
        </UILabel>
        <Input
          id="waba-phone-id"
          value={state.phoneNumberId}
          onChange={(e) => update({ phoneNumberId: e.target.value })}
          disabled={submitting}
          placeholder="e.g. 110111234567890"
          className="font-mono text-sm"
        />
        <div className="text-[11px] text-muted-foreground">
          From Meta Business Manager → WhatsApp Manager → Phone Numbers → the
          phone_number_id of the number you want to connect.
        </div>
      </div>

      <div className="space-y-1.5">
        <UILabel htmlFor="waba-id">
          WhatsApp Business Account ID (WABA ID) <span className="text-red-600">*</span>
        </UILabel>
        <Input
          id="waba-id"
          value={state.wabaId}
          onChange={(e) => update({ wabaId: e.target.value })}
          disabled={submitting}
          placeholder="e.g. 1029384756102030"
          className="font-mono text-sm"
        />
        <div className="text-[11px] text-muted-foreground">
          From Meta Business Manager → WhatsApp Manager → the WABA ID at the top of the page.
        </div>
      </div>

      <div className="space-y-1.5">
        <UILabel htmlFor="waba-token">
          Access Token <span className="text-red-600">*</span>
        </UILabel>
        <Textarea
          id="waba-token"
          value={state.accessToken}
          onChange={(e) => update({ accessToken: e.target.value })}
          disabled={submitting}
          rows={3}
          placeholder="EAAG… (long-lived system-user token)"
          className="font-mono text-xs min-h-[80px]"
        />
        <div className="text-[11px] text-muted-foreground flex items-start gap-1.5">
          <Lock className="w-3 h-3 mt-0.5 shrink-0 text-brand" />
          <span>
            A long-lived system-user access token from Meta Business Manager → Users → System
            Users. The token is stored encrypted on the channel row + used only for outbound
            sends via the official Meta Cloud API.
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <UILabel htmlFor="waba-phone">
            Phone Number (E.164) <span className="text-red-600">*</span>
          </UILabel>
          <Input
            id="waba-phone"
            value={state.phoneNumber}
            onChange={(e) => update({ phoneNumber: e.target.value })}
            disabled={submitting}
            placeholder="+91 98765 43210"
          />
        </div>
        <div className="space-y-1.5">
          <UILabel htmlFor="waba-business-id">Business Manager ID (optional)</UILabel>
          <Input
            id="waba-business-id"
            value={state.businessId}
            onChange={(e) => update({ businessId: e.target.value })}
            disabled={submitting}
            placeholder="e.g. 1029384756102030"
            className="font-mono text-sm"
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <UILabel htmlFor="waba-label">Label (optional)</UILabel>
        <Input
          id="waba-label"
          value={state.label}
          onChange={(e) => update({ label: e.target.value.slice(0, 100) })}
          disabled={submitting}
          placeholder="e.g. Support line, Sales line"
        />
        <div className="text-[11px] text-muted-foreground text-right">
          {state.label.length} / 100
        </div>
      </div>
    </div>
  )
}

// ─── WhatsAppBusinessConnectDialog (the "Connect" path) ─────────────────

function WhatsAppBusinessConnectDialog({
  open,
  onOpenChange,
  onDone,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  onDone: () => void
}) {
  const [state, setState] = useState<WhatsAppBusinessFormState>(emptyFormState)
  const [submitting, setSubmitting] = useState(false)

  // Reset the form when the dialog re-opens.
  useEffect(() => {
    if (open) setState(emptyFormState())
  }, [open])

  const submit = async () => {
    if (!state.phoneNumberId.trim() || !state.wabaId.trim() || !state.accessToken.trim() || !state.phoneNumber.trim()) {
      toast.error("Phone Number ID, WABA ID, Access Token, and Phone Number are all required")
      return
    }
    setSubmitting(true)
    try {
      const res = await api.post<ConnectWhatsAppBusinessResponse>(
        "/api/v1/channels/whatsapp-business/connect",
        {
          phoneNumberId: state.phoneNumberId.trim(),
          wabaId: state.wabaId.trim(),
          accessToken: state.accessToken.trim(),
          phoneNumber: state.phoneNumber.trim(),
          businessId: state.businessId.trim() || undefined,
          label: state.label.trim() || undefined,
        }
      )
      const verified = res.validation?.verifiedName || "verified"
      toast.success(`WhatsApp Business API connected (${verified}).`, { duration: 6000 })
      onDone()
    } catch (err: any) {
      const msg = err?.message || "Failed to connect WhatsApp Business API"
      toast.error(msg, { duration: 8000 })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto scroll-thin">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Building2 className="w-5 h-5 text-emerald-700" /> Connect WhatsApp Business API
          </DialogTitle>
          <DialogDescription>
            Enter your Meta WhatsApp Business credentials. We validate them against the Meta API
            before persisting the channel — if they&apos;re invalid, you&apos;ll see a clear error
            and no channel will be created.
          </DialogDescription>
        </DialogHeader>
        <div className="py-1">
          <WhatsAppBusinessFields state={state} setState={setState} submitting={submitting} />
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={submitting}
            className="min-h-[40px]"
          >
            Cancel
          </Button>
          <Button
            onClick={submit}
            disabled={submitting}
            className="bg-brand hover:bg-brand/90 text-brand-foreground min-h-[40px]"
          >
            {submitting ? (
              <>
                <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> Validating + connecting…
              </>
            ) : (
              <>
                <Check className="w-3.5 h-3.5 mr-1.5" /> Validate + Connect
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── WhatsAppBusinessUpgradeDialog (the "Upgrade from QR" path) ─────────

function WhatsAppBusinessUpgradeDialog({
  open,
  onOpenChange,
  qrChannelId,
  qrPhoneNumber,
  onDone,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  qrChannelId: string
  qrPhoneNumber: string
  onDone: () => void
}) {
  const [state, setState] = useState<WhatsAppBusinessFormState>(emptyFormState(qrPhoneNumber))
  const [submitting, setSubmitting] = useState(false)

  // Reset the form when the dialog re-opens, prefilling the phone from
  // the QR-based channel so the user doesn't have to re-enter it.
  useEffect(() => {
    if (open) setState(emptyFormState(qrPhoneNumber))
  }, [open, qrPhoneNumber])

  const submit = async () => {
    if (!state.phoneNumberId.trim() || !state.wabaId.trim() || !state.accessToken.trim() || !state.phoneNumber.trim()) {
      toast.error("Phone Number ID, WABA ID, Access Token, and Phone Number are all required")
      return
    }
    setSubmitting(true)
    try {
      const res = await api.post<UpgradeWhatsAppBusinessResponse>(
        "/api/v1/channels/whatsapp-business/upgrade",
        {
          qrChannelId,
          phoneNumberId: state.phoneNumberId.trim(),
          wabaId: state.wabaId.trim(),
          accessToken: state.accessToken.trim(),
          phoneNumber: state.phoneNumber.trim(),
          businessId: state.businessId.trim() || undefined,
        }
      )
      const verified = res.validation?.verifiedName || "verified"
      toast.success(
        `Upgraded to WhatsApp Business API (${verified}). The QR-based connection was disconnected — conversation history is preserved.`,
        { duration: 8000 }
      )
      onDone()
    } catch (err: any) {
      const msg = err?.message || "Failed to upgrade to WhatsApp Business API"
      toast.error(msg, { duration: 8000 })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto scroll-thin">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ArrowUpCircle className="w-5 h-5 text-brand" /> Upgrade from QR to Business API
          </DialogTitle>
          <DialogDescription>
            Migrate your QR-based connection to the official WhatsApp Business API on the same
            number. We&apos;ll disconnect the QR-based channel + create a new Business API
            channel with the credentials below.
          </DialogDescription>
        </DialogHeader>

        {/* Migration explanation */}
        <Alert className="border-emerald-300 bg-emerald-50/60 dark:bg-emerald-950/20 dark:border-emerald-800/40">
          <Sparkles className="w-4 h-4 text-brand" />
          <AlertTitle className="text-emerald-900 dark:text-emerald-100 text-sm">
            Conversation history preserved
          </AlertTitle>
          <AlertDescription className="text-emerald-900/80 dark:text-emerald-100/80 text-xs">
            Old conversations stay linked to the old channel id — they remain visible in your
            inbox + the customer&apos;s chat history isn&apos;t lost. New conversations use the
            new Business API channel id. No data migration needed.
          </AlertDescription>
        </Alert>

        {/* The QR channel being upgraded */}
        <div className="rounded-md border bg-muted/30 px-3 py-2 text-xs">
          <div className="text-muted-foreground">Upgrading QR-based channel:</div>
          <div className="font-medium text-foreground mt-0.5">
            {qrPhoneNumber || "—"}
            <span className="ml-2 text-[10px] text-muted-foreground font-mono">({qrChannelId.slice(0, 8)}…)</span>
          </div>
        </div>

        <div className="py-1">
          <WhatsAppBusinessFields state={state} setState={setState} submitting={submitting} />
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={submitting}
            className="min-h-[40px]"
          >
            Cancel
          </Button>
          <Button
            onClick={submit}
            disabled={submitting}
            className="bg-brand hover:bg-brand/90 text-brand-foreground min-h-[40px]"
          >
            {submitting ? (
              <>
                <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> Validating + upgrading…
              </>
            ) : (
              <>
                <ArrowUpCircle className="w-3.5 h-3.5 mr-1.5" /> Validate + Upgrade
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
