// src/lib/r7-assistant/ab-testing.ts
//
// R7 Personal Assistant — Phase 6: A/B Testing.
//
// Reuses R1's `ab-testing.ts` (from Phase 6) for deterministic hash-based
// variant assignment. Adds R7-specific experiments:
//
//   1. briefing_format_v1 — formal (English) vs casual (Hindi/Hinglish)
//   2. alert_frequency_v1 — max 3 alerts/day (current) vs max 1/day (batch)
//
// The same (tenantId, experimentName, customerIdentifier) always returns
// the same variant — so the owner gets a consistent experience.
//
// Phase 6 Step 6.3: assignments are tracked via AiActionLog with
// actionType="ab_test_assignment:{experimentName}" — the learning service
// can then compute per-variant metrics (action rate, acknowledgment rate).

import { getVariant as r1GetVariant, trackExperimentAssignment } from "../r1-receptionist/ab-testing"
import { db } from "@/lib/db"

// ─── Experiments ────────────────────────────────────────────────────────────

export const R7_EXPERIMENTS = {
  BRIEFING_FORMAT: "briefing_format_v1",
  ALERT_FREQUENCY: "alert_frequency_v1",
} as const

// ─── 6.1 Experiment: briefing_format_v1 ────────────────────────────────────
//
// Variant A (formal): "Good morning. Yesterday's revenue was ₹12,450 across 23 orders..."
// Variant B (casual): "नमस्ते! कल ₹12,450 की बिक्री हुई — 23 ऑर्डर..."
//
// The briefing generator (Phase 1B) uses getBriefingFormatVariant to
// decide the format.

export async function getBriefingFormatVariant(tenantId: string): Promise<"A" | "B"> {
  const variant = r1GetVariant({
    tenantId,
    experimentName: R7_EXPERIMENTS.BRIEFING_FORMAT,
    customerIdentifier: "owner",  // the owner is the "customer" for the briefing
  })

  // Track the assignment (Phase 6 Step 6.3) — but only once per day to avoid
  // spamming the AiActionLog. Check if an assignment was already tracked today.
  const startOfDay = new Date()
  startOfDay.setHours(0, 0, 0, 0)
  const alreadyTracked = await db.aiActionLog.findFirst({
    where: {
      tenantId,
      actionType: `ab_test_assignment:${R7_EXPERIMENTS.BRIEFING_FORMAT}`,
      createdAt: { gte: startOfDay },
    },
    select: { id: true },
  }).catch(() => null)

  if (!alreadyTracked) {
    await trackExperimentAssignment({
      tenantId,
      experimentName: R7_EXPERIMENTS.BRIEFING_FORMAT,
      customerIdentifier: "owner",
      variant,
      context: { phase: "r7-phase-6", variantLabel: variant === "A" ? "formal" : "casual" },
    })
  }

  return variant
}

// ─── 6.2 Experiment: alert_frequency_v1 ──────────────────────────────────────
//
// Variant A: max 3 alerts per day (current — Phase 3).
// Variant B: max 1 alert per day (batch all into one).
//
// The proactive cron (Phase 3's r7-proactive-check) uses
// getAlertFrequencyVariant to decide the max alerts per day.

export async function getAlertFrequencyVariant(tenantId: string): Promise<"A" | "B"> {
  const variant = r1GetVariant({
    tenantId,
    experimentName: R7_EXPERIMENTS.ALERT_FREQUENCY,
    customerIdentifier: "owner",
  })

  // Track the assignment once per day
  const startOfDay = new Date()
  startOfDay.setHours(0, 0, 0, 0)
  const alreadyTracked = await db.aiActionLog.findFirst({
    where: {
      tenantId,
      actionType: `ab_test_assignment:${R7_EXPERIMENTS.ALERT_FREQUENCY}`,
      createdAt: { gte: startOfDay },
    },
    select: { id: true },
  }).catch(() => null)

  if (!alreadyTracked) {
    await trackExperimentAssignment({
      tenantId,
      experimentName: R7_EXPERIMENTS.ALERT_FREQUENCY,
      customerIdentifier: "owner",
      variant,
      context: { phase: "r7-phase-6", variantLabel: variant === "A" ? "max_3_per_day" : "max_1_per_day" },
    })
  }

  return variant
}

// ─── 6.3 Get the max alerts per day (based on the A/B variant) ──────────────

export async function getMaxAlertsPerDay(tenantId: string): Promise<number> {
  const variant = await getAlertFrequencyVariant(tenantId)
  return variant === "A" ? 3 : 1  // Variant A = 3/day, Variant B = 1/day
}

// ─── 6.4 Get the briefing format label (for the dashboard display) ─────────

export async function getBriefingFormatLabel(tenantId: string): Promise<string> {
  const variant = await getBriefingFormatVariant(tenantId)
  return variant === "A" ? "Formal (English)" : "Casual (Hindi/Hinglish)"
}

// ─── 6.5 Compute the per-variant action rate (for the learning service) ────
//
// For a given experiment, computes the action rate (alert_acted /
// (alert_acted + alert_ignored)) for each variant. Returns the rates so
// the dashboard can show which variant is winning.

export async function getExperimentResults(
  tenantId: string,
  experimentName: string,
): Promise<{ variantA: { count: number; actionRate: number }; variantB: { count: number; actionRate: number } }> {
  // Load all AiActionLog rows for this experiment's assignments
  const logs = await db.aiActionLog.findMany({
    where: {
      tenantId,
      actionType: `ab_test_assignment:${experimentName}`,
    },
    select: { result: true, createdAt: true },
  }).catch(() => [])

  // Count how many times each variant was assigned
  let variantACount = 0
  let variantBCount = 0
  for (const log of logs) {
    try {
      const result = JSON.parse(log.result || "{}")
      if (result.variant === "A") variantACount++
      if (result.variant === "B") variantBCount++
    } catch {}
  }

  // For the action rate, we'd need to correlate the assignment dates with
  // subsequent alert_acted / alert_ignored logs. For simplicity (Phase 6),
  // we return the assignment counts. The learning service can compute the
  // action rate per variant by joining on the date.
  return {
    variantA: { count: variantACount, actionRate: 0 },  // TODO: compute from alert_acted/ignored
    variantB: { count: variantBCount, actionRate: 0 },
  }
}
