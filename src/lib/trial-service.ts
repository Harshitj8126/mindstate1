// ════════════════════════════════════════════════════════════════════════════
// PHASE 9 — SUBSCRIPTION + TRIAL SERVICE
// ════════════════════════════════════════════════════════════════════════════
//
// Reads the tenant's Subscription row + computes trial state. The trial
// banner in the dashboard shell calls this to render the "X days left in
// trial" banner + the upgrade CTA.
//
// Trial logic:
//   - When a tenant signs up, billing/razorpay/create sets status="trialing"
//     and (Phase 9) trialEndsAt = now + 14 days.
//   - If trialEndsAt is null (legacy tenant without Phase 9 column), we
//     synthesize it as createdAt + 14 days (the canonical trial window).
//   - "days left" = ceil((trialEndsAt - now) / day). 0 or negative = expired.
//   - On upgrade, status flips to "active" and trialEndsAt is cleared.
//
// This is a read-only service — writes go through the existing
// billing/subscription route + the new admin/billing/add-on route.

import { db } from "./db"
import { getPlanConfig } from "./api-helpers"

export interface TrialInfo {
  isTrial: boolean
  daysLeft: number          // 0 if expired; -1 if not a trial
  trialEndsAt: string | null
  status: string            // trialing|active|halted|cancelled
  planName: string
  planTier: string
}

const TRIAL_DAYS = 14 // canonical trial window

export async function getTrialInfo(tenantId: string): Promise<TrialInfo> {
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { id: true, planTier: true, createdAt: true },
  })
  if (!tenant) throw new Error("Tenant not found")
  const sub = await db.subscription.findUnique({
    where: { tenantId },
    select: { status: true, trialEndsAt: true, currentPeriodEnd: true, plan: true },
  })
  // No subscription row at all — synthesize a default trial state from the
  // tenant's createdAt. (Shouldn't happen for real tenants since
  // billing/razorpay/create always creates a Subscription row, but defensive.)
  const status = sub?.status ?? "trialing"
  const isTrial = status === "trialing"
  let trialEndsAt: Date | null = null
  if (isTrial) {
    if (sub?.trialEndsAt) {
      trialEndsAt = sub.trialEndsAt
    } else if (sub?.currentPeriodEnd) {
      // Legacy tenant — fall back to currentPeriodEnd as the trial end.
      trialEndsAt = sub.currentPeriodEnd
    } else {
      // Truly legacy — synthesize from tenant.createdAt + TRIAL_DAYS.
      trialEndsAt = new Date(tenant.createdAt.getTime() + TRIAL_DAYS * 24 * 60 * 60 * 1000)
    }
  }
  const now = Date.now()
  const daysLeft = trialEndsAt
    ? Math.max(0, Math.ceil((trialEndsAt.getTime() - now) / (24 * 60 * 60 * 1000)))
    : -1
  const planConfig = getPlanConfig(tenant.planTier)
  return {
    isTrial,
    daysLeft,
    trialEndsAt: trialEndsAt ? trialEndsAt.toISOString() : null,
    status,
    planName: planConfig.name,
    planTier: tenant.planTier,
  }
}

// ─── Initialize trial on signup ─────────────────────────────────────────────
// Called by auth/signup/route.ts (or billing/razorpay/create) to set the
// trialEndsAt timestamp on a freshly-created subscription. Idempotent —
// only sets it if the subscription is in trialing state AND has no
// trialEndsAt yet.
export async function initializeTrial(tenantId: string, trialDays: number = TRIAL_DAYS): Promise<void> {
  const sub = await db.subscription.findUnique({ where: { tenantId } })
  if (!sub) return
  if (sub.status !== "trialing") return
  if (sub.trialEndsAt) return // already set — don't overwrite
  const trialEndsAt = new Date(Date.now() + trialDays * 24 * 60 * 60 * 1000)
  await db.subscription.update({
    where: { id: sub.id },
    data: { trialEndsAt },
  })
}

// ─── Convert trial to active (called when the owner upgrades) ───────────────
// Clears trialEndsAt + flips status. Idempotent.
export async function endTrial(tenantId: string): Promise<void> {
  const sub = await db.subscription.findUnique({ where: { tenantId } })
  if (!sub) return
  if (sub.status !== "trialing") return
  await db.subscription.update({
    where: { id: sub.id },
    data: { status: "active", trialEndsAt: null },
  })
}
