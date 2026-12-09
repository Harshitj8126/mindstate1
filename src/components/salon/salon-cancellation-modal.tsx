"use client"

// ─────────────────────────────────────────────────────────────────────────────
// SalonCancellationModal — Tangible-style cancellation modal with reason.
// ─────────────────────────────────────────────────────────────────────────────

import { useState } from "react"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import { AlertTriangle, Loader2 } from "lucide-react"
import { api } from "@/lib/api-client"
import { toast } from "sonner"
import { cn } from "@/lib/utils"

const CANCEL_REASONS = [
  "Customer requested cancellation",
  "Stylist unavailable",
  "Customer no-show",
  "Schedule conflict",
  "Other (please specify)",
] as const

export function SalonCancellationModal({
  open, onOpenChange, appointmentId, customerName, serviceName, scheduledAt, onCanceled,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  appointmentId: string
  customerName: string
  serviceName: string
  scheduledAt: string
  onCanceled?: () => void
}) {
  const [reason, setReason] = useState<string>(CANCEL_REASONS[0])
  const [notes, setNotes] = useState("")
  const [loading, setLoading] = useState(false)

  const handleCancel = async () => {
    setLoading(true)
    try {
      const finalReason = reason === CANCEL_REASONS[4] && notes ? notes : reason
      await api.patch(`/api/v1/salon/appointments/${appointmentId}`, {
        status: "cancelled",
        cancelledReason: finalReason,
      })
      toast.success("Appointment cancelled. Owner notified.")
      onCanceled?.()
      onOpenChange(false)
      setNotes("")
    } catch (e: any) {
      toast.error(e.message || "Failed to cancel appointment")
    } finally {
      setLoading(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-red-700">
            <AlertTriangle className="w-5 h-5" /> Cancel Appointment
          </DialogTitle>
          <DialogDescription>
            You are about to cancel <strong>{customerName}</strong>&apos;s appointment for <strong>{serviceName}</strong> on{" "}
            <strong>{new Date(scheduledAt).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</strong>.
            The owner will be notified immediately.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-2">
          <div>
            <Label className="text-sm font-medium">Reason for cancellation</Label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-2">
              {CANCEL_REASONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setReason(r)}
                  className={cn(
                    "text-left text-xs p-2 rounded-lg border transition-colors",
                    reason === r
                      ? "border-red-500 bg-red-50 text-red-900 font-medium"
                      : "border-border bg-card hover:border-red-300"
                  )}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>

          {reason === CANCEL_REASONS[4] && (
            <div>
              <Label className="text-sm font-medium">Additional notes</Label>
              <Textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Provide more details about the cancellation…"
                className="mt-1"
                rows={3}
              />
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={loading}>
            Keep appointment
          </Button>
          <Button
            variant="destructive"
            onClick={handleCancel}
            disabled={loading}
          >
            {loading ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <AlertTriangle className="w-4 h-4 mr-1" />}
            Cancel appointment
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
