// asset-consumer-auth.ts — consumer-side auth helper for the ASSET mobile app.
//
// ASSET is a SEPARATE consumer-facing mobile app. The MindStack backend
// serves BOTH the business-side routes (auth via MindStack business JWT
// via `getAuthContext`) AND the consumer-side routes
// (/api/v1/asset/consumer/* — auth via Firebase ID token via this helper).
//
// This is the consumer-side equivalent of `getAuthContext`. It:
//   1. Reads `Authorization: Bearer <firebase_id_token>` from the request.
//   2. Verifies the Firebase ID token via the existing
//      `verifyFirebaseIdToken()` in firebase-auth-service.ts (admin-free —
//      uses Google's public JWKS).
//   3. Find-or-creates an `AssetConsumer` row keyed by `firebaseUid`.
//      Consumers aren't tenants — they don't get a Tenant row, they don't
//      get a chatbot, they don't get scheduled jobs. They're just a row in
//      AssetConsumer that lets us target them with pushes + remember their
//      follows/preferences across sessions.
//   4. Returns the AssetConsumer row (+ the verified Firebase user data,
//      in case the route wants to update phone/email from the latest
//      Firebase claim).
//
// Returns null when:
//   - No Bearer token in the request.
//   - Token verification fails (invalid, expired, bad signature, etc.).
//
// Routes that use this helper should return 401 when null is returned.

import { db } from "./db"
import { verifyFirebaseIdToken, type FirebaseVerifiedUser } from "./firebase-auth-service"

export interface AssetConsumerAuthContext {
  consumer: Awaited<ReturnType<typeof db.assetConsumer.findUnique>> & {
    id: string
    firebaseUid: string
  }
  firebaseUser: FirebaseVerifiedUser
  isNewConsumer: boolean
}

/**
 * Read the Bearer token from `Authorization` header OR from the
 * `firebaseIdToken` field in the JSON body (some routes accept the token
 * in the body for convenience — e.g. signup).
 *
 * The body-path fallback is used by routes where the frontend prefers
 * sending the token in the body (e.g. POST /signup with
 * `{ firebaseIdToken, displayName, city }`). The header path is the
 * standard for auth.
 */
export function extractFirebaseIdToken(req: Request): string | null {
  // Try the Authorization header first.
  const auth = req.headers.get("authorization")
  if (auth?.startsWith("Bearer ")) {
    return auth.slice(7).trim()
  }
  // Also accept cookie-based tokens for web contexts (unlikely for a
  // mobile app but defensive).
  const cookie = req.headers.get("cookie") || ""
  const match = cookie.match(/asset_consumer_token=([^;]+)/)
  if (match) return match[1]
  return null
}

/**
 * Find-or-create an AssetConsumer row keyed by firebaseUid. Returns the
 * row + whether it was newly created. The phone/email from the Firebase
 * verified user are merged into the row (so if the consumer changed their
// phone in Firebase, we keep our copy in sync).
 *
 * Does NOT update `lastActiveAt` here — that's done explicitly by routes
 * that represent real activity (signup, me). For pure programmatic routes
 * (push-subscribe), we don't want to bump lastActiveAt on every token
 * refresh.
 */
export async function findOrCreateAssetConsumer(
  firebaseUser: FirebaseVerifiedUser,
  profile?: { displayName?: string; city?: string; preferredLanguage?: string },
): Promise<{ consumer: NonNullable<Awaited<ReturnType<typeof db.assetConsumer.findUnique>>>; isNew: boolean }> {
  // 1. Look up by firebaseUid.
  const existing = await db.assetConsumer.findUnique({
    where: { firebaseUid: firebaseUser.uid },
  })
  if (existing) {
    // Merge phone/email from the latest Firebase claim. Don't overwrite
    // fields the consumer has set in their profile (displayName, city,
    // preferredCategories, preferredLanguage) — only patch the fields
    // that come from Firebase Auth.
    const patch: Record<string, any> = {}
    if (firebaseUser.phoneNumber && firebaseUser.phoneNumber !== existing.phone) {
      patch.phone = firebaseUser.phoneNumber
    }
    if (firebaseUser.email && firebaseUser.email !== existing.email) {
      patch.email = firebaseUser.email
    }
    if (firebaseUser.name && !existing.displayName) {
      patch.displayName = firebaseUser.name
    }
    // profile.displayName / city / preferredLanguage from the signup
    // route are only applied on the create path — if the consumer is
    // already created, they edit these via PATCH /profile instead.
    if (Object.keys(patch).length > 0) {
      const updated = await db.assetConsumer.update({
        where: { id: existing.id },
        data: patch,
      })
      return { consumer: updated, isNew: false }
    }
    return { consumer: existing, isNew: false }
  }

  // 2. New consumer — create the row.
  const created = await db.assetConsumer.create({
    data: {
      firebaseUid: firebaseUser.uid,
      phone: firebaseUser.phoneNumber || null,
      email: firebaseUser.email || null,
      displayName: profile?.displayName || firebaseUser.name || null,
      city: profile?.city || null,
      preferredLanguage: profile?.preferredLanguage || null,
      lastActiveAt: new Date(),
    },
  })
  return { consumer: created, isNew: true }
}

/**
 * Verify the Firebase ID token from the request + find-or-create the
 * AssetConsumer row. Returns null when the token is missing or invalid.
 *
 * Routes call this at the top of their handler:
 *
 *   const ctx = await getAssetConsumerFromRequest(req)
 *   if (!ctx) return errorResponse("Not authenticated", 401)
 *   // use ctx.consumer.id, ctx.firebaseUser, ctx.isNewConsumer
 *
 * The optional `profile` arg is for the signup route — it lets the
 * caller pass displayName / city / preferredLanguage from the request
 * body, which are applied to the consumer row ONLY on first creation.
 * Subsequent calls (with the same firebaseUid) ignore these fields.
 */
export async function getAssetConsumerFromRequest(
  req: Request,
  opts?: {
    /** Profile fields to apply ONLY on first consumer creation. */
    profile?: { displayName?: string; city?: string; preferredLanguage?: string }
    /** When true, also accept firebaseIdToken from the JSON body. */
    allowBodyToken?: boolean
    /** The parsed JSON body, when allowBodyToken=true. */
    body?: any
  },
): Promise<AssetConsumerAuthContext | null> {
  // 1. Extract the Firebase ID token.
  let idToken = extractFirebaseIdToken(req)
  if (!idToken && opts?.allowBodyToken && opts.body?.firebaseIdToken) {
    idToken = opts.body.firebaseIdToken
  }
  if (!idToken) return null

  // 2. Verify the token. Throws on invalid/expired — we catch + return null.
  let firebaseUser: FirebaseVerifiedUser
  try {
    firebaseUser = await verifyFirebaseIdToken(idToken)
  } catch (err: any) {
    console.warn(`[asset-consumer-auth] token verification failed: ${err?.message || err}`)
    return null
  }
  if (!firebaseUser.uid) return null

  // 3. Find-or-create the AssetConsumer row.
  try {
    const { consumer, isNew } = await findOrCreateAssetConsumer(firebaseUser, opts?.profile)
    return { consumer: consumer as AssetConsumerAuthContext["consumer"], firebaseUser, isNewConsumer: isNew }
  } catch (err: any) {
    console.error(`[asset-consumer-auth] findOrCreateAssetConsumer failed: ${err?.message || err}`)
    return null
  }
}
