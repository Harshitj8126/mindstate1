"use client"

// ════════════════════════════════════════════════════════════════════════════
// AUTH SCREEN — unified login + signup with Google/Apple/Phone/email
// ════════════════════════════════════════════════════════════════════════════
//
// This is the single entry point for authentication. It handles:
//   - Email/password login
//   - Email/password signup
//   - Google sign-in (Firebase popup)
//   - Apple sign-in (Firebase popup)
//   - Phone sign-in (Firebase OTP)
//   - Error display for all paths
//   - Loading state for submit buttons

import { useState, useEffect } from "react"
import { useAuth } from "@/lib/auth-context"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Loader2, Mail, Lock, User, ArrowLeft, Sparkles, AlertCircle } from "lucide-react"
import { toast } from "sonner"
import {
  isFirebaseConfigured,
  signInWithGoogle,
  signInWithApple,
  signInWithPhone,
  type PhoneAuthSession,
} from "@/lib/firebase-client"

export function AuthScreen() {
  const { login, signup, loginWithFirebase, error, clearError } = useAuth()
  const [mode, setMode] = useState<"login" | "signup">("signup")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [name, setName] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [firebaseLoading, setFirebaseLoading] = useState<"google" | "apple" | "phone" | null>(null)
  const [phoneStep, setPhoneStep] = useState<"input" | "otp">("input")
  const [phoneNumber, setPhoneNumber] = useState("")
  const [otp, setOtp] = useState("")
  const [phoneSession, setPhoneSession] = useState<PhoneAuthSession | null>(null)
  const [firebaseReady, setFirebaseReady] = useState(false)

  // Check Firebase configuration on mount
  useEffect(() => {
    setFirebaseReady(isFirebaseConfigured())
  }, [])

  // Display auth context errors as toasts
  useEffect(() => {
    if (error) {
      toast.error(error)
      clearError()
    }
  }, [error, clearError])

  // ─── Email/password submit ──────────────────────────────────────────────
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (submitting) return

    // Validation
    if (!email || !email.includes("@")) {
      toast.error("Please enter a valid email address")
      return
    }
    if (!password || password.length < 6) {
      toast.error("Password must be at least 6 characters")
      return
    }
    if (mode === "signup" && !name.trim()) {
      toast.error("Please enter your name")
      return
    }

    setSubmitting(true)
    try {
      if (mode === "signup") {
        const result = await signup(email, password, name.trim())
        if (result.success) {
          toast.success("Account created! Welcome to MindStack AI.")
        } else {
          toast.error(result.error || "Signup failed")
        }
      } else {
        const result = await login(email, password)
        if (result.success) {
          toast.success("Logged in successfully!")
        } else {
          toast.error(result.error || "Login failed")
        }
      }
    } catch (err: any) {
      console.error("[AuthScreen] submit error:", err)
      toast.error(err.message || "An unexpected error occurred")
    } finally {
      setSubmitting(false)
    }
  }

  // ─── Google sign-in ──────────────────────────────────────────────────────
  const handleGoogle = async () => {
    if (!firebaseReady) {
      toast.error("Google sign-in is not configured. Please use email signup.")
      return
    }
    setFirebaseLoading("google")
    try {
      const idToken = await signInWithGoogle()
      const result = await loginWithFirebase(idToken)
      if (result.success) {
        toast.success(result.isNewTenant ? "Account created! Let's set up your business." : "Welcome back!")
      } else {
        toast.error(result.error || "Google sign-in failed")
      }
    } catch (err: any) {
      console.error("[AuthScreen] Google error:", err)
      toast.error(err.message || "Google sign-in failed")
    } finally {
      setFirebaseLoading(null)
    }
  }

  // ─── Apple sign-in ────────────────────────────────────────────────────────
  const handleApple = async () => {
    if (!firebaseReady) {
      toast.error("Apple sign-in is not configured. Please use email signup.")
      return
    }
    setFirebaseLoading("apple")
    try {
      const idToken = await signInWithApple()
      const result = await loginWithFirebase(idToken)
      if (result.success) {
        toast.success(result.isNewTenant ? "Account created! Let's set up your business." : "Welcome back!")
      } else {
        toast.error(result.error || "Apple sign-in failed")
      }
    } catch (err: any) {
      console.error("[AuthScreen] Apple error:", err)
      toast.error(err.message || "Apple sign-in failed")
    } finally {
      setFirebaseLoading(null)
    }
  }

  // ─── Phone sign-in ────────────────────────────────────────────────────────
  const handlePhoneSend = async () => {
    if (!firebaseReady) {
      toast.error("Phone sign-in is not configured. Please use email signup.")
      return
    }
    if (!phoneNumber || phoneNumber.length < 10) {
      toast.error("Please enter a valid phone number with country code (e.g. +919876543210)")
      return
    }
    setFirebaseLoading("phone")
    try {
      const session = await signInWithPhone(phoneNumber, "firebase-recaptcha")
      setPhoneSession(session)
      setPhoneStep("otp")
      toast.success("OTP sent! Check your phone.")
    } catch (err: any) {
      console.error("[AuthScreen] phone send error:", err)
      toast.error(err.message || "Failed to send OTP")
    } finally {
      setFirebaseLoading(null)
    }
  }

  const handlePhoneVerify = async () => {
    if (!phoneSession || !otp) {
      toast.error("Please enter the OTP")
      return
    }
    setFirebaseLoading("phone")
    try {
      const idToken = await phoneSession.confirm(otp)
      const result = await loginWithFirebase(idToken)
      if (result.success) {
        toast.success(result.isNewTenant ? "Account created! Let's set up your business." : "Welcome back!")
      } else {
        toast.error(result.error || "Phone verification failed")
      }
    } catch (err: any) {
      console.error("[AuthScreen] phone verify error:", err)
      toast.error(err.message || "OTP verification failed")
    } finally {
      setFirebaseLoading(null)
    }
  }

  // ─── Render ──────────────────────────────────────────────────────────────
  return (
    <div className="min-h-screen flex flex-col bg-background">
      {/* Header */}
      <header className="border-b">
        <div className="max-w-7xl mx-auto px-4 h-16 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="flex items-center justify-center w-9 h-9 rounded-xl bg-brand text-brand-foreground">
              <Sparkles className="w-5 h-5" />
            </div>
            <span className="font-bold tracking-tight">MindStack<span className="text-brand"> AI</span></span>
          </div>
        </div>
      </header>

      {/* Auth card */}
      <main className="flex-1 flex items-center justify-center px-4 py-12">
        <div className="w-full max-w-md">
          {/* Phone OTP view */}
          {phoneStep === "otp" ? (
            <Card>
              <CardHeader className="text-center">
                <CardTitle className="text-2xl">Enter OTP</CardTitle>
                <p className="text-sm text-muted-foreground">Enter the 6-digit code sent to {phoneNumber}</p>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="otp">OTP Code</Label>
                  <Input
                    id="otp"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={otp}
                    onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))}
                    placeholder="123456"
                    className="text-center text-2xl tracking-widest"
                  />
                </div>
                <Button
                  onClick={handlePhoneVerify}
                  disabled={firebaseLoading === "phone"}
                  className="w-full bg-brand hover:bg-brand/90 text-brand-foreground h-11"
                >
                  {firebaseLoading === "phone" ? <Loader2 className="w-4 h-4 animate-spin" /> : "Verify OTP"}
                </Button>
                <button
                  type="button"
                  onClick={() => { setPhoneStep("input"); setOtp(""); setPhoneSession(null) }}
                  className="w-full text-sm text-muted-foreground hover:text-foreground"
                >
                  ← Change phone number
                </button>
              </CardContent>
            </Card>
          ) : (
            /* Login/Signup view */
            <Card>
              <CardHeader className="text-center">
                <CardTitle className="text-2xl">
                  {mode === "signup" ? "Start your 14-day free trial" : "Welcome back"}
                </CardTitle>
                <p className="text-sm text-muted-foreground">
                  {mode === "signup" ? "No credit card required. Setup takes 15 minutes." : "Log in to your MindStack AI dashboard"}
                </p>
              </CardHeader>
              <CardContent className="space-y-4">
                {/* Firebase buttons */}
                {firebaseReady && (
                  <>
                    <Button
                      type="button"
                      onClick={handleGoogle}
                      disabled={firebaseLoading !== null}
                      variant="outline"
                      className="w-full h-11 font-medium relative"
                    >
                      {firebaseLoading === "google" ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <>
                          <svg className="w-5 h-5 mr-2" viewBox="0 0 24 24">
                            <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                            <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                            <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
                            <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
                          </svg>
                          Continue with Google
                        </>
                      )}
                    </Button>

                    <Button
                      type="button"
                      onClick={handleApple}
                      disabled={firebaseLoading !== null}
                      variant="outline"
                      className="w-full h-11 font-medium bg-black text-white hover:bg-black/90 border-black"
                    >
                      {firebaseLoading === "apple" ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <>
                          <svg className="w-5 h-5 mr-2" viewBox="0 0 24 24" fill="currentColor">
                            <path d="M17.05 20.28c-.98.95-2.05.8-3.08.35-1.09-.46-2.09-.48-3.24 0-1.44.62-2.2.44-3.06-.35C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-3.08 1.8-2.38 5.94.44 7.07-.55 1.34-1.32 2.56-2.49 3.14zM12.03 7.25c-.15-2.23 1.66-4.07 3.74-4.25.29 2.58-2.34 4.5-3.74 4.25z"/>
                          </svg>
                          Continue with Apple
                        </>
                      )}
                    </Button>

                    {/* Phone input */}
                    <div className="flex gap-2">
                      <Input
                        type="tel"
                        placeholder="+91 98765 43210"
                        value={phoneNumber}
                        onChange={(e) => setPhoneNumber(e.target.value)}
                        className="flex-1"
                        disabled={firebaseLoading !== null}
                      />
                      <Button
                        type="button"
                        onClick={handlePhoneSend}
                        disabled={firebaseLoading === "phone" || !phoneNumber}
                        variant="outline"
                        className="h-11 px-4"
                      >
                        {firebaseLoading === "phone" ? <Loader2 className="w-4 h-4 animate-spin" /> : "Send OTP"}
                      </Button>
                    </div>

                    {/* Divider */}
                    <div className="flex items-center gap-3 py-1">
                      <div className="flex-1 h-px bg-border" />
                      <span className="text-xs text-muted-foreground">or use email</span>
                      <div className="flex-1 h-px bg-border" />
                    </div>
                  </>
                )}

                {/* Email/password form */}
                <form onSubmit={handleSubmit} className="space-y-4">
                  {mode === "signup" && (
                    <div className="space-y-1.5">
                      <Label htmlFor="name">Name</Label>
                      <div className="relative">
                        <User className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                        <Input
                          id="name"
                          type="text"
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          placeholder="Your name"
                          className="pl-9"
                          required={mode === "signup"}
                        />
                      </div>
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <Label htmlFor="email">Email</Label>
                    <div className="relative">
                      <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                      <Input
                        id="email"
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="owner@business.com"
                        className="pl-9"
                        required
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="password">Password</Label>
                    <div className="relative">
                      <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                      <Input
                        id="password"
                        type="password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Min 6 characters"
                        className="pl-9"
                        minLength={6}
                        required
                      />
                    </div>
                  </div>

                  <Button
                    type="submit"
                    disabled={submitting}
                    className="w-full bg-brand hover:bg-brand/90 text-brand-foreground h-11"
                  >
                    {submitting ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : mode === "signup" ? (
                      "Create account & start trial"
                    ) : (
                      "Log in"
                    )}
                  </Button>
                </form>

                {/* Mode toggle */}
                <div className="text-center text-sm text-muted-foreground">
                  {mode === "signup" ? (
                    <>Already have an account?{" "}
                      <button type="button" onClick={() => setMode("login")} className="text-brand hover:underline font-medium">
                        Log in
                      </button>
                    </>
                  ) : (
                    <>Don't have an account?{" "}
                      <button type="button" onClick={() => setMode("signup")} className="text-brand hover:underline font-medium">
                        Start free trial
                      </button>
                    </>
                  )}
                </div>
              </CardContent>
            </Card>
          )}

          {/* reCAPTCHA container (invisible, for Firebase phone auth) */}
          <div id="firebase-recaptcha" className="mt-4" />
        </div>
      </main>
    </div>
  )
}
