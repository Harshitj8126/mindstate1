// src/lib/r1-receptionist/ab-testing.ts
//
// R1 Receptionist — Phase 6: A/B Testing Framework.
//
// Deterministic hash-based variant assignment. The same (tenantId,
// experimentName, customerIdentifier) always returns the same variant.
// Used for greeting style, reminder timing, response tone, etc.

import { db } from "@/lib/db"

export function getVariant(params: {
  tenantId: string
  experimentName: string
  customerIdentifier: string
}): "A" | "B" {
  const str = `${params.tenantId}:${params.experimentName}:${params.customerIdentifier}`
  let hash = 0
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) - hash) + str.charCodeAt(i)
    hash |= 0
  }
  return Math.abs(hash) % 2 === 0 ? "A" : "B"
}

export async function trackExperimentAssignment(params: {
  tenantId: string
  experimentName: string
  customerIdentifier: string
  variant: "A" | "B"
  context: Record<string, any>
}): Promise<void> {
  try {
    await db.aiActionLog.create({
      data: {
        tenantId: params.tenantId,
        actionType: `ab_test_assignment:${params.experimentName}`,
        behaviorMode: "predictive",
        result: JSON.stringify({
          variant: params.variant,
          customerIdentifier: params.customerIdentifier.slice(0, 8) + "...",
          context: params.context,
        }),
      },
    })
  } catch {
    // Best-effort — don't crash if AiActionLog fails
  }
}
