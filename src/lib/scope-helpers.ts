// src/lib/scope-helpers.ts
//
// Shared helpers for summarizing UserScope (tenant-side) and AdminScope
// (admin-side) into human-readable strings for the UI.
//
// Used by:
//   - src/components/dashboard/tabs/team-tab.tsx (tenant team tab)
//   - src/components/auth/accept-invite-card.tsx (tenant accept-invite)
//   - src/app/admin/team/page.tsx (admin team page)
//   - src/app/admin/auth/accept-invite/page.tsx (admin accept-invite)
//
// Extracted here so both the admin + tenant UIs use the same summary format.

import type { UserScope } from "./api-helpers"

// ─── Tenant UserScope summary ─────────────────────────────────────────────
// Returns a one-line human-readable summary of the tenant teammate's scope.
// Examples:
//   "All channels · All labels · Phone unmasked · All capabilities"
//   "1 channel · 3 labels · Phone masked · No bulk actions"
//   "Owner-equivalent (no restrictions)"

export function scopeSummary(scope: UserScope | null): string {
  if (!scope) return "Owner-equivalent (no restrictions)"

  const parts: string[] = []

  // Channels
  if (scope.allowedChannelIds === null) parts.push("All channels")
  else if (scope.allowedChannelIds.length === 0) parts.push("No channels")
  else parts.push(`${scope.allowedChannelIds.length} channel${scope.allowedChannelIds.length === 1 ? "" : "s"}`)

  // Labels
  if (scope.allowedLabelIds === null) parts.push("all labels")
  else if (scope.allowedLabelIds.length === 0) parts.push("no labels")
  else parts.push(`${scope.allowedLabelIds.length} label${scope.allowedLabelIds.length === 1 ? "" : "s"}`)

  // Phone masking
  parts.push(scope.maskPhoneNumbers ? "phone masked" : "phone unmasked")

  // Capabilities
  const caps: string[] = []
  if (scope.canSendReplies !== false) caps.push("replies")
  if (scope.canManageTeam) caps.push("manage team")
  if (scope.canUseBulkActions !== false) caps.push("bulk actions")
  parts.push(caps.length === 0 ? "no capabilities" : caps.join(" + "))

  return parts.join(" · ")
}

// ─── Admin AdminScope summary ─────────────────────────────────────────────
// Returns a one-line human-readable summary of the admin teammate's scope.
// Examples:
//   "All sections · All verticals · PII unmasked · No IP restriction"
//   "3 sections · 2 verticals · PII masked · 1 IP"
//   "Super admin (no restrictions)"

export interface AdminScope {
  allowedSections?: string[] | null
  allowedVerticals?: string[] | null
  maskedPII?: boolean
  ipAllowlist?: string[]
}

export function adminScopeSummary(scope: AdminScope | null, role: string): string {
  if (role === "super_admin" || !scope) return "Super admin (no restrictions)"

  const parts: string[] = []

  // Sections
  if (scope.allowedSections === null || scope.allowedSections === undefined || scope.allowedSections.length === 0) {
    parts.push("All sections")
  } else {
    parts.push(`${scope.allowedSections.length} section${scope.allowedSections.length === 1 ? "" : "s"}`)
  }

  // Verticals
  if (scope.allowedVerticals === null || scope.allowedVerticals === undefined || scope.allowedVerticals.length === 0) {
    parts.push("all verticals")
  } else {
    parts.push(`${scope.allowedVerticals.length} vertical${scope.allowedVerticals.length === 1 ? "" : "s"}`)
  }

  // PII masking
  parts.push(scope.maskedPII ? "PII masked" : "PII unmasked")

  // IP allowlist
  if (!scope.ipAllowlist || scope.ipAllowlist.length === 0) parts.push("no IP restriction")
  else parts.push(`${scope.ipAllowlist.length} IP${scope.ipAllowlist.length === 1 ? "" : "s"}`)

  return parts.join(" · ")
}
