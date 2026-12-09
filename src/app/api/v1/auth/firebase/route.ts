import { NextRequest } from "next/server"
import { json, errorResponse, setAuthCookie } from "@/lib/api-helpers"
import { signInWithFirebase, type FirebaseBusinessSetup } from "@/lib/firebase-auth-service"
import { z } from "zod"

export const runtime = "nodejs"

// businessSetup is accepted for backward compatibility but is no longer used
// to seed the 14-day trial — that's now Step 2 (complete-profile). For NEW
// users, businessSetup just pre-fills the placeholder tenant name (so the
// business profile form has a starting value). For EXISTING users, it's
// ignored. The frontend in the 2-step flow doesn't pass businessSetup on the
// first POST (Step 1 = authenticate-only); the complete-profile route is
// called separately in Step 2.
const businessSetupSchema = z.object({
  businessName: z.string().min(2).optional(),
  businessType: z.string().optional(),
  customSector: z.string().optional(),
  city: z.string().optional(),
  whatsappNumber: z.string().optional(),
  planTier: z.string().optional(),
}).optional()

const schema = z.object({
  idToken: z.string().min(10, "Missing Firebase ID token"),
  businessSetup: businessSetupSchema,
})

// POST /api/v1/auth/firebase
//
// 2-step auth flow Step 1 — verify the Firebase ID token (Google / Apple /
// phone) on the backend via Google's public JWKS — no firebase-admin SDK
// needed. Then:
//   1. Looks up the User by email OR firebaseUid. If found, signs them in.
//   2. If not found, creates a placeholder Tenant with profileComplete=false
//      and NO trial (Step 1 of 2-step flow). The trial starts in Step 2 when
//      the user completes the business profile form via /complete-profile.
//   3. Sets the ms_token JWT cookie (7-day TTL) so the dashboard loads.
//   4. Returns { success, user, tenant, isNewTenant, needsBusinessSetup }.
//      The frontend uses needsBusinessSetup to decide whether to show the
//      BusinessProfileForm (Step 2) or go straight to the dashboard.
//
// This route is used both at signup time (Step 1) AND at login time (the
// user already exists — needsBusinessSetup is false). The /firebase/refresh
// sibling route is the "silent re-auth" path used by the
// firebase-auth-sync.tsx component on page load.
export async function POST(req: NextRequest) {
  try {
    const body = await req.json()
    const parsed = schema.safeParse(body)
    if (!parsed.success) {
      return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
    }
    const { idToken, businessSetup } = parsed.data

    // Validate: if businessSetup is provided + businessType === "other",
    // customSector is required (mirrors the email/password signup route).
    if (businessSetup?.businessType === "other" && !businessSetup.customSector?.trim()) {
      return errorResponse("Please tell us your business sector / industry (e.g. 'Fitness Centre').", 422)
    }

    const result = await signInWithFirebase(idToken, businessSetup as FirebaseBusinessSetup | undefined)
    if (!result.success || !result.user || !result.tenant || !result.token) {
      return errorResponse(result.error || "Firebase sign-in failed", 401)
    }

    const res = json({
      success: true,
      user: result.user,
      tenant: result.tenant,
      isNewTenant: !!result.isNewTenant,
      needsBusinessSetup: !!result.needsBusinessSetup,
    })
    return setAuthCookie(res, result.token)
  } catch (err: any) {
    console.error("[firebase] sign-in error:", err)
    return errorResponse(err.message || "Firebase sign-in failed", 500)
  }
}
