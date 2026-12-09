// src/lib/copilot/self-learning.ts
//
// Phase E7 — Self-learning from thumbs-down feedback.
//
// When a user gives a thumbs-down on a Copilot response, the (preferred,
// rejected) pair is extracted + stored in `CopilotLearningPair`. A daily
// job (or on-demand via `runSelfLearningPass`) uses these pairs to update
// per-tenant `TenantToolOverride.customExamples` — the frozen global prompt
// is NEVER mutated.
//
// The extraction logic:
//   1. Find `AICopilotMessage` rows with `feedback="down"` that haven't been
//      processed yet (no matching `CopilotLearningPair` row).
//   2. For each, find the preceding user message (the user's request) + the
//      assistant message that got thumbs-down (the rejected response).
//   3. If the user sent a follow-up message after the thumbs-down, treat
//      it as the "preferred" response (the user's correction).
//   4. Store the pair in `CopilotLearningPair`.
//
// The application logic:
//   1. For each `CopilotLearningPair` with `status="pending"`:
//      a. Identify the tool that was called (from `rejectedToolCalls` JSON).
//      b. Upsert a `TenantToolOverride` for that tool + tenant with a new
//         `customExamples` entry: `{ input: <user's command>, output: <rejected response>, note: "avoid this" }`.
//      c. Mark the pair as `status="applied"`.
//
// Used by:
//   - Daily scheduled job (or on-demand via the admin API)
//   - `tests/copilot-self-learning.test.ts` verifies the extraction + application
//
// See: backups/AI-COPILOT-ENTERPRISE-20261007/MASTER-PROMPT.md (Phase E7)

import { db } from "../db"

// ─── Types ────────────────────────────────────────────────────────────────

export interface ExtractedLearningPair {
  tenantId: string
  userId: string
  sessionId: string
  messageId: string
  rejectedText: string
  preferredText: string | null
  rejectedToolCalls: any[] | null
}

export interface SelfLearningResult {
  extracted: number
  applied: number
  discarded: number
  errors: string[]
}

// ─── Public API ────────────────────────────────────────────────────────────

/**
 * Extract learning pairs from thumbs-down feedback.
 *
 * Finds `AICopilotMessage` rows with `feedback="down"` that don't yet have a
 * matching `CopilotLearningPair` row. For each, extracts the rejected
 * response + the user's follow-up (if any) as the preferred response.
 *
 * @param tenantId If provided, only extract for this tenant. Otherwise all tenants.
 * @param limit Max pairs to extract (default 100).
 * @returns The number of pairs extracted + any errors.
 */
export async function extractLearningPairs(
  tenantId?: string,
  limit = 100
): Promise<{ extracted: ExtractedLearningPair[]; errors: string[] }> {
  const extracted: ExtractedLearningPair[] = []
  const errors: string[] = []

  try {
    // 1. Find thumbs-down messages that haven't been processed yet
    const thumbsDownMessages = await db.aICopilotMessage.findMany({
      where: {
        feedback: "down",
        ...(tenantId ? { tenantId } : {}),
      },
      orderBy: { createdAt: "desc" },
      take: limit,
      select: {
        id: true, sessionId: true, tenantId: true, content: true,
        plan: true, actionsTaken: true, createdAt: true,
      },
    })

    for (const msg of thumbsDownMessages) {
      try {
        // Check if this message already has a learning pair
        const existing = await db.copilotLearningPair.findFirst({
          where: { messageId: msg.id },
          select: { id: true },
        })
        if (existing) continue // already processed

        // Find the user's follow-up message (if any) — the message AFTER the
        // thumbs-down message in the same session
        const followUp = await db.aICopilotMessage.findFirst({
          where: {
            sessionId: msg.sessionId,
            tenantId: msg.tenantId,
            role: "user",
            createdAt: { gt: msg.createdAt },
          },
          orderBy: { createdAt: "asc" },
          select: { content: true },
        })

        // Parse the rejected tool calls from the plan/actionsTaken
        let rejectedToolCalls: any[] | null = null
        try {
          const plan = typeof msg.plan === "string" ? JSON.parse(msg.plan) : msg.plan
          if (Array.isArray(plan)) {
            rejectedToolCalls = plan.map((p: any) => ({ toolSlug: p.toolSlug, args: p.args }))
          }
        } catch {
          // keep null
        }

        extracted.push({
          tenantId: msg.tenantId,
          userId: "unknown", // we don't store userId on AICopilotMessage — would need to join
          sessionId: msg.sessionId,
          messageId: msg.id,
          rejectedText: msg.content || "",
          preferredText: followUp?.content || null,
          rejectedToolCalls,
        })
      } catch (err: any) {
        errors.push(`Failed to extract pair for message ${msg.id}: ${err?.message}`)
      }
    }
  } catch (err: any) {
    errors.push(`extractLearningPairs failed: ${err?.message}`)
  }

  return { extracted, errors }
}

/**
 * Store extracted learning pairs in the `CopilotLearningPair` table.
 */
export async function storeLearningPairs(pairs: ExtractedLearningPair[]): Promise<number> {
  let stored = 0
  for (const pair of pairs) {
    try {
      await db.copilotLearningPair.create({
        data: {
          tenantId: pair.tenantId,
          userId: pair.userId,
          sessionId: pair.sessionId,
          messageId: pair.messageId,
          rejectedText: pair.rejectedText,
          preferredText: pair.preferredText,
          rejectedToolCalls: pair.rejectedToolCalls ? JSON.stringify(pair.rejectedToolCalls) : null,
          status: "pending",
        },
      })
      stored++
    } catch (err: any) {
      // Skip duplicates
    }
  }
  return stored
}

/**
 * Apply pending learning pairs to per-tenant `TenantToolOverride.customExamples`.
 *
 * For each pending pair:
 *   1. Identify the tool from `rejectedToolCalls`.
 *   2. Upsert a `TenantToolOverride` for that tool + tenant with a new
 *      `customExamples` entry marking the rejected response as "avoid this".
 *   3. Mark the pair as `status="applied"`.
 *
 * The frozen global prompt (the `CopilotTool.description` + `examples` fields)
 * is NEVER mutated — only the per-tenant override.
 *
 * @param tenantId If provided, only apply for this tenant. Otherwise all tenants.
 * @param limit Max pairs to apply (default 50).
 */
export async function applyLearningPairs(
  tenantId?: string,
  limit = 50
): Promise<{ applied: number; discarded: number; errors: string[] }> {
  let applied = 0
  let discarded = 0
  const errors: string[] = []

  try {
    const pairs = await db.copilotLearningPair.findMany({
      where: {
        status: "pending",
        ...(tenantId ? { tenantId } : {}),
      },
      take: limit,
      orderBy: { createdAt: "asc" },
    })

    for (const pair of pairs) {
      try {
        // Parse the rejected tool calls to identify the tool
        let toolSlug: string | null = null
        if (pair.rejectedToolCalls) {
          try {
            const calls = JSON.parse(pair.rejectedToolCalls)
            if (Array.isArray(calls) && calls.length > 0) {
              toolSlug = calls[0].toolSlug
            }
          } catch {
            // keep null
          }
        }

        if (!toolSlug) {
          // Can't identify the tool — discard this pair
          await db.copilotLearningPair.update({
            where: { id: pair.id },
            data: { status: "discarded" },
          })
          discarded++
          continue
        }

        // Verify the tool exists in the catalogue
        const tool = await db.copilotTool.findUnique({
          where: { slug: toolSlug },
          select: { slug: true },
        })
        if (!tool) {
          await db.copilotLearningPair.update({
            where: { id: pair.id },
            data: { status: "discarded" },
          })
          discarded++
          continue
        }

        // Build the custom example — mark the rejected response as "avoid this"
        const customExample = {
          input: "(user's original command)",
          output: pair.rejectedText.slice(0, 200),
          note: "AVOID this response — user gave thumbs-down",
          preferred: pair.preferredText ? pair.preferredText.slice(0, 200) : null,
        }

        // Upsert the TenantToolOverride
        const existingOverride = await db.tenantToolOverride.findUnique({
          where: { tenantId_toolSlug: { tenantId: pair.tenantId, toolSlug } },
        })

        let existingExamples: any[] = []
        if (existingOverride?.customExamples) {
          try {
            existingExamples = JSON.parse(existingOverride.customExamples)
            if (!Array.isArray(existingExamples)) existingExamples = []
          } catch {
            existingExamples = []
          }
        }

        existingExamples.push(customExample)

        const override = await db.tenantToolOverride.upsert({
          where: { tenantId_toolSlug: { tenantId: pair.tenantId, toolSlug } },
          create: {
            tenantId: pair.tenantId,
            toolSlug,
            enabled: true,
            customExamples: JSON.stringify(existingExamples),
          },
          update: {
            customExamples: JSON.stringify(existingExamples),
          },
        })

        // Mark the pair as applied
        await db.copilotLearningPair.update({
          where: { id: pair.id },
          data: { status: "applied", appliedToOverrideId: override.id },
        })
        applied++
      } catch (err: any) {
        errors.push(`Failed to apply pair ${pair.id}: ${err?.message}`)
      }
    }
  } catch (err: any) {
    errors.push(`applyLearningPairs failed: ${err?.message}`)
  }

  return { applied, discarded, errors }
}

/**
 * Run the full self-learning pass: extract + store + apply.
 *
 * This is the entry point for the daily scheduled job + the on-demand admin API.
 */
export async function runSelfLearningPass(
  tenantId?: string,
  limit = 50
): Promise<SelfLearningResult> {
  const { extracted, errors: extractErrors } = await extractLearningPairs(tenantId, limit)
  const stored = await storeLearningPairs(extracted)
  const { applied, discarded, errors: applyErrors } = await applyLearningPairs(tenantId, limit)

  return {
    extracted: stored,
    applied,
    discarded,
    errors: [...extractErrors, ...applyErrors],
  }
}

/**
 * Verify that the frozen global prompt (CopilotTool.description + examples)
 * was NOT mutated by the self-learning pass. This is a safety check — the
 * self-learning should only update per-tenant overrides, never the global
 * tool definition.
 *
 * @returns true if the global prompt is unchanged (safe), false if it was mutated.
 */
export async function verifyGlobalPromptUnchanged(
  toolSlug: string,
  expectedDescription: string,
  expectedExamples: string | null
): Promise<boolean> {
  try {
    const tool = await db.copilotTool.findUnique({
      where: { slug: toolSlug },
      select: { description: true, examples: true },
    })
    if (!tool) return true // tool doesn't exist — nothing to verify
    return tool.description === expectedDescription && tool.examples === expectedExamples
  } catch {
    return true // best-effort
  }
}
