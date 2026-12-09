// asset-consumer-ai-auth.ts — Phase B: Consumer-side auth helper for the ASSET AI.
//
// Verifies a consumer's Firebase ID token + returns the AssetConsumer record.
// Reuses the existing getAssetConsumerFromRequest() from asset-consumer-auth.ts
// (same Firebase verification path used by /signup, /me, /follow, etc.).
//
// This is a thin wrapper that returns a simpler ConsumerAuthContext for the
// AI orchestrator (no isNewConsumer flag, just consumer + language).
//
// Used by:
//   - src/lib/asset-consumer-ai.ts (the orchestrator)
//   - 8 routes under src/app/api/v1/asset/consumer/ai/
//
// For tests, see getConsumerAuthForTest() below — bypasses Firebase verification
// so we can test the AI with a known consumer ID.

import { db } from "./db"
import { getAssetConsumerFromRequest, type AssetConsumerAuthContext } from "./asset-consumer-auth"

export interface ConsumerAuthContext {
  consumer: AssetConsumerAuthContext["consumer"]
  language: string  // consumer's preferredLanguage or "en"
}

/**
 * Verify the consumer's Firebase ID token from the request + return the
 * consumer + their preferred language. Returns null when the token is
 * missing or invalid.
 *
 * Routes call this at the top of their handler:
 *
 *   const ctx = await getConsumerAuth(req)
 *   if (!ctx) return errorResponse("Not authenticated", 401)
 *   // use ctx.consumer.id, ctx.language
 */
export async function getConsumerAuth(req: Request): Promise<ConsumerAuthContext | null> {
  const ctx = await getAssetConsumerFromRequest(req)
  if (!ctx) return null
  return {
    consumer: ctx.consumer,
    language: ctx.consumer.preferredLanguage || "en",
  }
}

/**
 * Test-only helper: bypass Firebase verification + return the consumer by ID.
 * Used by tests/phase-b-asset-consumer-ai.test.ts when calling the lib
 * functions DIRECTLY (not via HTTP). When tests go through HTTP fetch, they
 * use a fake Firebase ID token (see fakeFirebaseIdToken helper in the test
 * file) which the dev-mode verifyFirebaseIdToken accepts.
 */
export async function getConsumerAuthForTest(consumerId: string): Promise<ConsumerAuthContext | null> {
  const consumer = await db.assetConsumer.findUnique({ where: { id: consumerId } })
  if (!consumer) return null
  return {
    consumer,
    language: consumer.preferredLanguage || "en",
  }
}
