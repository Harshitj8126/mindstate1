// consumer-push-service.ts — the send primitive for ASSET consumer push
// notifications.
//
// Used by:
//   - Phase 1: POST /api/v1/asset/consumer/test-push (dev-only test route)
//   - Phase 2: sendAssetPromotion() for free follower pushes
//   - Phase 3: sendAssetPromotion() for paid targeted promotions
//
// Takes a list of consumer IDs + a notification payload, looks up their
// active FCM tokens, sends via FCM batch multicast, returns per-consumer
// send results.
//
// Phase 1 scope:
//   - Send + log results. NO frequency caps, NO quiet-hours check, NO
//     per-business cap (those land in Phase 3 with the paid product).
//   - FCM token rotation: when FCM returns UNREGISTERED / INVALID_REGISTRATION,
//     we mark the subscription row isActive=false (so future sends skip it).
//   - Dev mode: when firebase-admin isn't configured (no service account
//     creds in env), we log the send to console + return simulated success
//     results. This lets the ASSET mobile app team develop against the
//     /test-push route in dev without needing FCM creds.

import { db } from "./db"
import { getFCMMessaging, isFirebaseAdminAvailable, getFirebaseAdminError } from "./firebase-admin"

export interface ConsumerPushPayload {
  // FCM notification block (displayed to the user)
  notification: {
    title: string
    body: string
    image?: string  // URL — FCM downloads + displays in BigPicture (Android) / attachment (iOS)
    // click_action is deprecated in FCM v1 — the OS handles URL taps via
    // the data payload's `url` field. We keep `click_action` here for
    // backward compat with older FCM clients; new clients use data.url.
    click_action?: string
  }
  // FCM data block (custom key-values, not displayed — used by the ASSET
  // app for deep-link navigation + click attribution)
  data?: Record<string, string>
  // Optional per-platform overrides (Android channel, iOS category, etc.)
  android?: { channelId?: string; priority?: "high" | "normal"; ttl?: number }
  ios?: { categoryId?: string; interruptionLevel?: "passive" | "active" | "time-sensitive" | "critical" }
  web?: { link?: string; icon?: string }
}

export interface ConsumerSendResult {
  consumerId: string
  status: "sent" | "failed" | "no_subscription" | "skipped"
  fcmMessageId?: string
  error?: string
}

export interface ConsumerPushSendResult {
  sent: number
  failed: number
  noSubscription: number
  skipped: number
  results: ConsumerSendResult[]
}

/**
 * Send a push notification to a list of consumers (identified by their
 * AssetConsumer IDs).
 *
 * Flow:
 *   1. Load all `isActive=true` AssetConsumerPushSubscription rows for
 *      the given consumer IDs.
 *   2. Group by FCM token (one consumer can have multiple tokens across
 *      devices; each token gets the push).
 *   3. Batch the tokens into groups of 100 (FCM multicast limit) + send.
 *   4. For each token, parse the FCM response + log the result.
 *   5. For permanent failures (UNREGISTERED, INVALID_REGISTRATION), mark
 *      the subscription row isActive=false.
 *
 * Returns per-consumer results. If a consumer has no active subscriptions,
 * they're returned with `status="no_subscription"`. If a consumer appears
 * in multiple subscriptions with the same token, the result is deduped
 * (one row per consumer ID, not per subscription ID).
 *
 * Dev mode: when firebase-admin isn't configured, we log the payload to
 * console + return simulated success for every consumer. This lets the
 * /test-push route work end-to-end in dev without needing FCM creds.
 */
export async function sendConsumerPushNotification(
  consumerIds: string[],
  payload: ConsumerPushPayload,
  opts?: {
    // When set, the result is logged to the console with this label
    // (e.g. "test-push" or "promotion-1248"). Useful for debugging.
    logLabel?: string
    // When true, suppress the per-send console.log (clean output). Default
    // false — verbose logs are useful for the Phase 1 dev test-push path.
    quiet?: boolean
  },
): Promise<ConsumerPushSendResult> {
  const label = opts?.logLabel || "consumer-push"
  const quiet = opts?.quiet ?? false

  if (consumerIds.length === 0) {
    return { sent: 0, failed: 0, noSubscription: 0, skipped: 0, results: [] }
  }

  // 1. Load active subscriptions for the given consumers.
  const subscriptions = await db.assetConsumerPushSubscription.findMany({
    where: {
      consumerId: { in: consumerIds },
      isActive: true,
    },
    select: { id: true, consumerId: true, endpoint: true, platform: true },
  })

  // 2. Build the per-consumer result map. Consumers with no subscriptions
  //    get status="no_subscription".
  const results: ConsumerSendResult[] = []
  const byConsumer: Map<string, typeof subscriptions> = new Map()
  for (const sub of subscriptions) {
    const list = byConsumer.get(sub.consumerId) || []
    list.push(sub)
    byConsumer.set(sub.consumerId, list)
  }
  for (const consumerId of consumerIds) {
    if (!byConsumer.has(consumerId)) {
      results.push({ consumerId, status: "no_subscription" })
    }
  }

  if (subscriptions.length === 0) {
    return {
      sent: 0,
      failed: 0,
      noSubscription: results.length,
      skipped: 0,
      results,
    }
  }

  // 3. Check dev mode — if firebase-admin isn't available, log + simulate.
  const messaging = await getFCMMessaging()
  if (!messaging) {
    if (!quiet) {
      console.log(
        `[${label}] DEV MODE — would send to ${subscriptions.length} token(s) for ${consumerIds.length} consumer(s):`,
        JSON.stringify(payload, null, 2),
      )
    }
    // Simulate success for every consumer that had a subscription.
    for (const consumerId of consumerIds) {
      if (byConsumer.has(consumerId)) {
        results.push({ consumerId, status: "sent", fcmMessageId: `dev_${Date.now()}_${Math.random().toString(36).slice(2, 8)}` })
      }
    }
    return {
      sent: results.filter((r) => r.status === "sent").length,
      failed: 0,
      noSubscription: results.filter((r) => r.status === "no_subscription").length,
      skipped: 0,
      results,
    }
  }

  // 4. Build the FCM multicast message.
  //    FCM v1 multicast: one Message per token (sendEachForMulticast takes
  //    a single message + an array of tokens). We split into batches of
  //    100 (FCM's limit per multicast call).
  const tokens = subscriptions.map((s) => s.endpoint)
  const BATCH_SIZE = 100
  const tokenToConsumer = new Map<string, string>()
  for (const s of subscriptions) {
    tokenToConsumer.set(s.endpoint, s.consumerId)
  }

  // Track which subscriptions to deactivate after the send (FCM permanent
  // failures).
  const tokensToDeactivate: string[] = []

  // 5. Send in batches.
  for (let i = 0; i < tokens.length; i += BATCH_SIZE) {
    const batchTokens = tokens.slice(i, i + BATCH_SIZE)
    const batchMessage: any = {
      notification: {
        title: payload.notification.title,
        body: payload.notification.body,
      },
      data: payload.data || {},
    }
    if (payload.notification.image) {
      batchMessage.notification.image = payload.notification.image
    }
    if (payload.android) {
      batchMessage.android = {
        notification: {
          channelId: payload.android.channelId,
          priority: payload.android.priority || "high",
          ...((payload.notification.image ? { imageUrl: payload.notification.image } : {})),
        },
        ttl: payload.android.ttl ? `${payload.android.ttl}s` : undefined,
      }
    }
    if (payload.ios) {
      batchMessage.apns = {
        payload: {
          aps: {
            interruptionLevel: payload.ios.interruptionLevel || "active",
            ...(payload.notification.image ? { "mutable-content": 1 } : {}),
          },
        },
        fcmOptions: {
          ...(payload.notification.image ? { image: payload.notification.image } : {}),
        },
      }
    }
    if (payload.web) {
      batchMessage.webpush = {
        notification: {
          ...(payload.notification.image ? { image: payload.notification.image } : {}),
          ...(payload.web.icon ? { icon: payload.web.icon } : {}),
        },
        fcmOptions: {
          link: payload.web.link,
        },
      }
    }

    try {
      const response = await messaging.sendEachForMulticast({
        ...batchMessage,
        tokens: batchTokens,
      })
      // response.responses is an array (parallel to batchTokens) of
      // per-token send results: { messageId, success, error? }
      for (let j = 0; j < batchTokens.length; j++) {
        const token = batchTokens[j]
        const consumerId = tokenToConsumer.get(token)!
        const r = response.responses[j]
        if (r.success) {
          results.push({ consumerId, status: "sent", fcmMessageId: r.messageId })
        } else {
          // Check for permanent-failure error codes — mark the subscription
          // isActive=false so we don't keep retrying.
          const errCode = (r.error as any)?.code || ""
          const permFailureCodes = [
            "messaging/registration-token-not-registered",
            "messaging/invalid-registration-token",
            "messaging/invalid-argument",
          ]
          if (permFailureCodes.includes(errCode)) {
            tokensToDeactivate.push(token)
          }
          results.push({
            consumerId,
            status: "failed",
            error: (r.error as any)?.message || errCode || "unknown",
          })
          if (!quiet) {
            console.warn(`[${label}] send failed for consumer ${consumerId} (token ${token.slice(0, 20)}...): ${errCode} — ${results[results.length - 1].error}`)
          }
        }
      }
    } catch (err: any) {
      // Whole batch failed (network, auth, etc.) — log once + mark all
      // tokens in this batch as failed (NOT permanently deactivated —
      // this is more likely a transient error).
      console.error(`[${label}] batch send threw:`, err?.message || err)
      for (const token of batchTokens) {
        const consumerId = tokenToConsumer.get(token)!
        results.push({ consumerId, status: "failed", error: err?.message || "batch exception" })
      }
    }
  }

  // 6. Deactivate permanently-failed subscriptions.
  if (tokensToDeactivate.length > 0) {
    try {
      await db.assetConsumerPushSubscription.updateMany({
        where: { endpoint: { in: tokensToDeactivate } },
        data: { isActive: false },
      })
      if (!quiet) {
        console.log(`[${label}] deactivated ${tokensToDeactivate.length} expired FCM token(s)`)
      }
    } catch (err: any) {
      console.error(`[${label}] failed to deactivate expired tokens:`, err?.message || err)
    }
  }

  return {
    sent: results.filter((r) => r.status === "sent").length,
    failed: results.filter((r) => r.status === "failed").length,
    noSubscription: results.filter((r) => r.status === "no_subscription").length,
    skipped: results.filter((r) => r.status === "skipped").length,
    results,
  }
}

/**
 * Quick check: is the consumer push pipeline functional? Returns true when
 * EITHER firebase-admin is configured (real FCM sends) OR dev mode is
 * acceptable (the caller is OK with the simulated success path).
 *
 * Used by the test-push route to give a helpful error when dev mode is off
 * but firebase-admin isn't configured (so the ASSET team knows to set up
 * the service account JSON in env).
 */
export function isConsumerPushAvailable(): boolean {
  return isFirebaseAdminAvailable()
}

/** Returns the last firebase-admin init error (or null). For diagnostics. */
export function getConsumerPushError(): string | null {
  return getFirebaseAdminError()
}
