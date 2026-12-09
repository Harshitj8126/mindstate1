"use client"

// ════════════════════════════════════════════════════════════════════════════
// GLOBAL AUTH CONTEXT — single source of truth for authentication state
// ════════════════════════════════════════════════════════════════════════════
//
// This replaces ALL scattered auth checks. No component manages its own auth.
// The AuthProvider:
//   1. On mount, checks if there's a valid session (GET /api/v1/auth/me)
//   2. If yes → sets user + isAuthenticated=true
//   3. If no → sets isAuthenticated=false
//   4. Provides login(), signup(), loginWithFirebase(), logout()
//   5. Handles loading state (no race conditions between auth check + routing)
//
// Usage: wrap the app in <AuthProvider> in layout.tsx, then useAuth() anywhere.

import { createContext, useContext, useState, useEffect, useCallback, type ReactNode } from "react"

// ─── Types ────────────────────────────────────────────────────────────────
interface AuthUser {
  id: string
  email: string
  name: string | null
  role: string
}

interface MeResponse {
  user: AuthUser
  tenant: {
    id: string
    name: string
    businessType: string
    planTier: string
    status: string
    profileComplete: boolean
  }
  needsBusinessSetup?: boolean
}

interface AuthState {
  user: AuthUser | null
  isAuthenticated: boolean
  loading: boolean
  needsBusinessSetup: boolean
  error: string | null
}

interface AuthContextValue extends AuthState {
  signup: (email: string, password: string, name: string) => Promise<{ success: boolean; error?: string }>
  login: (email: string, password: string) => Promise<{ success: boolean; error?: string }>
  loginWithFirebase: (idToken: string) => Promise<{ success: boolean; error?: string; isNewTenant?: boolean }>
  completeProfile: (data: { businessName: string; businessType: string; city?: string; whatsappNumber?: string; planTier?: string }) => Promise<{ success: boolean; error?: string }>
  logout: () => Promise<void>
  clearError: () => void
}

// ─── Context ──────────────────────────────────────────────────────────────
const AuthContext = createContext<AuthContextValue | null>(null)

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error("useAuth must be used within an AuthProvider")
  return ctx
}

// ─── API helper (inline, no external dependency) ────────────────────────────
async function apiCall<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string>),
  }
  const res = await fetch(path, { ...options, headers, credentials: "include" })
  const text = await res.text()
  if (!text) {
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return {} as T
  }
  // Detect HTML (server down / error page)
  const trimmed = text.trimStart()
  if (trimmed.startsWith("<!") || trimmed.startsWith("<html")) {
    throw new Error("Server is starting up. Please wait a moment and try again.")
  }
  try {
    const data = JSON.parse(text)
    if (!res.ok) {
      throw new Error(data.error || data.message || `HTTP ${res.status}`)
    }
    return data as T
  } catch (e: any) {
    if (e instanceof SyntaxError) {
      throw new Error("Server returned an invalid response. Please try again.")
    }
    throw e
  }
}

// ─── Provider ──────────────────────────────────────────────────────────────
export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({
    user: null,
    isAuthenticated: false,
    loading: true,
    needsBusinessSetup: false,
    error: null,
  })

  // ─── Session restore on mount ─────────────────────────────────────────────
  useEffect(() => {
    let mounted = true

    async function restoreSession() {
      try {
        const data = await apiCall<MeResponse>("/api/v1/auth/me")
        if (mounted && data.user) {
          setState({
            user: data.user,
            isAuthenticated: true,
            loading: false,
            needsBusinessSetup: data.needsBusinessSetup === true,
            error: null,
          })
        }
      } catch (err: any) {
        // 401 = not authenticated (expected on first visit)
        // 502/500 = server down (retry on next interaction)
        if (mounted) {
          setState({
            user: null,
            isAuthenticated: false,
            loading: false,
            needsBusinessSetup: false,
            error: null,
          })
        }
      }
    }

    restoreSession()
    return () => { mounted = false }
  }, [])

  // ─── Signup (email/password) ──────────────────────────────────────────────
  const signup = useCallback(async (email: string, password: string, name: string) => {
    try {
      const data = await apiCall<{ user: AuthUser; needsBusinessSetup?: boolean }>("/api/v1/auth/signup", {
        method: "POST",
        body: JSON.stringify({ email, password, name }),
      })
      if (data.user) {
        setState(prev => ({
          ...prev,
          user: data.user,
          isAuthenticated: true,
          needsBusinessSetup: data.needsBusinessSetup === true,
          error: null,
        }))
        return { success: true }
      }
      return { success: false, error: "No user returned from server" }
    } catch (err: any) {
      console.error("[AuthContext] signup error:", err.message)
      setState(prev => ({ ...prev, error: err.message }))
      return { success: false, error: err.message }
    }
  }, [])

  // ─── Login (email/password) ──────────────────────────────────────────────
  const login = useCallback(async (email: string, password: string) => {
    try {
      const data = await apiCall<{ user: AuthUser }>("/api/v1/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      })
      if (data.user) {
        // Immediately fetch the full profile to check needsBusinessSetup
        try {
          const me = await apiCall<MeResponse>("/api/v1/auth/me")
          setState(prev => ({
            ...prev,
            user: me.user,
            isAuthenticated: true,
            needsBusinessSetup: me.needsBusinessSetup === true,
            error: null,
          }))
        } catch {
          // /me failed but login succeeded — use the login response
          setState(prev => ({
            ...prev,
            user: data.user,
            isAuthenticated: true,
            needsBusinessSetup: false,
            error: null,
          }))
        }
        return { success: true }
      }
      return { success: false, error: "No user returned from server" }
    } catch (err: any) {
      console.error("[AuthContext] login error:", err.message)
      setState(prev => ({ ...prev, error: err.message }))
      return { success: false, error: err.message }
    }
  }, [])

  // ─── Login with Firebase (Google/Apple/Phone) ──────────────────────────────
  const loginWithFirebase = useCallback(async (idToken: string) => {
    try {
      const data = await apiCall<{ user: AuthUser; isNewTenant?: boolean; needsBusinessSetup?: boolean }>("/api/v1/auth/firebase", {
        method: "POST",
        body: JSON.stringify({ idToken }),
      })
      if (data.user) {
        setState(prev => ({
          ...prev,
          user: data.user,
          isAuthenticated: true,
          needsBusinessSetup: data.needsBusinessSetup === true,
          error: null,
        }))
        return { success: true, isNewTenant: data.isNewTenant }
      }
      return { success: false, error: "No user returned from Firebase auth" }
    } catch (err: any) {
      console.error("[AuthContext] Firebase login error:", err.message)
      setState(prev => ({ ...prev, error: err.message }))
      return { success: false, error: err.message }
    }
  }, [])

  // ─── Complete business profile (Phase 11 step 2) ──────────────────────────
  const completeProfile = useCallback(async (data: {
    businessName: string
    businessType: string
    city?: string
    whatsappNumber?: string
    planTier?: string
  }) => {
    try {
      await apiCall("/api/v1/auth/firebase/complete-profile", {
        method: "POST",
        body: JSON.stringify(data),
      })
      // After profile completion, fetch the updated /me
      try {
        const me = await apiCall<MeResponse>("/api/v1/auth/me")
        setState(prev => ({
          ...prev,
          user: me.user,
          isAuthenticated: true,
          needsBusinessSetup: false,
          error: null,
        }))
      } catch {
        // /me failed but profile was saved — just clear the flag
        setState(prev => ({ ...prev, needsBusinessSetup: false, error: null }))
      }
      return { success: true }
    } catch (err: any) {
      console.error("[AuthContext] completeProfile error:", err.message)
      setState(prev => ({ ...prev, error: err.message }))
      return { success: false, error: err.message }
    }
  }, [])

  // ─── Logout ──────────────────────────────────────────────────────────────
  const logout = useCallback(async () => {
    try {
      await apiCall("/api/v1/auth/logout", { method: "POST" })
    } catch (err: any) {
      console.error("[AuthContext] logout error:", err.message)
      // Even if logout API fails, clear local state
    }
    setState({
      user: null,
      isAuthenticated: false,
      loading: false,
      needsBusinessSetup: false,
      error: null,
    })
  }, [])

  // ─── Clear error ──────────────────────────────────────────────────────────
  const clearError = useCallback(() => {
    setState(prev => ({ ...prev, error: null }))
  }, [])

  const value: AuthContextValue = {
    ...state,
    signup,
    login,
    loginWithFirebase,
    completeProfile,
    logout,
    clearError,
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
