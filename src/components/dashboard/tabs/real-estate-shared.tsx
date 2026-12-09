"use client"

/**
 * Real Estate CRM — shared utilities, color maps, and tiny presentational
 * components used by every real-estate-* sub-tab. Imported by
 * `real-estate-{dashboard,projects,visits,bookings,brokers,leases,postsales,
 * rera,emi,reports,ai}-tab.tsx` and by the extended `crm-tab.tsx` orchestrator.
 *
 * Colors policy: NO indigo / blue for the NEW tabs (per task spec). We use
 * the brand green + amber / emerald / rose / slate / purple palette instead.
 * The legacy lead-status colours are preserved in `crm-tab.tsx` itself.
 */

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

// ─── Formatting helpers ────────────────────────────────────────────────────

const inrFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
})

export function formatINR(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "—"
  return inrFormatter.format(n)
}

/** Compact INR — ₹1.2 Cr / ₹85 L for large amounts; full format below ₹1 L. */
export function formatINRCompact(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "—"
  const abs = Math.abs(n)
  if (abs >= 10000000) return `₹${(n / 10000000).toFixed(2)} Cr`
  if (abs >= 100000) return `₹${(n / 100000).toFixed(2)} L`
  return formatINR(n)
}

export function formatDate(iso: string | Date | null | undefined): string {
  if (!iso) return "—"
  const d = typeof iso === "string" ? new Date(iso) : iso
  if (Number.isNaN(d.getTime())) return "—"
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })
}

export function formatDateTime(iso: string | Date | null | undefined): string {
  if (!iso) return "—"
  const d = typeof iso === "string" ? new Date(iso) : iso
  if (Number.isNaN(d.getTime())) return "—"
  return d.toLocaleString("en-IN", {
    day: "2-digit", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit",
  })
}

export function relativeDays(iso: string | Date | null | undefined): string {
  if (!iso) return "—"
  const d = typeof iso === "string" ? new Date(iso) : iso
  if (Number.isNaN(d.getTime())) return "—"
  const diff = Math.round((d.getTime() - Date.now()) / (24 * 60 * 60 * 1000))
  if (diff === 0) return "today"
  if (diff === 1) return "tomorrow"
  if (diff === -1) return "yesterday"
  if (diff > 0) return `in ${diff}d`
  return `${Math.abs(diff)}d ago`
}

/** Convert any value (object, array, JSON string) into a safe display string. */
export function safeJsonArray(v: unknown): any[] {
  if (!v) return []
  if (Array.isArray(v)) return v
  if (typeof v === "string") {
    try { const parsed = JSON.parse(v); return Array.isArray(parsed) ? parsed : [] } catch { return [] }
  }
  return []
}

export function safeJsonObj(v: unknown): Record<string, any> | null {
  if (!v) return null
  if (typeof v === "object" && !Array.isArray(v)) return v as Record<string, any>
  if (typeof v === "string") {
    try { const parsed = JSON.parse(v); return typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null } catch { return null }
  }
  return null
}

// ─── Status color maps (NO indigo / blue) ────────────────────────────────────

export const BOOKING_STATUS_COLORS: Record<string, string> = {
  "token_pending": "bg-amber-100 text-amber-800",
  "token_received": "bg-emerald-100 text-emerald-800",
  "agreement_pending": "bg-amber-100 text-amber-800",
  "agreement_signed": "bg-emerald-100 text-emerald-800",
  "registered": "bg-brand/15 text-brand",
  "cancelled": "bg-rose-100 text-rose-700",
}

export const BOOKING_STATUS_LABELS: Record<string, string> = {
  "token_pending": "Token Pending",
  "token_received": "Token Received",
  "agreement_pending": "Agreement Pending",
  "agreement_signed": "Agreement Signed",
  "registered": "Registered",
  "cancelled": "Cancelled",
}

export const COMMISSION_STATUS_COLORS: Record<string, string> = {
  "accrued": "bg-amber-100 text-amber-800",
  "approved": "bg-emerald-100 text-emerald-800",
  "paid": "bg-brand/15 text-brand",
  "cancelled": "bg-rose-100 text-rose-700",
}

export const COMMISSION_STATUS_LABELS: Record<string, string> = {
  "accrued": "Accrued",
  "approved": "Approved",
  "paid": "Paid",
  "cancelled": "Cancelled",
}

export const RENT_STATUS_COLORS: Record<string, string> = {
  "pending": "bg-amber-100 text-amber-800",
  "paid": "bg-brand/15 text-brand",
  "overdue": "bg-rose-100 text-rose-700",
}

export const LEASE_STATUS_COLORS: Record<string, string> = {
  "active": "bg-brand/15 text-brand",
  "expired": "bg-slate-200 text-slate-700",
  "terminated": "bg-rose-100 text-rose-700",
  "renewed": "bg-emerald-100 text-emerald-800",
  "pending": "bg-amber-100 text-amber-800",
}

export const PAYMENT_ITEM_STATUS_COLORS: Record<string, string> = {
  "pending": "bg-slate-100 text-slate-700",
  "demand_raised": "bg-amber-100 text-amber-800",
  "paid": "bg-brand/15 text-brand",
  "overdue": "bg-rose-100 text-rose-700",
  "partially_paid": "bg-emerald-100 text-emerald-800",
  "cancelled": "bg-rose-100 text-rose-700",
}

export const UNIT_STATUS_COLORS: Record<string, string> = {
  "available": "bg-emerald-100 text-emerald-800",
  "hold": "bg-amber-100 text-amber-800",
  "booked": "bg-purple-100 text-purple-800",
  "sold": "bg-brand/15 text-brand",
  "blocked": "bg-rose-100 text-rose-700",
}

export const SERVICE_REQUEST_STATUS_COLORS: Record<string, string> = {
  "open": "bg-rose-100 text-rose-700",
  "assigned": "bg-amber-100 text-amber-800",
  "in_progress": "bg-amber-100 text-amber-800",
  "resolved": "bg-brand/15 text-brand",
  "closed": "bg-slate-200 text-slate-700",
}

export const SERVICE_PRIORITY_COLORS: Record<string, string> = {
  "urgent": "bg-rose-100 text-rose-700",
  "high": "bg-orange-100 text-orange-800",
  "medium": "bg-amber-100 text-amber-800",
  "low": "bg-slate-100 text-slate-700",
}

export const HANDOVER_STATUS_COLORS: Record<string, string> = {
  "pending": "bg-slate-100 text-slate-700",
  "scheduled": "bg-amber-100 text-amber-800",
  "completed": "bg-brand/15 text-brand",
  "cancelled": "bg-rose-100 text-rose-700",
}

export const PUNCH_STATUS_COLORS: Record<string, string> = {
  "open": "bg-rose-100 text-rose-700",
  "in_progress": "bg-amber-100 text-amber-800",
  "resolved": "bg-brand/15 text-brand",
  "closed": "bg-slate-200 text-slate-700",
}

export const QUARTERLY_STATUS_COLORS: Record<string, string> = {
  "due": "bg-rose-100 text-rose-700",
  "drafted": "bg-amber-100 text-amber-800",
  "submitted": "bg-emerald-100 text-emerald-800",
  "acknowledged": "bg-brand/15 text-brand",
  "rejected": "bg-rose-100 text-rose-700",
}

// ─── Shared tiny presentational components ──────────────────────────────────

export function StatusBadge({ status, colorMap, labelMap, className }:
  { status: string | null | undefined; colorMap: Record<string, string>; labelMap?: Record<string, string>; className?: string }) {
  if (!status) return null
  const cls = colorMap[status] || "bg-slate-100 text-slate-700"
  const label = labelMap?.[status] || status.replace(/_/g, " ")
  return (
    <Badge className={cn(cls, "text-[10px] capitalize whitespace-nowrap", className)}>
      {label}
    </Badge>
  )
}

export function EmptyState({ icon: Icon, title, desc }: { icon: any; title: string; desc?: string }) {
  return (
    <div className="text-center py-12">
      <Icon className="w-12 h-12 mx-auto text-muted-foreground/40 mb-3" />
      <div className="font-medium text-sm mb-1">{title}</div>
      {desc && <div className="text-sm text-muted-foreground max-w-md mx-auto">{desc}</div>}
    </div>
  )
}

export function LoadingBlock({ rows = 3, className }: { rows?: number; className?: string }) {
  return (
    <div className={cn("space-y-3", className)}>
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className="h-20 w-full" />
      ))}
    </div>
  )
}

export function SectionCard({ title, icon: Icon, action, children, className }:
  { title: string; icon?: any; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <Card className={className}>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="text-base flex items-center gap-2">
            {Icon && <Icon className="w-4 h-4" />}
            {title}
          </CardTitle>
          {action}
        </div>
      </CardHeader>
      <CardContent className="pt-0">{children}</CardContent>
    </Card>
  )
}

export function KV({ label, value, mono }: { label: string; value: React.ReactNode; mono?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-3 py-1.5 border-b border-border/40 last:border-0">
      <span className="text-xs text-muted-foreground shrink-0">{label}</span>
      <span className={cn("text-xs font-medium text-right", mono && "font-mono")}>{value ?? "—"}</span>
    </div>
  )
}

/** A tiny inline pill used for small status / category tags inside table rows. */
export function Pill({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <span className={cn("inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium", className)}>
      {children}
    </span>
  )
}
