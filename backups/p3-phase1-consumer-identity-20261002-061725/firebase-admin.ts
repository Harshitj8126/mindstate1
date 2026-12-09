// firebase-admin.ts — singleton, lazy-loaded firebase-admin SDK initializer.
//
// Used by the consumer-push-service.ts (sendConsumerPushNotification) to send
// FCM push notifications to ASSET mobile-app consumers. The ASSET mobile app
// uses the same Firebase project as MindStack (configured via env).
//
// Why firebase-admin here (when we already have an admin-free ID token
// verifier in firebase-auth-service.ts):
//   - firebase-auth-service.ts only VERIFIES ID tokens (Google JWKS — read
//     only, no service account needed).
//   - SENDING FCM push messages requires a server-side OAuth2 access token
//     scoped to the Firebase project's messaging service. The clean way to
//     get this token + the FCM v1 send API is via the firebase-admin SDK
//     (it bundles a service-account-JWT signer + token cache).
//   - Alternative: hand-rolling a JWT signer + Google's OAuth2 token
//     endpoint + the FCM v1 send endpoint. More work, more failure modes.
//     Using firebase-admin is the pragmatic choice.
//
// Configuration (read from env):
//   - FIREBASE_PROJECT_ID          (required)
//   - FIREBASE_CLIENT_EMAIL        (required, from service account JSON)
//   - FIREBASE_PRIVATE_KEY         (required, from service account JSON —
//                                   use the multi-line PEM with \n escapes
//                                   preserved by JSON.parse)
//   - FIREBASE_SERVICE_ACCOUNT_JSON (optional — if set, takes precedence
//                                    over the individual vars; useful for
//                                    one-line deploy configs)
//
// Dev mode: when NONE of the above are set, the module enters dev mode.
// `getFCMMessaging()` returns null. Callers MUST check for null and skip
// the actual FCM send (logging to console instead) — the dev path is
// documented in consumer-push-service.ts.

import type { messaging as messagingType, app as appType } from "firebase-admin"

const FIREBASE_PROJECT_ID =
  process.env.FIREBASE_PROJECT_ID || process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || ""

// Service account credentials — either as a single JSON string or as
// individual env vars. The JSON-string path is convenient for one-line deploys
// (e.g. Railway/Render env var with the whole service account JSON pasted in).
const FIREBASE_SERVICE_ACCOUNT_JSON = process.env.FIREBASE_SERVICE_ACCOUNT_JSON || ""

// Lazy-loaded singletons — only initialized when actually needed (i.e.
// when consumer-push-service.ts calls getFCMMessaging()). This keeps the
// module cheap to import in routes that don't actually send pushes.
let _app: appType.App | null = null
let _messaging: messagingType.Messaging | null = null
let _initAttempted = false
let _initError: string | null = null
// Cache the dynamically-loaded firebase-admin module (the dynamic import is
// async; we cache it so getFirebaseAdmin() can stay synchronous after the
// first successful load).
type FirebaseAdminModule = typeof import("firebase-admin")
let _adminModule: FirebaseAdminModule | null = null
let _adminModulePromise: Promise<FirebaseAdminModule | null> | null = null

/**
 * Returns true if the firebase-admin SDK can be initialized with the
 * configured env vars. When false, `getFCMMessaging()` returns null and
 * callers should fall back to the dev-mode log path.
 *
 * The check is cheap (no network, just env-var presence) — call freely.
 */
export function isFirebaseAdminAvailable(): boolean {
  if (!FIREBASE_PROJECT_ID) return false
  if (FIREBASE_SERVICE_ACCOUNT_JSON) return true
  // Individual vars path: need client email + private key
  return !!(process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY)
}

/** Returns the last init error message (for diagnostics). Null if no error. */
export function getFirebaseAdminError(): string | null {
  return _initError
}

/**
 * Lazy-load the firebase-admin module via dynamic import. The module is
 * ~1MB — we don't want to pay the import cost on every route that just
 * imports this file. Only routes that actually send pushes pay it.
 *
 * Returns the cached module on subsequent calls.
 */
async function loadAdminModule(): Promise<typeof import("firebase-admin") | null> {
  if (_adminModule) return _adminModule
  if (_adminModulePromise) return _adminModulePromise
  _adminModulePromise = (async () => {
    try {
      const mod = await import("firebase-admin")
      _adminModule = mod
      return mod
    } catch (err: any) {
      _initError = `firebase-admin import failed: ${err?.message || err}`
      console.error(`[firebase-admin] ${_initError}`)
      return null
    } finally {
      _adminModulePromise = null
    }
  })()
  return _adminModulePromise
}

/**
 * Lazily initialize the firebase-admin SDK + return the app instance.
 * Returns null when dev mode (no creds) or when init failed.
 *
 * Errors are logged once + cached so we don't spam the log on every send.
 * The cached `_initError` is exposed via `getFirebaseAdminError()`.
 */
export async function getFirebaseAdmin(): Promise<appType.App | null> {
  if (_app) return _app
  if (_initAttempted) return null  // already tried + failed; don't retry

  if (!isFirebaseAdminAvailable()) {
    _initAttempted = true
    _initError = "Firebase Admin SDK not configured (FIREBASE_PROJECT_ID + FIREBASE_SERVICE_ACCOUNT_JSON or FIREBASE_CLIENT_EMAIL+FIREBASE_PRIVATE_KEY env vars missing). Running in dev mode — FCM sends will be logged but not actually sent."
    console.warn(`[firebase-admin] ${_initError}`)
    return null
  }

  try {
    const admin = await loadAdminModule()
    if (!admin) {
      _initAttempted = true
      return null
    }

    // Parse the service account — either from the JSON env var or from
    // the individual env vars.
    let serviceAccount: any
    if (FIREBASE_SERVICE_ACCOUNT_JSON) {
      serviceAccount = JSON.parse(FIREBASE_SERVICE_ACCOUNT_JSON)
    } else {
      serviceAccount = {
        type: "service_account",
        project_id: FIREBASE_PROJECT_ID,
        private_key_id: process.env.FIREBASE_PRIVATE_KEY_ID || "",
        private_key: (process.env.FIREBASE_PRIVATE_KEY || "").replace(/\\n/g, "\n"),
        client_email: process.env.FIREBASE_CLIENT_EMAIL || "",
        client_id: process.env.FIREBASE_CLIENT_ID || "",
        auth_uri: "https://accounts.google.com/o/oauth2/auth",
        token_uri: "https://oauth2.googleapis.com/token",
        auth_provider_x509_cert_url: "https://www.googleapis.com/oauth2/v1/certs",
        client_x509_cert_url: process.env.FIREBASE_CLIENT_X509_CERT_URL || "",
      }
    }

    // Initialize with a deterministic name so hot-reload doesn't leak
    // multiple app instances. If an app with this name already exists,
    // reuse it (firebase-admin throws on duplicate init).
    const APP_NAME = "mindstack-fcm"
    try {
      _app = admin.app(APP_NAME) as unknown as appType.App
    } catch {
      // App doesn't exist yet — create it.
      _app = admin.initializeApp(
        {
          credential: admin.credential.cert(serviceAccount),
          projectId: FIREBASE_PROJECT_ID,
        },
        APP_NAME,
      ) as unknown as appType.App
    }
    _initAttempted = true
    _initError = null
    console.log(`[firebase-admin] initialized for project ${FIREBASE_PROJECT_ID}`)
    return _app
  } catch (err: any) {
    _initAttempted = true
    _initError = `firebase-admin init failed: ${err?.message || err}`
    console.error(`[firebase-admin] ${_initError}`)
    return null
  }
}

/**
 * Return the FCM Messaging singleton, or null when dev mode / init failed.
 *
 * Callers MUST check for null + fall back to a dev-mode log path. DO NOT
 * call .send() / .sendEachForMulticast() on a null return.
 */
export async function getFCMMessaging(): Promise<messagingType.Messaging | null> {
  if (_messaging) return _messaging
  const app = await getFirebaseAdmin()
  if (!app) return null
  try {
    _messaging = (app as any).messaging()
    return _messaging
  } catch (err: any) {
    console.error(`[firebase-admin] messaging() failed: ${err?.message || err}`)
    return null
  }
}

/**
 * Reset the singleton state — used by tests to force a re-init after
 * env changes. NOT called in production code paths.
 */
export function _resetFirebaseAdminForTests(): void {
  if (_app) {
    try {
      ;(_app as any).delete()
    } catch {
      // ignore
    }
  }
  _app = null
  _messaging = null
  _initAttempted = false
  _initError = null
  _adminModule = null
  _adminModulePromise = null
}
