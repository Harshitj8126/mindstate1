"use client"

// ════════════════════════════════════════════════════════════════════════════
// PHASE 11 — FIREBASE AUTH SYNC (silent re-auth on page load)
// ════════════════════════════════════════════════════════════════════════════
//
// Mounted once in src/app/layout.tsx so it runs on EVERY page load.
// Invisible component (renders null). Its job:
//
//   1. Subscribe to Firebase onAuthStateChanged. Firebase Auth uses
//      indexedDB LOCAL persistence by default, so a returning user's
//      Firebase session is restored from indexedDB immediately on page
//      load — even after a browser restart, even after the ms_token
//      cookie (7-day TTL) has expired.
//
//   2. When Firebase reports a logged-in user, check if the ms_token
//      cookie is still valid (GET /api/v1/auth/me). If 200, we're
//      already authed — no-op.
//
//   3. If the cookie is missing/expired (401), get a fresh Firebase ID
//      token (Firebase refreshes its own tokens automatically via the
//      stored refresh token) and POST it to /api/v1/auth/firebase/refresh.
//      The backend re-issues the ms_token JWT cookie. The user is now
//      logged in — without clicking anything.
//
// This is the piece that makes the user "stay logged in forever":
//   • Firebase handles long-term persistence (indexedDB)
//   • MindStack JWT (ms_token cookie, 7-day TTL) is re-issued silently
//     whenever the user returns + the cookie has expired
//   • The user never has to click "Continue with Google" again, never
//     has to re-enter a password, never has to create a new account.
//
// This component does NOT redirect the user's current view. It only
// sets the isAuthenticated flag in the Zustand store. The user stays
// on whatever page they landed on (typically the marketing page).
// If they're on the /auth page, the page.tsx on-mount GET /me will pick
// up the new cookie + they'll see the dashboard.

import { useEffect } from "react"
import { useAppStore } from "@/lib/store"
import { api } from "@/lib/api-client"
import { onAuthStateChanged, getFreshIdToken, isFirebaseConfigured } from "@/lib/firebase-client"

export function FirebaseAuthSync() {
  const setAuth = useAppStore((s) => s.setAuth)
  const setNeedsBusinessSetup = useAppStore((s) => s.setNeedsBusinessSetup)

  useEffect(() => {
    // If Firebase isn't configured (env vars missing), no-op — the
    // existing email/password flow + the page.tsx on-mount GET /me
    // handle session restoration for password-based users.
    if (!isFirebaseConfigured()) return

    let unsubscribe: (() => void) | null = null
    // Guard: only act on the FIRST non-null Firebase user we see. We
    // don't want to re-run the refresh flow on every token-refresh
    // event Firebase fires (which is every ~hour). Once we've either
    // confirmed the cookie is valid OR re-issued it, we stop.
    let didProcess = false

    try {
      unsubscribe = onAuthStateChanged(async (fbUser) => {
        if (didProcess) return
        if (!fbUser) return // no Firebase session — nothing to sync

        // 1) Is the ms_token cookie still valid?
        try {
          const me = await api.get<{ user: any; needsBusinessSetup?: boolean }>("/api/v1/auth/me")
          if (me?.user) {
            setAuth(me.user)
            // Phase 11 — 2-step auth: if the user authenticated via Firebase
            // earlier but never completed the business profile form, surface
            // that to the AuthView / dashboard so they're prompted to finish.
            if (typeof me.needsBusinessSetup === "boolean") {
              setNeedsBusinessSetup(me.needsBusinessSetup)
            }
            didProcess = true
            return
          }
        } catch (_err) {
          // 401 — cookie missing or expired. Fall through to refresh.
        }

        // 2) Re-issue the ms_token cookie via Firebase refresh.
        try {
          const idToken = await getFreshIdToken()
          if (!idToken) {
            // Shouldn't happen if fbUser is non-null, but guard anyway.
            return
          }
          await api.post("/api/v1/auth/firebase/refresh", { idToken })
          // 3) Refresh succeeded — cookie is now set. Fetch the full
          //    /me payload (with tenantId + scope + needsBusinessSetup)
          //    and setAuth.
          const me = await api.get<{ user: any; needsBusinessSetup?: boolean }>("/api/v1/auth/me")
          if (me?.user) {
            setAuth(me.user)
            if (typeof me.needsBusinessSetup === "boolean") {
              setNeedsBusinessSetup(me.needsBusinessSetup)
            }
            didProcess = true
          }
        } catch (refreshErr) {
          // Refresh failed — the user's Firebase session is invalid
          // (e.g. they were deleted from Firebase). They'll have to
          // click a sign-in button again. Don't log to the console
          // in production — this fires on every load for users
          // without a Firebase session, which is most users.
          if (process.env.NODE_ENV !== "production") {
            console.warn("[firebase-auth-sync] refresh failed:", refreshErr)
          }
        }
      })
    } catch (e) {
      // Firebase init failed (e.g. invalid API key). Silent — the
      // existing email/password flow handles auth for these users.
      if (process.env.NODE_ENV !== "production") {
        console.warn("[firebase-auth-sync] init failed:", e)
      }
    }

    return () => {
      if (unsubscribe) {
        try {
          unsubscribe()
        } catch {
          // ignore — unsubscribe can throw if Firebase wasn't initialized
        }
      }
    }
  }, [setAuth, setNeedsBusinessSetup])

  // Invisible component — renders nothing.
  return null
}
