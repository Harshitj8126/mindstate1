"use client"

// ─── P3 Phase 2: "Promote" sub-tab in the ASSET section ───────────────────────
//
// Lets the business compose a notification, pick from 2 free audiences (my
// followers, past inquirers, or both combined), and send it for free (with
// plan-tier send limits).
//
// Phase 2 scope:
//   - 3-step creation wizard (Audience → Creative → Review + Send).
//   - Free audiences only (followers / past_inquirers / combined).
//   - Plan-tier monthly send limits enforced (Starter: 100, Growth: 500,
//     Professional: 2000, Business: 5000).
//   - Send pipeline: audience → cap check → FCM batch send → per-consumer log.
//   - Basic analytics: sent, delivered, clicked, click rate.
//   - Promotion detail view with per-consumer send log (hashed IDs).
//
// Phase 3 will extend the wizard to 5 steps (Objective + Audience +
// Creative + Schedule + Review) + add paid audiences + wallet + Razorpay.

import { useEffect, useState, useMemo, useCallback } from "react"
import {
  Bell, Plus, Users, MessageSquare, Send, Eye, EyeOff, Image as ImageIcon,
  Clock, CheckCircle2, XCircle, ArrowLeft, ArrowRight, Loader2, Sparkles,
  ExternalLink,
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { Progress } from "@/components/ui/progress"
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
  status: "draft" | "pending_review" | "approved" | "sending" | "sent" | "failed" | "cancelled"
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

type AudienceType = "followers" | "past_inquirers" | "combined"
type CtaType = "visit_storefront" | "order_whatsapp" | "call_now" | "view_offer"

// ─── Main component ──────────────────────────────────────────────────────────

export function AssetPromoteView({ me }: { me: MeResponse }) {
  const [audiences, setAudiences] = useState<AudiencesResponse | null>(null)
  const [promotions, setPromotions] = useState<PromotionListItem[]>([])
  const [loading, setLoading] = useState(true)
  const [createOpen, setCreateOpen] = useState(false)
  const [detailPromotion, setDetailPromotion] = useState<PromotionDetail | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const [audRes, promoRes] = await Promise.all([
        api.get<AudiencesResponse>("/api/v1/asset/promotion/audiences"),
        api.get<{ promotions: PromotionListItem[]; total: number }>("/api/v1/asset/promotion?limit=20"),
      ])
      setAudiences(audRes)
      setPromotions(promoRes.promotions || [])
    } catch (err: any) {
      console.error("[AssetPromoteView] refresh failed:", err?.message || err)
      toast.error("Failed to load promotions")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { refresh() }, [refresh])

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

      {/* Create dialog */}
      <CreatePromotionDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        audiences={audiences}
        onCreated={async (newPromoId) => {
          setCreateOpen(false)
          await refresh()
          loadDetail(newPromoId, setDetailPromotion)
        }}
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
  onCreated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  audiences: AudiencesResponse | null
  onCreated: (promoId: string) => void
}) {
  const [step, setStep] = useState(1)
  const [audienceType, setAudienceType] = useState<AudienceType>("followers")
  const [title, setTitle] = useState("")
  const [body, setBody] = useState("")
  const [imageUrl, setImageUrl] = useState<string | null>(null)
  const [ctaType, setCtaType] = useState<CtaType>("visit_storefront")
  const [sending, setSending] = useState(false)

  // Reset state when dialog opens.
  useEffect(() => {
    if (open) {
      setStep(1)
      setAudienceType("followers")
      setTitle("")
      setBody("")
      setImageUrl(null)
      setCtaType("visit_storefront")
    }
  }, [open])

  const audienceSize = useMemo(() => {
    if (!audiences) return 0
    if (audienceType === "followers") return audiences.followers
    if (audienceType === "past_inquirers") return audiences.pastInquirers
    return audiences.combined
  }, [audiences, audienceType])

  const canSendNow = audienceSize > 0 && title.trim().length > 0 && body.trim().length > 0

  const handleCreate = async (sendNow: boolean) => {
    if (!canSendNow) return
    setSending(true)
    try {
      const res = await api.post<{ promotion: { id: string }; sendResult?: any }>("/api/v1/asset/promotion", {
        title: title.trim(),
        body: body.trim(),
        imageUrl: imageUrl || undefined,
        ctaType,
        audienceType,
      })
      if (!sendNow) {
        toast.success("Promotion saved as draft")
      } else if (res.sendResult?.error) {
        toast.error(`Saved, but send failed: ${res.sendResult.error}`)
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

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Create promotion</DialogTitle>
          <DialogDescription>
            Step {step} of 3 — compose a notification to your ASSET audience.
          </DialogDescription>
        </DialogHeader>

        {/* Step indicator */}
        <div className="flex items-center gap-2">
          {[1, 2, 3].map((s) => (
            <div
              key={s}
              className={cn(
                "flex-1 h-1.5 rounded-full",
                s < step ? "bg-brand" : s === step ? "bg-brand" : "bg-muted",
              )}
            />
          ))}
        </div>

        {/* Step 1: Audience */}
        {step === 1 && (
          <div className="space-y-4">
            <div>
              <Label className="text-sm font-medium">Who should see this notification?</Label>
              <p className="text-xs text-muted-foreground mt-1">
                Free audiences — paid audiences (all ASSET users in your city) are coming in Phase 3.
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
            </RadioGroup>
            {audienceSize === 0 && (
              <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-sm text-amber-800">
                Your selected audience is empty. Ask customers to follow your storefront on the ASSET app, or wait for inquiries to come in.
              </div>
            )}
          </div>
        )}

        {/* Step 2: Creative */}
        {step === 2 && (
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

        {/* Step 3: Review + Send */}
        {step === 3 && (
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
                  {audienceType === "followers" ? "My followers" : audienceType === "past_inquirers" ? "Past inquirers" : "Both combined"} · {audienceSize.toLocaleString("en-IN")}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">CTA</span>
                <span className="font-medium">{CTA_LABELS[ctaType]}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Cost</span>
                <span className="font-medium text-green-700">Free</span>
              </div>
            </div>
            <div className="rounded-lg bg-blue-50 border border-blue-200 p-3 text-xs text-blue-800">
              <Sparkles className="w-4 h-4 inline mr-1" />
              We respect each consumer's opt-in preferences + frequency caps. Some sends may be silently skipped if a consumer is over their cap or hasn't opted in to promos.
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
            {step < 3 && (
              <Button
                onClick={() => setStep(step + 1)}
                disabled={(step === 1 && audienceSize === 0) || (step === 2 && !canSendNow)}
                className="gap-1.5"
              >
                Next <ArrowRight className="w-4 h-4" />
              </Button>
            )}
            {step === 3 && (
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
                  Send now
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
