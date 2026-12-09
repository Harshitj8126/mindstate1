// tests/phase1-asset-consumer.test.ts
//
// Phase 1 — ASSET consumer identity + push infrastructure end-to-end test.
// Calls the new API routes via fetch against the dev server, verifies DB
// state via direct Prisma. Uses a fake Firebase ID token (dev mode skips
// signature verification since FIREBASE_PROJECT_ID isn't set in .env).
//
// Run via: `bun tests/phase1-asset-consumer.test.ts`
//
// Test plan:
//   1. Seeds a test tenant + published storefront (for the follow flow).
//   2. Calls /signup with a fake Firebase ID token → verifies AssetConsumer row.
//   3. Calls /push-subscribe with a fake FCM token → verifies subscription row.
//   4. Calls /follow for the test tenant → verifies follow row + optedInToAlerts=false.
//   5. Calls /alerts-toggle to turn on alerts → verifies the follow row is updated.
//   6. Calls /promo-opt-in with optedIn=true + categories ["retail","restaurant"]
//      → verifies optedInToPromo=true + 3 preference rows (promo_global,
//      promo_retail, promo_restaurant).
//   7. Calls /me → verifies the full profile shape (consumer + follows + preferences).
//   8. Calls /test-push → verifies the send result (dev mode: simulated success).
//   9. Calls /unfollow → verifies the follow row is deleted.
//   10. Cleanup: delete the test consumer + test tenant.
//
// All assertions are simple equality / truthy checks + the test exits with
// code 0 on success, 1 on failure. No test framework — direct bun script.

import { db } from "../src/lib/db"

// ─── Helpers ──────────────────────────────────────────────────────────────
const BASE = process.env.TEST_BASE_URL || "http://localhost:3000"
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

let passed = 0
let failed = 0
function assert(cond: boolean, label: string) {
  if (cond) {
    passed++
    console.log(`  ✓ ${label}`)
  } else {
    failed++
    console.error(`  ✗ ${label}`)
  }
}
function assertEqual(actual: any, expected: any, label: string) {
  const eq = JSON.stringify(actual) === JSON.stringify(expected)
  if (eq) {
    passed++
    console.log(`  ✓ ${label}`)
  } else {
    failed++
    console.error(`  ✗ ${label} — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  }
}

/**
 * Build a fake Firebase ID token. Format: base64url(header).base64url(payload).base64url(signature).
 * The dev-mode verifyFirebaseIdToken() doesn't verify the signature — it just
 * decodes the payload. We give a valid-looking 3-part JWT.
 */
function fakeFirebaseIdToken(uid: string, phone?: string, email?: string): string {
  const header = { alg: "RS256", typ: "JWT", kid: "test-kid" }
  const payload: any = {
    iss: `https://securetoken.google.com/test-project`,
    aud: "test-project",
    user_id: uid,
    sub: uid,
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 3600,
    firebase: { sign_in_provider: phone ? "phone" : "google.com" },
  }
  if (phone) payload.phone_number = phone
  if (email) {
    payload.email = email
    payload.email_verified = true
  }
  const enc = (o: any) => Buffer.from(JSON.stringify(o)).toString("base64url")
  return `${enc(header)}.${enc(payload)}.fake-signature`
}

// ─── Main test runner ──────────────────────────────────────────────────────
async function run() {
  console.log("=== Phase 1: ASSET consumer identity + push infrastructure test ===")
  console.log(`Base URL: ${BASE}\n`)

  // ─── Step 0: seed a test tenant + published storefront ────────────────────
  console.log("Step 0: seed test tenant + storefront...")
  const testTenantName = `Phase1 Test Tenant ${Date.now()}`
  const tenant = await db.tenant.create({
    data: {
      name: testTenantName,
      businessType: "retail",
      planTier: "professional",
      status: "active",
      profileComplete: true,
    },
  })
  const chatbot = await db.chatbot.create({
    data: {
      tenantId: tenant.id,
      name: "Phase1 AI",
      language: "auto",
      tone: "friendly",
      isActive: true,
      businessHoursStart: "09:00",
      businessHoursEnd: "21:00",
      fallbackMsg: "Sorry, we can't help with that.",
      escalationMsg: "Please call us.",
    },
  })
  const storefront = await db.assetStorefront.create({
    data: {
      tenantId: tenant.id,
      slug: `phase1-test-${Date.now()}`,
      name: testTenantName,
      tagline: "Phase 1 test storefront",
      isPublished: true,
      publishedAt: new Date(),
    },
  })
  console.log(`  Seeded tenant ${tenant.id} + storefront ${storefront.id}\n`)

  // Unique Firebase UID + phone for this test run (so we don't collide with
  // any leftover rows from prior runs).
  const firebaseUid = `phase1-test-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  const phone = "+9199999" + Math.floor(Math.random() * 100000).toString().padStart(5, "0")
  const idToken = fakeFirebaseIdToken(firebaseUid, phone)
  const fcmToken = `fake-fcm-token-${Date.now()}-${Math.random().toString(36).slice(2, 20)}`
  const authHeaders = { "Authorization": `Bearer ${idToken}`, "Content-Type": "application/json" }

  let consumerId: string | null = null

  // ─── Step 1: signup ────────────────────────────────────────────────────
  console.log("Step 1: POST /api/v1/asset/consumer/signup...")
  {
    const res = await fetch(`${BASE}/api/v1/asset/consumer/signup`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        firebaseIdToken: idToken,
        displayName: "Phase1 Test Consumer",
        city: "Mumbai",
        preferredLanguage: "en",
      }),
    })
    assertEqual(res.status, 200, "signup returns 200")
    const data = await res.json()
    assert(!!data.consumer, "signup response has consumer object")
    assertEqual(data.consumer.firebaseUid, firebaseUid, "consumer.firebaseUid matches")
    assertEqual(data.consumer.phone, phone, "consumer.phone matches")
    assertEqual(data.consumer.city, "Mumbai", "consumer.city matches")
    assertEqual(data.consumer.optedInToPromo, false, "consumer.optedInToPromo defaults to false")
    assertEqual(data.isNewConsumer, true, "isNewConsumer=true on first signup")
    consumerId = data.consumer.id

    // Verify the row exists in the DB.
    const dbRow = await db.assetConsumer.findUnique({ where: { id: consumerId } })
    assert(!!dbRow, "AssetConsumer row exists in DB")
    assertEqual(dbRow?.firebaseUid, firebaseUid, "DB consumer.firebaseUid matches")
    assertEqual(dbRow?.phone, phone, "DB consumer.phone matches")
  }
  console.log()

  // ─── Step 2: idempotent re-signup ───────────────────────────────────────
  console.log("Step 2: idempotent re-signup (same firebaseUid)...")
  {
    const res = await fetch(`${BASE}/api/v1/asset/consumer/signup`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ firebaseIdToken: idToken }),
    })
    const data = await res.json()
    assertEqual(res.status, 200, "re-signup returns 200")
    assertEqual(data.consumer.id, consumerId, "re-signup returns the same consumer ID")
    assertEqual(data.isNewConsumer, false, "isNewConsumer=false on second signup")
  }
  console.log()

  // ─── Step 3: push-subscribe ────────────────────────────────────────────
  console.log("Step 3: POST /api/v1/asset/consumer/push-subscribe...")
  {
    const res = await fetch(`${BASE}/api/v1/asset/consumer/push-subscribe`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        firebaseIdToken: idToken,
        fcmToken,
        platform: "android",
        appVersion: "1.0.0-test",
      }),
    })
    assertEqual(res.status, 200, "push-subscribe returns 200")
    const data = await res.json()
    assertEqual(data.success, true, "push-subscribe response.success=true")

    // Verify the subscription row in the DB.
    const sub = await db.assetConsumerPushSubscription.findUnique({
      where: { endpoint: fcmToken },
    })
    assert(!!sub, "AssetConsumerPushSubscription row exists")
    assertEqual(sub?.consumerId, consumerId, "subscription.consumerId matches")
    assertEqual(sub?.platform, "android", "subscription.platform=android")
    assertEqual(sub?.isActive, true, "subscription.isActive=true")
  }
  console.log()

  // ─── Step 4: push-subscribe again (same token) — idempotent ─────────────
  console.log("Step 4: push-subscribe again (same token, idempotent)...")
  {
    const res = await fetch(`${BASE}/api/v1/asset/consumer/push-subscribe`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        firebaseIdToken: idToken,
        fcmToken,
        platform: "android",
        appVersion: "1.0.1-test",
      }),
    })
    const data = await res.json()
    assertEqual(res.status, 200, "second push-subscribe returns 200")

    // Verify only ONE row exists for this endpoint.
    const subs = await db.assetConsumerPushSubscription.findMany({
      where: { endpoint: fcmToken },
    })
    assertEqual(subs.length, 1, "only one subscription row for this endpoint (upsert)")
  }
  console.log()

  // ─── Step 5: follow ──────────────────────────────────────────────────────
  console.log("Step 5: POST /api/v1/asset/consumer/follow...")
  {
    const res = await fetch(`${BASE}/api/v1/asset/consumer/follow`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        firebaseIdToken: idToken,
        tenantId: tenant.id,
      }),
    })
    assertEqual(res.status, 200, "follow returns 200")
    const data = await res.json()
    assertEqual(data.follow.tenantId, tenant.id, "follow.tenantId matches")
    assertEqual(data.follow.optedInToAlerts, false, "follow.optedInToAlerts defaults to false")

    // Verify the follow row.
    const follow = await db.assetConsumerFollow.findUnique({
      where: { consumerId_tenantId: { consumerId: consumerId!, tenantId: tenant.id } },
    })
    assert(!!follow, "AssetConsumerFollow row exists")
    assertEqual(follow?.optedInToAlerts, false, "DB follow.optedInToAlerts=false")
  }
  console.log()

  // ─── Step 6: alerts-toggle ──────────────────────────────────────────────
  console.log("Step 6: POST /api/v1/asset/consumer/alerts-toggle (turn alerts on)...")
  {
    const res = await fetch(`${BASE}/api/v1/asset/consumer/alerts-toggle`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        firebaseIdToken: idToken,
        tenantId: tenant.id,
        optedInToAlerts: true,
      }),
    })
    assertEqual(res.status, 200, "alerts-toggle returns 200")
    const data = await res.json()
    assertEqual(data.success, true, "alerts-toggle response.success=true")
    assertEqual(data.optedInToAlerts, true, "alerts-toggle optedInToAlerts=true")

    const follow = await db.assetConsumerFollow.findUnique({
      where: { consumerId_tenantId: { consumerId: consumerId!, tenantId: tenant.id } },
    })
    assertEqual(follow?.optedInToAlerts, true, "DB follow.optedInToAlerts=true after toggle")
  }
  console.log()

  // ─── Step 7: promo-opt-in ─────────────────────────────────────────────────
  console.log("Step 7: POST /api/v1/asset/consumer/promo-opt-in (opt in + categories)...")
  {
    const res = await fetch(`${BASE}/api/v1/asset/consumer/promo-opt-in`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        firebaseIdToken: idToken,
        optedIn: true,
        categories: ["retail", "restaurant"],
      }),
    })
    assertEqual(res.status, 200, "promo-opt-in returns 200")
    const data = await res.json()
    assertEqual(data.consumer.optedInToPromo, true, "consumer.optedInToPromo=true")

    // Verify 3 preference rows: promo_global, promo_retail, promo_restaurant.
    const prefs = await db.assetConsumerNotificationPreference.findMany({
      where: { consumerId: consumerId! },
    })
    assertEqual(prefs.length, 3, "3 preference rows created")
    const prefTypes = prefs.map((p) => p.type).sort()
    assertEqual(prefTypes, ["promo_global", "promo_retail", "promo_restaurant"].sort(), "preference types match")
    assert(prefs.every((p) => p.isOptedIn === true), "all preferences isOptedIn=true")

    // Verify the consumer's optedInToPromo flag is flipped in the DB.
    const consumer = await db.assetConsumer.findUnique({ where: { id: consumerId! } })
    assertEqual(consumer?.optedInToPromo, true, "DB consumer.optedInToPromo=true")
    assert(!!consumer?.optedInAt, "DB consumer.optedInAt is set")
  }
  console.log()

  // ─── Step 8: me ──────────────────────────────────────────────────────────
  console.log("Step 8: GET /api/v1/asset/consumer/me...")
  {
    const res = await fetch(`${BASE}/api/v1/asset/consumer/me`, {
      headers: authHeaders,
    })
    assertEqual(res.status, 200, "me returns 200")
    const data = await res.json()
    assert(!!data.consumer, "me response has consumer object")
    assertEqual(data.consumer.id, consumerId, "me consumer.id matches")
    assertEqual(data.consumer.optedInToPromo, true, "me consumer.optedInToPromo=true")
    assertEqual(data.consumer.follows.length, 1, "me has 1 follow")
    assertEqual(data.consumer.follows[0].tenantId, tenant.id, "me follow.tenantId matches")
    assertEqual(data.consumer.follows[0].storefrontName, testTenantName, "me follow.storefrontName matches")
    assertEqual(data.consumer.follows[0].optedInToAlerts, true, "me follow.optedInToAlerts=true")
    assertEqual(data.consumer.preferences.length, 3, "me has 3 preferences")
  }
  console.log()

  // ─── Step 9: profile update ──────────────────────────────────────────────
  console.log("Step 9: PATCH /api/v1/asset/consumer/profile...")
  {
    const res = await fetch(`${BASE}/api/v1/asset/consumer/profile`, {
      method: "PATCH",
      headers: authHeaders,
      body: JSON.stringify({
        firebaseIdToken: idToken,
        displayName: "Updated Name",
        preferredCategories: ["retail", "restaurant", "salon"],
        latitude: 19.076,
        longitude: 72.8777,
      }),
    })
    assertEqual(res.status, 200, "profile returns 200")
    const data = await res.json()
    assertEqual(data.consumer.displayName, "Updated Name", "profile updated displayName")
    assertEqual(data.consumer.preferredCategories, ["retail", "restaurant", "salon"], "profile updated preferredCategories")
    assertEqual(data.consumer.latitude, 19.076, "profile updated latitude")
    assertEqual(data.consumer.longitude, 72.8777, "profile updated longitude")
  }
  console.log()

  // ─── Step 10: test-push (dev-only) ──────────────────────────────────────
  console.log("Step 10: POST /api/v1/asset/consumer/test-push (dev-only)...")
  {
    const res = await fetch(`${BASE}/api/v1/asset/consumer/test-push`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        firebaseIdToken: idToken,
        title: "Test from Phase 1",
        body: "If you see this, ASSET consumer push works ✓",
      }),
    })
    assertEqual(res.status, 200, "test-push returns 200")
    const data = await res.json()
    assert(typeof data.sent === "number", "test-push returns sent count")
    assert(typeof data.devMode === "boolean", "test-push returns devMode flag")
    // In dev mode (no firebase-admin creds), the consumer has 1 subscription
    // (we created one in Step 3), so sent should be 1.
    assertEqual(data.sent, 1, "test-push sent 1 (simulated in dev mode)")
    assertEqual(data.noSubscription, 0, "test-push noSubscription=0 (consumer has 1 subscription)")
  }
  console.log()

  // ─── Step 11: promo-opt-out ──────────────────────────────────────────
  console.log("Step 11: POST /api/v1/asset/consumer/promo-opt-in (opt out)...")
  {
    const res = await fetch(`${BASE}/api/v1/asset/consumer/promo-opt-in`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        firebaseIdToken: idToken,
        optedIn: false,
      }),
    })
    assertEqual(res.status, 200, "promo-opt-out returns 200")
    const data = await res.json()
    assertEqual(data.consumer.optedInToPromo, false, "consumer.optedInToPromo=false after opt-out")

    // Verify all promo_* preferences are isOptedIn=false.
    const prefs = await db.assetConsumerNotificationPreference.findMany({
      where: { consumerId: consumerId!, type: { startsWith: "promo_" } },
    })
    assert(prefs.every((p) => p.isOptedIn === false), "all promo preferences isOptedIn=false after opt-out")
  }
  console.log()

  // ─── Step 12: unfollow ───────────────────────────────────────────────
  console.log("Step 12: POST /api/v1/asset/consumer/unfollow...")
  {
    const res = await fetch(`${BASE}/api/v1/asset/consumer/unfollow`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        firebaseIdToken: idToken,
        tenantId: tenant.id,
      }),
    })
    assertEqual(res.status, 200, "unfollow returns 200")

    // Verify the follow row is deleted.
    const follow = await db.assetConsumerFollow.findUnique({
      where: { consumerId_tenantId: { consumerId: consumerId!, tenantId: tenant.id } },
    })
    assert(follow === null, "AssetConsumerFollow row deleted after unfollow")
  }
  console.log()

  // ─── Step 13: push-unsubscribe ───────────────────────────────────────
  console.log("Step 13: POST /api/v1/asset/consumer/push-unsubscribe...")
  {
    const res = await fetch(`${BASE}/api/v1/asset/consumer/push-unsubscribe`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        firebaseIdToken: idToken,
        fcmToken,
      }),
    })
    assertEqual(res.status, 200, "push-unsubscribe returns 200")

    const sub = await db.assetConsumerPushSubscription.findUnique({
      where: { endpoint: fcmToken },
    })
    assertEqual(sub?.isActive, false, "subscription.isActive=false after unsubscribe")
  }
  console.log()

  // ─── Step 14: auth — missing token returns 401 ────────────────────────
  console.log("Step 14: auth — missing token returns 401...")
  {
    const res = await fetch(`${BASE}/api/v1/asset/consumer/me`, {
      headers: { "Content-Type": "application/json" },
    })
    assertEqual(res.status, 401, "missing token returns 401")

    const res2 = await fetch(`${BASE}/api/v1/asset/consumer/me`, {
      headers: { "Authorization": "Bearer garbage.token.here", "Content-Type": "application/json" },
    })
    assertEqual(res2.status, 401, "invalid token returns 401")
  }
  console.log()

  // ─── Cleanup ──────────────────────────────────────────────────────────
  console.log("Cleanup: delete test rows...")
  {
    await db.assetConsumerPushSubscription.deleteMany({ where: { consumerId: consumerId! } })
    await db.assetConsumerNotificationPreference.deleteMany({ where: { consumerId: consumerId! } })
    await db.assetConsumerFollow.deleteMany({ where: { consumerId: consumerId! } })
    await db.assetConsumer.delete({ where: { id: consumerId! } })
    await db.assetStorefront.delete({ where: { id: storefront.id } })
    await db.chatbot.delete({ where: { id: chatbot.id } })
    await db.tenant.delete({ where: { id: tenant.id } })
    console.log("  Cleanup complete.")
  }

  // ─── Summary ────────────────────────────────────────────────────────
  console.log(`\n=== Test summary: ${passed} passed, ${failed} failed ===`)
  await db.$disconnect()
  process.exit(failed === 0 ? 0 : 1)
}

run().catch((err) => {
  console.error("Test runner crashed:", err)
  process.exit(1)
})
