"use client"

// ════════════════════════════════════════════════════════════════════════════
// PHASE 11 — FIREBASE CLIENT — browser-side Firebase Auth (Google/Apple/phone)
// ════════════════════════════════════════════════════════════════════════════
//
// Public API:
//   • getFirebaseAuth() — lazily inits Firebase Auth from NEXT_PUBLIC_ env vars.
//                          Returns null if not configured (UI shows the setup doc).
//   • isFirebaseConfigured() — synchronous check for the UI to gate the buttons.
//   • signInWithGoogle() — popup Google sign-in. Returns the ID token string.
//   • signInWithApple()  — popup Apple sign-in (OAuthProvider "apple.com").
//   • signInWithPhone(phone, recaptchaContainerId) → PhoneAuthSession with
//                          a `confirm(otp)` method that resolves to the idToken.
//   • onAuthStateChanged(cb) — Firebase auth state listener. Firebase
//                          handles persistence (indexedDB LOCAL), so the user
//                          stays logged in across browser restarts.
//   • getFreshIdToken() — gets a fresh ID token (Firebase refreshes tokens
//                          automatically). Used by firebase-auth-sync.tsx for
//                          silent re-auth on page load.
//   • signOutFirebase() — signs out of Firebase.
//
// Env vars (all NEXT_PUBLIC_ — exposed to the browser by Next.js):
//   NEXT_PUBLIC_FIREBASE_API_KEY
//   NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN  (e.g. bliss-ai-2525.firebaseapp.com)
//   NEXT_PUBLIC_FIREBASE_PROJECT_ID   (e.g. bliss-ai-2525)
//   NEXT_PUBLIC_FIREBASE_APP_ID
//   NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID  (optional)
//
// When ANY required env var is missing, getFirebaseAuth() returns null + the
// UI shows a "Firebase not configured" notice with a link to the setup doc.

import { initializeApp, getApps, getApp, type FirebaseApp } from "firebase/app"
import type { Messaging } from "firebase/messaging"
import {
  getAuth,
  setPersistence,
  browserLocalPersistence,
  GoogleAuthProvider,
  OAuthProvider,
  signInWithPopup,
  signInWithPhoneNumber,
  RecaptchaVerifier,
  onAuthStateChanged as firebaseOnAuthStateChanged,
  signOut as firebaseSignOut,
  type Auth,
  type User as FirebaseUser,
  type ConfirmationResult,
} from "firebase/auth"

const FIREBASE_API_KEY = process.env.NEXT_PUBLIC_FIREBASE_API_KEY || ""
const FIREBASE_AUTH_DOMAIN = process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN || ""
const FIREBASE_PROJECT_ID = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || ""
const FIREBASE_APP_ID = process.env.NEXT_PUBLIC_FIREBASE_APP_ID || ""
const FIREBASE_MESSAGING_SENDER_ID = process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID || ""

export function isFirebaseConfigured(): boolean {
  // The 4 required vars — MESSAGING_SENDER_ID is optional (some apps don't need it).
  return !!(FIREBASE_API_KEY && FIREBASE_AUTH_DOMAIN && FIREBASE_PROJECT_ID && FIREBASE_APP_ID)
}

let app: FirebaseApp | null = null
let auth: Auth | null = null
let initError: string | null = null

// Lazy initializer. Returns null if env vars are missing OR if init throws
// (e.g. invalid API key). The error is captured so the UI can show it.
export function getFirebaseAuth(): Auth | null {
  if (auth) return auth
  if (!isFirebaseConfigured()) return null
  if (initError) return null
  try {
    app = getApps().length ? getApp() : initializeApp({
      apiKey: FIREBASE_API_KEY,
      authDomain: FIREBASE_AUTH_DOMAIN,
      projectId: FIREBASE_PROJECT_ID,
      appId: FIREBASE_APP_ID,
      messagingSenderId: FIREBASE_MESSAGING_SENDER_ID || undefined,
    })
    auth = getAuth(app)
    // Force LOCAL persistence so the user stays logged in across browser
    // restarts. Firebase uses indexedDB by default for LOCAL persistence.
    // This is the key piece that makes the user "stay logged in forever"
    // — the Firebase session persists even after the MindStack ms_token
    // cookie (7-day TTL) expires.
    setPersistence(auth, browserLocalPersistence).catch((e) => {
      console.warn("[firebase-client] setPersistence failed:", e)
    })
    return auth
  } catch (e: any) {
    initError = e?.message || "Firebase init failed"
    console.error("[firebase-client] init failed:", e)
    return null
  }
}

export function getFirebaseInitError(): string | null {
  return initError
}

// ─── Google ──────────────────────────────────────────────────────────────────
export async function signInWithGoogle(): Promise<string> {
  const a = getFirebaseAuth()
  if (!a) throw new Error("Firebase is not configured. See docs/FIREBASE-SETUP.md.")
  const provider = new GoogleAuthProvider()
  // Request the user's email + profile so we can prefill the business setup.
  provider.addScope("email")
  provider.addScope("profile")
  const result = await signInWithPopup(a, provider)
  const idToken = await result.user.getIdToken()
  return idToken
}

// ─── Apple ───────────────────────────────────────────────────────────────────
export async function signInWithApple(): Promise<string> {
  const a = getFirebaseAuth()
  if (!a) throw new Error("Firebase is not configured. See docs/FIREBASE-SETUP.md.")
  const provider = new OAuthProvider("apple.com")
  provider.addScope("email")
  provider.addScope("name")
  const result = await signInWithPopup(a, provider)
  const idToken = await result.user.getIdToken()
  return idToken
}

// ─── Phone ───────────────────────────────────────────────────────────────────
export interface PhoneAuthSession {
  confirm: (otp: string) => Promise<string>  // returns idToken
  verificationId: string
}

// signInWithPhone: sends an OTP to the given phone number. The recaptcha
// container ID must be a div present in the DOM with that ID — we use an
// invisible reCAPTCHA so it doesn't take up visual space (but Google still
// renders a badge widget in the container on challenge).
export async function signInWithPhone(phone: string, recaptchaContainerId = "firebase-recaptcha"): Promise<PhoneAuthSession> {
  const a = getFirebaseAuth()
  if (!a) throw new Error("Firebase is not configured. See docs/FIREBASE-SETUP.md.")
  if (!phone || phone.length < 7) throw new Error("Please enter a valid phone number with country code (e.g. +919876543210).")
  // RecaptchaVerifier must be created fresh for each send (Firebase reuses
  // the same container but the verifier instance is single-use).
  const verifier = new RecaptchaVerifier(a, recaptchaContainerId, {
    size: "invisible",
  })
  const confirmationResult: ConfirmationResult = await signInWithPhoneNumber(a, phone, verifier)
  return {
    verificationId: confirmationResult.verificationId,
    confirm: async (otp: string) => {
      if (!otp || otp.length < 4) throw new Error("Please enter the 6-digit OTP sent to your phone.")
      const userCredential = await confirmationResult.confirm(otp)
      const idToken = await userCredential.user.getIdToken()
      return idToken
    },
  }
}

// ─── Auth state listener ─────────────────────────────────────────────────────
export function onAuthStateChanged(callback: (user: FirebaseUser | null) => void): () => void {
  const a = getFirebaseAuth()
  if (!a) {
    // Not configured — call once with null + return no-op unsubscribe.
    callback(null)
    return () => {}
  }
  return firebaseOnAuthStateChanged(a, callback)
}

// ─── Fresh ID token (silent re-auth) ─────────────────────────────────────────
export async function getFreshIdToken(): Promise<string | null> {
  const a = getFirebaseAuth()
  if (!a) return null
  const user = a.currentUser
  if (!user) return null
  // forceRefresh = true so we always get a fresh token even if the cached one
  // is still valid. This is the token we send to /firebase/refresh to
  // re-issue the MindStack JWT.
  return await user.getIdToken(true)
}

// ─── Sign out ─────────────────────────────────────────────────────────────────
export async function signOutFirebase(): Promise<void> {
  const a = getFirebaseAuth()
  if (!a) return
  await firebaseSignOut(a)
}

// ─── Get current user (for UI display) ───────────────────────────────────────
export function getCurrentFirebaseUser(): FirebaseUser | null {
  const a = getFirebaseAuth()
  if (!a) return null
  return a.currentUser
}

// ─── Firebase Cloud Messaging (FCM) — Phase 3 push notifications ──────────────
//
// Wire up firebase/messaging for web push notifications. The service worker
// at /public/firebase-messaging-sw.js handles background messages.
//
// Public API:
//   • getFcmMessaging() — lazily inits Firebase Messaging. Returns null if
//     Firebase isn't configured or the browser doesn't support push.
//   • requestNotificationPermission() — asks the user for permission + returns
//     the permission state ("granted" | "denied" | "default").
//   • subscribeToPush(vapidPublicKey) — subscribes via PushManager, returns
//     the PushSubscription JSON (to send to our backend for storage).

let fcmMessaging: Messaging | null = null

export async function getFcmMessaging(): Promise<Messaging | null> {
  if (fcmMessaging) return fcmMessaging
  if (!isFirebaseConfigured()) return null
  if (typeof window === "undefined") return null // SSR guard
  if (!("Notification" in window)) return null // no push support

  try {
    const { getMessaging } = await import("firebase/messaging")
    const app = getApps()[0] || getApp()
    fcmMessaging = getMessaging(app)
    return fcmMessaging
  } catch (err) {
    console.error("[firebase] getFcmMessaging failed:", err)
    return null
  }
}

export async function requestNotificationPermission(): Promise<NotificationPermission> {
  if (typeof window === "undefined" || !("Notification" in window)) return "denied"
  if (Notification.permission === "granted") return "granted"
  if (Notification.permission === "denied") return "denied"
  return await Notification.requestPermission()
}

export async function subscribeToPush(vapidPublicKey: string): Promise<PushSubscription | null> {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return null
  try {
    // Register the service worker (firebase-messaging-sw.js at /public root)
    const registration = await navigator.serviceWorker.ready
    const subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: vapidPublicKey,
    })
    return subscription
  } catch (err) {
    console.error("[firebase] subscribeToPush failed:", err)
    return null
  }
}
