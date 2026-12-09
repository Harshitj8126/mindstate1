// src/lib/ai-employee/learning-loop.ts
//
// Phase F5 — Learning loop for AI Employees.
//
// Tracks approval rate per role + per action type from AiActionProposal rows.
// Feeds rejected proposals back as "AVOID this" examples via TenantToolOverride.
// Builds approval-rate feedback text for the role's system prompt.
//
// See: backups/AI-EMPLOYEE-ENTERPRISE-20261008/MASTER-PROMPT.md (Phase F5)

import { db } from "../db"

// ─── Types ────────────────────────────────────────────────────────────────

export interface ApprovalRateStats {
  roleId: string
  totalProposals: number
  approved: number
  rejected: number
  executed: number
  pending: number
  approvalRate: number // 0-1
  rejectionRate: number // 0-1
  perActionType: Record<string, { total: number; approved: number; rejected: number; approvalRate: number }>
}

export interface LearningFeedback {
  roleId: string
  feedbackText: string
  approvalStats: ApprovalRateStats
  avoidExamples: string[]
}

// ─── Public API ────────────────────────────────────────────────────────────

/**
 * Calculate approval rate stats for a role over the last N days.
 */
export async function getApprovalRateStats(
  tenantId: string,
  roleId: string,
  days = 30,
): Promise<ApprovalRateStats> {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000)

  const proposals = await db.aiActionProposal.findMany({
    where: { tenantId, roleId, createdAt: { gte: since } },
    select: { proposalType: true, status: true },
  })

  const total = proposals.length
  const approved = proposals.filter((p) => p.status === "approved" || p.status === "executed").length
  const rejected = proposals.filter((p) => p.status === "rejected").length
  const executed = proposals.filter((p) => p.status === "executed").length
  const pending = proposals.filter((p) => p.status === "pending").length

  // Per-action-type breakdown
  const perActionType: Record<string, { total: number; approved: number; rejected: number; approvalRate: number }> = {}
  for (const p of proposals) {
    if (!perActionType[p.proposalType]) {
      perActionType[p.proposalType] = { total: 0, approved: 0, rejected: 0, approvalRate: 0 }
    }
    perActionType[p.proposalType].total++
    if (p.status === "approved" || p.status === "executed") perActionType[p.proposalType].approved++
    if (p.status === "rejected") perActionType[p.proposalType].rejected++
  }
  for (const key of Object.keys(perActionType)) {
    const s = perActionType[key]
    s.approvalRate = s.total > 0 ? s.approved / s.total : 0
  }

  return {
    roleId,
    totalProposals: total,
    approved,
    rejected,
    executed,
    pending,
    approvalRate: total > 0 ? approved / total : 0,
    rejectionRate: total > 0 ? rejected / total : 0,
    perActionType,
  }
}

/**
 * Feed rejected proposals back as "AVOID this" examples via TenantToolOverride.
 * Reuses the Copilot's self-learning pattern (upsert customExamples with AVOID notes).
 */
export async function feedRejectedProposalsBack(
  tenantId: string,
  roleId: string,
  maxExamples = 5,
): Promise<{ applied: number; avoidExamples: string[] }> {
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)

  // Get the most recently rejected proposals for this role
  const rejectedProposals = await db.aiActionProposal.findMany({
    where: { tenantId, roleId, status: "rejected", createdAt: { gte: since } },
    orderBy: { createdAt: "desc" },
    take: maxExamples,
    select: { id: true, proposalType: true, title: true, description: true, rejectionReason: true },
  })

  if (rejectedProposals.length === 0) {
    return { applied: 0, avoidExamples: [] }
  }

  const avoidExamples: string[] = []
  for (const proposal of rejectedProposals) {
    const reason = proposal.rejectionReason || "Rejected by owner"
    avoidExamples.push(`AVOID: ${proposal.title} (${proposal.proposalType}) — ${reason}`)
  }

  // Find the tool slugs this role uses (from the config)
  const { getEmployeeConfig } = await import("./configs")
  const config = getEmployeeConfig(roleId)
  if (!config) return { applied: 0, avoidExamples }

  // Upsert TenantToolOverride for each tool the role uses
  let applied = 0
  for (const toolSlug of config.tools) {
    try {
      // Build the custom example
      const customExample = {
        note: "AVOID — rejected by owner",
        rejectedTitle: rejectedProposals[0]?.title || "",
        rejectedReason: rejectedProposals[0]?.rejectionReason || "",
        roleId,
      }

      // Load existing overrides
      const existing = await db.tenantToolOverride.findUnique({
        where: { tenantId_toolSlug: { tenantId, toolSlug } },
      })

      let existingExamples: any[] = []
      if (existing?.customExamples) {
        try {
          existingExamples = JSON.parse(existing.customExamples)
          if (!Array.isArray(existingExamples)) existingExamples = []
        } catch { existingExamples = [] }
      }

      // Avoid duplicate "AVOID" entries — only add if not already present
      const alreadyHasAvoid = existingExamples.some(
        (e: any) => e.note === "AVOID — rejected by owner" && e.roleId === roleId,
      )
      if (!alreadyHasAvoid) {
        existingExamples.push(customExample)

        await db.tenantToolOverride.upsert({
          where: { tenantId_toolSlug: { tenantId, toolSlug } },
          create: {
            tenantId,
            toolSlug,
            enabled: true,
            customExamples: JSON.stringify(existingExamples),
          },
          update: {
            customExamples: JSON.stringify(existingExamples),
          },
        })
        applied++
      }
    } catch {
      // best-effort
    }
  }

  return { applied, avoidExamples }
}

/**
 * Build learning feedback text for the role's system prompt.
 * Includes approval rate stats + rejected proposal feedback.
 */
export async function buildLearningFeedback(
  tenantId: string,
  roleId: string,
): Promise<LearningFeedback> {
  const stats = await getApprovalRateStats(tenantId, roleId)
  const { avoidExamples } = await feedRejectedProposalsBack(tenantId, roleId)

  const parts: string[] = []

  // Approval rate summary
  if (stats.totalProposals > 0) {
    const ratePct = Math.round(stats.approvalRate * 100)
    parts.push(`# Learning feedback (last 30 days)`)
    parts.push(`- Total proposals: ${stats.totalProposals}`)
    parts.push(`- Approval rate: ${ratePct}% (${stats.approved} approved, ${stats.rejected} rejected)`)

    // Per-action-type breakdown
    const actionTypes = Object.entries(stats.perActionType)
    if (actionTypes.length > 1) {
      parts.push(`- By action type:`)
      for (const [type, s] of actionTypes) {
        const typeRate = Math.round(s.approvalRate * 100)
        parts.push(`  - ${type}: ${typeRate}% (${s.approved}/${s.total} approved)`)
      }
    }

    // Specific rejection feedback
    if (stats.rejectionRate > 0.3 && stats.totalProposals >= 5) {
      parts.push(``)
      parts.push(`⚠ Your rejection rate is ${(stats.rejectionRate * 100).toFixed(0)}%. The owner has rejected ${stats.rejected} of your last ${stats.totalProposals} proposals.`)
      parts.push(`Consider: ask the owner before proposing similar actions, or propose more conservatively.`)
    }

    // Avoid examples
    if (avoidExamples.length > 0) {
      parts.push(``)
      parts.push(`# Avoid these (rejected by owner)`)
      for (const ex of avoidExamples.slice(0, 3)) {
        parts.push(`- ${ex}`)
      }
    }
  }

  return {
    roleId,
    feedbackText: parts.join("\n"),
    approvalStats: stats,
    avoidExamples,
  }
}
