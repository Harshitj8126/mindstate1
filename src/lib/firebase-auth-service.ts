// ════════════════════════════════════════════════════════════════════════════
// PHASE 11 — FIREBASE AUTH SERVICE — backend ID token verification
// ════════════════════════════════════════════════════════════════════════════
//
// Verifies Firebase ID tokens without the firebase-admin SDK by using
// Google's public JWKS + Node's crypto module. The founder only needs to
// set FIREBASE_PROJECT_ID (no service account JSON file required).
//
// 2-step auth flow (PHASE-11-FIREBASE-CONFIG):
//   Step 1: User authenticates via Google / Apple / phone / email+password.
//           We create a placeholder Tenant with profileComplete=false and NO
//           trial (no trialEndsAt, no currentPeriodEnd). The subscription row
//           stays status="trialing" but with null trial dates.
//   Step 2: User completes the business profile form (businessName, type,
//           city, plan tier). completeBusinessProfile() flips profileComplete
//           to true, starts the 14-day trial (trialEndsAt + currentPeriodEnd
//           = now + 14d), seeds the default chatbot + scheduled jobs.
//
// Public API:
//   • verifyFirebaseIdToken(idToken) → { uid, email, name?, picture?, phone_number? }
//   • findOrCreateUserFromFirebase(firebaseUser, businessSetup?) → { user, tenant, isNewTenant }
//   • completeBusinessProfile(tenantId, businessSetup) → { tenant, user, chatbot }
//   • signInWithFirebase(idToken, businessSetup?) → { user, tenant, token, isNewTenant, needsBusinessSetup }

import { db } from "./db"
import { signToken } from "./auth"
import { logEvent } from "./api-helpers"

const FIREBASE_PROJECT_ID = process.env.FIREBASE_PROJECT_ID || process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || ""
const FIREBASE_DEV_MODE = !FIREBASE_PROJECT_ID
const GOOGLE_JWKS_URL = "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com"

export interface FirebaseVerifiedUser {
  uid: string
  email: string | null
  emailVerified: boolean
  name: string | null
  picture: string | null
  phoneNumber: string | null
  providerId: string | null
  firebaseClaims: Record<string, any>
}

export interface FirebaseBusinessSetup {
  businessName?: string
  businessType?: string
  customSector?: string
  city?: string
  whatsappNumber?: string
  planTier?: string
}

export interface SignInWithFirebaseResult {
  success: boolean
  user?: { id: string; email: string; name: string | null; role: string }
  tenant?: { id: string; name: string; businessType: string; profileComplete?: boolean }
  token?: string
  isNewTenant?: boolean
  needsBusinessSetup?: boolean
  error?: string
}

export interface CompleteBusinessProfileResult {
  success: boolean
  tenant?: any
  user?: any
  chatbot?: any
  error?: string
}

let jwksCache: { keys: any[]; fetchedAt: number } | null = null
const JWKS_CACHE_TTL = 6 * 60 * 60 * 1000

async function fetchGoogleJwks(): Promise<any[]> {
  if (jwksCache && Date.now() - jwksCache.fetchedAt < JWKS_CACHE_TTL) return jwksCache.keys
  const res = await fetch(GOOGLE_JWKS_URL)
  if (!res.ok) throw new Error(`JWKS fetch failed: ${res.status}`)
  const data: any = await res.json()
  const keys = Object.entries(data).map(([kid, cert]: [string, any]) => ({
    kid, kty: "RSA", alg: "RS256", use: "sig",
    x5c: [cert.replace(/-----BEGIN CERTIFICATE-----|\n|-----END CERTIFICATE-----/g, "")],
  }))
  jwksCache = { keys, fetchedAt: Date.now() }
  return keys
}

export async function verifyFirebaseIdToken(idToken: string): Promise<FirebaseVerifiedUser> {
  if (!idToken || idToken.split(".").length !== 3) throw new Error("Invalid ID token format")
  const [headerB64, payloadB64, signatureB64] = idToken.split(".")
  const header = JSON.parse(Buffer.from(headerB64, "base64url").toString())
  const payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString())

  if (FIREBASE_DEV_MODE) {
    console.warn("[firebase-auth] DEV MODE — skipping ID token signature verification. Set FIREBASE_PROJECT_ID for production.")
    return decodePayloadToUser(payload)
  }

  if (payload.aud !== FIREBASE_PROJECT_ID) throw new Error(`Invalid token audience: expected ${FIREBASE_PROJECT_ID}, got ${payload.aud}`)
  const expectedIss = `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`
  if (payload.iss !== expectedIss) throw new Error(`Invalid token issuer: expected ${expectedIss}, got ${payload.iss}`)
  const now = Math.floor(Date.now() / 1000)
  if (payload.exp && payload.exp < now) throw new Error("Token expired")
  if (payload.iat && Math.abs(now - payload.iat) > 300) throw new Error("Token iat is too far from now")

  const crypto = await import("crypto")
  const jwks = await fetchGoogleJwks()
  const key = jwks.find((k) => k.kid === header.kid)
  if (!key) throw new Error(`No public key found for kid ${header.kid}`)
  const cert = `-----BEGIN CERTIFICATE-----\n${key.x5c[0]}\n-----END CERTIFICATE-----`
  const verifier = crypto.createVerify("RSA-SHA256")
  verifier.update(`${headerB64}.${payloadB64}`)
  const signature = Buffer.from(signatureB64, "base64url")
  if (!verifier.verify(cert, signature)) throw new Error("Signature verification failed")
  return decodePayloadToUser(payload)
}

function decodePayloadToUser(payload: any): FirebaseVerifiedUser {
  const firebase = payload.firebase || {}
  const signInProvider = firebase.sign_in_provider || "unknown"
  return {
    uid: payload.user_id || payload.sub || "",
    email: payload.email || null,
    emailVerified: payload.email_verified === true || payload.email_verified === "true",
    name: payload.name || null,
    picture: payload.picture || null,
    phoneNumber: payload.phone_number || null,
    providerId: signInProvider === "phone" ? "phone" : signInProvider === "google.com" ? "google.com" : signInProvider === "apple.com" ? "apple.com" : signInProvider,
    firebaseClaims: firebase,
  }
}

// ─── Default scheduled jobs (used by both email/password + Firebase signup) ──
// Defined here so completeBusinessProfile() can seed them idempotently when the
// business profile is completed. The same set is seeded by the legacy
// /api/v1/auth/signup route at signup time (full signup with businessName).
export const DEFAULT_SCHEDULED_JOBS = [
  { jobType: "daily_recommendation", cronPattern: "0 10 * * *", config: "{}" },
  { jobType: "broadcast_send", cronPattern: "*/10 * * * *", config: "{}" },
  { jobType: "reminder_dispatch", cronPattern: "0 9 * * *", config: "{}" },
  { jobType: "report_generate", cronPattern: "0 20 * * *", config: "{}" },
  { jobType: "auto_execute_tier0", cronPattern: "*/30 * * * *", config: "{}" },
  { jobType: "daily_checklist", cronPattern: "0 8 * * *", config: "{}" },
] as const

// ─── findOrCreateUserFromFirebase ────────────────────────────────────────────
//
// 2-step flow: NEW users get a placeholder Tenant with profileComplete=false
// and NO trial. The trial + chatbot + scheduled jobs are seeded when the
// user completes the business profile form (Step 2) via
// completeBusinessProfile(). Existing users are returned as-is so the route
// can decide whether to redirect them to the business profile form.
//
// `businessSetup` is accepted for backward compatibility but is NOT used to
// start the trial anymore — it's only consulted to pre-fill the placeholder
// tenant name (so existing callers that still pass it don't break).
export async function findOrCreateUserFromFirebase(
  firebaseUser: FirebaseVerifiedUser,
  businessSetup?: FirebaseBusinessSetup,
): Promise<{ user: any; tenant: any; isNewTenant: boolean }> {
  // 1) By email
  if (firebaseUser.email) {
    const existing = await db.user.findUnique({
      where: { email: firebaseUser.email.toLowerCase() },
      include: { tenant: true },
    })
    if (existing && existing.tenant) {
      await db.user.update({ where: { id: existing.id }, data: { firebaseUid: firebaseUser.uid, lastLogin: new Date() } })
      return { user: existing, tenant: existing.tenant, isNewTenant: false }
    }
  }
  // 2) By firebaseUid
  const existingByUid = await db.user.findFirst({
    where: { firebaseUid: firebaseUser.uid },
    include: { tenant: true },
  })
  if (existingByUid && existingByUid.tenant) {
    await db.user.update({ where: { id: existingByUid.id }, data: { lastLogin: new Date() } })
    return { user: existingByUid, tenant: existingByUid.tenant, isNewTenant: false }
  }
  // 3) New user — Step 1 of the 2-step flow. Create a placeholder Tenant with
  //    profileComplete=false and NO trial. The 14-day trial starts in Step 2
  //    (completeBusinessProfile). We DO seed the onboarding progress row here
  //    so the dashboard can render the onboarding checklist state, and the
  //    Subscription row stays status="trialing" but with null dates so the
  //    trial banner doesn't yet count down.
  const email = firebaseUser.email
    ? firebaseUser.email.toLowerCase()
    : `phone+${firebaseUser.phoneNumber?.replace(/[^\d]/g, "") || firebaseUser.uid.slice(0, 12)}@firebase.phone`
  // Use businessSetup.businessName if provided (legacy callers), else
  // "My Business" placeholder. The user will overwrite this in Step 2.
  const placeholderName = businessSetup?.businessName?.trim() || "My Business"
  const placeholderType = businessSetup?.businessType || "restaurant"

  const result = await db.$transaction(async (tx) => {
    const tenant = await tx.tenant.create({
      data: {
        name: placeholderName,
        businessType: placeholderType,
        customSector: placeholderType === "other" ? (businessSetup?.customSector || "").trim() || null : null,
        city: businessSetup?.city || null,
        whatsappNumber: businessSetup?.whatsappNumber || firebaseUser.phoneNumber || null,
        planTier: businessSetup?.planTier || "ai_employee",
        // profileComplete defaults to false via the schema. NO trial yet.
      },
    })
    const user = await tx.user.create({
      data: {
        email, name: firebaseUser.name || placeholderName, role: "owner", tenantId: tenant.id,
        firebaseUid: firebaseUser.uid, hashedPassword: null,
      },
    })
    await tx.onboardingProgress.create({ data: { tenantId: tenant.id } })
    // Subscription row stays status="trialing" but with NULL trialEndsAt +
    // NULL currentPeriodEnd so the trial doesn't start counting down until
    // the business profile is completed.
    await tx.subscription.create({
      data: {
        tenantId: tenant.id,
        plan: businessSetup?.planTier || "ai_employee",
        status: "trialing",
        currentPeriodStart: new Date(),
        // trialEndsAt + currentPeriodEnd intentionally omitted → NULL
      },
    })
    return { tenant, user }
  })
  return { user: result.user, tenant: result.tenant, isNewTenant: true }
}

// ─── completeBusinessProfile ─────────────────────────────────────────────────
//
// Step 2 of the 2-step auth flow. Called by POST /api/v1/auth/firebase/complete-profile
// (and also by /api/v1/auth/signup when businessName is provided at signup time
// — that path is the legacy 1-step flow). Owner-only.
//
//   • Updates the Tenant: name (businessName), businessType, customSector,
//     city, whatsappNumber, planTier, profileComplete=true.
//   • Updates the Subscription: trialEndsAt + currentPeriodEnd = now + 14d.
//     If no Subscription row exists yet (race / partial signup), creates one.
//   • Seeds the default chatbot (if not already created).
//   • Seeds the default scheduled jobs (if not already seeded).
//
// Idempotent: safe to call multiple times. Subsequent calls update the tenant
// fields but do NOT re-create the chatbot / jobs / trial dates.
export async function completeBusinessProfile(
  tenantId: string,
  businessSetup: FirebaseBusinessSetup,
): Promise<CompleteBusinessProfileResult> {
  try {
    const businessName = businessSetup.businessName?.trim()
    if (!businessName || businessName.length < 2) {
      return { success: false, error: "Business name must be at least 2 characters" }
    }
    const businessType = businessSetup.businessType || "restaurant"
    const customSector = businessType === "other" ? (businessSetup.customSector || "").trim() : null
    if (businessType === "other" && !customSector) {
      return { success: false, error: "Please tell us your business sector / industry (e.g. 'Fitness Centre')" }
    }
    const planTier = businessSetup.planTier || "ai_employee"

    const trialEnd = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000) // +14 days

    const result = await db.$transaction(async (tx) => {
      // 1) Update the tenant with the real business details + flip profileComplete.
      const tenant = await tx.tenant.update({
        where: { id: tenantId },
        data: {
          name: businessName,
          businessType,
          customSector: businessType === "other" ? customSector : null,
          city: businessSetup.city || null,
          whatsappNumber: businessSetup.whatsappNumber || null,
          planTier,
          profileComplete: true,
        },
      })

      // 2) Find the owner user (we need it for the response + chatbot seed).
      const user = await tx.user.findFirst({
        where: { tenantId, role: "owner" },
        orderBy: { createdAt: "asc" },
      })

      // 3) Upsert the subscription with the 14-day trial dates.
      const existingSub = await tx.subscription.findUnique({ where: { tenantId } })
      if (existingSub) {
        // If trial dates are already set (idempotent re-completion), don't
        // reset them — that would extend the trial every time the user
        // re-saves the form. Only set them when they're still null.
        const shouldResetTrial = !existingSub.trialEndsAt
        await tx.subscription.update({
          where: { tenantId },
          data: shouldResetTrial
            ? {
                plan: planTier,
                status: "trialing",
                currentPeriodStart: existingSub.currentPeriodStart || new Date(),
                currentPeriodEnd: trialEnd,
                trialEndsAt: trialEnd,
              }
            : { plan: planTier },
        })
      } else {
        await tx.subscription.create({
          data: {
            tenantId,
            plan: planTier,
            status: "trialing",
            currentPeriodStart: new Date(),
            currentPeriodEnd: trialEnd,
            trialEndsAt: trialEnd,
          },
        })
      }

      // 4) Seed the default chatbot if it doesn't exist yet.
      let chatbot = await tx.chatbot.findFirst({ where: { tenantId } })
      if (!chatbot) {
        chatbot = await tx.chatbot.create({
          data: {
            tenantId,
            name: `${businessName.split(" ")[0]} AI`,
            welcomeMsg: `Namaste! Welcome to ${businessName}. How can I help you today?`,
            fallbackMsg: `I'm sorry, I don't have that information right now. Please call us for details.`,
            escalationMsg: `Let me connect you with our team. Please call us or message again — we'll respond shortly.`,
          },
        })
      }

      // 5) Seed the default scheduled jobs if none exist yet.
      const existingJobs = await tx.scheduledJob.findFirst({ where: { tenantId } })
      if (!existingJobs) {
        for (const job of DEFAULT_SCHEDULED_JOBS) {
          await tx.scheduledJob.create({
            data: {
              tenantId,
              jobType: job.jobType,
              cronPattern: job.cronPattern,
              config: job.config,
              isActive: true,
              nextRunAt: new Date(Date.now() + 3600000),
            },
          })
        }
      }

      return { tenant, user, chatbot }
    })

    await logEvent({
      tenantId,
      eventType: "business_profile_completed",
      properties: {
        businessName, businessType, planTier,
        customSector: customSector || null,
        city: businessSetup.city || null,
      },
    }).catch(() => {})

    return { success: true, tenant: result.tenant, user: result.user, chatbot: result.chatbot }
  } catch (e: any) {
    return { success: false, error: e?.message || "Failed to complete business profile" }
  }
}

export async function signInWithFirebase(
  idToken: string,
  businessSetup?: FirebaseBusinessSetup,
): Promise<SignInWithFirebaseResult> {
  try {
    const firebaseUser = await verifyFirebaseIdToken(idToken)
    if (!firebaseUser.uid) return { success: false, error: "Firebase token has no uid" }
    const { user, tenant, isNewTenant } = await findOrCreateUserFromFirebase(firebaseUser, businessSetup)
    const token = signToken({ userId: user.id, tenantId: tenant.id, email: user.email, role: user.role })
    await logEvent({
      tenantId: tenant.id, eventType: "firebase_signin",
      properties: { userId: user.id, firebaseUid: firebaseUser.uid, provider: firebaseUser.providerId, isNewTenant },
    }).catch(() => {})
    return {
      success: true,
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
      tenant: {
        id: tenant.id, name: tenant.name, businessType: tenant.businessType,
        profileComplete: tenant.profileComplete,
      },
      token, isNewTenant,
      needsBusinessSetup: !tenant.profileComplete,
    }
  } catch (e: any) {
    return { success: false, error: e?.message || "Firebase sign-in failed" }
  }
}
