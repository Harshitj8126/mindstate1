// ════════════════════════════════════════════════════════════════════════════
// INTEGRATIONS HUB — Feature Flag Service (Phase 4 Pilot Rollout)
// ════════════════════════════════════════════════════════════════════════════
//
// Per-tenant feature flags for the pilot rollout. The Integrations capability
// (the entire hub — connect, sync, AI data tools, observability) is gated
// behind a feature flag so we can enable it for exactly one pilot tenant at
// a time and turn it off instantly if something goes wrong.
//
// Two flag names are defined here:
//
//   INTEGRATIONS_FLAG = "integrations"    — the entire Integrations Hub
//                                            (connect, sync, audit, alerts)
//   AI_DATA_TOOLS_FLAG = "ai_data_tools"  — the AI data access tools layer
//                                            (the 5 MCP-style tools in
//                                            tool-layer.ts)
//
// The data-tools flag is a sub-flag of the integrations flag — a tenant must
// have BOTH flags enabled to use the AI tools. The hub itself works (connect,
// upload, sync) with just INTEGRATIONS_FLAG.

import { db } from "../db"

// ─── Flag name constants ───────────────────────────────────────────────────
export const INTEGRATIONS_FLAG = "integrations"
export const AI_DATA_TOOLS_FLAG = "ai_data_tools"

// ─── Read: is a flag enabled for a tenant? ─────────────────────────────────
// Returns true ONLY if a FeatureFlag row exists for the tenant + flag AND
// its `enabled` field is `true`. Missing rows + explicitly-disabled rows
// both return false (fail-closed).
export async function isFeatureEnabled(
  tenantId: string,
  flag: string,
): Promise<boolean> {
  const row = await db.featureFlag.findUnique({
    where: { tenantId_flag: { tenantId, flag } },
    select: { enabled: true },
  })
  return row?.enabled === true
}

// ─── Enable a flag for a tenant (upsert) ──────────────────────────────────
// Creates the row if missing, sets `enabled=true` otherwise. Idempotent.
export async function enableFeature(
  tenantId: string,
  flag: string,
): Promise<void> {
  await db.featureFlag.upsert({
    where: { tenantId_flag: { tenantId, flag } },
    create: { tenantId, flag, enabled: true },
    update: { enabled: true },
  })
}

// ─── Disable a flag for a tenant ──────────────────────────────────────────
// Upserts the row to `enabled=false`. The row is kept (not deleted) so the
// audit trail of "this flag was once enabled for tenant X" survives.
export async function disableFeature(
  tenantId: string,
  flag: string,
): Promise<void> {
  await db.featureFlag.upsert({
    where: { tenantId_flag: { tenantId, flag } },
    create: { tenantId, flag, enabled: false },
    update: { enabled: false },
  })
}

// ─── List enabled flags for a tenant ──────────────────────────────────────
// Returns the list of flag names that are currently enabled for the tenant.
// Useful for the frontend to know which integrations features to show.
export async function getEnabledFeatures(tenantId: string): Promise<string[]> {
  const rows = await db.featureFlag.findMany({
    where: { tenantId, enabled: true },
    select: { flag: true },
  })
  return rows.map((r) => r.flag)
}
