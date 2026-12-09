// ════════════════════════════════════════════════════════════════════════════
// PHASE 9 — ROUND-ROBIN ASSIGNMENT (extracted + enhanced)
// ════════════════════════════════════════════════════════════════════════════
//
// This is the single source of truth for round-robin assignment. The Phase 3
// automation-engine's `executeRoundRobin` and the Phase 2 inbox-service's
// `roundRobinAssign` both delegate to this function.
//
// Phase 9 enhancements over the original Phase 3 implementation:
//
//   1. Respects `User.availability` — teammates marked "away" are skipped.
//      (Phase 9 acceptance criteria #3 + test script Step 4.)
//
//   2. Respects `User.scope.allowedChannelIds` / `allowedLabelIds` — a scoped
//      teammate cannot be picked for a conversation whose connected channel
//      or labels they can't access. This was a Phase 9 self-audit finding.
//
//   3. Respects `User.scope.canSendReplies` — read-only viewers are skipped
//      (the assignee is expected to handle the conversation, which requires
//      reply capability).
//
//   4. Optional `config.userIds` from the automation rule still restricts to
//      a subset, AND that subset is then filtered by availability + scope.
//
//   5. Same round-robin ordering (createdAt asc, pick the next after the
//      current assignee) so existing rule behaviour is preserved.
//
// The function returns the chosen user, or null if no eligible teammate is
// available (the caller decides whether to leave the conversation unassigned
// or escalate).

import { db } from "./db"
import type { UserScope } from "./api-helpers"

export interface RoundRobinCandidate {
  id: string
  name: string | null
  email: string
}

export interface RoundRobinOptions {
  tenantId: string
  conversationId: string
  // Optional subset of userIds the rotation is restricted to (from
  // AutomationAction.config.userIds). If null/empty, all active teammates
  // are candidates.
  allowedUserIds?: string[] | null
  // The current assignee (so we pick the NEXT one, not the same one again).
  // If null, the conversation is treated as unassigned and we pick the first
  // eligible teammate.
  currentAssigneeId?: string | null
}

export interface RoundRobinResult {
  ok: boolean
  chosen?: RoundRobinCandidate
  reason?: string
  // Diagnostics for the audit log — how many candidates we considered, how
  // many we filtered out, and why (so the owner can see "round-robin skipped
  // 2 teammates marked away" in the execution log).
  considered: number
  skippedAway: number
  skippedScope: number
  skippedInactive: number
}

export async function pickNextRoundRobinAssignee(
  opts: RoundRobinOptions
): Promise<RoundRobinResult> {
  // 1) Load the conversation to find its connected channel + labels.
  const conversation = await db.conversation.findUnique({
    where: { id: opts.conversationId },
    select: {
      id: true,
      connectedChannelId: true,
      labelLinks: { select: { labelId: true } },
    },
  })
  if (!conversation) {
    return { ok: false, reason: "conversation_not_found", considered: 0, skippedAway: 0, skippedScope: 0, skippedInactive: 0 }
  }
  const convLabelIds = new Set(conversation.labelLinks.map((l) => l.labelId))
  const convChannelId = conversation.connectedChannelId

  // 2) Build the candidate list.
  const where: { tenantId: string; isActive: boolean; id?: { in: string[] } } = {
    tenantId: opts.tenantId,
    isActive: true,
  }
  const allowedIds = opts.allowedUserIds && opts.allowedUserIds.length > 0
    ? opts.allowedUserIds
    : null
  if (allowedIds) {
    where.id = { in: allowedIds }
  }
  const allUsers = await db.user.findMany({
    where,
    orderBy: { createdAt: "asc" },
    select: {
      id: true, name: true, email: true, scope: true,
      availability: true, role: true,
    },
  })

  // 3) Filter the candidates — availability + scope.
  let skippedAway = 0
  let skippedScope = 0
  let skippedInactive = 0 // always 0 since we filter isActive=true in the query, kept for symmetry
  const eligible: RoundRobinCandidate[] = []
  for (const u of allUsers) {
    // Skip "away" teammates.
    if (u.availability === "away") {
      skippedAway++
      continue
    }
    // Owners always have null scope — they're always eligible.
    if (u.role !== "owner" && u.scope) {
      let scope: UserScope
      try {
        scope = JSON.parse(u.scope)
      } catch {
        scope = {
          allowedChannelIds: null, allowedLabelIds: null,
          maskPhoneNumbers: false, canSendReplies: true,
          canManageTeam: false, canUseBulkActions: true,
        }
      }
      // canSendReplies check — read-only viewers cannot be assigned.
      if (scope.canSendReplies === false) {
        skippedScope++
        continue
      }
      // allowedChannelIds check — if the conversation has a connected channel
      // and the scope restricts channels, the channel must be in the list.
      // Null-channel conversations (legacy/demo) are always visible.
      if (convChannelId && scope.allowedChannelIds !== null) {
        if (!scope.allowedChannelIds.includes(convChannelId)) {
          skippedScope++
          continue
        }
      }
      // allowedLabelIds check — if the conversation has labels and the scope
      // restricts labels, AT LEAST ONE label must be in the allowed list.
      // (A conversation can have multiple labels; a scoped teammate sees it
      // if they have access to any one of those labels — same logic as
      // inbox-service.applyUserScope.)
      if (convLabelIds.size > 0 && scope.allowedLabelIds !== null) {
        let hasAny = false
        for (const lid of convLabelIds) {
          if (scope.allowedLabelIds.includes(lid)) { hasAny = true; break }
        }
        if (!hasAny) {
          skippedScope++
          continue
        }
      }
      // Empty allowedChannelIds/allowedLabelIds = no access at all (Phase 2
      // contract). If the conversation has a channel and the scope has an
      // empty allowedChannelIds array, skip.
      if (convChannelId && Array.isArray(scope.allowedChannelIds) && scope.allowedChannelIds.length === 0) {
        skippedScope++
        continue
      }
      if (convLabelIds.size > 0 && Array.isArray(scope.allowedLabelIds) && scope.allowedLabelIds.length === 0) {
        skippedScope++
        continue
      }
    }
    eligible.push({ id: u.id, name: u.name, email: u.email })
  }

  if (eligible.length === 0) {
    return {
      ok: false,
      reason: "no_eligible_teammates",
      considered: allUsers.length,
      skippedAway, skippedScope, skippedInactive,
    }
  }

  // 4) Pick the next one — round-robin by createdAt asc, skipping the
  //    current assignee.
  let next = eligible[0]
  if (opts.currentAssigneeId) {
    const idx = eligible.findIndex((t) => t.id === opts.currentAssigneeId)
    if (idx >= 0) next = eligible[(idx + 1) % eligible.length]
  }

  return {
    ok: true,
    chosen: next,
    considered: allUsers.length,
    skippedAway, skippedScope, skippedInactive,
  }
}
