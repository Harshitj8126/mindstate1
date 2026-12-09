import { NextRequest } from "next/server"
import { json, errorResponse, setAuthCookie } from "@/lib/api-helpers"
import { signInWithFirebase } from "@/lib/firebase-auth-service"
import { z } from "zod"

export const runtime = "nodejs"

const schema = z.object({
  idToken: z.string().min(10, "Missing Firebase ID token"),
})

// POST /api/v1/auth/firebase/refresh
//
// Silent re-auth endpoint. Called by firebase-auth-sync.tsx on page load
// whenever Firebase reports a logged-in user but the ms_token cookie is
// missing or expired (HEAD /api/v1/auth/me returned 401).
//
// The client calls getFreshIdToken() to get a fresh Firebase ID token
// (Firebase refreshes its own tokens automatically — they have a 1-hour
// TTL but the SDK handles the refresh transparently using the stored
// refresh token), then POSTs the fresh token here. We verify it, look up
// the existing user by email/firebaseUid (NO businessSetup — the user
// already exists), and re-issue the MindStack JWT cookie.
//
// This is the piece that makes the user "stay logged in forever": Firebase
// persists the auth in indexedDB (LOCAL persistence — survives browser
// restarts), and we re-issue the MindStack JWT (7-day TTL) whenever the
// user returns. So even if the ms_token cookie expires, the user comes
// back to the same dashboard state.
export async function POST(req: NextRequest) {
  try {
    const body = await req.json()
    const parsed = schema.safeParse(body)
    if (!parsed.success) {
      return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
    }
    const { idToken } = parsed.data

    // NO businessSetup on refresh — the user already exists. If somehow
    // the user doesn't exist (e.g. their account was deleted between
    // sessions), signInWithFirebase will create a placeholder tenant with
    // profileComplete=false + default businessName "My Business" — they
    // can complete the business profile in Step 2 on the next page load.
    const result = await signInWithFirebase(idToken)
    if (!result.success || !result.user || !result.tenant || !result.token) {
      return errorResponse(result.error || "Firebase refresh failed", 401)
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
    console.error("[firebase] refresh error:", err)
    return errorResponse(err.message || "Firebase refresh failed", 500)
  }
}
