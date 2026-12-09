"use client"

// ─── P3 Phase 2+3: "Promote" sub-tab in the ASSET section ──────────────────────
//
// Phase 2 (shipped):
//   - 3-step wizard (Audience → Creative → Review).
//   - Free audiences only (followers / past_inquirers / combined).
//   - Plan-tier monthly send limits.
//
// Phase 3 (this file extends to):
//   - 5-step wizard (Objective → Audience → Creative → Schedule → Review+Pay).
//   - Paid "targeted" audience (all ASSET users in city + category).
//   - Prepaid wallet with Razorpay topup.
//   - Auto-scan moderation + trusted-tenant fast lane.
//   - Full analytics with conversion tracking.

import { useEffect, useState, useMemo, useCallback } from "react"
import {
  Bell, Plus, Users, MessageSquare, Send, Eye, EyeOff, Image as ImageIcon,
  Clock, CheckCircle2, XCircle, ArrowLeft, ArrowRight, Loader2, Sparkles,
  ExternalLink, Wallet, MapPin, Tag, TrendingUp, Calendar,
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { Progress } from "@/components/ui/progress"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog"
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import {
  RadioGroup, RadioGroupItem,
} from "@/components/ui/radio-group"
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table"
import { Skeleton } from "@/components/ui/skeleton"
import { api, type MeResponse } from "@/lib/api-client"
// Phase E7 gap-fix #5: read copilotPendingPrefill from the Zustand store
import { useAppStore } from "@/lib/store"
import { toast } from "sonner"
import { cn } from "@/lib/utils"

// ─── Types ────────────────────────────────────────────────────────────────────

interface AudiencesResponse {
  followers: number
  pastInquirers: number
  combined: number
  monthlySendLimit: number
  monthlySendsUsed: number
  monthlySendsRemaining: number
}

interface PromotionListItem {
  id: string
  title: string
  body: string
  audienceType: "followers" | "past_inquirers" | "combined" | "targeted"
  audienceSize: number
  status: "draft" | "pending_review" | "approved" | "sending" | "sent" | "failed" | "cancelled" | "rejected"
  reviewStatus?: string  // Phase 3 — auto_approved | pending_human | approved | rejected
  scheduledAt: string | null
  sentAt: string | null
  costPaise: number
  ctaType: string
  objective: string
  imageUrl: string | null
  createdAt: string
  stats: {
    sent: number
    delivered: number
    clicked: number
    clickRate: number
    failed: number
    capped: number
    optedOut: number
  }
}

interface PromotionDetail extends PromotionListItem {
  ctaUrl: string
  sends: Array<{ consumerId: string; status: string; errorMessage: string | null; sentAt: string }>
  clicks: Array<{ consumerId: string; ctaType: string; clickedAt: string }>
}

// Phase 3: extend AudienceType to include "targeted" (paid).
type AudienceType = "followers" | "past_inquirers" | "combined" | "targeted"
type CtaType = "visit_storefront" | "order_whatsapp" | "call_now" | "view_offer"
type Objective = "footfall" | "offer" | "listing_spotlight" | "event"

// Phase 3: wallet + audience-estimate response shapes.
interface WalletResponse {
  wallet: { balancePaise: number; balanceInr: string }
  txns: Array<{
    id: string; type: string; amountPaise: number; amountInr: string
    promotionId: string | null; razorpayOrderId: string | null; createdAt: string
  }>
}

interface AudienceEstimateResponse {
  audienceSize: number
  costEstimate: {
    perSendPaise: number; perSendInr: string
    subtotalPaise: number; subtotalInr: string
    platformFeePaise: number; platformFeeInr: string
    totalPaise: number; totalInr: string
  }
  walletBalancePaise: number
  walletBalanceInr: string
  additionalPaymentNeededPaise: number
  additionalPaymentNeededInr: string
}

interface TopupResponse {
  orderId: string
  purchaseId: string
  amountPaise: number
  currency: string
  razorpayKeyId: string
  mode: "live" | "dev"
  prefill: { name: string; email: string; contact: string }
  notes: { purpose: string; purchaseId: string; tenantId: string }
}

// ─── Main component ──────────────────────────────────────────────────────────

export function AssetPromoteView({ me }: { me: MeResponse }) {
  const [audiences, setAudiences] = useState<AudiencesResponse | null>(null)
  const [promotions, setPromotions] = useState<PromotionListItem[]>([])
  const [loading, setLoading] = useState(true)
  const [createOpen, setCreateOpen] = useState(false)
  const [detailPromotion, setDetailPromotion] = useState<PromotionDetail | null>(null)
  // Phase 3: wallet state.
  const [wallet, setWallet] = useState<WalletResponse | null>(null)
  const [topupOpen, setTopupOpen] = useState(false)
  // Phase E7 gap-fix #5 + #14: prefill from Copilot + row highlight
  const [copilotPrefill, setCopilotPrefill] = useState<any>(null)
  const [highlightPromoId, setHighlightPromoId] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const [audRes, promoRes, walletRes] = await Promise.all([
        api.get<AudiencesResponse>("/api/v1/asset/promotion/audiences"),
        api.get<{ promotions: PromotionListItem[]; total: number }>("/api/v1/asset/promotion?limit=20"),
        api.get<WalletResponse>("/api/v1/asset/promotion/wallet").catch(() => null),
      ])
      setAudiences(audRes)
      setPromotions(promoRes.promotions || [])
      if (walletRes) setWallet(walletRes)
    } catch (err: any) {
      console.error("[AssetPromoteView] refresh failed:", err?.message || err)
      toast.error("Failed to load promotions")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { refresh() }, [refresh])

  // Phase E7 gap-fix #5: read copilotPendingPrefill from the Zustand store
  // (set by the useCopilotRealtime hook when the Copilot emits a
  // frontend.navigate tool call with prefill values). When prefill is present,
  // open the CreatePromotionDialog + apply the prefill.
  useEffect(() => {
    try {
      const prefill = useAppStore.getState().copilotPendingPrefill
      if (prefill) {
        setCopilotPrefill(prefill)
        setCreateOpen(true)
        useAppStore.getState().clearCopilotPending()
      }
    } catch {
      // store not available — skip
    }
  }, [])

  return (
    <div className="space-y-4">
      {/* Header + audience summary */}
      <Card>
        <CardContent className="p-4">
          <div className="flex flex-col sm:flex-row sm:items-center gap-4 justify-between">
            <div className="flex items-start gap-3">
              <div className="flex items-center justify-center w-10 h-10 rounded-lg bg-brand text-brand-foreground shrink-0">
                <Bell className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-semibold">Promote your storefront</h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Send push notifications to your ASSET followers + past inquirers — free with your plan.
                </p>
              </div>
            </div>
            <Button onClick={() => setCreateOpen(true)} className="gap-2">
              <Plus className="w-4 h-4" /> Create promotion
            </Button>
          </div>

          {/* Audience summary card */}
          {audiences && (
            <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
              <SummaryStat
                icon={<Users className="w-4 h-4" />}
                label="Followers"
                value={audiences.followers}
              />
              <SummaryStat
                icon={<MessageSquare className="w-4 h-4" />}
                label="Past inquirers"
                value={audiences.pastInquirers}
              />
              <SummaryStat
                icon={<Users className="w-4 h-4" />}
                label="Combined"
                value={audiences.combined}
              />
              <div className="rounded-lg border border-border p-3">
                <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Clock className="w-3.5 h-3.5" /> Monthly sends
                </div>
                <div className="mt-1.5">
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-lg font-semibold">{audiences.monthlySendsUsed}</span>
                    <span className="text-xs text-muted-foreground">/ {audiences.monthlySendLimit}</span>
                  </div>
                  <Progress
                    value={audiences.monthlySendLimit > 0 ? (audiences.monthlySendsUsed / audiences.monthlySendLimit) * 100 : 0}
                    className="mt-1.5 h-1.5"
                  />
                  <div className="mt-1 text-xs text-muted-foreground">
                    {audiences.monthlySendsRemaining} remaining
                  </div>
                </div>
              </div>
            </div>
          )}
          {!audiences && loading && (
            <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[...Array(4)].map((_, i) => <Skeleton key={i} className="h-20" />)}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Promotions list */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Your promotions</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {loading ? (
            <div className="p-4 space-y-3">
              {[...Array(3)].map((_, i) => <Skeleton key={i} className="h-16" />)}
            </div>
          ) : promotions.length === 0 ? (
            <div className="p-8 text-center">
              <Bell className="w-10 h-10 text-muted-foreground/50 mx-auto mb-3" />
              <p className="text-sm text-muted-foreground">
                You haven't sent any promotions yet.
              </p>
              <Button
                onClick={() => setCreateOpen(true)}
                variant="outline"
                className="mt-4 gap-2"
              >
                <Plus className="w-4 h-4" /> Create your first promotion
              </Button>
            </div>
          ) : (
            <div className="divide-y">
              {promotions.map((p) => (
                <PromotionRow
                  key={p.id}
                  promotion={p}
                  onView={() => loadDetail(p.id, setDetailPromotion)}
                  onSend={async () => {
                    try {
                      await api.post(`/api/v1/asset/promotion/${p.id}/send`)
                      toast.success("Promotion sent")
                      refresh()
                    } catch (err: any) {
                      toast.error(err.message || "Failed to send")
                    }
                  }}
                  onCancel={async () => {
                    if (!confirm("Cancel this promotion? This cannot be undone.")) return
                    try {
                      await api.post(`/api/v1/asset/promotion/${p.id}/cancel`)
                      toast.success("Promotion cancelled")
                      refresh()
                    } catch (err: any) {
                      toast.error(err.message || "Failed to cancel")
                    }
                  }}
                />
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Phase 3: Wallet card */}
      {wallet && (
        <WalletCard
          wallet={wallet}
          onTopupClick={() => setTopupOpen(true)}
          onTopupComplete={async () => { await refresh() }}
        />
      )}

      {/* Create dialog */}
      <CreatePromotionDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        audiences={audiences}
        walletBalancePaise={wallet?.wallet.balancePaise || 0}
        prefill={copilotPrefill}
        onCreated={async (newPromoId) => {
          setCreateOpen(false)
          setCopilotPrefill(null)
          await refresh()
          loadDetail(newPromoId, setDetailPromotion)
          // Phase E7 gap-fix #14: highlight the new promotion row
          setHighlightPromoId(newPromoId)
          setTimeout(() => setHighlightPromoId(null), 5000)
        }}
      />

      {/* Phase 3: Wallet topup dialog */}
      <TopupDialog
        open={topupOpen}
        onOpenChange={setTopupOpen}
        onTopupComplete={async () => { setTopupOpen(false); await refresh() }}
        me={me}
      />

      {/* Detail dialog */}
      {detailPromotion && (
        <PromotionDetailDialog
          promotion={detailPromotion}
          onOpenChange={(o) => !o && setDetailPromotion(null)}
        />
      )}
    </div>
  )
}

async function loadDetail(id: string, setter: (p: PromotionDetail) => void) {
  try {
    const res = await api.get<{ promotion: PromotionDetail }>(`/api/v1/asset/promotion/${id}`)
    setter(res.promotion)
  } catch (err: any) {
    toast.error(err.message || "Failed to load promotion")
  }
}

// ─── Sub-components ──────────────────────────────────────────────────────────

function SummaryStat({ icon, label, value }: { icon: React.ReactNode; label: string; value: number }) {
  return (
    <div className="rounded-lg border border-border p-3">
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        {icon} {label}
      </div>
      <div className="mt-1.5 text-lg font-semibold">{value.toLocaleString("en-IN")}</div>
    </div>
  )
}

const STATUS_COLORS: Record<string, string> = {
  draft: "bg-gray-100 text-gray-700",
  pending_review: "bg-amber-100 text-amber-700",
  approved: "bg-blue-100 text-blue-700",
  sending: "bg-blue-100 text-blue-700",
  sent: "bg-green-100 text-green-700",
  failed: "bg-red-100 text-red-700",
  cancelled: "bg-gray-100 text-gray-700 line-through",
}

function PromotionRow({
  promotion,
  onView,
  onSend,
  onCancel,
}: {
  promotion: PromotionListItem
  onView: () => void
  onSend: () => void
  onCancel: () => void
}) {
  const canSend = promotion.status === "draft" || promotion.status === "approved"
  const canCancel = promotion.status === "draft" || promotion.status === "approved" || promotion.status === "scheduled" || promotion.status === "pending_review"

  const audienceLabel = promotion.audienceType === "followers" ? "Followers"
    : promotion.audienceType === "past_inquirers" ? "Past inquirers"
    : promotion.audienceType === "combined" ? "Combined"
    : "Targeted"

  return (
    <div className="p-4 flex flex-col sm:flex-row sm:items-center gap-3 hover:bg-muted/30">
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 mb-1">
          <span className={cn("text-xs px-2 py-0.5 rounded-full font-medium capitalize", STATUS_COLORS[promotion.status] || "bg-gray-100 text-gray-700")}>
            {promotion.status.replace(/_/g, " ")}
          </span>
          <span className="text-xs text-muted-foreground">
            {audienceLabel} · {promotion.audienceSize.toLocaleString("en-IN")} consumers
          </span>
        </div>
        <div className="font-medium truncate">{promotion.title}</div>
        <div className="text-xs text-muted-foreground truncate mt-0.5">{promotion.body}</div>
        <div className="flex items-center gap-3 text-xs text-muted-foreground mt-1.5">
          {promotion.sentAt ? (
            <span>Sent {new Date(promotion.sentAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</span>
          ) : promotion.scheduledAt ? (
            <span>Scheduled for {new Date(promotion.scheduledAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</span>
          ) : (
            <span>Created {new Date(promotion.createdAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</span>
          )}
          {promotion.status === "sent" && promotion.stats.sent > 0 && (
            <span>
              · Sent {promotion.stats.sent} · Clicked {promotion.stats.clicked} ({(promotion.stats.clickRate * 100).toFixed(1)}%)
            </span>
          )}
        </div>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <Button variant="outline" size="sm" onClick={onView}>View</Button>
        {canSend && promotion.status !== "sent" && (
          <Button size="sm" onClick={onSend} className="gap-1.5">
            <Send className="w-3.5 h-3.5" /> Send
          </Button>
        )}
        {canCancel && (
          <Button variant="ghost" size="sm" onClick={onCancel}>Cancel</Button>
        )}
      </div>
    </div>
  )
}

// ─── 3-step create wizard ────────────────────────────────────────────────────

const CTA_LABELS: Record<CtaType, string> = {
  visit_storefront: "Visit Storefront",
  order_whatsapp: "Order on WhatsApp",
  call_now: "Call Now",
  view_offer: "View Offer",
}

function CreatePromotionDialog({
  open,
  onOpenChange,
  audiences,
  walletBalancePaise,
  onCreated,
  prefill,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  audiences: AudiencesResponse | null
  walletBalancePaise: number
  onCreated: (promoId: string) => void
  prefill?: any
}) {
  // Phase 3: 5-step wizard (Objective → Audience → Creative → Schedule → Review+Pay).
  // Phase 2 had 3 steps (Audience → Creative → Review).
  const [step, setStep] = useState(1)
  const [objective, setObjective] = useState<Objective>("footfall")
  const [audienceType, setAudienceType] = useState<AudienceType>("followers")
  const [title, setTitle] = useState("")
  const [body, setBody] = useState("")
  const [imageUrl, setImageUrl] = useState<string | null>(null)
  const [ctaType, setCtaType] = useState<CtaType>("visit_storefront")
  // Phase 3: targeted audience filters.
  const [targetedCity, setTargetedCity] = useState<string>("")
  const [targetedCategories, setTargetedCategories] = useState<string[]>([])
  const [targetedRecencyDays, setTargetedRecencyDays] = useState<number>(30)
  const [excludeFollowers, setExcludeFollowers] = useState(false)
  const [excludeInquirers, setExcludeInquirers] = useState(false)
  const [excludeRecentClicks, setExcludeRecentClicks] = useState(false)
  // Phase 3: live audience estimate.
  const [estimate, setEstimate] = useState<AudienceEstimateResponse | null>(null)
  const [estimating, setEstimating] = useState(false)
  // Phase 3: schedule.
  const [scheduleMode, setScheduleMode] = useState<"now" | "later">("now")
  const [scheduledAt, setScheduledAt] = useState<string>("")
  const [sending, setSending] = useState(false)

  const isTargeted = audienceType === "targeted"

  // Reset state when dialog opens. Phase E7 gap-fix #5: apply prefill if provided.
  useEffect(() => {
    if (open) {
      setStep(1)
      setObjective(prefill?.objective || "footfall")
      setAudienceType(prefill?.audienceType || "followers")
      setTitle(prefill?.title || "")
      setBody(prefill?.body || "")
      setImageUrl(null)
      setCtaType(prefill?.ctaType || "visit_storefront")
      setTargetedCity(prefill?.city || "")
      setTargetedCategories(prefill?.categories || [])
      setTargetedRecencyDays(prefill?.recencyDays || 30)
      setExcludeFollowers(false)
      setExcludeInquirers(false)
      setExcludeRecentClicks(false)
      setEstimate(null)
      setScheduleMode("now")
      setScheduledAt("")
      // If prefill is present, jump to step 3 (Creative) so the user can review
      if (prefill && (prefill.title || prefill.objective || prefill.audienceType)) {
        setStep(3)
      }
    }
  }, [open, prefill])

  // Free audience size (Phase 2 logic).
  const freeAudienceSize = useMemo(() => {
    if (!audiences) return 0
    if (audienceType === "followers") return audiences.followers
    if (audienceType === "past_inquirers") return audiences.pastInquirers
    if (audienceType === "combined") return audiences.combined
    return 0
  }, [audiences, audienceType])

  // For targeted audience, use the live estimate.
  const audienceSize = isTargeted ? (estimate?.audienceSize || 0) : freeAudienceSize

  // Phase 3: live audience estimate when on the targeted path + filters change.
  // Debounced — only fires 500ms after the user stops changing filters.
  useEffect(() => {
    if (!open || !isTargeted) return
    setEstimating(true)
    const timer = setTimeout(async () => {
      try {
        const res = await api.post<AudienceEstimateResponse>("/api/v1/asset/promotion/audience-estimate", {
          city: targetedCity || undefined,
          categories: targetedCategories.length > 0 ? targetedCategories : undefined,
          recencyDays: targetedRecencyDays,
          excludeFollowers,
          excludeInquirers,
          excludeRecentClicks,
        })
        setEstimate(res)
      } catch (err: any) {
        console.error("[CreatePromotionDialog] estimate failed:", err?.message)
      } finally {
        setEstimating(false)
      }
    }, 500)
    return () => clearTimeout(timer)
  }, [open, isTargeted, targetedCity, targetedCategories, targetedRecencyDays, excludeFollowers, excludeInquirers, excludeRecentClicks])

  // Validation: paid promos require an image; free promos don't.
  const canSendNow = audienceSize > 0 && title.trim().length > 0 && body.trim().length > 0 && (!isTargeted || !!imageUrl)

  const handleCreate = async (sendNow: boolean) => {
    if (!canSendNow) return
    setSending(true)
    try {
      const payload: any = {
        title: title.trim(),
        body: body.trim(),
        imageUrl: imageUrl || undefined,
        ctaType,
        audienceType,
        objective,
      }
      if (isTargeted) {
        payload.audienceCriteria = {
          city: targetedCity || undefined,
          categories: targetedCategories.length > 0 ? targetedCategories : undefined,
          recencyDays: targetedRecencyDays,
          excludeFollowers,
          excludeInquirers,
          excludeRecentClicks,
        }
      }
      if (scheduleMode === "later" && scheduledAt) {
        payload.scheduledAt = new Date(scheduledAt).toISOString()
      }
      const res = await api.post<{ promotion: { id: string; status: string; reviewStatus?: string }; sendResult?: any }>("/api/v1/asset/promotion", payload)
      if (!sendNow) {
        toast.success("Promotion saved as draft")
      } else if (res.promotion.status === "pending_review") {
        toast.success("Promotion submitted for review. We'll send it once approved (usually within 2 hours).")
      } else if (res.promotion.status === "rejected") {
        toast.error("Promotion was rejected by content review.")
      } else if (res.sendResult?.error) {
        toast.error(`Saved, but send failed: ${res.sendResult.error}`)
      } else if (isTargeted) {
        toast.success(`Paid promotion sent to ${res.sendResult?.sent ?? audienceSize} consumers (₹${((estimate?.costEstimate.totalPaise || 0) / 100).toFixed(2)} charged).`)
      } else {
        toast.success(`Promotion sent to ${res.sendResult?.sent ?? audienceSize} consumers`)
      }
      onCreated(res.promotion.id)
    } catch (err: any) {
      toast.error(err.message || "Failed to create promotion")
    } finally {
      setSending(false)
    }
  }

  // Helper for step count display (5 steps in Phase 3).
  const TOTAL_STEPS = 5

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Create promotion</DialogTitle>
          <DialogDescription>
            Step {step} of {TOTAL_STEPS} — compose a notification to your ASSET audience.
          </DialogDescription>
        </DialogHeader>

        {/* Step indicator */}
        <div className="flex items-center gap-2">
          {[1, 2, 3, 4, 5].map((s) => (
            <div
              key={s}
              className={cn(
                "flex-1 h-1.5 rounded-full",
                s < step ? "bg-brand" : s === step ? "bg-brand" : "bg-muted",
              )}
            />
          ))}
        </div>

        {/* Step 1: Objective (Phase 3) */}
        {step === 1 && (
          <div className="space-y-4">
            <div>
              <Label className="text-sm font-medium">What do you want this promotion to achieve?</Label>
              <p className="text-xs text-muted-foreground mt-1">
                The objective is locked at launch — pick the one that matches your goal. You can't change it later (duplicate the promotion instead).
              </p>
            </div>
            <RadioGroup
              value={objective}
              onValueChange={(v) => setObjective(v as Objective)}
              className="space-y-2"
            >
              <ObjectiveRadio value="footfall" label="Footfall" description="Bring people to your ASSET storefront. Optimizes for storefront visits." icon={<TrendingUp className="w-4 h-4" />} />
              <ObjectiveRadio value="offer" label="Offer" description="Promote a discount or coupon. Optimizes for offer-redemption clicks." icon={<Tag className="w-4 h-4" />} />
              <ObjectiveRadio value="listing_spotlight" label="Listing spotlight" description="Feature a specific product. Optimizes for listing-detail opens." icon={<ImageIcon className="w-4 h-4" />} />
              <ObjectiveRadio value="event" label="Event" description="Invite to a sale, launch, or festival special. Optimizes for 'I'm interested' clicks." icon={<Calendar className="w-4 h-4" />} />
            </RadioGroup>
          </div>
        )}

        {/* Step 2: Audience (was Phase 2 Step 1 — extended with paid "targeted" option) */}
        {step === 2 && (
          <div className="space-y-4">
            <div>
              <Label className="text-sm font-medium">Who should see this notification?</Label>
              <p className="text-xs text-muted-foreground mt-1">
                Free audiences (your followers + past inquirers) or paid audiences (all ASSET users matching your filters).
              </p>
            </div>
            <RadioGroup
              value={audienceType}
              onValueChange={(v) => setAudienceType(v as AudienceType)}
              className="space-y-2"
            >
              <AudienceRadio
                value="followers"
                label="My followers"
                count={audiences?.followers || 0}
                description="Consumers who tapped Follow on your ASSET storefront + opted in to alerts."
              />
              <AudienceRadio
                value="past_inquirers"
                label="Past inquirers"
                count={audiences?.pastInquirers || 0}
                description="Consumers who submitted an inquiry on any of your listings in the last 90 days."
              />
              <AudienceRadio
                value="combined"
                label="Both combined"
                count={audiences?.combined || 0}
                description="All followers + all past inquirers (deduped)."
              />
              {/* Phase 3: paid "targeted" audience. */}
              <AudienceRadio
                value="targeted"
                label="Targeted audience (paid)"
                count={estimate?.audienceSize || 0}
                description="All ASSET users in a city, by category, by recency. Pay-per-send — see cost estimate below."
              />
            </RadioGroup>

            {/* Phase 3: targeted audience filters — show only when audienceType="targeted". */}
            {isTargeted && (
              <div className="rounded-lg border border-border p-3 space-y-3 bg-muted/20">
                <Label className="text-sm font-medium">Targeting filters</Label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="targetedCity" className="text-xs">City</Label>
                    <Input
                      id="targetedCity"
                      value={targetedCity}
                      onChange={(e) => setTargetedCity(e.target.value)}
                      placeholder="Mumbai (optional)"
                      className="mt-1"
                    />
                  </div>
                  <div>
                    <Label htmlFor="targetedRecency" className="text-xs">Active in last</Label>
                    <Select value={String(targetedRecencyDays)} onValueChange={(v) => setTargetedRecencyDays(parseInt(v, 10))}>
                      <SelectTrigger id="targetedRecency" className="mt-1 w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="7">7 days</SelectItem>
                        <SelectItem value="30">30 days</SelectItem>
                        <SelectItem value="90">90 days</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div>
                  <Label htmlFor="targetedCategories" className="text-xs">Categories (comma-separated)</Label>
                  <Input
                    id="targetedCategories"
                    value={targetedCategories.join(", ")}
                    onChange={(e) => setTargetedCategories(e.target.value.split(",").map((s) => s.trim()).filter(Boolean))}
                    placeholder="retail, restaurant, salon"
                    className="mt-1"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">Exclude</Label>
                  <div className="flex flex-col gap-1.5">
                    <label className="flex items-center gap-2 text-xs cursor-pointer">
                      <Checkbox checked={excludeFollowers} onCheckedChange={(v) => setExcludeFollowers(!!v)} />
                      Exclude my followers (don't re-target)
                    </label>
                    <label className="flex items-center gap-2 text-xs cursor-pointer">
                      <Checkbox checked={excludeInquirers} onCheckedChange={(v) => setExcludeInquirers(!!v)} />
                      Exclude past inquirers
                    </label>
                    <label className="flex items-center gap-2 text-xs cursor-pointer">
                      <Checkbox checked={excludeRecentClicks} onCheckedChange={(v) => setExcludeRecentClicks(!!v)} />
                      Exclude people who clicked my promos in the last 7 days
                    </label>
                  </div>
                </div>

                {/* Live audience size + cost estimate */}
                <div className="rounded-lg bg-blue-50 border border-blue-200 p-3 space-y-1.5 text-sm">
                  {estimating ? (
                    <div className="flex items-center gap-2 text-blue-700">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Estimating audience...
                    </div>
                  ) : estimate ? (
                    <>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Estimated reach</span>
                        <span className="font-medium">{estimate.audienceSize.toLocaleString("en-IN")} consumers</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Cost per send</span>
                        <span className="font-medium">{estimate.costEstimate.perSendInr}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Subtotal</span>
                        <span className="font-medium">{estimate.costEstimate.subtotalInr}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Platform fee</span>
                        <span className="font-medium">{estimate.costEstimate.platformFeeInr}</span>
                      </div>
                      <div className="flex justify-between border-t border-blue-200 pt-1.5">
                        <span className="text-muted-foreground font-medium">Total cost</span>
                        <span className="font-bold">{estimate.costEstimate.totalInr}</span>
                      </div>
                      <div className="flex justify-between text-xs text-muted-foreground mt-1">
                        <span>Wallet balance</span>
                        <span>{estimate.walletBalanceInr}</span>
                      </div>
                      {estimate.additionalPaymentNeededPaise > 0 ? (
                        <div className="text-xs text-amber-700 mt-1">
                          Additional topup needed: {estimate.additionalPaymentNeededInr}. Click "Top up wallet" below the wallet card.
                        </div>
                      ) : (
                        <div className="text-xs text-green-700 mt-1">
                          Wallet has enough balance for this promotion.
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="text-muted-foreground">Adjust filters to see the live estimate.</div>
                  )}
                </div>
              </div>
            )}

            {audienceSize === 0 && !isTargeted && (
              <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-sm text-amber-800">
                Your selected audience is empty. Ask customers to follow your storefront on the ASSET app, or wait for inquiries to come in.
              </div>
            )}
          </div>
        )}

        {/* Step 3: Creative (was Phase 2 Step 2) */}
        {step === 3 && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-3">
              <div>
                <Label htmlFor="title" className="text-sm">Title (≤ 50 chars)</Label>
                <Input
                  id="title"
                  value={title}
                  onChange={(e) => setTitle(e.target.value.slice(0, 50))}
                  placeholder="Diwali Sale at Sharma Kirana 🪔"
                  maxLength={50}
                />
                <div className="text-xs text-muted-foreground text-right mt-1">{title.length}/50</div>
              </div>
              <div>
                <Label htmlFor="body" className="text-sm">Body (≤ 150 chars)</Label>
                <Textarea
                  id="body"
                  value={body}
                  onChange={(e) => setBody(e.target.value.slice(0, 150))}
                  placeholder="Flat 20% off on all sweets & snacks. Limited stock. Visit our ASSET store."
                  maxLength={150}
                  rows={3}
                />
                <div className="text-xs text-muted-foreground text-right mt-1">{body.length}/150</div>
              </div>
              <div>
                <Label htmlFor="cta" className="text-sm">Call-to-action button</Label>
                <Select value={ctaType} onValueChange={(v) => setCtaType(v as CtaType)}>
                  <SelectTrigger id="cta" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(CTA_LABELS) as CtaType[]).map((k) => (
                      <SelectItem key={k} value={k}>{CTA_LABELS[k]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="image" className="text-sm">Poster image (optional)</Label>
                <ImageUpload
                  value={imageUrl}
                  onChange={setImageUrl}
                />
                <p className="text-xs text-muted-foreground mt-1">
                  Recommended: 1024×512, 2:1, ≤500 KB, JPG/PNG.
                </p>
              </div>
            </div>

            {/* Live phone-mockup preview */}
            <div>
              <Label className="text-sm">Preview</Label>
              <PhonePreview
                title={title || "Your title here"}
                body={body || "Your message body will appear here."}
                imageUrl={imageUrl}
                ctaLabel={CTA_LABELS[ctaType]}
              />
            </div>
          </div>
        )}

        {/* Step 4: Schedule (Phase 3 — new) */}
        {step === 4 && (
          <div className="space-y-4">
            <div>
              <Label className="text-sm font-medium">When should we send this?</Label>
              <p className="text-xs text-muted-foreground mt-1">
                We don't send promotions between 10 PM and 8 AM (consumer local time). Scheduled promotions during quiet hours will be sent at 9 AM.
              </p>
            </div>
            <RadioGroup
              value={scheduleMode}
              onValueChange={(v) => setScheduleMode(v as "now" | "later")}
              className="space-y-2"
            >
              <label className={cn("flex items-center gap-3 p-3 rounded-lg border border-border cursor-pointer hover:bg-muted/30", scheduleMode === "now" && "border-brand bg-brand/5")}>
                <RadioGroupItem value="now" id="sched-now" />
                <div>
                  <div className="font-medium text-sm">Send now</div>
                  <p className="text-xs text-muted-foreground mt-0.5">Sends within 1-2 minutes (after auto-scan moderation for paid promos).</p>
                </div>
              </label>
              <label className={cn("flex items-center gap-3 p-3 rounded-lg border border-border cursor-pointer hover:bg-muted/30", scheduleMode === "later" && "border-brand bg-brand/5")}>
                <RadioGroupItem value="later" id="sched-later" />
                <div className="flex-1">
                  <div className="font-medium text-sm">Schedule for later</div>
                  <p className="text-xs text-muted-foreground mt-0.5">Pick a date + time (IST).</p>
                  {scheduleMode === "later" && (
                    <Input
                      type="datetime-local"
                      value={scheduledAt}
                      onChange={(e) => setScheduledAt(e.target.value)}
                      className="mt-2 max-w-xs"
                    />
                  )}
                </div>
              </label>
            </RadioGroup>
          </div>
        )}

        {/* Step 5: Review + Pay (was Phase 2 Step 3 — extended with paid cost breakdown) */}
        {step === 5 && (
          <div className="space-y-4">
            <div>
              <Label className="text-sm font-medium">Final preview</Label>
              <PhonePreview
                title={title}
                body={body}
                imageUrl={imageUrl}
                ctaLabel={CTA_LABELS[ctaType]}
                className="mt-2"
              />
            </div>
            <div className="rounded-lg border border-border p-3 space-y-1.5 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Audience</span>
                <span className="font-medium">
                  {audienceType === "followers" ? "My followers" : audienceType === "past_inquirers" ? "Past inquirers" : audienceType === "combined" ? "Both combined" : "Targeted (paid)"} · {audienceSize.toLocaleString("en-IN")}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Objective</span>
                <span className="font-medium capitalize">{objective.replace(/_/g, " ")}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">CTA</span>
                <span className="font-medium">{CTA_LABELS[ctaType]}</span>
              </div>
              {scheduleMode === "later" && scheduledAt && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Scheduled for</span>
                  <span className="font-medium">{new Date(scheduledAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</span>
                </div>
              )}
              {isTargeted && estimate ? (
                <>
                  <div className="flex justify-between border-t border-border pt-1.5 mt-1.5">
                    <span className="text-muted-foreground">Cost per send</span>
                    <span className="font-medium">{estimate.costEstimate.perSendInr}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Subtotal</span>
                    <span className="font-medium">{estimate.costEstimate.subtotalInr}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Platform fee</span>
                    <span className="font-medium">{estimate.costEstimate.platformFeeInr}</span>
                  </div>
                  <div className="flex justify-between border-t border-border pt-1.5">
                    <span className="text-muted-foreground font-medium">Total cost</span>
                    <span className="font-bold">{estimate.costEstimate.totalInr}</span>
                  </div>
                  <div className="flex justify-between text-xs text-muted-foreground">
                    <span>Wallet balance</span>
                    <span>{estimate.walletBalanceInr}</span>
                  </div>
                </>
              ) : (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Cost</span>
                  <span className="font-medium text-green-700">Free</span>
                </div>
              )}
            </div>
            <div className="rounded-lg bg-blue-50 border border-blue-200 p-3 text-xs text-blue-800">
              <Sparkles className="w-4 h-4 inline mr-1" />
              We respect each consumer's opt-in preferences + frequency caps (max 3/day/consumer, 10/week). Some sends may be silently skipped if a consumer is over their cap or hasn't opted in to promos.
              {isTargeted && " Paid promotions go through auto-scan moderation; large audiences or new tenants go to human review."}
            </div>
          </div>
        )}

        <DialogFooter className="flex items-center justify-between">
          <div>
            {step > 1 && (
              <Button variant="ghost" onClick={() => setStep(step - 1)} className="gap-1.5">
                <ArrowLeft className="w-4 h-4" /> Back
              </Button>
            )}
          </div>
          <div className="flex items-center gap-2">
            {step < TOTAL_STEPS && (
              <Button
                onClick={() => setStep(step + 1)}
                disabled={
                  (step === 2 && audienceSize === 0) ||
                  (step === 3 && !canSendNow)
                }
                className="gap-1.5"
              >
                Next <ArrowRight className="w-4 h-4" />
              </Button>
            )}
            {step === TOTAL_STEPS && (
              <>
                <Button
                  variant="outline"
                  onClick={() => handleCreate(false)}
                  disabled={sending}
                >
                  Save as draft
                </Button>
                <Button
                  onClick={() => handleCreate(true)}
                  disabled={!canSendNow || sending}
                  className="gap-1.5"
                >
                  {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                  {isTargeted && estimate ? `Pay ${estimate.costEstimate.totalInr} & send` : scheduleMode === "later" ? "Schedule" : "Send now"}
                </Button>
              </>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function AudienceRadio({
  value,
  label,
  count,
  description,
}: {
  value: string
  label: string
  count: number
  description: string
}) {
  return (
    <Label
      htmlFor={`aud-${value}`}
      className={cn(
        "flex items-start gap-3 p-3 rounded-lg border border-border cursor-pointer hover:bg-muted/30",
        "has-[:checked]:border-brand has-[:checked]:bg-brand/5",
      )}
    >
      <RadioGroupItem value={value} id={`aud-${value}`} className="mt-1" />
      <div className="flex-1 min-w-0">
        <div className="flex items-center justify-between">
          <span className="font-medium text-sm">{label}</span>
          <Badge variant="secondary" className="text-xs">{count.toLocaleString("en-IN")}</Badge>
        </div>
        <p className="text-xs text-muted-foreground mt-1">{description}</p>
      </div>
    </Label>
  )
}

function PhonePreview({
  title, body, imageUrl, ctaLabel, className,
}: {
  title: string; body: string; imageUrl: string | null; ctaLabel: string; className?: string
}) {
  return (
    <div className={cn("mx-auto w-[280px] rounded-3xl bg-gradient-to-br from-gray-800 to-gray-900 p-3 shadow-xl", className)}>
      {/* Phone notch */}
      <div className="flex justify-center mb-3">
        <div className="w-20 h-1.5 bg-gray-700 rounded-full" />
      </div>
      {/* Lock screen notification card */}
      <div className="rounded-2xl bg-white/95 backdrop-blur p-3 shadow-lg">
        <div className="flex items-start gap-2.5">
          {imageUrl ? (
            <img src={imageUrl} alt="" className="w-10 h-10 rounded-lg object-cover shrink-0" />
          ) : (
            <div className="w-10 h-10 rounded-lg bg-brand/10 flex items-center justify-center shrink-0">
              <Bell className="w-5 h-5 text-brand" />
            </div>
          )}
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between">
              <div className="text-xs font-semibold text-gray-900">MindStack ASSET</div>
              <div className="text-[10px] text-gray-400">now</div>
            </div>
            <div className="text-sm font-semibold text-gray-900 leading-snug mt-0.5 line-clamp-2">{title}</div>
            <div className="text-xs text-gray-600 leading-snug mt-0.5 line-clamp-3">{body}</div>
            {imageUrl && (
              <img src={imageUrl} alt="" className="w-full h-20 object-cover rounded-lg mt-2" />
            )}
            <div className="mt-2 flex items-center justify-end">
              <span className="text-xs font-medium text-blue-600 bg-blue-50 px-2 py-1 rounded-full">{ctaLabel}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function ImageUpload({ value, onChange }: { value: string | null; onChange: (v: string | null) => void }) {
  const [uploading, setUploading] = useState(false)

  const handleFile = async (file: File) => {
    setUploading(true)
    try {
      const formData = new FormData()
      formData.append("file", file)
      const res = await api.upload<{ url: string }>("/api/v1/asset/upload-image", formData)
      onChange(res.url)
      toast.success("Image uploaded")
    } catch (err: any) {
      toast.error(err.message || "Image upload failed")
    } finally {
      setUploading(false)
    }
  }

  return (
    <div className="flex items-center gap-3">
      <input
        type="file"
        accept="image/png,image/jpeg"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) handleFile(f) }}
        className="hidden"
        id="promo-image-upload"
      />
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => document.getElementById("promo-image-upload")?.click()}
        disabled={uploading}
        className="gap-2"
      >
        {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <ImageIcon className="w-4 h-4" />}
        {value ? "Change" : "Upload"}
      </Button>
      {value && (
        <img src={value} alt="" className="w-12 h-12 rounded object-cover" />
      )}
      {value && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => onChange(null)}
          className="text-xs"
        >
          Remove
        </Button>
      )}
    </div>
  )
}

// ─── Detail dialog ──────────────────────────────────────────────────────────

function PromotionDetailDialog({
  promotion,
  onOpenChange,
}: {
  promotion: PromotionDetail
  onOpenChange: (o: boolean) => void
}) {
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-base">{promotion.title}</DialogTitle>
          <DialogDescription>
            Sent to {promotion.audienceSize.toLocaleString("en-IN")} consumers · {promotion.audienceType.replace(/_/g, " ")}
          </DialogDescription>
        </DialogHeader>

        {/* Preview */}
        <PhonePreview
          title={promotion.title}
          body={promotion.body}
          imageUrl={promotion.imageUrl}
          ctaLabel={CTA_LABELS[promotion.ctaType as CtaType] || promotion.ctaType}
        />

        {/* Stats */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <StatBox label="Sent" value={promotion.stats.sent} icon={<Send className="w-4 h-4" />} />
          <StatBox label="Clicked" value={promotion.stats.clicked} icon={<Eye className="w-4 h-4" />} />
          <StatBox label="Capped" value={promotion.stats.capped} icon={<Clock className="w-4 h-4" />} />
          <StatBox label="Opted out" value={promotion.stats.optedOut} icon={<EyeOff className="w-4 h-4" />} />
        </div>

        <div className="rounded-lg border border-border p-3 text-sm space-y-1.5">
          <div className="flex justify-between">
            <span className="text-muted-foreground">Status</span>
            <span className="font-medium capitalize">{promotion.status.replace(/_/g, " ")}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">CTA</span>
            <span className="font-medium">{CTA_LABELS[promotion.ctaType as CtaType] || promotion.ctaType}</span>
          </div>
          <div className="flex justify-between items-center">
            <span className="text-muted-foreground">Deep link</span>
            <a href={promotion.ctaUrl} target="_blank" rel="noopener noreferrer" className="font-medium text-blue-600 hover:underline inline-flex items-center gap-1 text-xs">
              Open <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>

        {/* Per-consumer send log (paginated client-side) */}
        <div>
          <Label className="text-sm font-medium">Per-consumer send log</Label>
          <p className="text-xs text-muted-foreground mb-2">
            Consumer IDs are hashed (privacy-safe) — the same consumer appears with the same hash across your promotions.
          </p>
          <div className="rounded-lg border border-border overflow-hidden max-h-80 overflow-y-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-xs">Consumer</TableHead>
                  <TableHead className="text-xs">Status</TableHead>
                  <TableHead className="text-xs">Sent at</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {promotion.sends.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={3} className="text-center text-muted-foreground text-sm py-8">
                      No sends logged yet.
                    </TableCell>
                  </TableRow>
                ) : (
                  promotion.sends.slice(0, 50).map((s, i) => (
                    <TableRow key={i}>
                      <TableCell className="text-xs font-mono">{s.consumerId}</TableCell>
                      <TableCell>
                        <Badge variant="secondary" className={cn("text-xs", STATUS_COLORS[s.status])}>
                          {s.status.replace(/_/g, " ")}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {new Date(s.sentAt).toLocaleString("en-IN", { dateStyle: "short", timeStyle: "short" })}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function StatBox({ label, value, icon }: { label: string; value: number; icon: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-border p-3">
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        {icon} {label}
      </div>
      <div className="mt-1 text-xl font-semibold">{value.toLocaleString("en-IN")}</div>
    </div>
  )
}

// ─── Phase 3: ObjectiveRadio — radio card for the objective step ───────────────

function ObjectiveRadio({
  value, label, description, icon,
}: {
  value: string; label: string; description: string; icon: React.ReactNode
}) {
  return (
    <Label
      htmlFor={`obj-${value}`}
      className={cn(
        "flex items-start gap-3 p-3 rounded-lg border border-border cursor-pointer hover:bg-muted/30",
        "has-[:checked]:border-brand has-[:checked]:bg-brand/5",
      )}
    >
      <RadioGroupItem value={value} id={`obj-${value}`} className="mt-1" />
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          {icon}
          <span className="font-medium text-sm">{label}</span>
        </div>
        <p className="text-xs text-muted-foreground mt-1">{description}</p>
      </div>
    </Label>
  )
}

// ─── Phase 3: WalletCard — shows the balance + recent txns + topup button ─────

function WalletCard({
  wallet, onTopupClick, onTopupComplete,
}: {
  wallet: WalletResponse
  onTopupClick: () => void
  onTopupComplete: () => Promise<void>
}) {
  return (
    <Card>
      <CardContent className="p-4">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 justify-between">
          <div className="flex items-center gap-3">
            <div className="flex items-center justify-center w-10 h-10 rounded-lg bg-amber-100 text-amber-700 shrink-0">
              <Wallet className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-semibold">Promotion wallet</h3>
              <p className="text-lg font-bold">{wallet.wallet.balanceInr}</p>
            </div>
          </div>
          <Button onClick={onTopupClick} variant="outline" className="gap-2">
            <Plus className="w-4 h-4" /> Top up
          </Button>
        </div>

        {wallet.txns.length > 0 && (
          <div className="mt-4">
            <Label className="text-xs text-muted-foreground">Recent transactions</Label>
            <div className="mt-1.5 space-y-1 max-h-32 overflow-y-auto">
              {wallet.txns.slice(0, 10).map((t) => (
                <div key={t.id} className="flex items-center justify-between text-xs py-1 border-b border-border/50 last:border-0">
                  <span className="capitalize">{t.type.replace(/_/g, " ")}</span>
                  <span className={cn("font-medium", t.amountPaise > 0 ? "text-green-700" : "text-red-700")}>
                    {t.amountPaise > 0 ? "+" : ""}{t.amountInr}
                  </span>
                  <span className="text-muted-foreground">{new Date(t.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

// ─── Phase 3: TopupDialog — Razorpay checkout for wallet topup ────────────────

function TopupDialog({
  open, onOpenChange, onTopupComplete, me,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  onTopupComplete: () => Promise<void>
  me: MeResponse
}) {
  const [amountPaise, setAmountPaise] = useState<number>(50000)  // default ₹500
  const [submitting, setSubmitting] = useState(false)
  const [customAmount, setCustomAmount] = useState<string>("")

  // Load Razorpay checkout SDK on mount.
  useEffect(() => {
    if (typeof window === "undefined") return
    const w = window as { Razorpay?: unknown }
    if (w.Razorpay) return
    const script = document.createElement("script")
    script.src = "https://checkout.razorpay.com/v1/checkout.js"
    script.async = true
    document.body.appendChild(script)
  }, [])

  const presets = [50000, 100000, 500000]  // ₹500, ₹1000, ₹5000

  const submit = async () => {
    const finalAmount = customAmount ? Math.round(parseFloat(customAmount) * 100) : amountPaise
    if (!finalAmount || finalAmount < 50000) {
      toast.error("Minimum topup is ₹500")
      return
    }
    if (finalAmount > 10000000) {
      toast.error("Maximum topup is ₹1,00,000")
      return
    }
    setSubmitting(true)
    try {
      // 1. Create the Razorpay order.
      const topupRes = await api.post<TopupResponse>("/api/v1/asset/promotion/wallet/topup", {
        amountPaise: finalAmount,
      })

      // 2. Dev mode — skip Razorpay checkout modal + verify with a fake signature.
      if (topupRes.mode === "dev") {
        const fakePaymentId = `pay_dev_${Math.random().toString(36).slice(2, 14)}`
        await verifyAndClose(fakePaymentId, topupRes.orderId, "dev_signature")
        return
      }

      // 3. Live mode — open the Razorpay checkout modal.
      const w = window as { Razorpay?: any }
      if (!w.Razorpay) {
        toast.error("Razorpay checkout not loaded. Please refresh + try again.")
        setSubmitting(false)
        return
      }
      const rzp = new w.Razorpay({
        key: topupRes.razorpayKeyId,
        amount: topupRes.amountPaise,
        currency: topupRes.currency,
        name: "MindStack AI",
        description: "ASSET Promotion Wallet Topup",
        order_id: topupRes.orderId,
        prefill: topupRes.prefill,
        notes: topupRes.notes,
        theme: { color: "#145A32" },
        handler: async (response: any) => {
          await verifyAndClose(
            response.razorpay_payment_id,
            response.razorpay_order_id || topupRes.orderId,
            response.razorpay_signature,
          )
        },
        modal: {
          ondismiss: () => {
            toast.info("Topup cancelled")
            setSubmitting(false)
          },
        },
      })
      rzp.on("payment.failed", () => {
        toast.error("Payment failed")
        setSubmitting(false)
      })
      rzp.open()
    } catch (err: any) {
      toast.error(err.message || "Failed to start topup")
      setSubmitting(false)
    }
  }

  const verifyAndClose = async (paymentId: string, orderId: string, signature: string) => {
    try {
      const res = await api.post<{ success: boolean; newBalancePaise: number }>("/api/v1/asset/promotion/wallet/topup/verify", {
        razorpayPaymentId: paymentId,
        razorpayOrderId: orderId,
        razorpaySignature: signature,
      })
      if (res.success) {
        toast.success(`Wallet topped up! New balance: ₹${(res.newBalancePaise / 100).toFixed(2)}`)
        await onTopupComplete()
      } else {
        toast.error("Payment verification failed")
      }
    } catch (err: any) {
      toast.error(err.message || "Payment verification failed")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Top up your promotion wallet</DialogTitle>
          <DialogDescription>
            Pay via Razorpay (UPI / card / netbanking). The balance is used to pay for paid ASSET promotions.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div>
            <Label className="text-sm">Quick amounts</Label>
            <div className="grid grid-cols-3 gap-2 mt-1.5">
              {presets.map((p) => (
                <Button
                  key={p}
                  variant={customAmount === "" && amountPaise === p ? "default" : "outline"}
                  onClick={() => { setAmountPaise(p); setCustomAmount("") }}
                  className="text-sm"
                >
                  ₹{p / 100}
                </Button>
              ))}
            </div>
          </div>
          <div>
            <Label htmlFor="customAmount" className="text-sm">Or enter a custom amount (₹)</Label>
            <Input
              id="customAmount"
              type="number"
              min={500}
              max={100000}
              value={customAmount}
              onChange={(e) => setCustomAmount(e.target.value)}
              placeholder="e.g. 750"
              className="mt-1.5"
            />
            <p className="text-xs text-muted-foreground mt-1">Min ₹500, max ₹1,00,000.</p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={submit} disabled={submitting} className="gap-2">
            {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wallet className="w-4 h-4" />}
            Pay ₹{(customAmount ? parseFloat(customAmount) : amountPaise / 100).toFixed(0)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
