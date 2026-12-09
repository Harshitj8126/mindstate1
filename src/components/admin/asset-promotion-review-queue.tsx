"use client"

// ─── P3 Phase 3: Admin review queue for ASSET promotions ─────────────────────
//
// Shows pending_review promotions + lets the owner approve or reject them.
// Embedded in the existing admin dashboard (admin-tab.tsx) — can also be
// rendered standalone if needed.
//
// Flow:
//   1. On mount, fetches GET /api/v1/admin/asset-promotion/review-queue.
//   2. Lists pending promotions (oldest first).
//   3. "Approve" → POST /:id/approve → triggers send + refresh.
//   4. "Reject" → opens a reason dialog → POST /:id/reject → refunds wallet + refresh.

import { useEffect, useState, useCallback } from "react"
import { Check, X, Loader2, RefreshCw, AlertCircle } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog"
import { api } from "@/lib/api-client"
import { toast } from "sonner"

interface PendingPromotion {
  id: string
  tenantName: string
  title: string
  body: string
  audienceSize: number
  costPaise: number
  reviewReason: string | null
  createdAt: string
  audienceType: string
  ctaType: string
  imageUrl: string | null
}

export function AssetPromotionReviewQueue() {
  const [promotions, setPromotions] = useState<PendingPromotion[]>([])
  const [loading, setLoading] = useState(true)
  const [rejecting, setRejecting] = useState<PendingPromotion | null>(null)
  const [rejectReason, setRejectReason] = useState("")
  const [submitting, setSubmitting] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const res = await api.get<{ promotions: PendingPromotion[]; total: number }>(
        "/api/v1/admin/asset-promotion/review-queue"
      )
      setPromotions(res.promotions || [])
    } catch (err: any) {
      console.error("[ReviewQueue] refresh failed:", err?.message || err)
      toast.error("Failed to load review queue")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { refresh() }, [refresh])

  const handleApprove = async (id: string) => {
    setSubmitting(id)
    try {
      await api.post(`/api/v1/admin/asset-promotion/${id}/approve`)
      toast.success("Promotion approved + sent")
      await refresh()
    } catch (err: any) {
      toast.error(err.message || "Failed to approve")
    } finally {
      setSubmitting(null)
    }
  }

  const handleReject = async () => {
    if (!rejecting || !rejectReason.trim()) return
    setSubmitting(rejecting.id)
    try {
      await api.post(`/api/v1/admin/asset-promotion/${rejecting.id}/reject`, {
        reason: rejectReason.trim(),
      })
      toast.success("Promotion rejected + wallet refunded")
      setRejecting(null)
      setRejectReason("")
      await refresh()
    } catch (err: any) {
      toast.error(err.message || "Failed to reject")
    } finally {
      setSubmitting(null)
    }
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between">
          <CardTitle className="text-base flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-amber-500" />
            ASSET Promotion Review Queue
            {promotions.length > 0 && (
              <Badge variant="secondary" className="ml-1">{promotions.length} pending</Badge>
            )}
          </CardTitle>
          <Button variant="ghost" size="sm" onClick={refresh} disabled={loading}>
            <RefreshCw className={cn("w-4 h-4", loading && "animate-spin")} />
          </Button>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        {loading ? (
          <div className="p-8 text-center text-muted-foreground text-sm">
            <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2" />
            Loading review queue...
          </div>
        ) : promotions.length === 0 ? (
          <div className="p-8 text-center text-muted-foreground text-sm">
            <Check className="w-8 h-8 text-green-500 mx-auto mb-2" />
            No promotions pending review. All clear!
          </div>
        ) : (
          <div className="divide-y">
            {promotions.map((p) => (
              <div key={p.id} className="p-4 space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <Badge variant="outline" className="text-xs">{p.tenantName}</Badge>
                      <Badge variant="secondary" className="text-xs">
                        {p.audienceSize.toLocaleString("en-IN")} consumers
                      </Badge>
                      {p.costPaise > 0 && (
                        <Badge variant="outline" className="text-xs">
                          ₹{(p.costPaise / 100).toFixed(2)}
                        </Badge>
                      )}
                    </div>
                    <div className="font-medium truncate">{p.title}</div>
                    <div className="text-xs text-muted-foreground line-clamp-2 mt-0.5">{p.body}</div>
                    {p.imageUrl && (
                      <img src={p.imageUrl} alt="" className="w-20 h-10 object-cover rounded mt-2" />
                    )}
                    {p.reviewReason && (
                      <div className="text-xs text-amber-700 mt-1">
                        Flagged: {p.reviewReason}
                      </div>
                    )}
                  </div>
                  <div className="flex flex-col gap-2 shrink-0">
                    <Button
                      size="sm"
                      onClick={() => handleApprove(p.id)}
                      disabled={submitting === p.id}
                      className="gap-1.5"
                    >
                      {submitting === p.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                      Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => { setRejecting(p); setRejectReason("") }}
                      disabled={submitting === p.id}
                      className="gap-1.5"
                    >
                      <X className="w-3.5 h-3.5" /> Reject
                    </Button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>

      {/* Reject dialog */}
      <Dialog open={!!rejecting} onOpenChange={(o) => !o && setRejecting(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Reject promotion</DialogTitle>
            <DialogDescription>
              The business will get a full refund to their wallet. Please provide a reason.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label className="text-sm">Promotion</Label>
              <div className="text-sm font-medium mt-1">{rejecting?.title}</div>
              <div className="text-xs text-muted-foreground mt-0.5">{rejecting?.body}</div>
            </div>
            <div>
              <Label htmlFor="rejectReason" className="text-sm">Reason</Label>
              <Textarea
                id="rejectReason"
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="e.g. The promotion title contains misleading claims about discounts."
                rows={3}
                className="mt-1.5"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRejecting(null)}>Cancel</Button>
            <Button
              variant="destructive"
              onClick={handleReject}
              disabled={!rejectReason.trim() || submitting === rejecting?.id}
              className="gap-2"
            >
              {submitting === rejecting?.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <X className="w-4 h-4" />}
              Reject & refund
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  )
}

// Helper — needed for the className cn() usage in the refresh button.
import { cn } from "@/lib/utils"
